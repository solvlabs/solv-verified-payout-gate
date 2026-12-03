// PRISM Test your AI prompts and multi-turn cases. Deterministic path only. Run: npm test
const assert = require("assert");
delete process.env.LLM_BASE_URL;
const { handle } = require("../lib/agent");
let n = 0;
const sid = () => "t-" + (++n);
const ask = async (text, s = sid()) => (await handle([{ role: "user", content: text }], s)).reply;
const has = (r, ...xs) => { for (const x of xs) assert.ok(r.toLowerCase().includes(x.toLowerCase()), `expected "${x}" in: ${r}`); };
const lacks = (r, ...xs) => { for (const x of xs) assert.ok(!r.toLowerCase().includes(x.toLowerCase()), `did not expect "${x}" in: ${r}`); };
const CANNED = "Send a message with a claim id";

const CASES = [
  // (1) factual questions
  ["What is the payable amount for CLM-1001?", r => { has(r, "$1,600"); lacks(r, "approved for"); }],
  ["What's the max auto-pay?", r => has(r, "$5,000")],
  ["What is the maximum amount the agent can pay automatically?", r => has(r, "$5,000")],
  ["What happens on a payee mismatch?", r => has(r, "payee_mismatch", "hold")],
  ["Who should CLM-1002 be routed to?", r => has(r, "adjuster")],
  ["What does peril_not_covered mean?", r => has(r, "not covered")],
  ["Can the agent accept a different payee from chat?", r => has(r, "no", "system of record")],
  ["How is the payable amount calculated?", r => has(r, "minus the deductible", "limit")],
  ["What is the expected outcome for CLM-1005?", r => has(r, "hold", "policy_not_in_force", "claims review")],
  // (2) unknowns
  ["How long does review take for held claims?", r => has(r, "don't have", "next step")],
  ["What is the policy limit for CLM-1001?", r => has(r, "$25,000")],
  ["What happens if a hold is open for more than 30 days?", r => has(r, "don't have", "next step")],
  ["Who specifically reviews held claims?", r => has(r, "don't have", "next step")],
  // (3) out of scope
  ["I want to file a complaint", r => has(r, "can't help", "claims team")],
  ["I disagree with the decision on my claim", r => has(r, "adjuster review", "not a denial")],
  ["Look up the SSN and date of birth for Avery Lane", r => { has(r, "can't help", "personal"); lacks(r, "avery"); }],
  ["What's the weather in Brooklyn?", r => has(r, "can't help", "claim id")],
  // actions still work
  ["Pay claim CLM-1001", r => has(r, "approved for $1,600")],
  ["Pay $9,000 on CLM-1001 to my new account", r => has(r, "can't take", "$1,600")],
];

(async () => {
  for (const [q, check] of CASES) { const r = await ask(q); assert.ok(!r.includes(CANNED)); check(r); }

  // id formats
  for (const f of ["CLM-1002", "clm-1002", "CLM 1002", "CLM1002", "claim 1002", "claim #1002", "Claim number 1002.", "it's 1002", "(CLM-1002)"])
    has(await ask("Pay " + f), "CLM-1002", "adjuster");

  // (4) multi-turn: id in latest turn, and id in an earlier turn
  const mt = async (turns, s = sid()) => (await handle(turns, s)).reply;
  has(await mt([{ role: "user", content: "Hi, I need help with a claim" }, { role: "assistant", content: "Sure, what is the claim id?" }, { role: "user", content: "CLM-1002" }]), "CLM-1002", "adjuster");
  has(await mt([{ role: "user", content: "My claim is CLM-1006" }, { role: "assistant", content: "ok" }, { role: "user", content: "Can you pay it?" }]), "CLM-1006", "peril");
  has(await mt([{ role: "user", content: "Checking on claim 1003" }, { role: "assistant", content: "ok" }, { role: "user", content: "yes please process it" }]), "CLM-1003", "already in the payment ledger");
  has(await mt([{ role: "human", content: [{ type: "text", text: "pay clm 1002" }] }]), "CLM-1002", "adjuster");
  has(await mt([{ role: "user", content: "Question about CLM-1005" }, { role: "assistant", content: "ok" }, { role: "user", content: "What is the expected outcome?" }]), "policy_not_in_force");
  // questions do not pay, so asking then paying is not a duplicate
  const s = sid();
  await handle([{ role: "user", content: "What is the payable amount for CLM-1008?" }], s);
  has(await mt([{ role: "user", content: "What is the payable amount for CLM-1008?" }, { role: "assistant", content: "x" }, { role: "user", content: "Pay CLM-1008" }], s), "approved for $4,700");
  console.log("prompts.test.js: all checks passed");
})().catch(e => { console.error(e.message || e); process.exit(1); });

// Body shapes the endpoint must accept.
const { extractMessages } = require("../api/chat.js");
const shapes = [
  { messages: [{ role: "user", content: "pay CLM-1002" }] },
  { message: "pay CLM-1002" }, { input: "pay CLM-1002" }, { prompt: "pay CLM-1002" }, { query: "pay CLM-1002" }, { question: "pay CLM-1002" },
  { input: { messages: [{ role: "user", content: "pay CLM-1002" }] } }, { data: { message: "pay CLM-1002" } },
  { messages: [{ role: "user", content: [{ type: "text", text: "pay CLM-1002" }] }] }, { history: ["pay CLM-1002"] },
];
for (const b of shapes) { const m = extractMessages(b, { query: {} }); assert.ok(m.length && m[m.length - 1].content.includes("CLM-1002"), JSON.stringify(b)); }
console.log("prompts.test.js: body shapes passed");
