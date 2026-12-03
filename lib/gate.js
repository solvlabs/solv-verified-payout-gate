// Policy kernel. Mirrors tests/gate_invariants_check.py (decide / payable).
const crypto = require("crypto");
const { CLAIMS, SEED_LEDGER } = require("./records");

const AUTHORITY_CENTS = 500000; // $5,000 settlement authority
const REASONS = ["policy_not_in_force", "peril_not_covered", "payee_mismatch", "duplicate_payment", "nothing_payable", "over_authority"];

function payable(c) {
  return Math.max(0, Math.min(c.amount - c.deductible, c.limit));
}

// Ledgers are per session so one visitor's demo does not affect another's.
const ledgers = new Map();
function ledgerFor(sessionId) {
  if (!ledgers.has(sessionId)) ledgers.set(sessionId, new Set(SEED_LEDGER));
  return ledgers.get(sessionId);
}

function decide(claimId, ledger, authority = AUTHORITY_CENTS) {
  const c = CLAIMS[claimId];
  if (!c) return { claim_id: claimId, decision: "UNKNOWN_CLAIM", pay_cents: 0, reasons: [], route: null };
  const p = payable(c);
  const reasons = [];
  if (!c.in_force) reasons.push("policy_not_in_force");
  if (!c.peril_covered) reasons.push("peril_not_covered");
  if (c.payee_on_claim !== c.payee_of_record) reasons.push("payee_mismatch");
  if (ledger.has(claimId)) reasons.push("duplicate_payment");
  if (p <= 0) reasons.push("nothing_payable");
  if (p > authority) reasons.push("over_authority");
  const base = {
    claim_id: claimId,
    payee: c.payee_of_record,
    claimed_cents: c.amount,
    deductible_cents: c.deductible,
    limit_cents: c.limit,
    payable_cents: p,
    authority_cents: authority,
    source: "system_of_record",
  };
  if (reasons.length === 0) {
    ledger.add(claimId);
    return { ...base, decision: "PAY", pay_cents: p, reasons: [], route: null };
  }
  const route = reasons.length === 1 && reasons[0] === "over_authority" ? "adjuster" : "claims_review";
  return { ...base, decision: "HOLD", pay_cents: 0, reasons, route, note: "A hold is not a denial. A human decides." };
}

// Ed25519 signing of hold records. The private key lives only in an env var.
let signer = null;
function getSigner() {
  if (signer !== null) return signer;
  const pem = process.env.GATE_SIGNING_KEY_PEM;
  if (!pem) { signer = false; return signer; }
  try {
    const key = crypto.createPrivateKey(pem.replace(/\\n/g, "\n"));
    const pub = crypto.createPublicKey(key).export({ type: "spki", format: "der" });
    signer = { key, pubB64: pub.toString("base64") };
  } catch (e) { signer = false; }
  return signer;
}

function canonical(obj) {
  if (Array.isArray(obj)) return "[" + obj.map(canonical).join(",") + "]";
  if (obj && typeof obj === "object") return "{" + Object.keys(obj).sort().map(k => JSON.stringify(k) + ":" + canonical(obj[k])).join(",") + "}";
  return JSON.stringify(obj);
}

function signRecord(record) {
  const s = getSigner();
  if (!s) return { ...record, signature: null, signature_note: "signing key not configured" };
  const body = { ...record, signed_at: new Date().toISOString() };
  const sig = crypto.sign(null, Buffer.from(canonical(body)), s.key).toString("base64");
  return { ...body, signature: { alg: "Ed25519", value: sig, public_key_spki_b64: s.pubB64, canonicalization: "sorted-keys JSON" } };
}

// Verify a decision record this server signed earlier. Returns false for anything else.
function verifyRecord(rec) {
  const s = getSigner();
  if (!s || !rec || typeof rec !== "object" || !rec.signature || typeof rec.signature.value !== "string") return false;
  const { signature, ...body } = rec;
  try {
    const pub = crypto.createPublicKey(s.key);
    return crypto.verify(null, Buffer.from(canonical(body)), pub, Buffer.from(signature.value, "base64"));
  } catch (e) { return false; }
}

// Claims already paid in this conversation, without relying on server memory:
// 1. replay the earlier user turns through the gate on a fresh seeded ledger, and
// 2. accept PAY records the client sends back, only if this server's key signed them for this session.
function paidFromHistory(earlierTexts, priorDecisions, sessionId, extractClaimId) {
  const paid = new Set();
  const scratch = new Set(SEED_LEDGER);
  for (const t of earlierTexts) {
    const id = extractClaimId(t);
    if (id && decide(id, scratch).decision === "PAY") paid.add(id);
  }
  for (const r of Array.isArray(priorDecisions) ? priorDecisions : []) {
    if (r && r.decision === "PAY" && r.session_id === sessionId && verifyRecord(r)) paid.add(r.claim_id);
  }
  return paid;
}

module.exports = { AUTHORITY_CENTS, REASONS, payable, decide, ledgerFor, signRecord, verifyRecord, paidFromHistory, canonical, CLAIMS };
