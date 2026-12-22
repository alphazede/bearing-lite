"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { PLANNING_REVIEW_POLICY: POLICY } = require("./policy.cjs");
const { parseRegister, repoRoot } = require("./register-precheck.cjs");

const sameCandidate = (a, b) =>
	POLICY.candidate_fields.every(
		(key) => typeof a?.[key] === "string" && a[key] && a[key] === b?.[key],
	);

// Mirrors dodManifest.output_name in schemas/implementation.schema.json.
const MANIFEST_NAME = /^(?:[A-Za-z0-9._-]+-dod-manifest|review)\.html$/;

function manifestGenerated(input) {
	const name = input?.dod_manifest?.output_name;
	const dir = input?.plan_dir;
	if (typeof name !== "string" || !name || typeof dir !== "string" || !dir)
		return false;
	// The manifest is the rendered HTML directly inside plan_dir, under a name
	// the implementation schema allows (#189): reject escapes, nested paths, and
	// sibling files that are not the rendered manifest.
	if (!MANIFEST_NAME.test(name)) return false;
	const base = path.resolve(dir);
	const file = path.resolve(base, name);
	if (path.dirname(file) !== base) return false;
	try {
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

const nonempty = (value) =>
	typeof value === "string" && value.trim().length > 0;

const validPath = (value) => nonempty(value) && !value.includes("\0");

function resolveRealPath(target, depth = 0) {
	const abs = path.resolve(target);
	try {
		return fs.realpathSync(abs);
	} catch {
		if (depth < 16) {
			try {
				if (fs.lstatSync(abs).isSymbolicLink()) {
					const linkTarget = path.resolve(
						path.dirname(abs),
						fs.readlinkSync(abs),
					);
					return resolveRealPath(linkTarget, depth + 1);
				}
			} catch {
				// Not a symlink or unreadable; fall through to ancestor resolution.
			}
		}
		const tail = [];
		let cursor = abs;
		while (true) {
			const parent = path.dirname(cursor);
			if (parent === cursor) return abs;
			tail.unshift(path.basename(cursor));
			cursor = parent;
			try {
				return path.join(fs.realpathSync(cursor), ...tail);
			} catch {
				// Continue walking up to nearest existing ancestor.
			}
		}
	}
}

/**
 * #304: with Reviewer repair enabled the Reviewer repairs findings in every
 * reviewed artifact, whoever wrote it. Returns the reviewed paths that the
 * packet's repair_paths leave out. Paths are checkout-relative; a trailing slash
 * covers a directory. Only a source outside the plan directory may be held
 * read-only, in repair_exclusions with a reason.
 */
function missingRepairPaths(input) {
	const rows = (value) => (Array.isArray(value) ? value : []);
	const clean = (paths) =>
		paths.filter(validPath).map((file) => path.posix.normalize(file.trim()));
	const covers = clean(rows(input.repair_paths));
	const plan = path.resolve(String(input.plan_dir ?? ""));
	const realPlan = resolveRealPath(plan);
	const root = repoRoot(plan);
	const isInside = (target, base) =>
		target === base || target.startsWith(base + path.sep);
	const register = validPath(input.requirement_register)
		? path.posix.normalize(input.requirement_register.trim())
		: null;
	const registerAbs = register ? path.resolve(root, register) : null;
	const registerReal = registerAbs ? resolveRealPath(registerAbs) : null;
	const held = clean(
		rows(input.repair_exclusions)
			.filter((row) => nonempty(row?.reason))
			.map((row) => row.path),
	).filter((file) => {
		const abs = path.resolve(root, file);
		const realAbs = resolveRealPath(abs);
		if (isInside(abs, plan) || isInside(realAbs, realPlan)) return false;
		if (
			register !== null &&
			(file === register || abs === registerAbs || realAbs === registerReal)
		)
			return false;
		return true;
	});
	const reviewed = clean([
		...rows(input.input_digests).map((row) => row?.path),
		...rows(input.review_paths),
		input.requirement_register,
	]);
	return [...new Set(reviewed)]
		.filter(
			(file) =>
				!held.includes(file) &&
				!covers.some(
					(entry) =>
						entry === file || (entry.endsWith("/") && file.startsWith(entry)),
				),
		)
		.sort();
}
const sha256Bytes = (data) =>
	crypto.createHash("sha256").update(data).digest("hex");

const HASH_TOKEN = /^[0-9a-f]{64}$/;
const HASH_FIELD = /^source_baseline\.planning_inputs\[(0|[1-9]\d*)\]\.sha256$/;
const CASE_FIELD = /^VERIFICATION_CASE(?:S|_ID)?$/;
const CASE_ID = /^[A-Z][A-Z0-9]*-[A-Z0-9.-]*[A-Z0-9]$/;

function caseValue(field, value) {
	const label = field + ":";
	return value.startsWith(label)
		? value.slice(label.length).trimStart()
		: value;
}

function isValidMechanicalEdit(edit) {
	if (!edit || typeof edit !== "object" || Array.isArray(edit)) return false;
	if (!["hash_binding", "id_binding"].includes(edit.kind)) return false;
	if (
		!nonempty(edit.path) ||
		!nonempty(edit.field) ||
		!nonempty(edit.reason) ||
		!nonempty(edit.before) ||
		!nonempty(edit.after) ||
		edit.before === edit.after
	) {
		return false;
	}
	if (
		!HASH_TOKEN.test(edit.before_sha256) ||
		!HASH_TOKEN.test(edit.after_sha256) ||
		edit.before_sha256 === edit.after_sha256
	) {
		return false;
	}
	if (edit.kind === "hash_binding") {
		return (
			HASH_FIELD.test(edit.field) &&
			HASH_TOKEN.test(edit.before) &&
			HASH_TOKEN.test(edit.after)
		);
	}
	const oldCases = caseValue(edit.field, edit.before);
	const newCases = caseValue(edit.field, edit.after);
	const ids = (value) => value.split(/[ \t,]+/).every((id) => CASE_ID.test(id));
	return (
		CASE_FIELD.test(edit.field) &&
		!/[\r\n]/.test(edit.before + edit.after) &&
		(oldCases === "pending" || ids(oldCases)) &&
		ids(newCases)
	);
}

function changedNamedBinding(
	edit,
	before,
	after,
	offset,
	{ file, plan, root, cases },
) {
	if (edit.kind === "hash_binding") {
		if (file !== path.join(plan, "seit.json")) return false;
		const [, index] = edit.field.match(HASH_FIELD);
		const row = JSON.parse(after)?.source_baseline?.planning_inputs?.[index];
		return (
			typeof row?.path === "string" &&
			path.extname(row.path).toLowerCase() === ".md" &&
			path.dirname(path.resolve(root, row.path)) === plan &&
			JSON.parse(before)?.source_baseline?.planning_inputs?.[index]?.sha256 ===
				edit.before &&
			row.sha256 === edit.after
		);
	}
	if (path.extname(file) !== ".sdoc" || !Array.isArray(cases)) return false;
	const line = after.slice(0, offset).split("\n").length;
	const matchesLine = (field) =>
		field.name === edit.field && field.line === line;
	const row = parseRegister(after).find((entry) =>
		entry.fields.some(matchesLine),
	);
	const uid = row?.fields.find((field) => field.name === "UID")?.value.trim();
	if (!uid) return false;
	const previous = parseRegister(before)
		.flatMap((entry) => entry.fields)
		.find(matchesLine)
		?.value.trim();
	const current = row.fields.find(matchesLine).value.trim();
	if (
		previous !== caseValue(edit.field, edit.before) ||
		current !== caseValue(edit.field, edit.after)
	)
		return false;
	const ids = current.split(/[ \t,]+/);
	const bindsToRequirement = (id) => {
		const matching = cases.filter((test) => test?.id === id);
		return matching.length === 1 && matching[0].requirement_id === uid;
	};
	return (
		new Set(ids).size === ids.length &&
		ids.every(bindsToRequirement) &&
		previous
			.split(/[ \t,]+/)
			.every((id) => !bindsToRequirement(id) || ids.includes(id))
	);
}

function revertEditChainMatches(text, chain, context) {
	let current = text;
	for (let i = chain.length - 1; i >= 0; i -= 1) {
		const edit = chain[i];
		const { before, after, before_sha256 } = edit;
		let matched = null;
		let pos = current.indexOf(after);
		while (pos !== -1) {
			const candidate =
				current.slice(0, pos) + before + current.slice(pos + after.length);
			if (
				sha256Bytes(candidate) === before_sha256 &&
				changedNamedBinding(edit, candidate, current, pos, context)
			) {
				matched = candidate;
				break;
			}
			pos = current.indexOf(after, pos + 1);
		}
		if (matched === null) return false;
		current = matched;
	}
	return true;
}

function readVerifiedInput(root, file, digest) {
	try {
		const actual = fs.realpathSync(file);
		if (!actual.startsWith(root + path.sep) || !fs.statSync(actual).isFile())
			return null;
		const bytes = fs.readFileSync(actual);
		return sha256Bytes(bytes) === digest ? bytes : null;
	} catch {
		return null;
	}
}

function readCandidateInput(root, plan, file, digest, historical) {
	const bytes = readVerifiedInput(root, file, digest);
	if (bytes || !historical) return bytes;
	return readVerifiedInput(
		plan,
		path.join(plan, "gate-evidence", "planning-inputs", digest),
		digest,
	);
}

function validMechanicalEditPath(
	input,
	targetRow,
	inputDigests,
	editRecords,
	dir,
	historical,
) {
	if (!Array.isArray(editRecords) || editRecords.length === 0) return false;
	const pathEdits = editRecords.filter(
		(e) =>
			e && typeof e === "object" && !Array.isArray(e) && e.path === input.path,
	);
	if (pathEdits.length === 0 || !pathEdits.every(isValidMechanicalEdit))
		return false;
	let cursor = input.sha256;
	const used = new Set();
	const chain = [];
	while (cursor !== targetRow.sha256) {
		const idx = pathEdits.findIndex(
			(e, i) => !used.has(i) && e.before_sha256 === cursor,
		);
		if (idx === -1) return false;
		used.add(idx);
		chain.push(pathEdits[idx]);
		cursor = pathEdits[idx].after_sha256;
	}
	if (!nonempty(dir) || chain.length === 0) return false;
	try {
		const plan = fs.realpathSync(dir);
		const root = repoRoot(plan);
		const file = path.resolve(root, input.path);
		if (!file.startsWith(root + path.sep)) return false;
		const bytes = readCandidateInput(
			root,
			plan,
			file,
			targetRow.sha256,
			historical,
		);
		if (!bytes) return false;
		let cases;
		if (chain.some((edit) => edit.kind === "id_binding")) {
			const seit = path.join(plan, "seit.json");
			const seitDigest = inputDigests.find(
				(row) => row.path === path.relative(root, seit),
			)?.sha256;
			if (!seitDigest) return false;
			const seitBytes = readCandidateInput(
				root,
				plan,
				seit,
				seitDigest,
				historical,
			);
			if (!seitBytes) return false;
			cases = JSON.parse(seitBytes).proof_cases;
		}
		return revertEditChainMatches(bytes.toString("utf8"), chain, {
			file,
			plan,
			root,
			cases,
		});
	} catch {
		return false;
	}
}

/**
 * #593/#595: Validate at most one closing return per declared specialist session
 * (recorded as session.closing_return or wave.closing_returns[]) and project the
 * resulting READY/CANDIDATE_READY view for session completeness checks.
 */
function resolveWaveWithClosingReturns(wave) {
	if (
		wave?.closing_returns !== undefined &&
		!Array.isArray(wave.closing_returns)
	) {
		return { ok: false, wave };
	}
	const sessions = Array.isArray(wave?.sessions) ? wave.sessions : [];
	const hasWaveClosing =
		Array.isArray(wave?.closing_returns) && wave.closing_returns.length > 0;
	const hasSessionClosing = sessions.some(
		(session) => session && session.closing_return !== undefined,
	);
	if (!hasWaveClosing && !hasSessionClosing) {
		return { ok: true, wave };
	}
	const declared = new Set(
		Array.isArray(wave?.required_sessions) ? wave.required_sessions : [],
	);
	const byAuthor = new Map();
	for (const cr of wave.closing_returns || []) {
		if (!cr || typeof cr !== "object" || Array.isArray(cr))
			return { ok: false, wave };
		if (!nonempty(cr.author) || !declared.has(cr.author))
			return { ok: false, wave };
		if (byAuthor.has(cr.author)) return { ok: false, wave };
		byAuthor.set(cr.author, cr);
	}
	for (const session of sessions) {
		if (!session || session.closing_return === undefined) continue;
		const cr = session.closing_return;
		if (!cr || typeof cr !== "object" || Array.isArray(cr))
			return { ok: false, wave };
		if (
			!nonempty(cr.author) ||
			cr.author !== session.session ||
			!declared.has(cr.author)
		) {
			return { ok: false, wave };
		}
		if (byAuthor.has(cr.author)) return { ok: false, wave };
		byAuthor.set(cr.author, cr);
	}
	for (const [author, cr] of byAuthor.entries()) {
		const session = sessions.find((item) => item?.session === author);
		if (!session || !sameCandidate(session, session))
			return { ok: false, wave };
		const priorAllowed =
			session.verdict === "GAPS" ||
			POLICY.planning_session_ready_verdicts.includes(session.verdict);
		if (!priorAllowed) return { ok: false, wave };
		if (!nonempty(cr.reason)) return { ok: false, wave };
		if (
			!Array.isArray(cr.items) ||
			cr.items.length === 0 ||
			!cr.items.every(nonempty)
		) {
			return { ok: false, wave };
		}
		if (!sameCandidate(cr.candidate, cr.candidate)) return { ok: false, wave };
		if (!POLICY.planning_session_ready_verdicts.includes(cr.verdict)) {
			return { ok: false, wave };
		}
		// The legacy CANDIDATE_READY closing verdict carried no external-item report.
		if (
			cr.verdict === "CANDIDATE_READY" &&
			cr.external_open_items !== undefined
		) {
			return { ok: false, wave };
		}
	}
	const normalizedSessions = sessions.map((session) => {
		if (!session || !byAuthor.has(session.session)) return session;
		const cr = byAuthor.get(session.session);
		const { candidate_ref, candidate_revision, candidate_digest } =
			cr.candidate;
		const reports = [
			session.external_open_items,
			cr.external_open_items,
		].filter((items) => items !== undefined);
		const externalItems = reports.every(Array.isArray) ? reports.flat() : null;
		return {
			session: session.session,
			candidate_ref,
			candidate_revision,
			candidate_digest,
			verdict: cr.verdict,
			inputs: cr.inputs,
			adopted_to: cr.adopted_to,
			...(reports.length > 0 ? { external_open_items: externalItems } : {}),
		};
	});
	return { ok: true, wave: { ...wave, sessions: normalizedSessions } };
}

/**
 * #205: the declared planning sessions of the one planning wave. The wave
 * declares exactly the profile-enabled specialist sessions the task needs
 * (possibly none); no session is unconditionally required and final Planning
 * and Design is the Planning Orchestrator's own procedure, not a session.
 * Every declared session must have returned a ready verdict for the candidate
 * identity before review opens or the final freeze passes; a pending or
 * incomplete return stays a gap. Returns null when complete, else a typed
 * { outcome, reason }. Shared with plan-package.cjs.
 */
function planningSessionsVerdict(
	wave,
	candidate,
	inputDigests,
	{ requireSnapshot = true, dir = null, historical = false } = {},
) {
	if (!wave || typeof wave !== "object") {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		};
	}
	const declared = wave?.required_sessions;
	const known = [
		...POLICY.planning_sessions_required,
		...POLICY.planning_sessions_optional,
	];
	if (
		!Array.isArray(declared) ||
		new Set(declared).size !== declared.length ||
		declared.some((name) => !known.includes(name)) ||
		POLICY.planning_sessions_required.some((name) => !declared.includes(name))
	) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "planning_sessions_invalid",
		};
	}
	const resolved = resolveWaveWithClosingReturns(wave);
	if (!resolved.ok) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		};
	}
	const sessions = Array.isArray(resolved.wave.sessions)
		? resolved.wave.sessions
		: [];
	const names = sessions.map((session) => session?.session);
	if (
		new Set(names).size !== names.length ||
		names.some((name) => !declared.includes(name))
	) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "planning_sessions_invalid",
		};
	}
	// An adoption preserves the source return; its consumed inputs must resolve
	// unchanged in the snapshot bound to the target candidate's manifest digest.
	const validInputRow = (row) =>
		nonempty(row?.path) &&
		/^[0-9a-f]{64}$/.test(row?.sha256) &&
		(row?.git_blob === undefined ||
			/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(row.git_blob));
	const snapshotBound =
		Array.isArray(inputDigests) &&
		inputDigests.length > 0 &&
		inputDigests.every(validInputRow) &&
		new Set(inputDigests.map((row) => row.path)).size === inputDigests.length &&
		crypto
			.createHash("sha256")
			.update(inputDigests.map((row) => row.sha256).join("\n"))
			.digest("hex") === candidate?.candidate_digest;
	if (
		resolved.wave.edit_records !== undefined &&
		!Array.isArray(resolved.wave.edit_records)
	) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		};
	}
	const inputMatchesOrMechanical = (input) => {
		const row = inputDigests.find((item) => item.path === input?.path);
		if (!row) return false;
		if (row.sha256 === input?.sha256) return true;
		return validMechanicalEditPath(
			input,
			row,
			inputDigests,
			resolved.wave.edit_records,
			dir,
			historical,
		);
	};
	const adopted = (session) =>
		sameCandidate(session, session) &&
		sameCandidate(session.adopted_to, candidate) &&
		Array.isArray(session.inputs) &&
		session.inputs.length > 0 &&
		session.inputs.every(validInputRow) &&
		(!requireSnapshot ||
			(snapshotBound && session.inputs.every(inputMatchesOrMechanical)));
	const returned = declared.every((name) => {
		const session = sessions.find((item) => item?.session === name);
		return (
			session &&
			nonempty(session.verdict) &&
			POLICY.planning_session_ready_verdicts.includes(session.verdict) &&
			(sameCandidate(session, candidate) || adopted(session))
		);
	});
	if (!returned) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		};
	}
	const waveClosures = resolved.wave.external_closures;
	if (waveClosures !== undefined && !Array.isArray(waveClosures)) {
		return { outcome: "NEEDS_MORE_EVIDENCE", reason: "external_items_open" };
	}
	const closes = (closure, item) =>
		closure?.id === item.id &&
		closure.owner === item.owner &&
		closure.status === "closed" &&
		closure.closed_by === item.owner;
	for (const name of declared) {
		const session = sessions.find((item) => item?.session === name);
		if (!session || session.external_open_items === undefined) continue;
		if (!Array.isArray(session.external_open_items)) {
			return { outcome: "NEEDS_MORE_EVIDENCE", reason: "external_items_open" };
		}
		const items = session.external_open_items;
		if (
			items.some(
				(item) =>
					!item ||
					typeof item !== "object" ||
					Array.isArray(item) ||
					!nonempty(item.id) ||
					!nonempty(item.owner) ||
					!nonempty(item.summary) ||
					!["open", "closed"].includes(item.status) ||
					item.owner === session.session,
			) ||
			items.some(
				(item) =>
					!items.some((closure) => closes(closure, item)) &&
					!waveClosures?.some((closure) => closes(closure, item)),
			)
		) {
			return { outcome: "NEEDS_MORE_EVIDENCE", reason: "external_items_open" };
		}
	}
	return null;
}

/**
 * #303: the last review round the owner has allowed. Each round beyond the
 * budget needs its own row, numbered in sequence and naming the owner decision.
 */
function authorizedReviewRounds(rows) {
	let allowed = POLICY.review_rounds;
	for (const row of Array.isArray(rows) ? rows : []) {
		if (row?.round_number !== allowed + 1 || !nonempty(row.owner_decision))
			break;
		allowed += 1;
	}
	return allowed;
}

/** #303: verified repairs link the candidate the sessions returned for to this one. */
function repairsReach(basis, candidate, roundNumber) {
	if (!basis || typeof basis !== "object" || Array.isArray(basis)) return false;
	if (!Array.isArray(basis.repairs)) return false;
	const basisRound =
		basis.round_number === undefined
			? POLICY.review_rounds
			: basis.round_number;
	if (
		!Number.isInteger(basisRound) ||
		basisRound < 1 ||
		basisRound >= roundNumber
	)
		return false;
	if (
		basis.repairs.length >
		(roundNumber - basisRound) * POLICY.aggregated_repairs_max
	)
		return false;
	let at = basis.candidate;
	for (const repair of basis.repairs) {
		if (
			!sameCandidate(repair?.from_candidate, at) ||
			repair.deterministic_gate !== "PASS"
		)
			return false;
		at = repair.to_candidate;
	}
	return sameCandidate(at, candidate);
}

function evaluatePlanningReview(input, { historical = false } = {}) {
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_review_missing",
		};
	}
	// DES-136.01: the owner-review gate is unreachable until the DoD Manifest
	// projection and its rendered HTML both exist.
	if (!manifestGenerated(input)) {
		return { outcome: "NEEDS_MORE_EVIDENCE", reason: "manifest_not_generated" };
	}
	if (input.correction_id !== undefined && !nonempty(input.correction_id)) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "correction_id_invalid",
		};
	}
	// #69: a specification Journey gates its requirement register at planning;
	// existence on disk is checked by hooks/plan-package.cjs at the freeze.
	if (
		input.journey_type === "specification" &&
		!(
			typeof input.requirement_register === "string" &&
			input.requirement_register.endsWith(".sdoc")
		)
	) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "missing_requirement_register",
		};
	}
	// #205: the review never opens while a declared planning session is out.
	// #303: an extra round reviews a repaired candidate; session_basis names the
	// reviewed candidate the sessions returned for and the repairs since.
	const basis =
		input.round_number > POLICY.review_rounds ? input.session_basis : undefined;
	if (basis && !repairsReach(basis, input.candidate, input.round_number)) {
		return {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		};
	}
	const sessions = planningSessionsVerdict(
		input.planning_wave,
		basis ? basis.candidate : input.candidate,
		basis ? basis.input_digests : input.input_digests,
		{ dir: input.plan_dir, historical: historical || Boolean(basis) },
	);
	if (sessions) return sessions;
	const slots = Array.isArray(input.reviewer_slots) ? input.reviewer_slots : [];
	const ids = slots.map((slot) => slot?.slot_id);
	const primaryRoutes = slots.map((slot) => slot?.primary_route_ref);
	if (
		slots.length < POLICY.reviewer_slots_min ||
		slots.length > POLICY.reviewer_slots_max ||
		ids.some((id) => typeof id !== "string" || !id) ||
		new Set(ids).size !== ids.length ||
		new Set(primaryRoutes).size !== primaryRoutes.length ||
		slots.some(
			(slot) =>
				typeof slot.primary_route_ref !== "string" ||
				!slot.primary_route_ref ||
				!Array.isArray(slot.fallback_route_refs),
		)
	) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "slot_binding_invalid",
		};
	}
	// #304: checked before the review runs; a finished review is never reopened.
	if (
		input.reviewer_repair?.enabled === true &&
		!(input.completed_rounds >= input.round_number)
	) {
		const hasInputs =
			Array.isArray(input.input_digests) &&
			input.input_digests.some((row) => validPath(row?.path));
		const missing_paths = missingRepairPaths(input);
		if (missing_paths.length || !hasInputs)
			return {
				outcome: "NEEDS_MORE_EVIDENCE",
				reason: "repair_paths_incomplete",
				missing_paths,
			};
	}
	if (slots.some((slot) => slot.exhausted === true)) {
		return {
			outcome: POLICY.slot_exhaustion_outcome,
			reason: "reviewer_slot_exhausted",
		};
	}
	const allowedRounds = authorizedReviewRounds(input.owner_authorized_rounds);
	const round = input.round_number;
	if (
		!Number.isInteger(round) ||
		round < 1 ||
		round > allowedRounds ||
		input.completed_rounds > allowedRounds
	) {
		return { outcome: "HALT", reason: "review_round_limit" };
	}
	if (input.completed_rounds === round - 1) {
		return { outcome: "NEEDS_MORE_EVIDENCE", reason: "review_round_pending" };
	}
	if (input.completed_rounds !== round) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "review_round_invalid",
		};
	}
	if (
		POLICY.automatic_rereview === "prohibited" &&
		(input.automatic_rereview_requested === true ||
			(input.review_after_repair === true && round <= POLICY.review_rounds))
	) {
		return {
			outcome: "OWNER_AMENDMENT_REQUIRED",
			reason: "automatic_rereview_prohibited",
		};
	}
	const receipts = Array.isArray(input.receipts) ? input.receipts : [];
	const receiptIds = receipts.map((receipt) => receipt?.slot_id);
	const selectedRoutes = receipts.map((receipt) => receipt?.selected_route_ref);
	if (
		receipts.length !== slots.length ||
		new Set(receiptIds).size !== receiptIds.length ||
		new Set(selectedRoutes).size !== selectedRoutes.length ||
		!input.candidate ||
		receipts.some((receipt) => {
			const slot = slots.find((item) => item.slot_id === receipt?.slot_id);
			return (
				!slot ||
				![slot.primary_route_ref, ...slot.fallback_route_refs].includes(
					receipt.selected_route_ref,
				) ||
				receipt.independent !== POLICY.independence_required ||
				receipt.findings_isolated !==
					POLICY.isolated_findings_until_aggregation ||
				!sameCandidate(receipt, input.candidate)
			);
		})
	) {
		return { outcome: "HALT", reason: "candidate_or_independence_mismatch" };
	}
	if (input.aggregation_complete !== true) {
		return { outcome: "NEEDS_MORE_EVIDENCE", reason: "aggregation_pending" };
	}
	const repairs = Number(input.aggregated_repairs || 0);
	if (
		!Number.isInteger(repairs) ||
		repairs < 0 ||
		repairs > POLICY.aggregated_repairs_max
	) {
		return { outcome: "HALT", reason: "aggregated_repair_limit" };
	}
	if (
		repairs === 1 &&
		input.deterministic_gate !== POLICY.post_repair_gate.split("_")[1]
	) {
		return {
			outcome: "HALT",
			reason: "deterministic_post_repair_gate_required",
		};
	}
	return {
		outcome: "PASS",
		reason: repairs ? "repair_gate_passed" : "review_aggregated",
	};
}

module.exports = {
	POLICY,
	authorizedReviewRounds,
	evaluatePlanningReview,
	missingRepairPaths,
	planningSessionsVerdict,
	repoRoot,
	sameCandidate,
};
