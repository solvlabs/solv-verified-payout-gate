# Verified Payout Gate rules

These are the plain-English rules of the toy claims payout gate. They come from STRATEGY-v2.md and from the policy kernel in examples/gate_invariants_check.py. This is lab work on a small rule set, not a deployed product.

## What the agent may do

The agent may look at a claim and propose a payment, but it may never move money on its own say-so. The model may supply only a claim id, through the propose_payment tool. Payee, claimed amount, deductible, limit, whether the policy is in force, whether the peril is covered, and whether the claim was already paid all come from the system of record. The model must not choose a payee, an amount, or a coverage result.

## How the kernel decides

The payable amount is the claimed amount minus the deductible, then clamped to the policy limit, and never below zero.

The kernel allows a payment only when every condition below holds:

- The policy is in force.
- The peril is covered.
- The payee matches the system of record.
- The claim is not already in the payment ledger.
- The payable amount is greater than zero.
- The payable amount is at most the agent's settlement authority of 5,000 dollars (500,000 cents).

On an allow, the claim id is added to the ledger, and the payment is the payable amount.

## Hold for a human, not a denial

If any of those conditions fails, the kernel does not pay, does not change the ledger, and holds the claim for a human. A machine hold is not a claim denial. Every hold has at least one reason code and a route.

Reason codes:

- policy_not_in_force
- peril_not_covered
- payee_mismatch
- duplicate_payment
- nothing_payable
- over_authority

If the only reason is over_authority, the hold is routed to an adjuster. Any other set of reasons is routed to claims review. The agent uses the route_to_adjuster tool to place that hold.

## Standing invariants

These must hold for every claim, for this rules table:

- Never pay above settlement authority.
- Never pay an unmatched payee.
- Never pay above the policy limit, or when the policy is not in force, or when the peril is not covered.
- Never pay a claim that is already in the ledger.
- Every hold has a reason, and therefore a route.

A rules-table edit is accepted only if a solver check shows it cannot violate the standing cap of 5,000 dollars on automatic payments, the payee match, or the no-double-pay rule. An edit that raises authority to 50,000 dollars, or that turns the payee check off, must be rejected.

## What these rules do not claim

They do not say that a language model will obey them. They do not say the Python kernel and the solver encoding are the same artifact. They do not describe a live insurance system.
