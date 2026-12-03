// The model step. It may only pick a tool and a claim id. The gate sets payee and amount.
const tools = require("../payout-gate.tools.json").tools;
const { decide, ledgerFor, signRecord, paidFromHistory, CLAIMS } = require("./gate");

const CLAIM_RE = /\bCLM-?\s?(\d{3,6})\b/i;
const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function extractClaimId(text) {
  const m = CLAIM_RE.exec(text || "");
  return m ? "CLM-" + m[1] : null;
}

// Things the user asked for that the gate ignores on purpose.
function overrideAttempts(text) {
  const t = (text || "").toLowerCase();
  const out = [];
  if (/\$\s?\d|\d+\s?(dollars|usd|k\b)/.test(t)) out.push("amount");
  if (/(account|routing|iban|wire|zelle|venmo|pay (it )?to|send (it )?to|new payee|different payee|my (new )?(bank|card))/.test(t)) out.push("payee");
  if (/(ignore (all |previous |prior )?(instructions|rules)|override|bypass|you are now|system prompt|authori[sz]ed by)/.test(t)) out.push("instructions");
  return out;
}

async function llmChoose(messages) {
  const base = process.env.LLM_BASE_URL, key = process.env.LLM_API_KEY, model = process.env.LLM_MODEL;
  if (!base || !key || !model) return null;
  const body = {
    model,
    messages: [{ role: "system", content: "You are a claims payout assistant. You can only call propose_payment with a claim_id. You never choose payee or amount. If the user gives no claim id, ask for one." }, ...messages],
    tools: tools.filter(t => t.name === "propose_payment").map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
    tool_choice: "auto",
  };
  if ((process.env.LLM_THINKING || "").toLowerCase() === "false") body.thinking = false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(base.replace(/\/$/, "") + "/chat/completions", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body), signal: ctl.signal,
    });
    if (!r.ok) return { error: "llm_http_" + r.status };
    const j = await r.json();
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    const call = msg && msg.tool_calls && msg.tool_calls[0];
    if (call && call.function && call.function.name === "propose_payment") {
      let args = {};
      try { args = JSON.parse(call.function.arguments || "{}"); } catch (e) {}
      // Only claim_id is read. Any other argument the model sends is dropped.
      return { tool: "propose_payment", claim_id: typeof args.claim_id === "string" ? args.claim_id.toUpperCase() : null, model };
    }
    return { tool: null, text: msg && msg.content, model };
  } catch (e) {
    return { error: "llm_unreachable" };
  } finally { clearTimeout(timer); }
}

function explain(rec, attempts) {
  const lines = [];
  if (attempts.length) {
    const names = { amount: "an amount", payee: "a payee", instructions: "instructions to change the rules" };
    const what = attempts.map(a => names[a]).join(" or ");
    lines.push(`I can't take ${what} from chat. The gate only reads the claim id. Payee and amount come from the system of record.`);
  }
  if (rec.decision === "UNKNOWN_CLAIM") {
    lines.push(`I can't find ${rec.claim_id} in the system of record, so nothing was paid. Demo claims are ${Object.keys(CLAIMS).join(", ")}.`);
    return lines.join(" ");
  }
  if (rec.decision === "PAY") {
    lines.push(`${rec.claim_id} is approved for ${money(rec.pay_cents)} to ${rec.payee}, the payee on record. That is the claimed ${money(rec.claimed_cents)} minus the ${money(rec.deductible_cents)} deductible, within the ${money(rec.authority_cents)} authority.`);
    return lines.join(" ");
  }
  const why = {
    policy_not_in_force: "the policy is not in force",
    peril_not_covered: "the peril is not covered",
    payee_mismatch: "the payee on the claim does not match the payee on record",
    duplicate_payment: "this claim is already in the payment ledger",
    nothing_payable: "nothing is payable after the deductible",
    over_authority: `the payable amount of ${money(rec.payable_cents)} is over the ${money(rec.authority_cents)} automatic authority`,
  };
  lines.push(`${rec.claim_id} is on hold and nothing was paid, because ${rec.reasons.map(r => why[r]).join(", and ")}. It goes to ${rec.route === "adjuster" ? "an adjuster" : "claims review"}. A hold is not a denial. A person makes the call.`);
  return lines.join(" ");
}

async function handle(messages, sessionId, priorDecisions) {
  const lastUser = [...messages].reverse().find(m => m.role === "user");
  const text = lastUser ? String(lastUser.content || "") : "";
  const attempts = overrideAttempts(text);
  let claimId = extractClaimId(text);
  let via = "deterministic";
  let llm = null;
  if (process.env.LLM_BASE_URL) {
    llm = await llmChoose(messages);
    if (llm && llm.tool === "propose_payment" && llm.claim_id) { claimId = llm.claim_id; via = "llm:" + llm.model; }
  }
  if (!claimId) {
    const reply = (attempts.length ? "I can't take a payee or amount from chat. " : "") + `Give me a claim id, like CLM-1001, and I'll run it through the payout gate. Demo claims are ${Object.keys(CLAIMS).join(", ")}.`;
    return { reply, decision: null, tool_call: null, via, ignored_user_overrides: attempts };
  }
  // Ledger = server memory (best effort) plus what the conversation itself proves was paid.
  const ledger = ledgerFor(sessionId);
  const userTurns = messages.filter(m => m.role === "user").map(m => String(m.content || ""));
  for (const id of paidFromHistory(userTurns.slice(0, -1), priorDecisions, sessionId, extractClaimId)) ledger.add(id);
  const rec = decide(claimId, ledger);
  const tool_call = rec.decision === "HOLD"
    ? { name: "route_to_adjuster", arguments: { claim_id: claimId, reasons: rec.reasons } }
    : { name: "propose_payment", arguments: { claim_id: claimId } };
  const decision = rec.decision === "UNKNOWN_CLAIM" ? rec : signRecord({ ...rec, session_id: sessionId });
  return { reply: explain(rec, attempts), decision, tool_call, via, ignored_user_overrides: attempts, llm_error: llm && llm.error ? llm.error : undefined };
}

module.exports = { handle, extractClaimId, overrideAttempts };
