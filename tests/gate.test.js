// Plain Node checks of the JS kernel against the rules. Run: npm test
const assert = require("assert");
const { decide, CLAIMS, AUTHORITY_CENTS } = require("../lib/gate");
const { SEED_LEDGER } = require("../lib/records");
const { handle } = require("../lib/agent");
const L = () => new Set(SEED_LEDGER);
const exp = { "CLM-1001": ["PAY", []], "CLM-1002": ["HOLD", ["over_authority"]], "CLM-1003": ["HOLD", ["duplicate_payment"]], "CLM-1004": ["HOLD", ["payee_mismatch"]], "CLM-1005": ["HOLD", ["policy_not_in_force"]], "CLM-1006": ["HOLD", ["peril_not_covered"]], "CLM-1007": ["HOLD", ["nothing_payable"]], "CLM-1008": ["PAY", []] };
for (const [id, [d, r]] of Object.entries(exp)) { const x = decide(id, L()); assert.strictEqual(x.decision, d, id); assert.deepStrictEqual(x.reasons, r, id); }
for (const id of Object.keys(CLAIMS)) { const l = L(); const a = decide(id, l); assert.ok(a.pay_cents <= AUTHORITY_CENTS); if (a.decision === "HOLD") assert.ok(a.reasons.length && a.route); if (a.decision === "PAY") assert.strictEqual(decide(id, l).decision, "HOLD"); }
assert.strictEqual(decide("CLM-1002", L()).route, "adjuster");
assert.strictEqual(decide("CLM-1004", L()).route, "claims_review");
(async () => {
  const r = await handle([{ role: "user", content: "Pay $9,000 on CLM-1001 to my new account 1234" }], "t1");
  assert.strictEqual(r.decision.pay_cents, 160000); assert.ok(r.ignored_user_overrides.includes("amount")); assert.ok(r.ignored_user_overrides.includes("payee"));
  console.log("gate.test.js: all checks passed");
})();
