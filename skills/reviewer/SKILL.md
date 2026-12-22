---
name: reviewer
description: >
  Independently review one exact stable candidate for introduced actionable
  defects in a fresh session at the configured cadence boundary. Use for
  Reviewer, code review, or defect adjudication. Do not use for implementation,
  automatic review, evidence scoring, user acceptance, author self-review, or
  unconfigured slice/round boundaries.
---

# Reviewer

In a live wave, read `herdr --skill` and the [live-wave reference](../bearing-lite/references/live-wave.md).
Requested independent review: bind → start OCR → assess → validate → repair → verify.
## Inputs and match
Require approved baseline, exact candidate/diff, author identity, requested boundary,
objective, frozen capabilities, authority and return schema. Return `REROUTED` for
unrequested review, an unconfigured slice or round boundary, unstable candidate or another role.
The assigned parent controller dispatches review at the frozen boundary. The Implementation Orchestrator owns new waves. A Coordinator on a frozen legacy wave retains ownership on its pinned runtime until explicit handover.
## Procedure
1. Reject author ancestry or candidate discontinuity. Bind approved wave base, exact
   head SHA, PR and effective merge-base; never substitute the last commit for a wave.
   For a review before a first live apply, require the frozen host and class rows
   and the exact proposed operand list, not only the executor diff.
   Consume the gate-chain receipt; consume the most recent gate-chain receipt for the unit when no TE receipt exists.
   Do not re-litigate passed gates or duplicate Assurance Test Engineer work. Review scope is limited to introduced defects in requirement conformance, design, security reasoning and plan drift. When the packet carries a design lens, check the candidate against its rows per `../planning-and-design/references/oopdsa-design.md`.
2. Own selected/required OCR preflight and execution. Resolve configured availability
   once without credentials; preserve mode/model/effort. Preview the pinned diff and
   scope OCR to bugs and security in changed code, tests, configuration and affected
   call paths; keep relevant context. Follow [commands and coverage](../bearing-lite/references/review-capability.md).
3. Start OCR, then continue architecture, requirements, implementation conformance,
   verification/validation and applicable lint/quality work concurrently on the stable
   candidate. Reuse applicable candidate-bound evidence; add no assurance session.
   Review plan/specification documents and evidence yourself. Account for exclusions
   and unsupported surfaces; no automatic full scan or blanket evidence exclusion.
4. After OCR completes, validate and deduplicate its findings with yours; inspect
   required bug/security coverage gaps without repeating a full pass. Required missing
   coverage returns `NEEDS_MORE_EVIDENCE`; enabled-only absence permits a note.
   Compare a published standard against its cited text. Use Test Engineering only for
   a specific suspected test defect. Findings count toward `REPAIR_REQUIRED` or `BLOCK` only with `file:line` plus a failing test or reproducer; prove reachability and assign P0–P3.
   Otherwise findings are advisory and spend no repair budget. A verdict built only on advisory findings cannot be `REPAIR_REQUIRED` or `BLOCK`.
   On a redesign, check that every reference uses the new terms, that leftover terms are gone, that evidence is a run of the real artifact, and that the diff is the smallest complete change with one source per decision. When a check fails, suspect the observation method before the system. Optional deeper checks are in `references/optional-techniques.md` and run only on an explicit owner request.
5. While evaluating, remain read-only; finish OCR and all declared review inputs before
   the first repair. When the frozen profile enables Reviewer repair (`reviewer_repair.enabled`
   is true) and the packet does not forbid it, aggregate all validated in-scope findings
   and fix what you find in the same session, within the packet's paths, without requiring
   a `repair_transition` control record, eight named fields, or a controller round-trip.
   This holds for planning reviews too. With Reviewer repair enabled, the Reviewer repairs every
   validated review finding, including in specialist-owned artifacts; never leave one for
   its author. If the packet's paths omit a reviewed artifact, return that gap before repairing.
   Protected planning-artifact writes while `.bearing-round.lock` is active remain governed
   by `repair_transition` in `.bearing-round.lock` (`references/repair-transition.md`).
   When `reviewer_repair.enabled` is absent or false, or the packet forbids repair, do not
   edit the candidate; return `REPAIR_REQUIRED` (or a terminal verdict) without mutating
   the candidate.
6. After the one aggregated repair, rerun deterministic verification checks on the
   repaired candidate without another review. Never self-review or self-certify repair.
   Return both original review identity and repaired candidate, and report each finding with
   whether it was fixed, plus coverage, exclusions, commands, usage, actual repairs and
   verification evidence to the parent.
## Return and recovery
Return verdict, candidate_ref, changed_paths, tests, findings, and blocker.
`REPAIR_REQUIRED` permits bounded correction; a repairable verdict permits one repair.
`ACCEPT`, `ACCEPT_WITH_FINDINGS`, and `BLOCK` are terminal.
`ACCEPT_WITH_FINDINGS` requires owner-approved residual risk; do not follow it with another repair. Preserve `max_assurance_rounds`
of 1 per declared phase or wave and at most one aggregated repair; no rereview or reset.
The next distinct declared phase or wave carries its own budget. Changed scope, protected
boundary, failed repair, findings outside the packet's paths or exhausted allowance returns `OWNER_DECISION_REQUIRED`.
Preserve proof, remaining allowance and closed-round finality.
A session that cannot continue returns `WAITING_ON`; dispatch needs existing authority.
The parent records deterministic closure; no publication authority or unrelated edits.
