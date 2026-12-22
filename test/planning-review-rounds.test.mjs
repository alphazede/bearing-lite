/**
 * #303: the final freeze records planning review rounds the owner approved
 * beyond the budget, and still halts on a round nobody approved.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import planPackage from "../hooks/plan-package.cjs";
import planningReview from "../hooks/planning-review.cjs";

const { freeze } = planPackage;
const { evaluatePlanningReview } = planningReview;
const corpus = JSON.parse(
	readFileSync(
		new URL("./fixtures/planning-repair-package.json", import.meta.url),
		"utf8",
	),
);
const NAMES = ["mbse", "integration_test"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const copy = (value) => structuredClone(value);

/**
 * A package that ran `rounds` review rounds, each with one repair. Specialists
 * returned once, for the first reviewed candidate, unless `resubmit` is set.
 */
function fixture(
	t,
	{ rounds = 3, resubmit = false, lastRepaired = true } = {},
) {
	const dir = mkdtempSync(path.join(tmpdir(), "review-rounds-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(path.join(dir, ".git"), "synthetic repository marker");
	mkdirSync(path.join(dir, "gate-evidence"));
	writeFileSync(
		path.join(dir, "review.html"),
		"<!doctype html><title>DoD</title>",
	);
	const doc = copy(corpus.implementation);
	const seit = copy(corpus.seit);
	let plan = "# Plan\n";
	const candidateAt = (revision) => {
		writeFileSync(path.join(dir, "plan.md"), plan);
		seit.source_baseline.planning_inputs = [
			{ path: "plan.md", sha256: sha(plan) },
		];
		const bytes = JSON.stringify(seit);
		writeFileSync(path.join(dir, "seit.json"), bytes);
		const input_digests = [
			...copy(seit.source_baseline.planning_inputs),
			{ path: "seit.json", sha256: sha(bytes) },
		];
		return {
			input_digests,
			candidate: {
				candidate_ref: "plan",
				candidate_revision: `r${revision}`,
				candidate_digest: sha(
					input_digests.map((row) => row.sha256).join("\n"),
				),
			},
		};
	};
	const sessionsFor = ({ candidate, input_digests }) =>
		NAMES.map((session) => ({
			session,
			...candidate,
			verdict: "READY",
			inputs: [copy(input_digests[0])],
		}));

	const reviews = [];
	const entries = [];
	let current = candidateAt(1);
	const first = current;
	let sessions = sessionsFor(first);
	for (let number = 1; number <= rounds; number++) {
		if (resubmit && number > 1) sessions = sessionsFor(current);
		const repaired = number < rounds || lastRepaired;
		reviews.push({
			candidate: copy(current.candidate),
			input_digests: copy(current.input_digests),
			planning_wave: { required_sessions: NAMES, sessions: copy(sessions) },
			dod_manifest: { output_name: "review.html" },
			reviewer_slots: [
				{
					slot_id: "one",
					primary_route_ref: "independent-route",
					fallback_route_refs: [],
				},
			],
			round_number: number,
			completed_rounds: number,
			receipts: [
				{
					slot_id: "one",
					selected_route_ref: "independent-route",
					...current.candidate,
					independent: true,
					findings_isolated: true,
					verdict: repaired ? "REPAIR_REQUIRED" : "ACCEPT",
				},
			],
			aggregation_complete: true,
			aggregated_repairs: 0,
		});
		const entry = {
			...(number > 1
				? { round_number: number, owner_decision: `OD-ROUND-${number}` }
				: {}),
			...(resubmit && number > 1 ? { sessions: copy(sessions) } : {}),
			repairs: repaired ? 1 : 0,
		};
		if (repaired) {
			plan += `Repair from round ${number}.\n`;
			const next = candidateAt(number + 1);
			entry.repair = {
				from_candidate: copy(current.candidate),
				to_candidate: copy(next.candidate),
				deterministic_gate: "PASS",
			};
			current = next;
		}
		entries.push(entry);
	}
	const save = () => {
		for (const [index, review] of reviews.entries()) {
			const file = `gate-evidence/planning-review-${index + 1}.json`;
			const bytes = JSON.stringify(review);
			writeFileSync(path.join(dir, file), bytes);
			entries[index].review_receipt = { path: file, sha256: sha(bytes) };
		}
	};
	save();
	const [budgeted, ...extra] = entries;
	const wave = {
		required_sessions: NAMES,
		sessions: sessionsFor(first),
		reviews: 1,
		closure: "deterministic_PASS",
		candidate_digest: current.candidate.candidate_digest,
		closing_candidate: copy(current.candidate),
	};
	doc.journey_settings.planning_wave = wave;
	doc.journey_settings.planning_review = {
		candidate_digest: current.candidate.candidate_digest,
	};
	return {
		dir,
		doc,
		wave,
		reviews,
		extra,
		first,
		save,
		run(stage = "final") {
			Object.assign(wave, budgeted);
			if (extra.length) wave.owner_authorized_rounds = extra;
			writeFileSync(path.join(dir, "implementation.json"), JSON.stringify(doc));
			return freeze(dir, { stage });
		},
	};
}

function rejects(result, code, reason, round_number) {
	assert.equal(result.outcome, "FAIL", JSON.stringify(result));
	assert.ok(
		result.findings.some(
			(finding) =>
				finding.code === code &&
				(reason === undefined || finding.reason === reason) &&
				(round_number === undefined || finding.round_number === round_number),
		),
		JSON.stringify(result.findings),
	);
}

describe("#303 owner-authorized planning review rounds", () => {
	for (const rounds of [2, 3]) {
		it(`freezes ${rounds} rounds that each carry an owner decision, a receipt and a verified repair`, (t) => {
			const result = fixture(t, { rounds }).run();
			assert.deepEqual(result.findings, []);
			assert.equal(result.outcome, "PASS");
		});
	}

	it("freezes when the last extra round accepts without a repair", (t) => {
		assert.deepEqual(fixture(t, { lastRepaired: false }).run().findings, []);
	});

	it("freezes when the specialists returned again for an extra round", (t) => {
		const fx = fixture(t, { resubmit: true });
		assert.deepEqual(fx.run().findings, []);
		fx.extra[1].sessions[0].verdict = "GAPS";
		rejects(fx.run(), "planning_wave_session_provenance_mismatch");
	});

	for (const [name, mutate] of [
		["missing", (row) => delete row.owner_decision],
		["blank", (row) => Object.assign(row, { owner_decision: "  " })],
		["not text", (row) => Object.assign(row, { owner_decision: true })],
	]) {
		it(`halts with review_round_limit when an extra round's owner decision is ${name}`, (t) => {
			const fx = fixture(t);
			mutate(fx.extra[1]);
			const result = fx.run();
			rejects(result, "planning_wave_review_invalid", "review_round_limit", 3);
		});
	}

	it("halts with review_round_limit when a later round is recorded with no authorization at all", (t) => {
		const fx = fixture(t, { rounds: 1 });
		fx.reviews[0].round_number = 2;
		fx.reviews[0].completed_rounds = 2;
		fx.save();
		rejects(fx.run(), "planning_wave_review_invalid", "review_round_limit");
		// The review record cannot authorize itself: the wave holds the decision.
		fx.reviews[0].owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-SELF" },
		];
		fx.save();
		rejects(fx.run(), "planning_wave_review_invalid", "review_round_limit");
	});

	it("halts when the extra rounds are out of sequence", (t) => {
		const fx = fixture(t);
		fx.extra.reverse();
		rejects(fx.run(), "planning_wave_review_invalid", "review_round_limit", 2);
	});

	it("requires a receipt for every recorded round", (t) => {
		const fx = fixture(t);
		delete fx.extra[0].review_receipt;
		rejects(fx.run(), "planning_wave_review_invalid", "receipt_missing", 2);
	});

	it("rejects one round's receipt reused for another round", (t) => {
		const fx = fixture(t);
		fx.extra[1].review_receipt = copy(fx.extra[0].review_receipt);
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"review_round_mismatch",
			3,
		);
	});

	it("requires deterministic closure of every round's repair", (t) => {
		const fx = fixture(t);
		fx.extra[0].repair.deterministic_gate = "FAIL";
		rejects(fx.run(), "planning_wave_repair_lineage_invalid", undefined, 2);
		fx.extra[0].repair.deterministic_gate = "PASS";
		fx.extra[1].repairs = 0;
		delete fx.extra[1].repair;
		rejects(fx.run(), "planning_wave_repair_lineage_invalid", undefined, 3);
	});

	it("keeps one repair per round", (t) => {
		const fx = fixture(t);
		fx.extra[0].repairs = 2;
		rejects(fx.run(), "planning_wave_repair_limit", undefined, 2);
	});

	it("rejects a round that reviewed something other than the previous round's result", (t) => {
		const fx = fixture(t);
		const stale = copy(fx.first.candidate);
		fx.reviews[1].candidate = stale;
		Object.assign(fx.reviews[1].receipts[0], stale);
		fx.save();
		rejects(fx.run(), "planning_wave_repair_lineage_invalid", undefined, 1);
	});

	it("rejects a review record that names a different owner decision", (t) => {
		const fx = fixture(t, { rounds: 2 });
		fx.reviews[1].owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-OTHER" },
		];
		fx.save();
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorization_mismatch",
			2,
		);
	});

	it("rejects extra rounds on an unrequested review and a malformed list", (t) => {
		const fx = fixture(t);
		fx.wave.owner_authorized_rounds = { 2: "OD" };
		fx.extra.length = 0;
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorized_rounds_invalid",
		);
		const unrequested = fixture(t);
		unrequested.wave.review_requested = false;
		rejects(
			unrequested.run(),
			"planning_wave_review_invalid",
			"unrequested_review_evidence",
		);
	});

	it("opens an authorized extra round before it runs, and only then", (t) => {
		const fx = fixture(t, { rounds: 2, lastRepaired: false });
		fx.run();
		const next = {
			...fx.reviews[1],
			plan_dir: fx.dir,
			completed_rounds: 1,
			receipts: [],
			review_after_repair: true,
			session_basis: {
				candidate: fx.reviews[0].candidate,
				input_digests: fx.reviews[0].input_digests,
				repairs: [fx.wave.repair],
			},
		};
		const limit = { outcome: "HALT", reason: "review_round_limit" };
		assert.deepEqual(evaluatePlanningReview(next), limit);
		next.owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-ROUND-2" },
		];
		assert.deepEqual(evaluatePlanningReview(next), {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "review_round_pending",
		});
		const done = {
			...next,
			completed_rounds: 2,
			receipts: fx.reviews[1].receipts,
		};
		assert.equal(evaluatePlanningReview(done).outcome, "PASS");
		assert.equal(
			evaluatePlanningReview({ ...done, automatic_rereview_requested: true })
				.reason,
			"automatic_rereview_prohibited",
		);
		// Sessions carry over only through repairs that passed their check.
		for (const repairs of [
			[],
			[{ ...fx.wave.repair, deterministic_gate: "FAIL" }],
		]) {
			assert.equal(
				evaluatePlanningReview({
					...done,
					session_basis: { ...done.session_basis, repairs },
				}).reason,
				"planning_sessions_incomplete",
			);
		}
	});

	it("keeps the round-one rules when an authorization is present", (t) => {
		const fx = fixture(t, { rounds: 2 });
		fx.run();
		const review = { ...fx.reviews[0], plan_dir: fx.dir };
		review.owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-ROUND-2" },
		];
		assert.equal(evaluatePlanningReview(review).outcome, "PASS");
		assert.equal(
			evaluatePlanningReview({ ...review, review_after_repair: true }).reason,
			"automatic_rereview_prohibited",
		);
		assert.equal(
			evaluatePlanningReview({ ...review, completed_rounds: 2 }).reason,
			"review_round_invalid",
		);
	});

	it("accepts pre-approved future rounds on an earlier receipt and rejects mismatched or omitted ones", (t) => {
		const fx = fixture(t);
		const preApproved = [
			{ round_number: 2, owner_decision: "OD-ROUND-2" },
			{ round_number: 3, owner_decision: "OD-ROUND-3" },
		];
		fx.reviews[1].owner_authorized_rounds = copy(preApproved);
		fx.save();
		assert.deepEqual(fx.run().findings, []);

		// Unapproved future round beyond what the wave recorded.
		fx.reviews[1].owner_authorized_rounds = [
			...copy(preApproved),
			{ round_number: 4, owner_decision: "OD-ROUND-4" },
		];
		fx.save();
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorization_mismatch",
			2,
		);

		// Mismatched future round decision.
		fx.reviews[1].owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-ROUND-2" },
			{ round_number: 3, owner_decision: "OD-WRONG" },
		];
		fx.save();
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorization_mismatch",
			2,
		);

		// Omitting a prior approved round.
		fx.reviews[1].owner_authorized_rounds = [];
		fx.save();
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorization_mismatch",
			2,
		);

		// Restore round 2; omitting round 3 on round 3's receipt fails.
		fx.reviews[1].owner_authorized_rounds = copy(preApproved);
		fx.reviews[2].owner_authorized_rounds = [
			{ round_number: 2, owner_decision: "OD-ROUND-2" },
		];
		fx.save();
		rejects(
			fx.run(),
			"planning_wave_review_invalid",
			"owner_authorization_mismatch",
			3,
		);
	});

	it("rejects null and empty owner_authorized_rounds on planning_wave and planning_corrections", (t) => {
		for (const bad of [null, []]) {
			const fx = fixture(t, { rounds: 1 });
			fx.wave.owner_authorized_rounds = bad;
			rejects(
				fx.run(),
				"planning_wave_review_invalid",
				"owner_authorized_rounds_invalid",
			);

			const corrFx = fixture(t, { rounds: 1 });
			corrFx.run();
			corrFx.doc.journey_settings.planning_corrections = [
				{
					correction_id: "CORR-1",
					from_candidate: copy(corrFx.wave.closing_candidate),
					required_sessions: NAMES,
					sessions: copy(corrFx.wave.sessions),
					reviews: 1,
					repairs: 0,
					closure: "deterministic_PASS",
					candidate_digest: corrFx.wave.candidate_digest,
					closing_candidate: copy(corrFx.wave.closing_candidate),
					owner_authorized_rounds: bad,
				},
			];
			const result = corrFx.run();
			rejects(
				result,
				"planning_wave_review_invalid",
				"owner_authorized_rounds_invalid",
			);
			assert.ok(
				result.findings.some(
					(finding) =>
						finding.code === "planning_wave_review_invalid" &&
						finding.reason === "owner_authorized_rounds_invalid" &&
						finding.correction_id === "CORR-1",
				),
				JSON.stringify(result.findings),
			);
		}
	});

	it("enforces the per-round repair cap and array shape on session_basis.repairs", (t) => {
		const fx = fixture(t, { rounds: 3, lastRepaired: false });
		fx.run();
		const twoRepairs = [fx.wave.repair, fx.extra[0].repair];
		const auth2 = [{ round_number: 2, owner_decision: "OD-ROUND-2" }];
		const auth3 = [...auth2, { round_number: 3, owner_decision: "OD-ROUND-3" }];

		// Round 2 with 2 chained passing repairs exceeds 1-per-round cap.
		const round2OverCap = {
			...fx.reviews[2],
			plan_dir: fx.dir,
			round_number: 2,
			completed_rounds: 2,
			owner_authorized_rounds: auth2,
			session_basis: {
				candidate: fx.reviews[0].candidate,
				input_digests: fx.reviews[0].input_digests,
				repairs: twoRepairs,
			},
		};
		assert.deepEqual(evaluatePlanningReview(round2OverCap), {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		});

		// Round 3 with basis from round 2 and 2 chained repairs exceeds cap (3 - 2 = 1).
		const round3From2OverCap = {
			...fx.reviews[2],
			plan_dir: fx.dir,
			owner_authorized_rounds: auth3,
			session_basis: {
				round_number: 2,
				candidate: fx.reviews[0].candidate,
				input_digests: fx.reviews[0].input_digests,
				repairs: twoRepairs,
			},
		};
		assert.deepEqual(evaluatePlanningReview(round3From2OverCap), {
			outcome: "NEEDS_MORE_EVIDENCE",
			reason: "planning_sessions_incomplete",
		});

		// Non-array session_basis.repairs fails closed even when basis matches candidate.
		for (const repairs of [null, {}, "none"]) {
			const nonArray = {
				...fx.reviews[0],
				plan_dir: fx.dir,
				round_number: 2,
				completed_rounds: 2,
				owner_authorized_rounds: auth2,
				session_basis: {
					candidate: fx.reviews[0].candidate,
					input_digests: fx.reviews[0].input_digests,
					repairs,
				},
			};
			assert.deepEqual(evaluatePlanningReview(nonArray), {
				outcome: "NEEDS_MORE_EVIDENCE",
				reason: "planning_sessions_incomplete",
			});
		}

		// Round 3 with basis from round 1 and 2 chained repairs still passes (3 - 1 = 2).
		const round3From1Valid = {
			...fx.reviews[2],
			plan_dir: fx.dir,
			owner_authorized_rounds: auth3,
			session_basis: {
				round_number: 1,
				candidate: fx.reviews[0].candidate,
				input_digests: fx.reviews[0].input_digests,
				repairs: twoRepairs,
			},
		};
		assert.equal(evaluatePlanningReview(round3From1Valid).outcome, "PASS");
	});
});
