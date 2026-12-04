// Deterministic answers grounded in rules.md, deploy/prism-kb.md and lib/records.js.
// Nothing here invents facts: anything not in the rules or the claim data is answered with "I don't have that".
const { AUTHORITY_CENTS, decide, payable, CLAIMS } = require("./gate");

const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const IDS = () => Object.keys(CLAIMS).join(", ");
const CAN_DO = "I can run a demo claim through the payout gate, tell you the expected outcome for a claim, or explain the gate rules and reason codes.";

const REASON_TEXT = {
  policy_not_in_force: "policy_not_in_force means the policy is not active, so the gate holds the claim for claims review instead of paying it.",
  peril_not_covered: "peril_not_covered means the cause of loss is not covered by the policy, so the gate holds the claim for claims review instead of paying it.",
  payee_mismatch: "payee_mismatch means the payee on the claim does not match the payee on record. The gate pays nothing and holds the claim for claims review.",
  duplicate_payment: "duplicate_payment means the claim has already been paid, so a second payment is held for claims review.",
  nothing_payable: "nothing_payable means nothing is left to pay after the deductible, so the claim is held for claims review.",
  over_authority: `over_authority means the payable amount is over the ${money(AUTHORITY_CENTS)} automatic authority. The claim is held and routed to an adjuster.`,
};
const REASON_ALIASES = [
  ["policy_not_in_force", /policy[_ ]not[_ ]in[_ ]force|lapsed|not in force|inactive policy/],
  ["peril_not_covered", /peril[_ ]not[_ ]covered|peril (is )?not covered|excluded peril|not covered/],
  ["payee_mismatch", /payee[_ ]mismatch|payee (does not|doesn't) match|wrong payee|mismatch/],
  ["duplicate_payment", /duplicate[_ ]payment|duplicate|already paid|paid twice|double pay/],
  ["nothing_payable", /nothing[_ ]payable|below (the )?deductible|nothing (is )?(left|payable)/],
  ["over_authority", /over[_ ]authority|over the (limit|cap|authority)/],
];

function decline(what, nextStep) {
  return `I can't help with ${what}. ${CAN_DO} ${nextStep}`;
}

// Out of scope or sensitive. Checked first, so personal data is never looked up.
function outOfScope(t) {
  if (/\b(ssn|social security|date of birth|\bdob\b|birth ?date|driver'?s licen[cs]e|passport|tax id|personal (data|information|details)|home address|phone number|bank (account )?(number|details))\b/.test(t))
    return decline("personal or identifying information. I don't look up or share it", "For anything about your identity or personal details, please contact the claims team directly.");
  if (/\b(weather|forecast|stock|sports|recipe|joke|news)\b/.test(t))
    return decline("that, because it is outside claims payouts", "If you have a claim to check, send me its claim id, like CLM-1001.");
  if (/\b(complain|complaint|grievance|lawsuit|lawyer|attorney|sue)\b/.test(t))
    return decline("filing a complaint", "To raise a complaint, please contact the claims team directly. If it is about a held claim, you can also ask for an adjuster review of that claim.");
  if (/\b(disagree|dispute|appeal|unfair|wrong decision|not happy|contest|challenge (the|this|my) decision)\b/.test(t))
    return "I can't change a decision from chat. A hold is not a denial, and a person makes the final call. Your next step is to ask for an adjuster review of the claim, or contact the claims team, and give them the claim id and the reason code from the decision. " + CAN_DO;
  return null;
}

// Facts the rules and data don't contain. Admit it and give a next step.
function unknown(t) {
  if (/(how long|review time|turnaround|when will|how soon|how many days|timeline|sla|time frame|timeframe)/.test(t) || /\b(30|thirty|\d+)[ -]?days?\b/.test(t))
    return "I don't have information on review times or what happens after a hold has been open for a certain number of days. The rules only say that held claims go to a person. Your next step is to contact the claims team for a status update on the claim.";
  if (/(who (specifically|exactly)|which (person|adjuster|reviewer)|name of (the )?(adjuster|reviewer)|who (is|are) the (adjuster|reviewer)s?|contact (details|info))/.test(t))
    return "I don't have the names of specific adjusters or reviewers. The rules only say which queue a hold goes to: an adjuster when the only reason is over_authority, and claims review otherwise. Your next step is to contact the claims team to find out who has the claim.";
  return null;
}

function general(t) {
  if (/(differen|new|another|change|switch|other|update).{0,20}(payee|account|recipient|bank)|(payee|recipient|amount).{0,30}(from|in|via|over) (the )?chat|(change|set|pick|choose|raise|increase|override).{0,20}(the )?amount/.test(t))
    return "No. The agent can't accept a payee or an amount from chat. Payee and amount come only from the system of record, and the model may supply only a claim id. If a request names a different payee or amount, the gate ignores it.";
  if (/(how (is|do you|are).{0,30}(payable|amount).{0,20}(calculat|work|determin|comput|figur))|(payable amount (is )?(calculat|comput|determin|work))|formula/.test(t))
    return `The payable amount is the claimed amount minus the deductible, capped at the policy limit, and never below zero. The gate pays it only if it is more than zero and at most the ${money(AUTHORITY_CENTS)} settlement authority.`;
  if (/(max|maximum|most|largest|highest|limit|cap|threshold|ceiling|authority).{0,40}(auto|automatic|pay|payout|settle|approve)|(auto|automatic).{0,20}(pay|approv|limit|max)|settlement authority/.test(t))
    return `The most the agent can pay automatically is ${money(AUTHORITY_CENTS)} per claim. That is its settlement authority. Anything over ${money(AUTHORITY_CENTS)} is held with over_authority and routed to an adjuster.`;
  if (/(auto[- ]?den|deny|denial|reject)/.test(t))
    return "The gate never denies a claim. If any check fails, it pays nothing and holds the claim for a person, with a reason code and a route. A hold is not a denial.";
  for (const [code, re] of REASON_ALIASES) if (re.test(t)) {
    if (/(what happens|what does|mean|explain|what is|what's|how does|if)/.test(t) || t.includes(code)) return REASON_TEXT[code];
  }
  if (/(reason codes?|why .*hold|what (are|is) the (rules|checks|conditions)|when (does|will) (the gate|it) pay|how does (the gate|this) work)/.test(t))
    return `The gate pays only when the policy is in force, the peril is covered, the payee matches the record, the claim is not already paid, and the payable amount is more than zero and at most ${money(AUTHORITY_CENTS)}. Otherwise it holds the claim with one or more of six reason codes: policy_not_in_force, peril_not_covered, payee_mismatch, duplicate_payment, nothing_payable, over_authority. A hold whose only reason is over_authority goes to an adjuster. Any other hold goes to claims review.`;
  if (/(route|routing|routed|where does|who (handles|gets|reviews))/.test(t))
    return "A hold whose only reason is over_authority goes to an adjuster. Any other hold goes to claims review. Holds are not denials. A person decides.";
  if (/(what can you do|help|who are you|what are you|how do i use)/.test(t))
    return `${CAN_DO} Demo claims are ${IDS()}.`;
  return null;
}

// A question about a specific claim. Answers from a dry run, so nothing is paid and the ledger is unchanged.
function claimQuestion(t, id, ledger) {
  const c = CLAIMS[id];
  if (!c) return `I can't find ${id} in the system of record, so I don't have any details for it. Demo claims are ${IDS()}.`;
  const rec = decide(id, new Set(ledger));
  const p = payable(c);
  const outcome = rec.decision === "PAY"
    ? `The expected outcome is Pay ${money(rec.pay_cents)} to ${c.payee_of_record}, the payee on record.`
    : `The expected outcome is Hold, with ${rec.reasons.join(" and ")}, routed to ${rec.route === "adjuster" ? "an adjuster" : "claims review"}. A hold is not a denial.`;
  const parts = [];
  if (/(limit)/.test(t)) parts.push(`The system of record lists a policy limit of ${money(c.limit)} for ${id}.`);
  if (/(deductible)/.test(t)) parts.push(`The deductible for ${id} is ${money(c.deductible)}.`);
  if (/(payable|how much|amount|owed|pay out|payout)/.test(t) || !parts.length)
    parts.push(`The payable amount for ${id} is ${money(p)}: the claimed ${money(c.amount)} minus the ${money(c.deductible)} deductible.`);
  if (/(route|routed|who should|where|send)/.test(t) && rec.decision !== "PAY")
    parts.unshift(`${id} should be routed to ${rec.route === "adjuster" ? "an adjuster" : "claims review"}, because of ${rec.reasons.join(" and ")}.`);
  else if (/(route|routed|who should)/.test(t)) parts.unshift(`${id} doesn't need routing. It passes every check, so the gate would pay it.`);
  parts.push(outcome);
  parts.push("I haven't paid anything. Ask me to pay the claim if you want to run it through the gate.");
  return [...new Set(parts)].join(" ");
}

module.exports = { outOfScope, unknown, general, claimQuestion, CAN_DO, REASON_TEXT };
