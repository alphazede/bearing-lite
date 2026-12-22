# Named correction loop

Use this contract only for the one repair of findings from the single
end-of-planning review (`../../bearing-lite/references/planning-assembly.md`).
Specialist findings on another author's artifact and owner-added scope during
planning are planning inputs consumed before assembly. They are not this loop.
Author-known exact-text deltas return to their owner at the next in-wave
reconciliation under `planning-assembly.md#author-known-deltas-221` and use
step 3's mechanical check without spending this round.
Ordinary MBSE self-quality checks and author repairs happen
inside its initial assignment; they are not a separate review or this repair round.
The parent records authority and receipts.

With Reviewer repair enabled (`reviewer_repair.enabled`), the Reviewer repairs
every validated review finding, including in specialist-owned artifacts, in its
own review session; the steps below are how that one repair is checked. Never
relaunch a planning author to apply them. With it disabled, each author repairs
its owned content and the Planning Orchestrator repairs final planning/design
and assembly.

Author-known reconciliation carries a zero
relaunch budget (`0` relaunches): during assembly, the Planning Orchestrator may
apply purely mechanical ID and hash binding fixes itself, recording each edit in
an edit record, while any change of meaning returns to the owning author (`mbse`
or `integration_test`) under an authorized return. Preserve the existing
allowance and selected route; authorize any extra invocation explicitly.

1. Freeze the complete before snapshot and candidate identity. Aggregate named
   findings to one per UID. When Reviewer repair is enabled
   (`reviewer_repair.enabled`), the Reviewer applies those validated findings
   in-session without launching an author delta packet. When Reviewer repair is
   disabled, dispatch only those findings to the owning author in a delta
   packet. Delta packets let the author fix its own defects found in the delta
   (never constrain a delta packet with "nothing else changed" to block
   self-repair); record any additional defect fixed in the return. An
   `exact_text` finding supplies the complete corrected statement verbatim and
   changes wording only; semantic, rationale, verification, allocation,
   glossary-definition, or reference changes are `requires_regate`.
2. Apply the named findings. Copy exact text directly, without paraphrasing.
   Retain all other row fields. For the `hooks/correction-delta.cjs` register-row
   check, export the complete after snapshot using the same projection as before;
   include every governed register, AC, and RISK row, every non-text field, and
   all outgoing reference targets. Do not hand-select changed rows or omit fields.
   Snapshot extraction belongs to the workspace; the plugin does not parse or
   persist a requirement register.
3. Run `node <plugin root>/hooks/correction-delta.cjs <input.json>`.
   The pure export is `evaluateCorrectionDelta(input)`. JSON input fields:
   - `candidate_ref`: nonempty identity of the frozen corrected candidate.
   - `before`, `after`: complete arrays of `{uid, text, references, ...fields}`;
     UID is globally unique, text is the statement, references is an array of UIDs.
   - `findings`: unique `{uid, finding_type, corrected_text?}` rows; corrected_text
     is mandatory for exact_text. The gate report supplies these, never the author.
   - `known_uids`: optional external-register reference targets, derived from the
     authoritative register; never synthesized to make a dangling reference pass.
   - `lint`: workspace-supplied `{verdict: "PASS" | "FAIL", candidate_ref, ...receipt}`
     over this corrected candidate; retain its command/output evidence. The plugin
     neither requires nor installs a lint tool. Missing, stale, or not-run lint
     prevents exact-text closure with `NEEDS_MORE_EVIDENCE`.
   - `correction_rounds`: spent requires_regate rounds, integer 0–1, default 0.
   - `residuals`: optional strings for the integrated owner gate.
4. Require changed UIDs to equal named UIDs (including additions/deletions).
   Any extra or unchanged named UID FAILS with `extra_uids` / `missing_uids`;
   do not relabel an extra change as a finding. Exact text must match verbatim
   with every non-text field unchanged. All after-snapshot references must resolve.
   A failed delta closes nothing: undo only this delta, report findings, and retry
   only with new evidence or a new hypothesis inside the existing authority.
5. Record the JSON mechanical verification receipt, including candidate identity,
   changed/named UID sets, cross-reference PASS, and external lint evidence.
   Close `closed_uids` without another MBSE gate in any round.
   `DELTA_APPLIED` means mechanical closure, never independent assurance or approval.
   `regate_uids` (`requires_regate`) are applied in the one repair and close by
   deterministic closure, never by another MBSE review inside the
   wave. A mixed delta closes exact-text rows first and spends the one round for
   the remaining rows. `REQUIRES_REGATE` reserves that round; persist the returned
   count once. Recheck dependent references mechanically; new semantic defects
   require new typed findings rather than silent corrections.
6. At the one spent round, `NEEDS_OWNER_DECISION` preserves exact-text closures
   and names remaining regate_uids; follow owner-stops class C. Exact-text-only
   deltas still close mechanically. Preserve reported residuals (including any
   application failures) for the one integrated owner gate; never accept them silently.
   Re-embed artifact digests and run the normal package freeze before presentation.
