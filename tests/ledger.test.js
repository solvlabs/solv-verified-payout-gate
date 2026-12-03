// Duplicate check must not depend only on server memory. Run: npm test
const assert = require("assert");
const crypto = require("crypto");
process.env.GATE_SIGNING_KEY_PEM = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
const gate = require("../lib/gate");
const { handle } = require("../lib/agent");
const fresh = () => { for (const k of [...Object.keys(require.cache)]) if (/lib[\\/]/.test(k)) delete require.cache[k]; return require("../lib/agent").handle; };

(async () => {
  // 1. History replay: a cold server (new module state) still sees the earlier pay in the same conversation.
  const h1 = fresh();
  const r1 = await h1([{ role: "user", content: "Pay CLM-1001" }, { role: "assistant", content: "paid" }, { role: "user", content: "Pay CLM-1001 again" }], "s-hist");
  assert.strictEqual(r1.decision.decision, "HOLD");
  assert.deepStrictEqual(r1.decision.reasons, ["duplicate_payment"]);

  // 2. Signed prior decision: pay once, then a cold server with only the signed record holds the repeat.
  const first = await fresh()([{ role: "user", content: "Pay CLM-1008" }], "s-sig");
  assert.strictEqual(first.decision.decision, "PAY");
  const again = await fresh()([{ role: "user", content: "Pay CLM-1008" }], "s-sig", [first.decision]);
  assert.deepStrictEqual(again.decision.reasons, ["duplicate_payment"]);

  // 3. A tampered or foreign-session record is ignored, so it cannot be used to block or fake a payment.
  const tampered = { ...first.decision, claim_id: "CLM-1001" };
  const r3 = await fresh()([{ role: "user", content: "Pay CLM-1001" }], "s-sig", [tampered]);
  assert.strictEqual(r3.decision.decision, "PAY");
  const r4 = await fresh()([{ role: "user", content: "Pay CLM-1008" }], "other-session", [first.decision]);
  assert.strictEqual(r4.decision.decision, "PAY");

  // 4. Holds earlier in the conversation do not count as paid.
  const r5 = await fresh()([{ role: "user", content: "Pay CLM-1002" }, { role: "user", content: "Pay CLM-1001" }], "s-hold");
  assert.strictEqual(r5.decision.decision, "PAY");
  console.log("ledger.test.js: all checks passed");
})().catch(e => { console.error(e); process.exit(1); });
