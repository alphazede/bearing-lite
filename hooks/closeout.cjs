#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { ownerWaitMetrics } = require("./owner-stops.cjs");

/**
 * Bearing Lite return/closeout adapter (CONTRACT-HOOK-01).
 * Advisory for ordinary handoff reminders; may BLOCK only protected completion.
 * Infrastructure failure fails open as UNAVAILABLE and never fabricates BLOCK.
 */

const HOOK_CLASS = "closeout";
const OUTCOMES = Object.freeze(["ADVISE", "REROUTE", "BLOCK", "UNAVAILABLE"]);
const ENFORCEMENT = "procedural";
const { evaluatePlanningReview, repoRoot } = require("./planning-review.cjs");
const { evaluateScribeCoverage } = require("./scribe-coverage.cjs");
const {
	checkEvidence,
	hasStrandedCleanupState,
	resolveBuildRoot,
	supersededOutputs,
} = require("./evidence-storage.cjs");
const { readLiveWave } = require("./plan-package.cjs");

const MANIFEST_NAME = /^(?:[A-Za-z0-9._-]+-dod-manifest|review)\.html$/;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

const HANDOFF_FIELDS = Object.freeze([
	"verdict",
	"candidate_ref",
	"changed_paths",
	"tests",
	"findings",
	"blocker",
]);

/** Closed role-return tokens. Task-block `outcome` is intent and cannot satisfy this. */
const VERDICT_VALUES = new Set([
	"ACCEPT",
	"ACCEPT_WITH_FINDINGS",
	"BLOCK",
	"CANDIDATE_READY",
	"FAIL",
	"GAPS",
	"NEEDS_MORE_EVIDENCE",
	"OWNER_DECISION_REQUIRED",
	"PARTIAL",
	"PASS",
	"READY",
	"REPAIR_REQUIRED",
	"REROUTED",
	"WAITING_ON",
]);

/** Closed verdicts that refuse protected completion (#55). */
const NEGATIVE_VERDICTS = new Set([
	"BLOCK",
	"FAIL",
	"GAPS",
	"NEEDS_MORE_EVIDENCE",
	"OWNER_DECISION_REQUIRED",
	"PARTIAL",
	"REPAIR_REQUIRED",
	"REROUTED",
	"WAITING_ON",
]);

const RECOVERY_UNAVAILABLE =
	"Report UNAVAILABLE, complete the handoff checklist manually, and do not request protected completion until required fields and assurance are present";
const RECOVERY_HANDOFF =
	"Complete the compact receipt (verdict, candidate_ref, changed_paths, tests, findings, blocker) in the project plan";
const RECOVERY_INVALID_VERDICT =
	"Replace verdict with a closed role-return token: " +
	[...VERDICT_VALUES].join(", ");
const RECOVERY_COMPLETE =
	"Handoff is complete; parent controller may advance using the project plan only (Orchestrator on a direct packet, Coordinator on a coordinator wave)";
const RECOVERY_BLOCK_COMPLETION =
	"Do not mark COMPLETE; restore missing assurance, candidate match, or handoff fields first. Repair and owner channels remain open";
const RECOVERY_STORAGE =
	"Move build output out of the evidence folder, and remove superseded outputs with node <plugin root>/tools/build-outputs.mjs clean --build-root <build root>";
const RECOVERY_CHANNEL =
	"Keep repair, status, owner communication, and safe rollback available; closeout does not block them";

const RECOVERY_FINAL_FREEZE_HANDOFF =
	"Return to planning. Run node <plugin root>/hooks/plan-package.cjs <plan dir> and record the final freeze receipt";
const RECOVERY_MANIFEST_NOT_DELIVERED =
	"Open the rendered DoD Manifest HTML in the owner's browser (Chrome when available), deliver the file via the harness, obtain owner confirmation naming the Manifest path and SHA-256, and record manifest_delivery";

const SAFE_CHANNELS = new Set([
	"repair",
	"status",
	"owner_communication",
	"safe_rollback",
]);

function isPlainObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function result(outcome, reason, recovery, extra) {
	const body = {
		hook_class: HOOK_CLASS,
		outcome,
		reason,
		recovery,
		enforcement: ENFORCEMENT,
	};
	if (
		extra &&
		typeof extra.protected_action === "string" &&
		extra.protected_action
	) {
		body.protected_action = extra.protected_action;
	}
	return body;
}

function unavailable(reason) {
	return result("UNAVAILABLE", reason, RECOVERY_UNAVAILABLE);
}

function normalizeAssurance(value) {
	if (
		value === undefined ||
		value === null ||
		value === "" ||
		value === "none"
	) {
		return [];
	}
	if (Array.isArray(value)) {
		return value.map(String).filter((s) => s && s !== "none");
	}
	return [String(value)].filter((s) => s && s !== "none");
}

function finalFreezeReceiptIssue(receipt) {
	if (
		receipt === undefined ||
		receipt === null ||
		(typeof receipt === "string" && !receipt.trim())
	)
		return "missing";
	const valid =
		isPlainObject(receipt) &&
		receipt.stage === "final" &&
		receipt.outcome === "PASS" &&
		typeof receipt.manifest_digest === "string" &&
		/^[0-9a-f]{64}$/i.test(receipt.manifest_digest) &&
		(receipt.findings === undefined ||
			(Array.isArray(receipt.findings) &&
				receipt.findings.every(
					(finding) => isPlainObject(finding) && finding.blocking === false,
				))) &&
		(receipt.exit_code === undefined || receipt.exit_code === 0);
	return valid ? null : "invalid";
}

function inspectHandoffFields(input) {
	const handoff = isPlainObject(input.handoff) ? input.handoff : input;
	const missing = [];
	const invalid = [];
	for (const field of HANDOFF_FIELDS) {
		const value = handoff[field];
		if (value === undefined || value === null) {
			missing.push(field);
			continue;
		}
		if (typeof value === "string" && value.trim() === "") {
			missing.push(field);
			continue;
		}
		if (
			field === "verdict" &&
			(typeof value !== "string" || !VERDICT_VALUES.has(value.trim()))
		) {
			invalid.push(field);
		}
	}
	// blocker may be the string "none"; that is present and valid.
	return { missing, invalid };
}

function findManifestDeliveryInJourney(journey) {
	if (!Array.isArray(journey.decisions)) return undefined;
	let legacy;
	for (let i = journey.decisions.length - 1; i >= 0; i -= 1) {
		const entry = journey.decisions[i];
		if (!isPlainObject(entry)) continue;
		if (entry.record_type === "owner_stop" && entry.class === "E") {
			return entry.status === "answered" ? entry.manifest_delivery : undefined;
		}
		if (
			legacy === undefined &&
			entry.record_type !== "owner_stop" &&
			entry.status === "confirmed"
		) {
			legacy = entry;
		}
	}
	return legacy?.manifest_delivery;
}

function resolveManifestDelivery(input) {
	const copies = [
		input.manifest_delivery,
		input.handoff?.manifest_delivery,
	].filter((delivery) => delivery !== undefined);
	if (!isPlainObject(input.journey)) return copies[0];
	// The Journey confirmation is authoritative; a handoff carries only a copy.
	const confirmed = findManifestDeliveryInJourney(input.journey);
	if (
		!isPlainObject(confirmed) ||
		copies.some(
			(copy) =>
				!isPlainObject(copy) ||
				copy.path !== confirmed.path ||
				copy.sha256 !== confirmed.sha256,
		)
	) {
		return undefined;
	}
	return confirmed;
}

function resolveManifestFileInPlanDir(planDir, deliveryPath) {
	if (typeof planDir !== "string" || !planDir.trim()) return null;
	const baseDir = fs.realpathSync(path.resolve(planDir));
	if (!fs.statSync(baseDir).isDirectory()) return null;
	const candidates = path.isAbsolute(deliveryPath)
		? [path.resolve(deliveryPath)]
		: [
				path.resolve(baseDir, deliveryPath),
				path.resolve(repoRoot(baseDir), deliveryPath),
			];
	const target = candidates.find((file) => path.dirname(file) === baseDir);
	if (!target || !MANIFEST_NAME.test(path.basename(target))) return null;
	const realFile = fs.realpathSync(target);
	if (path.dirname(realFile) !== baseDir || !fs.statSync(realFile).isFile()) {
		return null;
	}
	const implPath = path.join(baseDir, "implementation.json");
	if (fs.existsSync(implPath)) {
		const impl = JSON.parse(fs.readFileSync(implPath, "utf8"));
		const declared = impl?.dod_manifest?.output_name;
		if (
			typeof declared === "string" &&
			declared.trim() &&
			path.basename(realFile) !== declared.trim()
		) {
			return null;
		}
	}
	return realFile;
}

function manifestDeliveryIssue(input) {
	const delivery = resolveManifestDelivery(input);
	if (!isPlainObject(delivery)) return "manifest_not_delivered";
	if (typeof delivery.path !== "string" || !delivery.path.trim()) {
		return "manifest_not_delivered";
	}
	if (
		typeof delivery.sha256 !== "string" ||
		!SHA256_HEX.test(delivery.sha256.trim())
	) {
		return "manifest_not_delivered";
	}
	if (
		delivery.opened_in !== undefined &&
		(typeof delivery.opened_in !== "string" || !delivery.opened_in.trim())
	) {
		return "manifest_not_delivered";
	}
	if (
		delivery.delivered_at !== undefined &&
		(typeof delivery.delivered_at !== "string" || !delivery.delivered_at.trim())
	) {
		return "manifest_not_delivered";
	}
	if (input.plan_dir !== undefined) {
		try {
			const file = resolveManifestFileInPlanDir(
				input.plan_dir,
				delivery.path.trim(),
			);
			if (!file) return "manifest_not_delivered";
			const actualSha = crypto
				.createHash("sha256")
				.update(fs.readFileSync(file))
				.digest("hex");
			if (actualSha !== delivery.sha256.trim().toLowerCase()) {
				return "manifest_not_delivered";
			}
		} catch {
			return "manifest_not_delivered";
		}
	}
	return null;
}

/**
 * Storage left behind at Lifecycle close (#301). Reports only the paths the
 * caller names; a path that cannot be read blocks instead of passing.
 */
function storageIssues(input) {
	const issues = { blockers: [] };
	const evidenceDirs = [];
	if (input.evidence_dir !== undefined) {
		for (const dir of [].concat(input.evidence_dir)) {
			if (typeof dir === "string" && dir.trim()) {
				try {
					evidenceDirs.push(fs.realpathSync(path.resolve(dir)));
				} catch {
					evidenceDirs.push(path.resolve(dir));
				}
			}
		}
		try {
			const checked = checkEvidence(input.evidence_dir, {
				maxMb: input.evidence_max_mb,
			});
			if (checked.outcome !== "PASS") {
				const codes = new Set(checked.findings.map((entry) => entry.code));
				issues.blockers.push("evidence_storage:" + [...codes].join(","));
				issues.evidence_storage = checked;
			}
		} catch {
			issues.blockers.push("evidence_storage:unreadable");
		}
	}
	if (input.build_root !== undefined) {
		try {
			const root = resolveBuildRoot(input.build_root);
			if (
				evidenceDirs.some(
					(ev) =>
						root === ev ||
						root.startsWith(ev + path.sep) ||
						ev.startsWith(root + path.sep),
				)
			) {
				issues.blockers.push("build_root_inside_evidence");
			}
			if (hasStrandedCleanupState(root)) {
				issues.blockers.push("stranded_cleanup_state");
			}
			const left = supersededOutputs(root);
			if (left.length)
				issues.blockers.push("superseded_build_outputs:" + left.length);
		} catch {
			issues.blockers.push("build_root_unreadable");
		}
	}
	return issues;
}

/**
 * @param {unknown} input
 */
function evaluate(input) {
	try {
		if (input === undefined || input === null) {
			return unavailable("missing_input");
		}
		if (typeof input === "string") {
			try {
				input = JSON.parse(input);
			} catch {
				return unavailable("malformed_input");
			}
		}
		if (!isPlainObject(input)) {
			return unavailable("malformed_input");
		}

		if (input.infrastructure_failure) {
			return unavailable(
				String(input.infrastructure_failure) || "infrastructure_failure",
			);
		}

		if (
			SAFE_CHANNELS.has(input.channel) ||
			SAFE_CHANNELS.has(input.action_kind)
		) {
			return result("ADVISE", "channel_open", RECOVERY_CHANNEL);
		}

		// Explicit invocation by Router; native Stop mappings do not supply Journey JSON.
		if (input.action_kind === "owner_wait_summary") {
			if (
				input.mode === "protected_completion" ||
				input.protected_completion === true
			) {
				return unavailable("owner_wait_summary_is_not_completion");
			}
			try {
				const metrics = ownerWaitMetrics(input.journey, input.as_of);
				return {
					...result(
						"ADVISE",
						"owner_wait:" + metrics.status,
						"Render metrics and coverage in the wave or closeout receipt; no authority is granted",
					),
					owner_wait: metrics,
				};
			} catch {
				return unavailable("owner_wait_records_invalid");
			}
		}

		const scribeOnly = input.action_kind === "scribe_coverage";
		const scribeCoverage =
			scribeOnly || isPlainObject(input.journey)
				? evaluateScribeCoverage(input)
				: null;
		const protectedCompletion =
			input.mode === "protected_completion" ||
			input.protected_completion === true;
		const planningHandoff =
			input.mode === "handoff" && (scribeOnly || !protectedCompletion);

		let freezeReceipt;
		if (planningHandoff) {
			if (scribeCoverage && scribeCoverage.outcome !== "PASS") {
				return {
					...result(
						"REROUTE",
						"handoff_refused:scribe_" +
							scribeCoverage.outcome +
							":" +
							scribeCoverage.reason,
						"Pause the handoff until coverage passes. " +
							scribeCoverage.recovery,
					),
					scribe_coverage: scribeCoverage,
				};
			}
			freezeReceipt =
				input.final_freeze_receipt !== undefined
					? input.final_freeze_receipt
					: isPlainObject(input.handoff)
						? input.handoff.final_freeze_receipt
						: undefined;
			const issue = finalFreezeReceiptIssue(freezeReceipt);
			if (issue) {
				return result(
					"REROUTE",
					"handoff_refused:final_freeze_receipt_" + issue,
					RECOVERY_FINAL_FREEZE_HANDOFF,
				);
			}
		}

		if (scribeOnly) {
			return {
				...result(
					"ADVISE",
					"scribe_coverage:" +
						scribeCoverage.outcome +
						":" +
						scribeCoverage.reason,
					scribeCoverage.recovery,
				),
				scribe_coverage: scribeCoverage,
			};
		}

		const planningVerdict = input.planning_review
			? evaluatePlanningReview(input.planning_review)
			: null;

		const { missing, invalid } = inspectHandoffFields(input);
		const required = normalizeAssurance(input.required_assurance);
		const accepted = Array.isArray(input.assurance_accepted)
			? input.assurance_accepted.map(String)
			: [];
		const missingAssurance = required.filter(
			(role) => !accepted.includes(role),
		);
		// Protected completion requires explicit same-candidate proof; omit/false fail closed.
		// Advisory closeout never uses this flag for outcome selection.
		const candidateMatched = input.candidate_matched === true;
		const unresolvedBlocker =
			input.unresolved_blocker === true ||
			(typeof input.blocker === "string" &&
				input.blocker.trim() &&
				input.blocker.trim() !== "none");

		if (protectedCompletion) {
			const blockers = [];
			const handoffProblems = [...missing, ...invalid];
			if (handoffProblems.length > 0)
				blockers.push("handoff:" + handoffProblems.join(","));
			const verdict = String(
				(isPlainObject(input.handoff) ? input.handoff : input).verdict ?? "",
			).trim();
			if (NEGATIVE_VERDICTS.has(verdict)) blockers.push("verdict:" + verdict);
			if (missingAssurance.length > 0) {
				blockers.push("assurance:" + missingAssurance.join(","));
			}
			if (!candidateMatched) blockers.push("candidate_mismatch");
			if (unresolvedBlocker) blockers.push("unresolved_blocker");
			if (planningVerdict && planningVerdict.outcome !== "PASS") {
				blockers.push("planning_review:" + planningVerdict.outcome);
			}
			if (scribeCoverage && scribeCoverage.outcome !== "PASS") {
				blockers.push(
					"scribe:" + scribeCoverage.outcome + ":" + scribeCoverage.reason,
				);
			}
			const storage = storageIssues(input);
			blockers.push(...storage.blockers);

			if (blockers.length > 0) {
				return {
					...result(
						"BLOCK",
						"protected_completion_invalid:" + blockers.join("+"),
						storage.blockers.length
							? RECOVERY_BLOCK_COMPLETION + ". " + RECOVERY_STORAGE
							: RECOVERY_BLOCK_COMPLETION,
						{ protected_action: "completion" },
					),
					...(storage.evidence_storage
						? { evidence_storage: storage.evidence_storage }
						: {}),
				};
			}

			return result("ADVISE", "protected_completion_ready", RECOVERY_COMPLETE, {
				protected_action: "completion",
			});
		}

		if (planningVerdict) {
			return result(
				planningVerdict.outcome === "PASS" ? "ADVISE" : "REROUTE",
				"planning_review:" +
					planningVerdict.outcome +
					":" +
					planningVerdict.reason,
				planningVerdict.outcome === "PASS"
					? "Planning-review record is complete; continue to the integrated owner gate"
					: "Keep dispatch closed and complete, repair, or amend the planning-review record",
			);
		}

		if (scribeCoverage && scribeCoverage.outcome !== "PASS") {
			return result(
				"REROUTE",
				"scribe_coverage:" +
					scribeCoverage.outcome +
					":" +
					scribeCoverage.reason,
				scribeCoverage.recovery,
			);
		}

		// Advisory closeout: never BLOCK.
		const hasHandoffEnvelope =
			isPlainObject(input.handoff) ||
			HANDOFF_FIELDS.some((field) => input[field] !== undefined);
		if (missing.length > 0 && (!planningHandoff || hasHandoffEnvelope)) {
			return result(
				"ADVISE",
				"handoff_incomplete:" + missing.join(","),
				RECOVERY_HANDOFF,
			);
		}

		if (invalid.length > 0) {
			return result(
				"ADVISE",
				"handoff_invalid:" + invalid.join(","),
				RECOVERY_INVALID_VERDICT,
			);
		}

		if (missingAssurance.length > 0) {
			return result(
				"ADVISE",
				"assurance_pending:" + missingAssurance.join(","),
				"Do not request protected completion until assurance roles accept the same candidate: " +
					missingAssurance.join(", "),
			);
		}

		const findings = [];
		let liveWave;
		if (planningHandoff) {
			if (input.plan_dir !== undefined) {
				liveWave = readLiveWave(input.plan_dir, findings);
			} else if (Array.isArray(freezeReceipt.live_wave?.waves)) {
				liveWave = { waves: freezeReceipt.live_wave.waves };
			}
		}
		if (findings.length) {
			return {
				...result(
					"REROUTE",
					"handoff_refused:final_freeze_receipt_invalid:" + findings[0].code,
					RECOVERY_FINAL_FREEZE_HANDOFF,
				),
				live_wave: liveWave,
				findings,
			};
		}
		if (planningHandoff) {
			const deliveryIssue = manifestDeliveryIssue(input);
			if (deliveryIssue) {
				return result(
					"REROUTE",
					"handoff_refused:" + deliveryIssue,
					RECOVERY_MANIFEST_NOT_DELIVERED,
				);
			}
		}
		return {
			...result("ADVISE", "handoff_complete", RECOVERY_COMPLETE),
			...(planningHandoff && scribeCoverage
				? { scribe_coverage: scribeCoverage }
				: {}),
			...(liveWave ? { live_wave: liveWave } : {}),
		};
	} catch {
		return unavailable("adapter_exception");
	}
}

function readStdinSync() {
	try {
		return require("node:fs").readFileSync(0, "utf8");
	} catch (err) {
		const code = err && err.code;
		if (code === "EAGAIN" || code === "EOF") return "";
		throw err;
	}
}

function main() {
	let raw = "";
	try {
		raw = readStdinSync();
	} catch {
		process.stdout.write(
			JSON.stringify(unavailable("stdin_read_failure")) + "\n",
		);
		process.exit(0);
		return;
	}

	const trimmed = raw.trim();
	if (!trimmed) {
		process.stdout.write(JSON.stringify(unavailable("missing_input")) + "\n");
		process.exit(0);
		return;
	}

	let parsed;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		process.stdout.write(JSON.stringify(unavailable("malformed_input")) + "\n");
		process.exit(0);
		return;
	}

	process.stdout.write(JSON.stringify(evaluate(parsed)) + "\n");
	process.exit(0);
}

module.exports = {
	HOOK_CLASS,
	OUTCOMES,
	ENFORCEMENT,
	HANDOFF_FIELDS,
	VERDICT_VALUES,
	NEGATIVE_VERDICTS,
	evaluate,
};

if (require.main === module) {
	main();
}
