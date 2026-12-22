# Planning and Design Artifact Grammar

Apply this closed grammar while authoring or validating planning artifacts.
Bearing rejects deviations with typed findings.

The canonical Lifecycle planning artifacts are exactly
`<lifecycle-topic>-technical-plan.md` with `type: technical-plan`, `design.md`,
`seit.json`, `implementation.json`, and the Definition of Done Manifest
(`<plan-name>-dod-manifest.html`, or `review.html` where the repository names
it so; `dod_manifest.output_name` declares which). Markdown carries
technical-plan and design reasoning; the JSON files are schema-validated
machine authorities; the DoD Manifest is their complete integrated human
projection. There is no sixth canonical planning artifact. XLSX may be an
optional derived export and is never authority.

## Shared artifact rules

1. Frontmatter declares `type` as `technical-plan` or `design`, and `status` as
   `complete` or `amended`.
2. Journey-authored requirement IDs use `AC-*` or `RISK-*`; references to an
   existing requirements register keep that register's identities verbatim.
   Design IDs use `DES-*` or `CONTRACT-*`; SEIT rows use `SEIT-*`; commands
   use `CMD-*` or `PROC-*`. Suffixes contain only uppercase letters, digits,
   dots, or hyphens.
3. `<lifecycle-topic>-technical-plan.md` declares requirements, Entry criteria,
   Exit criteria, Rollback or repair, and Accountable controller. `design.md`
   declares design IDs. `seit.json` declares SEIT rows and commands.
4. Preserve stable IDs. Every implementation reference resolves to a declared
   requirement, design contract, SEIT row, and command.
5. Owner-supplied profile identities and proposed cadence (`slice`, `phase`, or
   `lifecycle`) are
   required before implementation drafting; missing identities or cadence block
   drafting. Map the proposed Lifecycle
   type and active/standby/unused role states before generating implementation;
   the final implementation and DoD Manifest record those proposals together.
6. The profile snapshot contains the Lifecycle-owned `planning_review` binding:
   policy reference, one candidate ref/revision/digest, and unique abstract
   reviewer slots with a primary route reference plus ordered fallback route
   references. Slot count satisfies the referenced core policy. Do not put route
   identities in the core policy or map these slots to implementation assurance.

## Requirements register

1. Before authoring a Lifecycle specification, establish whether the target
   repository or system already has a requirements register and where. When the
   repository cannot answer, ask the owner; never infer.
2. Where no register exists, author requirements as today; this section does not
   apply.
3. Where a register exists, specification requirement rows are either references
   to registered identities (no restated text), derivations from them
   (`AC-X derives from REG-ID`), or Lifecycle-local `AC-*`/`RISK-*` criteria about
   write sets, seams, gates, or concurrency. Do not restate registered content.
4. `seit.json` references verification allocations where the register provides
   them. Where the register provides none for a referenced requirement, author
   Lifecycle-level proof for it or return `NEEDS_OWNER_DECISION` when register
   authority is unclear; do not silently drop coverage. Lifecycle-level proof
   rows remain Lifecycle-local.
5. The DoD Manifest marks every requirement as either a register reference or
   Lifecycle-local, so a reviewer can tell which artifact owns each statement.
6. `design.md` is unaffected: it records how the work is built, which no
   requirements register covers.
7. A specification-authoring Lifecycle carries its requirement register (UID,
   statement, rationale, verification method, allocation) as a planning
   artifact: a draft `.sdoc` path (Markdown sections are not lint-checkable),
   recorded as `implementation.json` `journey_settings.journey_type:
   specification` plus `journey_settings.requirement_register`. The freeze
   fails without an existing register. MBSE self-checks at
   the requirements stage with later case bindings pending. Final freeze runs
   the strict register precheck against the bound technical plan and actual
   SEIT; pending or unresolved case IDs and unreadable inputs block assembly.
   This applies whenever a register is declared, including in `authority.json`;
   draft freeze retains the requirements-stage pending-binding behavior.
8. Companion artifacts cite the `authority.json` baseline or the bound host
   by reference instead of carrying their own register-digest copy; do not
   copy the register digest into pins, receipts, or evidence.

## Published standards

1. When a slice, command, or proof implements a published standard, the plan and
   its execution manifest cite the exact document and clause.
2. Verification is against the standard's text, not against neighbouring
   implementation agreement; a passing cross-boundary test does not substitute
   for clause conformance.

## Glossary

Copy the combined Architectural Alignment and Scope final batch's quantity-definitions table into the
glossary verbatim, instead of redefining any quantity. Requirement and design
rows cite the defined names; a cited name missing from the table is an
undefined term and fails the gate.

## SEIT rules

1. `seit.json` is the canonical JSON Schema-validated tailored V&V plan.
   Always-on sections: scope/baseline; responsibility/change authority;
   applicable documents/precedence; requirements flowdown/architecture context;
   V&V methods; verification and validation matrices; levels/integration
   sequence; environments/fixtures/data/simulations/support;
   procedures/commands; evidence/pass-fail; anomaly/corrective/closure.
   System fields only where applicable.
2. Include non-empty `Required Commands`, `Traceability Matrix`, and
   `Cross-cutting Checks` sections or JSON equivalents.
3. Declare each command with a `CMD-*` or `PROC-*` id and description.
4. Use one flat traceability table with exactly these columns: SEIT row ID |
   Acceptance/risk ID | Design/contract ID | Boundary/test layer | Positive
   case | Negative/failure case | Command/procedure ID | Evidence.
5. Every row carries exactly one SEIT row ID, requirement ID, design ID, and
   command ID, and names an observable failure.
6. For a specification wave, each case-authoring proof row cites the planning
   register gate receipt.
7. Bind a stable decision-baseline projection of confirmed decision identities
   and open-item statuses rather than the whole-file `journey.json` digest.
8. Verification cases meet `../../test-engineer/references/shared-machine-tests.md`.
   Each engine-backed proof case declares `resource_group` (the real shared
   resource it competes for) and `expected_gate_seconds` (integer seconds it
   adds to the gate). Both fields are optional in the schema; omitting them on
   an engine-backed case is a planning finding.

## Implementation rules

1. Regular JSON is the nested execution authority for Lifecycle settings, profile
   snapshots, waves, slices, dependencies, traceability, and manifests.
2. Every slice declares one named role plus goal, type, requirement IDs, design
   IDs, SEIT proof rows, exact design-lens names sourced from `design.md`,
   owner-selected model route, reasoning, review path, write set, command IDs,
   stop condition, human decision, and `authority_id`. Goals are at most 512
   characters. Slice actions and write sets are subsets of current authority.
3. `work_class` is `light` or `judgement` (default). A `light` slice names
   the Light Implementer role, at least one command id, and a
   `work_class_reason`; see `skills/light-implementer` for the criteria.
4. For `journey_type: specification`, a specification-authoring implementation
   wave defaults to scaffold → author from the gated register → Test Engineer
   verification cases → bind to the host → readback of the bound revision and
   digest from the host → Reviewer with both named in the review
   request → owner decision. A deviation is a planning-review finding.
5. Optional fields are Shared interfaces (`path#Symbol`), Integration
   boundary, Published standard (`doc#clause`) when applicable, SysML and
   integration fields when selected, and Parallel safe (`yes` or `no` plus
   reason).
6. Write sets use one line: `Write only `path``. Paths are bounded, normalized,
   repository-relative literals. Put prohibitions in prose, not the write set.
7. Multi-slice plans declare consecutive `Wave <n>: <ids>` lines. Every slice
   belongs to one wave. Dependencies use acyclic `S1 --> S2` arrows.
8. Ordered integration steps, resources, ownership, and rollback live here.
   Owner-configured reviewer count `n`, repair bound `k`, and confirmation
   count `c` are explicit fields with no assistant default integers.
   Concurrency includes test suites competing for one gate machine: a wave
   that adds gate time states `added_gate_seconds` and the `resource_groups`
   it competes for.
9. Plans may contain at most 128 slices, manifests, write paths, and commands.
   Aim for at most 500 estimated tokens per slice plus manifest; split larger
   packets when practical.
10. Keep one plan per phase: split multi-phase work into separate phase plans
   rather than combining multiple phases into one `implementation.json` and DoD
   Manifest. Decide per phase between a **short reviewed command list**
   (`reviewed_command_list`) and **new reusable tooling** (`new_reusable_tooling`)
   in `journey_settings.tooling_choice` (and the technical plan): record why, and
   whenever new reusable tooling is chosen, state its reuse (`reuse`).
11. Record the process tier (`light` — Orchestrator plus one author — `standard`,
   or `full`) chosen by the stated risk rule in
   `../../bearing-lite/references/planning-assembly.md`; in `light` tier,
   omit unneeded requirements registers, models, and specialist sessions
   (`required_sessions: []`). Record verification evidence as digests,
   commands, and exit codes, not narrative logs.
12. Make the first implementation slice a preflight slice that runs every planned
   command in dry-run or `--version` form on every target host in parallel; a
   phase that builds a host ends by running that repository's real gate on it.
   When work crosses a target host, state in the plan and `handoff.md` how the
   exact candidate and its proof travel to the target host, who may approve that
   transport (owner or explicit delegate within `authority.json`), and what may
   land locally when the host gate cannot run.

## Optional binding sections

If `## System Catalog` appears, use System ID | System | Responsibility with
one `SYS-*` per row. Each `### SYS-*` specification declares Ownership, Inputs,
Outputs, APIs, Data ownership, Invariants, Trust boundary, Failure modes, and
Observability. A Requirement Trace, when present, maps Requirement ID, System
ID, Contract ID, SEIT row ID, Slice ID, and Path; every requirement and path
must resolve.

If `## Risk Profile` appears, enumerate the complete closed flag set required
by Bearing. Every `yes` maps design or system, SEIT row, and slice coverage.
Every `no` gives an evidence-backed rationale of at least four words; do not use
placeholders, bare negations, or deferral language.

## Feature diagram and visual review rules

1. Select review-oriented feature diagrams (flow diagrams, state-machine diagrams, or process/sequence diagrams) when they materially clarify architecture or lifecycle behavior for owner review.
2. Major features select a justified subset or full set of diagrams based on architectural complexity. Trivial features or minor fixes do not require unnecessary diagrams.
3. Every feature diagram must include canonical, reviewable source (such as Mermaid code blocks), render visually inside generated DoD Manifest HTML, and retain nearby authoritative explanatory text.
4. Non-trivial technical plans include words plus context/boundary, use-case/outcome, and operational-flow views. In MBSE mode record model revision/digest; never silently substitute Mermaid for mandated SysML. Trivial work may record `diagram_not_required` with a concrete rationale.

## Completion boundary

Author technical-plan, design, SEIT, implementation, and DoD Manifest HTML in that
dependency order with internal prospective checks; generate implementation and
HTML together after their stable inputs. The DoD Manifest has two states:
`planning` before implementation and append-only closeout after
implementation. Each records its stage and exact input digests. The single owner review gate requires
the complete five-artifact package. Do not insert a lineup, route, or
specification-only owner gate unless the owner explicitly requests staged
approvals. The HTML becomes a frozen projection only after integrated owner approval.


## DoD Manifest intro

An owner who reads only the first paragraph must know what is about to happen.
`dod_manifest.lede` is that paragraph. `bluf` follows it in one sentence with
the decision you ask for. Write both in plain words. `lede` states, in order:

1. the kind of work, such as a code change or a specification revision;
2. the subject, named as the owner names it;
3. the deliverable, as "The result is ...";
4. the main exclusion: what will not happen.

Keep slice counts, plan identifiers and internal names out of it. They belong in
the sections below. One example for each kind of journey:

- **Code change:** This is a code change to the export screen. It adds a CSV
  option next to the PDF one. The result is a tested patch, ready to merge. The
  PDF export does not change.
- **Specification revision (`journey_type: specification`):** This is a
  specification revision. It rewrites the ten interface specifications so they
  agree on message formats. The result is ten updated documents for your
  approval. No code changes.
- **Document writing:** This is document writing for new operators. It covers
  installing, backing up and restoring the service. The result is one guide of
  about eight pages. The service itself does not change.
- **Test evidence:** This work collects test evidence for the login limits. It
  runs the approved cases against the current release. The result is one test
  report that says which cases passed. Defects it finds are listed, not fixed.
- **Configuration change:** This is a configuration change on the staging
  servers. It turns on encrypted backups. The result is a verified restore from
  an encrypted copy. Production is not touched.

The freeze reports `manifest_intro_unclear` when the two fields name no kind of
work (`kind_of_work`) or no deliverable (`deliverable`). It is advisory: it looks
for wording like the above, so read the paragraph yourself before you show it.

## DoD Manifest content freeze

`implementation.json.dod_manifest` carries reviewable content before the freeze,
not a reference index. Source references accompany content; they never replace it.

- Requirement rows carry `statement` text, including the resolved statement of a
  register reference in this derived projection; register authority stays unchanged.
- Architecture rows carry `summary` or `decision` text.
- Every slice in `slices` or `waves[].slices` has a task row keyed by the same `id`.
  Each task carries `role`, `route` (or `model_route` / `effective_route`),
  `depends_on`, and `write_set`. The renderer reads `inputs` and the held
  `resource` from the frozen slice with the same ID. Empty lists explicitly mean
  no dependencies or no writes. `hooks/plan-package.cjs` flags any ordering edge
  between slices that share no input or resource (`false_serial_chain`) without
  refusing the freeze.
- Documentation carries a named `surface` / `path` / `id` and `impact`, or explicit
  `not_applicable: true` with a non-empty `reason`. Unspecified rows alone fail.
- MBSE's modeling selection is projected as `models[].mode`. `diagram-assisted`
  and `sysml-v2` require a `view` or `views` binding with `format: svg|png` and
  `path`, or SVG `inline` content. Append-only `closeout.model_views` bindings
  keyed by `model_id` also qualify. N/A cannot override these modes. The renderer
  still verifies asset availability, digests, and safe embedding. A
  `diagram-assisted` view with `format: mermaid` shows the owner source text, not
  a diagram: a draft freeze reports `manifest_model_view_unrendered` as advisory,
  and the final freeze fails on it.

The freeze emits `manifest_requirement_statement_missing`,
`manifest_architecture_summary_missing`, `manifest_slice_task_missing`,
`manifest_task_field_missing` (naming the field),
`manifest_documentation_unspecified`, `manifest_model_view_missing`, or
`manifest_model_view_unrendered`.
Historical digest-only packages without `dod_manifest` retain their existing
checks; these content checks apply whenever a Manifest projection is supplied.
