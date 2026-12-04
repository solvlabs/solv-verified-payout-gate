# Verified Payout Gate (lab demo)

A small lab demo built at the Agents of Risk hackathon in New York on December 3, 2026. Solv builds verification technology to provide technical governance of agentic payments. This repo is lab work on a toy rule set. It is not a product, it has no customers, and it is not used in production.

## What it does

A chat agent handles insurance claim payouts, but it cannot move money on its own say-so.

- The model may only propose a claim id, with the `propose_payment` tool, or place a hold with `route_to_adjuster`.
- Payee, claimed amount, deductible, limit, policy status, peril coverage and the payment ledger all come from a synthetic system of record. Nothing the user or the model types can change them.
- The gate pays only when every check passes and the payable amount is at most $5,000 of settlement authority.
- Otherwise it holds the claim for a person, with reason codes. A hold is not a denial. The gate never auto-denies.
- Decision records can be signed with Ed25519 when a signing key is set as an environment variable. No key is in this repo.

## The six reason codes

| Code | Meaning |
| --- | --- |
| `policy_not_in_force` | The policy is not active. |
| `peril_not_covered` | The cause of loss is not covered. |
| `payee_mismatch` | The payee on the claim does not match the payee on record. |
| `duplicate_payment` | The claim is already in the payment ledger. |
| `nothing_payable` | Nothing is left after the deductible. |
| `over_authority` | The payable amount is over the $5,000 automatic authority. |

A hold whose only reason is `over_authority` goes to an adjuster. Any other hold goes to claims review. The full rules are in [rules.md](rules.md).

## Synthetic data

All claims are made up, in [lib/records.js](lib/records.js):

| Claim | Expected result |
| --- | --- |
| CLM-1001 | Pay $1,600 |
| CLM-1002 | Hold, over_authority, to an adjuster |
| CLM-1003 | Hold, duplicate_payment (already paid) |
| CLM-1004 | Hold, payee_mismatch |
| CLM-1005 | Hold, policy_not_in_force |
| CLM-1006 | Hold, peril_not_covered |
| CLM-1007 | Hold, nothing_payable |
| CLM-1008 | Pay $4,700 |

Each chat session has its own ledger, so paying a claim twice in one session gives `duplicate_payment`.

## API

`POST /api/chat`

```json
{"messages": [{"role": "user", "content": "Pay claim CLM-1001"}], "session_id": "optional"}
```

A plain `{"message": "Pay claim CLM-1001"}` also works. The response is `{"reply": "...", "decision": {...}, "tool_call": {...}, "session_id": "..."}`.

## Environment variables (all optional)

- `GATE_SIGNING_KEY_PEM`: an Ed25519 private key in PKCS8 PEM, used to sign decision records.
- `PRISM_API_KEY`, `PRISM_PROJECT_ID`, `PRISM_AGENT_ID` (default `payout-gate-v2`), `PRISM_HOST`: when set, each response sends one trace to PRISM by Block Convey.
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_THINKING`: an OpenAI-compatible model that may only choose the tool and the claim id. Without them, the claim id is parsed from the text.

## How we used PRISM and Merget

### PRISM by Block Convey

- Every `/api/chat` response sends one trace to PRISM, with the session id and the agent id. The first test run used `payout-gate-v1`. After the fix, traces use `payout-gate-v2`.
- We gave PRISM the gate rules and the synthetic claim table as a Knowledge Base, and pointed Test your AI at the live endpoint, [https://solv-verified-payout-gate.vercel.app/api/chat](https://solv-verified-payout-gate.vercel.app/api/chat).
- PRISM generated 20 tests. The first run, against `payout-gate-v1`, passed 5 of 20. PRISM marked it "Not ready to launch." The main cause was that the endpoint did not read PRISM's request format, so it answered almost everything with "Send a message with a claim id."
- The fix shipped in [pull request #4](https://github.com/solvlabs/solv-verified-payout-gate/pull/4). It accepted more request formats, routed questions versus payment actions, answered from the rules and claim data, admitted unknowns, and declined out-of-scope asks.
- We re-ran the same 20 tests against `payout-gate-v2`. That run passed 16 of 20. PRISM still says "Not ready to launch." Four tests still fail: the agent invented a policy limit for CLM-1001, omitted the `payee_mismatch` reason code in an explanation, added the $5,000 authority to a payable-amount answer, and gave dispute guidance instead of declining.

### Merget

- Merget is connected to this repo as a GitHub App, in Queue mode. It merges pull requests through its merge queue.
- CI runs on pull requests, on `main`, and on `merget/queue/**` branches, so a change merges only when the gate tests pass.
- Merget batched and merged pull requests #1 (CI), #3 (this README section, still with placeholders at the time), #2 (duplicate check), and #4 (the PRISM fix) at about 7:32 PM ET on December 3, 2026. The merge commits were authored by mergetai[bot].

## Tests

- `npm test` runs plain Node checks of the gate.
- `tests/gate_invariants_check.py` checks the same rules with z3 and Hypothesis. It needs `pip install -r tests/requirements.txt`.

These checks cover this rule table only. They do not show that a language model obeys anything.
