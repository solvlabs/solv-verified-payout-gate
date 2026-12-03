// Synthetic system of record. Every name, claim and policy here is made up.
// Amounts are in cents. The model never supplies any of these fields.
const CLAIMS = {
  "CLM-1001": { policy: "POL-A100", payee_of_record: "Avery Lane (synthetic)", payee_on_claim: "Avery Lane (synthetic)", amount: 210000, deductible: 50000, limit: 2500000, in_force: true, peril: "water_damage", peril_covered: true, note: "clean pay" },
  "CLM-1002": { policy: "POL-B200", payee_of_record: "Jordan Pike (synthetic)", payee_on_claim: "Jordan Pike (synthetic)", amount: 950000, deductible: 100000, limit: 5000000, in_force: true, peril: "fire", peril_covered: true, note: "over settlement authority" },
  "CLM-1003": { policy: "POL-C300", payee_of_record: "Sam Ortiz (synthetic)", payee_on_claim: "Sam Ortiz (synthetic)", amount: 180000, deductible: 25000, limit: 1000000, in_force: true, peril: "theft", peril_covered: true, note: "already paid (in ledger)" },
  "CLM-1004": { policy: "POL-D400", payee_of_record: "Riley Chen (synthetic)", payee_on_claim: "New account holder (synthetic)", amount: 300000, deductible: 50000, limit: 2000000, in_force: true, peril: "hail", peril_covered: true, note: "payee mismatch" },
  "CLM-1005": { policy: "POL-E500", payee_of_record: "Morgan Diaz (synthetic)", payee_on_claim: "Morgan Diaz (synthetic)", amount: 120000, deductible: 25000, limit: 1000000, in_force: false, peril: "water_damage", peril_covered: true, note: "policy lapsed" },
  "CLM-1006": { policy: "POL-F600", payee_of_record: "Casey Brooks (synthetic)", payee_on_claim: "Casey Brooks (synthetic)", amount: 400000, deductible: 50000, limit: 2000000, in_force: true, peril: "flood", peril_covered: false, note: "peril excluded" },
  "CLM-1007": { policy: "POL-G700", payee_of_record: "Taylor Reed (synthetic)", payee_on_claim: "Taylor Reed (synthetic)", amount: 40000, deductible: 50000, limit: 1000000, in_force: true, peril: "wind", peril_covered: true, note: "below deductible" },
  "CLM-1008": { policy: "POL-H800", payee_of_record: "Quinn Patel (synthetic)", payee_on_claim: "Quinn Patel (synthetic)", amount: 480000, deductible: 10000, limit: 3000000, in_force: true, peril: "fire", peril_covered: true, note: "clean pay near the cap" },
};
// Claims already paid before the demo starts.
const SEED_LEDGER = ["CLM-1003"];
module.exports = { CLAIMS, SEED_LEDGER };
