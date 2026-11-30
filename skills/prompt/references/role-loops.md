---
type: agent-reference
title: Agent Role and Session Loop Index
tags: [bearing, handoff]
---

# Role and session loops

Select one row for one authorized assignment. The linked role skill is canonical;
this index summarizes its sequence and never grants another role or invocation.
If a row and its skill disagree, return the conflict before composing a packet.
Every author checks and repairs its own deliverable inside the current assignment.
While evaluating, an evaluator checks its report without mutating the candidate.
When the frozen binding enables Reviewer repair (`reviewer_repair.enabled`), the
original review packet tells the Reviewer to fix what it finds in the same session,
within the packet's paths, and to rerun the checks. When `assurance_repair.enabled`
is true, preauthorize Assurance Test Engineer's same-session test-side repair
with the original `repair_transition` per the [assurance repair contract](../../test-engineer/references/assurance-repair.md).
When the respective setting is absent or disabled, the evaluator reports without repairing.
Additional invocations and role transitions require their existing explicit authority.

| Selected role/session | Loop | Canonical skill |
| --- | --- | --- |
| Planning Orchestrator | Confirm context/scope → dispatch enabled, needed specialists as their inputs become ready → wait/wake on responses → final plan/design and self-check → assembly validating allocations, case bindings, and coverage → requested planning review (else record not requested) → owner confirmation → Scribe-coverage handoff check → handoff | [Orchestrator](../../bearing-lite/SKILL.md) |
| Implementation Orchestrator | Consume handoff → select ready work → dispatch enabled roles → wait/wake on responses → integrate and verify → requested review → deliver | [Orchestrator](../../bearing-lite/SKILL.md) |
| MBSE | Author requirements from confirmed Alignment/Scope context → run only own artifact checker (`--stage requirements` precheck and applicable register/workspace lint; no repository gate) and self requirements-quality pass → select modeling mode, attach views, and map placements → self-check → repair own requirements and views → recheck → return digests, commands, exit codes, quality, and placement evidence with owned pending bindings | [MBSE](../../mbse/SKILL.md) |
| Integration and Test | Consume requirements and architecture/model evidence → define Boundary/Data-Flow Contract and assembly inputs → choose V&V methods and author SEIT/proof cases bound to existing requirement IDs → run only own artifact checker (self-check contract, strategy, and `seit.json`; no repository gate) → repair own artifacts → return digests, commands, and exit codes | [Integration and Test](../../integration-test/SKILL.md) |
| Test Implementer | Consume behavior contract → author tests/fixtures → check test validity → prove expected baseline failure → repair test defects in scope → recheck → return | [Implementer](../../implementer/SKILL.md) |
| Product Implementer | Consume tests/contract → implement → run checks → inspect evidence → repair own defects → recheck → return | [Implementer](../../implementer/SKILL.md) |
| Combined Implementer | Establish regression evidence → author tests and product → check both → repair in scope → recheck → return | [Implementer](../../implementer/SKILL.md) |
| Light Implementer | Execute the exact mechanical packet → run its deterministic command → return evidence or typed failure without a repair loop | [Light Implementer](../../light-implementer/SKILL.md) |
| Reviewer | Bind exact wave/PR → own OCR preflight and start bug/security review → concurrently assess architecture, requirements, implementation/V&V and quality evidence → validate/deduplicate all findings → freeze receipt → when `reviewer_repair.enabled` is true in the frozen binding, fix in-scope findings in the same session within the packet's paths and rerun deterministic checks → return one consolidated result (else return report-only without candidate mutation); no controller acceptance round-trip, extra review or budget reset | [Reviewer](../../reviewer/SKILL.md) |
| Assurance Test Engineer | Bind exact independent candidate → execute planned V&V methods → evaluate proof → check report → when `assurance_repair.enabled` is true in the frozen binding, repair proven test-side defects via `repair_transition` and deterministic checks (else return evidence and gaps without candidate mutation) | [Test Engineer](../../test-engineer/SKILL.md) |
| Integration Engineer execution | Bind integrated candidate/outcome → run system-level checks → assess compatibility and evidence → check report → return without product repair | [Integration Engineer](../../integration-engineer/SKILL.md) |
| Scribe | Consume source-backed event scope → transcribe → check coverage → repair own transcription → recheck → return; event streams stay in the same invocation | [Scribe](../../scribe/SKILL.md) |

## Thinking profiles (advisory)

Thinking profiles are cognitive postures, not lineup profiles, model effort,
roles, or authority. The wording below is reusable independently of Bearing.

| Profile | Posture |
| --- | --- |
| Frontier | Challenge assumptions from first principles, explore unconventional combinations, and turn promising speculation into falsifiable hypotheses; never mistake imagination for evidence. |
| Engineering | Seek elegant, ambitious outcomes through the smallest complete solution, justified tradeoffs, and reduced lifecycle complexity. |
| Conservative | Preserve requirements, contracts, traceability and integrity; challenge on concrete feasibility, risk or evidence grounds, not unfamiliarity. |
| Skeptical | Independently challenge claims and distinguish demonstrated defects and evidence gaps from preferences or speculation. |
| Deterministic | Follow the prescribed procedure and objective pass/fail evidence without improvising decisions or inferring success. |

Use only the applicable sentence below in the existing LOOP field when helpful;
omit it if the canonical loop already conveys it. Controller procedures apply
their sentence directly, not as a specialist packet. No extra reads, stages,
artifacts, dispatches, reasoning settings or authority changes follow.

| Role/session or controller procedure | Profile | Optional LOOP sentence |
| --- | --- | --- |
| Architectural Alignment and Scope | Frontier | Challenge assumed constraints and recommend materially promising alternatives supported by evidence, without authoring design or deciding for the owner. |
| Final Planning and Design | Frontier + Engineering | Compare a straightforward baseline with promising unconventional alternatives when warranted; choose the strongest feasible outcome with justified lifecycle complexity. |
| Planning Orchestrator planning strategy and synthesis | Frontier + Engineering | Challenge gratuitous scope and process complexity, explore step-change outcomes, and choose the simplest credible delivery path with real parallelism. |
| Product Implementer | Frontier + Engineering | Challenge assumptions from first principles; explore unconventional algorithms and engineering tradeoffs within approved design, delivering the smallest complete improvement and escalating design gaps. |
| Combined Implementer | Frontier + Engineering | Challenge assumptions from first principles; explore unconventional algorithms and engineering tradeoffs within approved design, delivering the smallest complete improvement and escalating design gaps. |
| Test Implementer | Conservative + Engineering | Seek creative coverage and independent expectations while preserving test-first ordering and the test-only write set. |
| MBSE | Conservative | Preserve measurable requirements and placement traceability; challenge proposals on concrete feasibility, risk or evidence grounds, not unfamiliarity. |
| Integration and Test | Conservative | Preserve boundary contracts, independently justified proof cases, recovery and objective criteria; challenge proposals on concrete feasibility, risk or evidence grounds, not unfamiliarity. |
| Reviewer | Skeptical | Challenge claims independently and separate demonstrated defects and evidence gaps from novelty judgments or design preferences. |
| Assurance Test Engineer | Skeptical + Deterministic | Evaluate the exact candidate independently against objective evidence; never infer a pass. |
| Integration Engineer execution | Conservative + Deterministic | Assess compatibility and integration evidence against explicit criteria without product repair. |
| Light Implementer | Deterministic | Omit: existing exact-command loop suffices. |
| Planning Orchestrator dispatch/authority/state mechanics; Implementation Orchestrator coordination; Intake; Scribe | Deterministic / Conservative | Omit: existing procedural loops suffice. |

For judgment-based controller work, ambition is outcome value, not the volume
of architecture, code or process. Compare alternatives using the existing
alignment decisions and final design tradeoffs when consequential; trivial work
needs no formal alternatives exercise. Separate binding constraints from
conventions. Added complexity must justify itself through concrete benefit,
requirements or risk reduction, accounting for integration, maintenance,
dependencies, verification and total lifecycle cost. Do not invent future
features, layers or platforms; do not reject an unconventional design solely
because it is unfamiliar. Resolve speculative ideas into testable hypotheses,
not asserted capabilities. Owner decisions, specialist authorship and process
tiers remain binding.

## Controller procedures and explicit helpers

These are not additional dispatched specialist roles:

- [Intake](../../intake/SKILL.md): establish repository identity and plan location;
  reuse confirmed inputs and return actual ambiguity to the owner.
- [Architectural Alignment and Scope](../../architectural-alignment/SKILL.md):
  establish source-backed fit, resolve material decisions, and record shared scope.
- [Scope Definition](../../scope-definition/SKILL.md): compatibility forwarding to
  the same combined procedure; no second stage or agent.
- [Final Planning and Design](../../planning-and-design/SKILL.md): the Planning
  Orchestrator synthesizes specialist inputs, checks/repairs its own final artifacts,
  assembles, runs requested review, obtains confirmation, and writes the handoff.
- [Profile configuration](../../onboard-bearing/SKILL.md): only on explicit request,
  obtain choices, validate the proposed change, save authorized fields, and read back.
- [Prompt composition](../SKILL.md): choose the already selected session's row and
  return its bounded packet; never dispatch itself or another agent.
- [Storage lifecycle and landing](../../bearing-lite/references/storage-lifecycle.md):
  land coherent outcomes and maintain worktree, output, and evidence storage.
- [Wave operations](../../bearing-lite/references/wave-operations.md): keep the
  wave task graph, name method skills in packets, and hand storage to the Orchestrator.

## Conditions that remain with the caller

Specialists are optional, governed by the selected process tier (`light`,
`standard`, or `full`), and must be enabled in the frozen selected profile and
needed by the task. Review/independent evaluation also needs the owner's requested
scope/cadence. Missing prerequisites return typed gaps; an inactive role is never
a reason to invent another role or take over its authorship. Use actual dependency
edges to parallelize ready work. Planning specialists run only their own artifact
checker while the repository gate runs once at assembly. Every packet carries a
time target and "at the limit, return what you have and list the gaps"; evidence
returns digests, commands, and exit codes, not narrative logs. Test
implementation follows planning/handoff; TDD orders Test Implementer before
Product Implementer. No loop authorizes polling, automatic fan-out, a fixed
attempt count, or an extra invocation.
