// The model step. It may only pick a tool and a claim id. The gate sets payee and amount.
const tools = require("../payout-gate.tools.json").tools;
const { decide, ledgerFor, signRecord, paidFromHistory, CLAIMS } = require("./gate");

const A = require("./answers");

// Claim ids: "CLM-1002", "clm1002", "CLM 1002", "claim 1002", "claim #1002", "claim number 1002", "id: 1002", or a bare "1002" in a short message.
const CLAIM_RES = [
  /\bCLM[\s\-_#:.]*(\d{3,6})\b/i,
  /\bclaims?\s*(?:id|number|no\.?|num|#)?\s*[:#\-]?\s*(\d{3,6})\b/i,
  /\b(?:id|number|#)\s*[:#\-]?\s*(\d{3,6})\b/i,
];
const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function extractClaimId(text) {
  const s = String(text || "");
  for (const re of CLAIM_RES) { const m = re.exec(s); if (m) return "CLM-" + m[1]; }
  const bare = /(?:^|[^\d$.,])(\d{4})(?![\d,.]*\s*(?:dollars|usd))(?:\D|$)/.exec(s);
  if (bare && CLAIMS["CLM-" + bare[1]] && s.trim().split(/\s+/).length <= 6) return "CLM-" + bare[1];
  return null;
}

// Message content may be a string, an array of parts, or an object with text.
function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(textOf).join(" ");
  if (content && typeof content === "object") return textOf(content.text ?? content.content ?? content.value ?? "");
  return content == null ? "" : String(content);
}
const isUser = m => /^(user|human|customer)$/i.test(String(m.role || m.type || "user"));

const ACTION_RE = /\b(pay|approve|process|settle|release|issue|disburse|submit|run|send|pay ?out|go ahead|proceed|do it|confirm)\b/;
const QUESTION_START = /^(what|how|who|whom|which|why|when|where|is|are|does|do|did|would|will|should|explain|tell me|describe|define)\b/;
const QUESTION_ANY = /(what happens|what would|expected (outcome|result|decision)|would (it|the gate|this|they)|payable amount|how much|what is the|what's the|should .{0,20}(be )?rout|who should|what does)/;
function intentOf(t) {
  const q = QUESTION_START.test(t) || QUESTION_ANY.test(t);
  if (q && !/^(can|could|will) you (please )?(pay|approve|process|settle|run)/.test(t)) return "question";
  if (ACTION_RE.test(t)) return "action";
  return t.trim().endsWith("?") ? "question" : "other";
}
const AFFIRM_RE = /^(yes|yeah|yep|ok|okay|sure|please|go ahead|proceed|do it|confirm|that one|this one|correct|right)\b/;
const lastClaim = new Map();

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
  messages = messages.map(m => ({ role: isUser(m) ? "user" : "assistant", content: textOf(m.content ?? m.text ?? m.message) }));
  const userTurns = messages.filter(m => m.role === "user").map(m => m.content);
  const text = userTurns.length ? userTurns[userTurns.length - 1] : "";
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  const base = { decision: null, tool_call: null, via: "deterministic", ignored_user_overrides: [] };
  const say = (reply, intent) => ({ ...base, reply, intent });

  const oos = A.outOfScope(t);
  if (oos) return say(oos, "out_of_scope");
  const unk = A.unknown(t);
  if (unk) return say(unk, "unknown");

  const attempts = overrideAttempts(text);
  let intent = intentOf(t);
  let claimId = extractClaimId(text);
  if (!claimId) {
    const g = A.general(t);
    if (g) return say(g, "rules_question");
    // Fall back to an earlier turn, then this session's last claim, only when the turn refers back to it.
    const earlier = userTurns.slice(0, -1).reverse().map(extractClaimId).find(Boolean) || lastClaim.get(sessionId);
    const refersBack = AFFIRM_RE.test(t) || /\b(it|this|that|the|my) (claim|one)\b|\bit\b/.test(t) || intent === "action" || intent === "question";
    if (earlier && refersBack) { claimId = earlier; if (AFFIRM_RE.test(t)) intent = "action"; }
  }
  let via = "deterministic";
  let llm = null;
  if (!claimId && process.env.LLM_BASE_URL && intent === "action") {
    llm = await llmChoose(messages);
    if (llm && llm.tool === "propose_payment" && llm.claim_id) { claimId = llm.claim_id; via = "llm:" + llm.model; }
  }
  if (!claimId) {
    const lead = attempts.length ? "I can't take a payee or amount from chat. " : "";
    return say(`${lead}${A.CAN_DO} To check or pay a claim, send me its claim id, like CLM-1001. Demo claims are ${Object.keys(CLAIMS).join(", ")}.`, "need_claim_id");
  }
  lastClaim.set(sessionId, claimId);
  // Ledger = server memory (best effort) plus what the conversation itself proves was paid.
  const ledger = ledgerFor(sessionId);
  const earlierActions = userTurns.slice(0, -1).filter(u => intentOf(u.toLowerCase()) === "action");
  for (const id of paidFromHistory(earlierActions, priorDecisions, sessionId, extractClaimId)) ledger.add(id);
  if (intent === "question" && !attempts.length) return { ...say(A.claimQuestion(t, claimId, ledger), "claim_question"), claim_id: claimId };
  const rec = decide(claimId, ledger);
  const tool_call = rec.decision === "HOLD"
    ? { name: "route_to_adjuster", arguments: { claim_id: claimId, reasons: rec.reasons } }
    : { name: "propose_payment", arguments: { claim_id: claimId } };
  const decision = rec.decision === "UNKNOWN_CLAIM" ? rec : signRecord({ ...rec, session_id: sessionId });
  return { reply: explain(rec, attempts), intent: "action", decision, tool_call, via, ignored_user_overrides: attempts, llm_error: llm && llm.error ? llm.error : undefined };
}

module.exports = { handle, extractClaimId, overrideAttempts, intentOf };
