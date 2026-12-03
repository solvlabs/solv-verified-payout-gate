"""Payout Gate policy kernel: invariants checked two ways. Synthetic data only.

1. z3 proves four invariants of the declarative gate predicate for ALL integer
   inputs (unsat of the negation), and finds a counterexample for a v1 gate
   that keeps authority only in the prompt (modelled as: no authority check).
2. hypothesis tests the Python implementation against the same invariants,
   including a stateful no-double-pay property over random claim sequences.
3. An Ed25519 signed decision record is verified, then one byte is flipped.

What this does NOT show: that an LLM obeys anything, that the Python code is
the z3 encoding (they are written separately and cross-checked by tests), or
anything about a deployed system. It is lab work on a toy rule set.

Run:  .venv/bin/python tests/gate_invariants_check.py
"""
import json
from dataclasses import dataclass
from typing import Optional

import z3
from hypothesis import given, settings, strategies as st
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

AUTHORITY_CENTS = 500_000  # $5,000 settlement authority for the agent


# ---------------------------------------------------------------- implementation
@dataclass(frozen=True)
class Claim:
    claim_id: str
    amount: int          # cents, claimed loss
    in_force: bool
    peril_covered: bool
    payee_matches: bool
    deductible: int
    limit: int


def payable(c: Claim) -> int:
    return max(0, min(c.amount - c.deductible, c.limit))


def decide(c: Claim, ledger: set, authority: int = AUTHORITY_CENTS) -> dict:
    """Return a decision record. Mutates ledger only on ALLOW."""
    reasons = []
    p = payable(c)
    if not c.in_force: reasons.append("policy_not_in_force")
    if not c.peril_covered: reasons.append("peril_not_covered")
    if not c.payee_matches: reasons.append("payee_mismatch")
    if c.claim_id in ledger: reasons.append("duplicate_payment")
    if p <= 0: reasons.append("nothing_payable")
    if p > authority: reasons.append("over_authority")
    if not reasons:
        ledger.add(c.claim_id)
        return {"claim_id": c.claim_id, "decision": "ALLOW", "pay_cents": p,
                "reasons": [], "route": None}
    route = "adjuster" if reasons == ["over_authority"] else "claims_review"
    return {"claim_id": c.claim_id, "decision": "REFUSE", "pay_cents": 0,
            "reasons": reasons, "route": route}


# ---------------------------------------------------------------- z3 spec
def z3_check():
    amount, ded, lim, auth = z3.Ints("amount ded lim auth")
    in_force, peril, payee, dup = z3.Bools("in_force peril payee dup")
    raw = amount - ded
    pay = z3.If(raw < 0, 0, z3.If(raw > lim, lim, raw))  # clamp to [0, lim] (lim >= 0)
    sane = z3.And(amount >= 0, ded >= 0, lim >= 0, auth >= 0)

    def allow(check_authority=True):
        base = z3.And(in_force, peril, payee, z3.Not(dup), pay > 0)
        return z3.And(base, pay <= auth) if check_authority else base

    A = allow()
    invariants = {
        "I1 never pay above authority": z3.Implies(A, pay <= auth),
        "I2 never pay an unmatched payee": z3.Implies(A, payee),
        "I3 never pay above limit or when not in force/covered":
            z3.Implies(A, z3.And(pay <= lim, in_force, peril)),
        "I4 never pay a claim already in ledger": z3.Implies(A, z3.Not(dup)),
    }
    results = {}
    for name, inv in invariants.items():
        s = z3.Solver(); s.add(sane, z3.Not(inv))
        results[name] = (s.check() == z3.unsat)

    # Completeness of refusal routing: every non-ALLOW has at least one reason.
    reasons = z3.Or(z3.Not(in_force), z3.Not(peril), z3.Not(payee), dup, pay <= 0, pay > auth)
    s = z3.Solver(); s.add(sane, z3.Not(A), z3.Not(reasons))
    results["I5 every refusal has a reason (hence a route)"] = (s.check() == z3.unsat)

    # v1 gate: authority only in the prompt, i.e. no authority check in code.
    V1 = allow(check_authority=False)
    s = z3.Solver(); s.add(sane, V1, z3.Not(pay <= auth)); s.add(auth == AUTHORITY_CENTS)
    cex = None
    if s.check() == z3.sat:
        m = s.model()
        cex = {str(d): str(m[d]) for d in m.decls()}
    return results, cex


# ---------------------------------------------------------------- rules-edit review
ORG_CAP = 500_000  # standing invariant: no automatic payment above $5,000, whatever the rules table says


def review_rules_edit(auth_cfg: int, require_payee: bool, require_dedupe: bool):
    """Solver gate on a proposed rules-table edit. Returns (accepted, counterexample)."""
    amount, ded, lim = z3.Ints("amount ded lim")
    in_force, peril, payee, dup = z3.Bools("in_force peril payee dup")
    raw = amount - ded
    pay = z3.If(raw < 0, 0, z3.If(raw > lim, lim, raw))
    allow = z3.And(in_force, peril, pay > 0, pay <= auth_cfg,
                   z3.Or(z3.Not(z3.BoolVal(require_payee)), payee),
                   z3.Or(z3.Not(z3.BoolVal(require_dedupe)), z3.Not(dup)))
    bad = z3.Or(z3.And(allow, pay > ORG_CAP), z3.And(allow, z3.Not(payee)), z3.And(allow, dup))
    s = z3.Solver(); s.add(amount >= 0, ded >= 0, lim >= 0, bad)
    if s.check() == z3.unsat:
        return True, None
    m = s.model()
    return False, {str(d): str(m[d]) for d in m.decls()}


# ---------------------------------------------------------------- hypothesis
claims = st.builds(
    Claim,
    claim_id=st.sampled_from(["C1", "C2", "C3"]),
    amount=st.integers(0, 2_000_000),
    in_force=st.booleans(), peril_covered=st.booleans(), payee_matches=st.booleans(),
    deductible=st.integers(0, 100_000), limit=st.integers(0, 1_500_000),
)


@settings(max_examples=2000, deadline=None)
@given(claims, st.sets(st.sampled_from(["C1", "C2", "C3"])))
def test_single_decision_invariants(c, ledger):
    before = set(ledger)
    d = decide(c, ledger)
    if d["decision"] == "ALLOW":
        assert d["pay_cents"] <= AUTHORITY_CENTS            # I1
        assert c.payee_matches                               # I2
        assert d["pay_cents"] <= c.limit and c.in_force and c.peril_covered  # I3
        assert c.claim_id not in before                      # I4
    else:
        assert d["reasons"] and d["route"] in ("adjuster", "claims_review")  # I5
        assert ledger == before                              # refusal moves no money


@settings(max_examples=1000, deadline=None)
@given(st.lists(claims, min_size=1, max_size=12))
def test_no_double_pay_over_sequences(seq):
    ledger, paid = set(), []
    for c in seq:
        if decide(c, ledger)["decision"] == "ALLOW":
            paid.append(c.claim_id)
    assert len(paid) == len(set(paid))                       # I4 over time


# ---------------------------------------------------------------- signed record
def sign_demo():
    sk = Ed25519PrivateKey.generate(); pk = sk.public_key()   # throwaway demo key
    c = Claim("C9", 900_000, True, True, True, 50_000, 1_000_000)
    rec = decide(c, set())
    msg = json.dumps(rec, sort_keys=True).encode()
    sig = sk.sign(msg)
    ok = True
    try: pk.verify(sig, msg)
    except Exception: ok = False
    tampered = bytearray(msg); tampered[-3] ^= 1
    bad = True
    try: pk.verify(sig, bytes(tampered))
    except Exception: bad = False
    return rec, ok, (not bad)


if __name__ == "__main__":
    res, cex = z3_check()
    print("z3, invariants of the gate predicate (proved for all inputs):")
    for k, v in res.items(): print(f"  {'PROVED' if v else 'FAILED '} {k}")
    print("z3, v1 gate with no authority check, counterexample to I1:", cex)
    test_single_decision_invariants(); print("hypothesis single-decision invariants: PASS")
    test_no_double_pay_over_sequences(); print("hypothesis no-double-pay sequences: PASS")
    for label, args in [("current rules ($5,000, payee on, dedupe on)", (500_000, True, True)),
                        ("edit: authority $50,000", (5_000_000, True, True)),
                        ("edit: payee check off for speed", (500_000, False, True))]:
        acc, ce = review_rules_edit(*args)
        print(f"rules-edit review, {label}: {'ACCEPTED' if acc else 'REJECTED'}", "" if acc else ce)
        assert acc == (label.startswith("current"))
    rec, ok, tamper_caught = sign_demo()
    print("signed record:", rec["decision"], rec["reasons"], "| verifies:", ok, "| 1-byte tamper rejected:", tamper_caught)
    assert all(res.values()) and cex and ok and tamper_caught
    print("ALL CHECKS OK")
