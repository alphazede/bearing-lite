# Planning review policy

This machine-readable block is the single declarative authority for
planning-review constraints. `hooks/planning-review.cjs` exports its runtime
mirror; focused tests require an exact match. Changing these bounds needs
an explicit owner amendment. This policy records no route, provider, model,
harness, account, or agent identity.

```json
{
  "reviewer_slots_min": 1,
  "reviewer_slots_max": 1,
  "independence_required": true,
  "isolated_findings_until_aggregation": true,
  "candidate_fields": ["candidate_ref", "candidate_revision", "candidate_digest"],
  "shared_candidate_required": true,
  "review_rounds": 1,
  "aggregated_repairs_max": 1,
  "post_repair_gate": "deterministic_PASS",
  "automatic_rereview": "prohibited",
  "slot_exhaustion_outcome": "FAIL_ROUND",
  "terminal_outcomes": ["HALT", "OWNER_AMENDMENT_REQUIRED"],
  "planning_unit_id": "planning",
  "planning_sessions_required": [],
  "planning_sessions_optional": ["mbse", "integration_test"],
  "planning_session_ready_verdicts": ["READY", "CANDIDATE_READY"],
  "planning_review": "owner_requested_only",
  "requires_regate_rounds_max": 1
}
```

Planning is one wave with unit id `planning` and the same 1/1 budget as an
implementation wave. No specialist session is unconditionally required: the
wave declares in `required_sessions` exactly the profile-enabled specialist
sessions this task needs (possibly none). Final Planning and Design is the
Planning Orchestrator's own procedure, never a session. Every declared session
must return `READY` or `CANDIDATE_READY` (own artifacts complete with externally
owned open items listed in `external_open_items`, which spends no closing
return) for the planning candidate before review or the final freeze; a pending
or incomplete return, including an unrepaired MBSE self-check or any open or
unowned-closed external item, stays a typed gap. Required artifacts are still
checked by the freeze.

Planning review runs only when the owner requested it at this boundary
(`planning_review: owner_requested_only`). The wave records `review_requested`:
`true` requires the one digest-bound review receipt below; `false` records
`reviews: 0`, `repairs: 0`, no receipt, and deterministic closure. An omitted
field is treated as requested, so the receipt stays required unless the owner's
choice not to review is recorded. Never forge a receipt or add a reviewer.
`requires_regate_rounds_max` bounds the named correction loop to that one
aggregated repair; a further `requires_regate` finding returns
`NEEDS_OWNER_DECISION`. Details: `planning-assembly.md`.

When the owner requests comprehension, adversarial-specification or
semantic-readiness checks, they run inside this existing review. They add no
stop, role, review cycle or reviewer fan-out.

When review is requested, the Planning Orchestrator writes the separate
Lifecycle binding in the approved profile snapshot. It lists unique abstract `slot_id` values, each slot's owner-selected
`primary_route_ref`, and ordered `fallback_route_refs`. Each receipt records a
distinct selected route from its slot. All receipts bind to the same non-empty
candidate ref, revision, and digest. Exhausting any slot
returns `FAIL_ROUND`. Candidate or independence mismatch, a second repair in a
round, a round the owner did not authorize, or a missing deterministic PASS
after repair returns `HALT`. Automatic confirmation or rereview returns
`OWNER_AMENDMENT_REQUIRED`.

This gate reviews planning artifacts before dispatch. It never invokes a
reviewer. Implementation assurance remains governed separately by
`max_assurance_rounds` and task `required_assurance` / `assurance_rounds`.

Owner presentation and continuation follow `owner-stops.md`: one integrated
gate includes the bounded grant, first-approval summary or revision diff, open
decisions, and access to the full frozen package. This adds no reviewer,
review round, or approval checkpoint and does not alter the bounds above.

## Extra rounds the owner approves

The budget stays one round. Only the owner can approve another, as a class C
decision (`owner-stops.md`). A repair or a finding never does, and a delegate
only when the owner expressly gave them review budgets. Record each approved
round in order in `planning_wave.owner_authorized_rounds[]`, or on the
`planning_corrections[]` entry it belongs to:

```json
{
  "round_number": 2,
  "owner_decision": "OD-14",
  "review_receipt": { "path": "gate-evidence/planning-review-2.json", "sha256": "<64 hex>" },
  "repairs": 1,
  "repair": { "from_candidate": {}, "to_candidate": {}, "deterministic_gate": "PASS" }
}
```

- `reviews`, `repairs`, `review_receipt` and `repair` on the wave keep
  describing round 1. Do not add the extra rounds to those counts.
- Each round reviews the candidate the previous round closed on. The last round
  closes on `closing_candidate`.
- Each receipt is that round's own review record, with `round_number` and
  `completed_rounds` set to the round. Keep earlier receipts unchanged.
- Specialists do not return again for a repaired candidate. If one did, put that
  round's complete `sessions` on its entry.

To open an extra round, give `evaluatePlanningReview()` the approved
`owner_authorized_rounds` known when that round ran (matching a prefix of the
wave's recorded `owner_authorized_rounds` through at least that round) and,
when specialists did not return again, `session_basis`: the `candidate` and
`input_digests` they returned for, and the `repairs` since, in order. A round
without an owner decision returns `review_round_limit`, before review and at
the final freeze.
