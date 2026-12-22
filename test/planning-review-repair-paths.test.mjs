/**
 * #304: with Reviewer repair enabled, the Reviewer repairs planning review
 * findings in every reviewed artifact, so the packet's repair paths must cover
 * them all. Specialist authors are not relaunched to apply review findings.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import planPackage from "../hooks/plan-package.cjs";
import planningReview from "../hooks/planning-review.cjs";
import { planningSessions } from "./planning-contract-fixture.mjs";

const { evaluatePlanningReview } = planningReview;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAN = "docs/plans/example";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const CODE = "planning_review_repair_paths_incomplete";

function checkout(t) {
	const root = mkdtempSync(path.join(tmpdir(), "repair-paths-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(path.join(root, ".git"));
	mkdirSync(path.join(root, PLAN), { recursive: true });
	writeFileSync(
		path.join(root, PLAN, "review.html"),
		"<!doctype html><title>DoD</title>",
	);
	return root;
}

const REVIEWED = [
	`${PLAN}/example-technical-plan.md`,
	`${PLAN}/design.md`,
	`${PLAN}/requirements.sdoc`,
	`${PLAN}/placement.md`,
	`${PLAN}/seit.json`,
];
const ORCHESTRATOR_OWNED = REVIEWED.slice(0, 2);
const SPECIALIST_OWNED = REVIEWED.slice(2);

/** A planning review packet at the moment before the Reviewer is dispatched. */
function packet(root, overrides = {}) {
	const candidate = {
		candidate_ref: "plan",
		candidate_revision: "r1",
		candidate_digest: "d1",
	};
	return {
		plan_dir: path.join(root, PLAN),
		dod_manifest: { output_name: "review.html" },
		planning_wave: planningSessions(candidate),
		candidate,
		input_digests: REVIEWED.map((file) => ({ path: file, sha256: sha(file) })),
		reviewer_slots: [
			{
				slot_id: "one",
				primary_route_ref: "independent-route",
				fallback_route_refs: [],
			},
		],
		round_number: 1,
		completed_rounds: 0,
		reviewer_repair: { enabled: true },
		repair_paths: [...REVIEWED],
		...overrides,
	};
}
const pending = {
	outcome: "NEEDS_MORE_EVIDENCE",
	reason: "review_round_pending",
};
const incomplete = (missing_paths) => ({
	outcome: "NEEDS_MORE_EVIDENCE",
	reason: "repair_paths_incomplete",
	missing_paths,
});

describe("#304 planning review repair paths", () => {
	it("opens a review whose repair paths cover every reviewed artifact", (t) => {
		const root = checkout(t);
		assert.deepEqual(evaluatePlanningReview(packet(root)), pending);
		for (const repair_paths of [[`${PLAN}/`], [`./${PLAN}/`]]) {
			assert.deepEqual(
				evaluatePlanningReview(packet(root, { repair_paths })),
				pending,
			);
		}
	});

	it("reports the specialist-owned artifacts a packet leaves for their authors", (t) => {
		const root = checkout(t);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, { repair_paths: ORCHESTRATOR_OWNED }),
			),
			incomplete([...SPECIALIST_OWNED].sort()),
		);
		for (const repair_paths of [undefined, [], "all"]) {
			assert.deepEqual(
				evaluatePlanningReview(packet(root, { repair_paths })),
				incomplete([...REVIEWED].sort()),
			);
		}
		// A path that only shares a prefix does not cover the artifact.
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					repair_paths: [...ORCHESTRATOR_OWNED, `${PLAN}/requirements`],
				}),
			).reason,
			"repair_paths_incomplete",
		);
	});

	it("counts reviewed artifacts that the candidate digest does not bind", (t) => {
		const root = checkout(t);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, { review_paths: [`${PLAN}/model.svg`] }),
			),
			incomplete([`${PLAN}/model.svg`]),
		);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					journey_type: "specification",
					requirement_register: "docs/requirements/library.sdoc",
				}),
			),
			incomplete(["docs/requirements/library.sdoc"]),
		);
	});

	it("lets a packet hold a source outside the plan read-only, with a reason", (t) => {
		const root = checkout(t);
		const standard = "docs/standards/published.md";
		const input_digests = [
			...packet(root).input_digests,
			{ path: standard, sha256: sha(standard) },
		];
		const hold = (row) =>
			evaluatePlanningReview(
				packet(root, { input_digests, repair_exclusions: [row] }),
			);
		assert.deepEqual(
			hold({ path: standard, reason: "Published standard" }),
			pending,
		);
		assert.deepEqual(hold({ path: standard }), incomplete([standard]));
		// The plan's own artifacts cannot be held back for their author.
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					repair_paths: REVIEWED.slice(0, -1),
					repair_exclusions: [
						{ path: `${PLAN}/seit.json`, reason: "Owned by integration_test" },
					],
				}),
			),
			incomplete([`${PLAN}/seit.json`]),
		);
	});

	it("requires input_digests before opening a review with Reviewer repair enabled", (t) => {
		const root = checkout(t);
		for (const input_digests of [undefined, []]) {
			assert.deepEqual(
				evaluatePlanningReview(
					packet(root, {
						input_digests,
						repair_paths: ORCHESTRATOR_OWNED,
					}),
				),
				incomplete([]),
			);
		}
	});

	it("rejects symlink exclusions pointing into plan_dir and exact plan_dir exclusions", (t) => {
		const root = checkout(t);
		writeFileSync(path.join(root, PLAN, "seit.json"), "{}");
		mkdirSync(path.join(root, "docs/standards"), { recursive: true });
		const alias = "docs/standards/alias-seit.json";
		symlinkSync(path.join(root, PLAN, "seit.json"), path.join(root, alias));
		const input_digests = [
			...packet(root).input_digests,
			{ path: alias, sha256: sha(alias) },
		];
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					input_digests,
					repair_exclusions: [{ path: alias, reason: "External alias" }],
				}),
			),
			incomplete([alias]),
		);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					review_paths: [PLAN],
					repair_exclusions: [{ path: PLAN, reason: "Whole plan dir" }],
				}),
			),
			incomplete([PLAN]),
		);
	});

	it("cannot exclude an authored requirement_register outside plan_dir", (t) => {
		const root = checkout(t);
		const register = "docs/requirements/library.sdoc";
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					journey_type: "specification",
					requirement_register: register,
					repair_exclusions: [
						{ path: register, reason: "Owned by MBSE author" },
					],
				}),
			),
			incomplete([register]),
		);
	});

	it("rejects NUL-bearing repair_paths entries before normalization", (t) => {
		const root = checkout(t);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					repair_paths: [
						...REVIEWED.slice(0, -1),
						`bad\0/../${PLAN}/seit.json`,
					],
				}),
			),
			incomplete([`${PLAN}/seit.json`]),
		);
	});

	it("does not check repair paths when Reviewer repair is not enabled", (t) => {
		const root = checkout(t);
		for (const reviewer_repair of [undefined, { enabled: false }]) {
			assert.deepEqual(
				evaluatePlanningReview(
					packet(root, { reviewer_repair, repair_paths: undefined }),
				),
				pending,
			);
		}
	});

	it("does not reopen a review that already ran", (t) => {
		const root = checkout(t);
		const base = packet(root, { repair_paths: ORCHESTRATOR_OWNED });
		const done = {
			...base,
			completed_rounds: 1,
			receipts: [
				{
					slot_id: "one",
					selected_route_ref: "independent-route",
					...base.candidate,
					independent: true,
					findings_isolated: true,
					verdict: "ACCEPT",
				},
			],
			aggregation_complete: true,
			aggregated_repairs: 0,
		};
		assert.deepEqual(evaluatePlanningReview(done), {
			outcome: "PASS",
			reason: "review_aggregated",
		});
	});

	it("returns FAIL_ROUND for an exhausted reviewer slot before checking repair paths", (t) => {
		const root = checkout(t);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					repair_paths: ORCHESTRATOR_OWNED,
					reviewer_slots: [
						{
							slot_id: "one",
							primary_route_ref: "independent-route",
							fallback_route_refs: [],
							exhausted: true,
						},
					],
				}),
			),
			{
				outcome: "FAIL_ROUND",
				reason: "reviewer_slot_exhausted",
			},
		);
	});

	it("returns HALT for an unauthorized extra round before checking repair paths", (t) => {
		const root = checkout(t);
		assert.deepEqual(
			evaluatePlanningReview(
				packet(root, {
					repair_paths: ORCHESTRATOR_OWNED,
					round_number: 2,
					completed_rounds: 1,
				}),
			),
			{
				outcome: "HALT",
				reason: "review_round_limit",
			},
		);
	});

	it("names the gap at the freeze from the frozen profile, without blocking", (t) => {
		const root = checkout(t);
		const dir = path.join(root, PLAN);
		const freezeWith = (enabled, review) => {
			const bytes = JSON.stringify(review);
			writeFileSync(path.join(dir, "planning-review.json"), bytes);
			writeFileSync(
				path.join(dir, "implementation.json"),
				JSON.stringify({
					profile_freeze: { snapshot: { reviewer_repair: { enabled } } },
					journey_settings: {
						planning_wave: {
							review_receipt: {
								path: "planning-review.json",
								sha256: sha(bytes),
							},
						},
					},
				}),
			);
			writeFileSync(path.join(dir, "seit.json"), "{}");
			return planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE);
		};
		// The packet itself does not say that Reviewer repair was enabled.
		const { reviewer_repair: _, ...review } = packet(root, {
			repair_paths: ORCHESTRATOR_OWNED,
			completed_rounds: 1,
			aggregation_complete: true,
		});
		assert.deepEqual(freezeWith(true, review), [
			{
				code: CODE,
				missing_paths: [...SPECIALIST_OWNED].sort(),
				blocking: false,
			},
		]);
		assert.deepEqual(freezeWith(false, review), []);
		assert.deepEqual(
			freezeWith(true, { ...review, repair_paths: REVIEWED }),
			[],
		);
	});

	it("falls back to wave or package inputs at freeze when a review receipt omits input_digests", (t) => {
		const root = checkout(t);
		const dir = path.join(root, PLAN);
		const {
			reviewer_repair: _rr,
			input_digests: _id,
			...reviewWithoutInputs
		} = packet(root, {
			repair_paths: ORCHESTRATOR_OWNED,
			completed_rounds: 1,
			aggregation_complete: true,
		});
		const bytes = JSON.stringify(reviewWithoutInputs);
		writeFileSync(path.join(dir, "planning-review.json"), bytes);
		writeFileSync(path.join(dir, "seit.json"), "{}");
		// Fallback 1: wave.input_digests supplies the reviewed paths.
		writeFileSync(
			path.join(dir, "implementation.json"),
			JSON.stringify({
				profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
				journey_settings: {
					planning_wave: {
						input_digests: REVIEWED.map((file) => ({
							path: file,
							sha256: sha(file),
						})),
						review_receipt: {
							path: "planning-review.json",
							sha256: sha(bytes),
						},
					},
				},
			}),
		);
		assert.deepEqual(
			planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE),
			[
				{
					code: CODE,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
			],
		);
		// Fallback 2: wave.input_digests also omitted; fall back to seit.json + planning_inputs when candidate matches manifest.
		for (const rel of REVIEWED.slice(0, -1)) {
			writeFileSync(path.join(root, rel), rel);
		}
		const seitBytes = JSON.stringify({
			source_baseline: {
				planning_inputs: REVIEWED.slice(0, -1).map((file) => ({
					path: file,
					sha256: sha(file),
				})),
			},
		});
		writeFileSync(path.join(dir, "seit.json"), seitBytes);
		const manifestDigest = sha(
			[...REVIEWED.slice(0, -1).map((file) => sha(file)), sha(seitBytes)].join(
				"\n",
			),
		);
		const boundBytes = JSON.stringify({
			...reviewWithoutInputs,
			candidate: {
				...reviewWithoutInputs.candidate,
				candidate_digest: manifestDigest,
			},
		});
		writeFileSync(path.join(dir, "planning-review.json"), boundBytes);
		writeFileSync(
			path.join(dir, "implementation.json"),
			JSON.stringify({
				profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
				journey_settings: {
					planning_wave: {
						review_receipt: {
							path: "planning-review.json",
							sha256: sha(boundBytes),
						},
					},
				},
			}),
		);
		assert.deepEqual(
			planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE),
			[
				{
					code: CODE,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
			],
		);
	});

	it("does not fall back to current package inputs for a historical wave when a later correction exists", (t) => {
		const root = checkout(t);
		const dir = path.join(root, PLAN);
		const laterFile = `${PLAN}/later-added.md`;
		for (const rel of [...REVIEWED.slice(0, -1), laterFile]) {
			writeFileSync(path.join(root, rel), rel);
		}
		const seitBytes = JSON.stringify({
			source_baseline: {
				planning_inputs: [...REVIEWED.slice(0, -1), laterFile].map((file) => ({
					path: file,
					sha256: sha(file),
				})),
			},
		});
		writeFileSync(path.join(dir, "seit.json"), seitBytes);
		const manifestDigest = sha(
			[
				...[...REVIEWED.slice(0, -1), laterFile].map((file) => sha(file)),
				sha(seitBytes),
			].join("\n"),
		);
		const {
			reviewer_repair: _rr,
			input_digests: _id,
			...reviewWithoutInputs
		} = packet(root, {
			repair_paths: [...REVIEWED],
			completed_rounds: 1,
			aggregation_complete: true,
		});
		const boundReview = {
			...reviewWithoutInputs,
			candidate: {
				...reviewWithoutInputs.candidate,
				candidate_digest: manifestDigest,
			},
		};
		const waveReceiptBytes = JSON.stringify(boundReview);
		writeFileSync(path.join(dir, "planning-review.json"), waveReceiptBytes);
		// Earlier planning_wave omits input_digests while a later unreviewed correction exists.
		writeFileSync(
			path.join(dir, "implementation.json"),
			JSON.stringify({
				profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
				journey_settings: {
					planning_wave: {
						review_receipt: {
							path: "planning-review.json",
							sha256: sha(waveReceiptBytes),
						},
					},
					planning_corrections: [{ correction_id: "c1" }],
				},
			}),
		);
		assert.deepEqual(
			planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE),
			[],
		);
		// When the latest correction has a receipt omitting input_digests, only the latest wave falls back to current package inputs.
		const corrReceiptBytes = JSON.stringify({
			...boundReview,
			correction_id: "c1",
		});
		writeFileSync(path.join(dir, "planning-review-c1.json"), corrReceiptBytes);
		writeFileSync(
			path.join(dir, "implementation.json"),
			JSON.stringify({
				profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
				journey_settings: {
					planning_wave: {
						review_receipt: {
							path: "planning-review.json",
							sha256: sha(waveReceiptBytes),
						},
					},
					planning_corrections: [
						{
							correction_id: "c1",
							review_receipt: {
								path: "planning-review-c1.json",
								sha256: sha(corrReceiptBytes),
							},
						},
					],
				},
			}),
		);
		assert.deepEqual(
			planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE),
			[
				{
					code: CODE,
					correction_id: "c1",
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);
	});

	it("checks owner_authorized_rounds receipts on planning_wave and planning_corrections", (t) => {
		const root = checkout(t);
		const dir = path.join(root, PLAN);
		const completeReview = packet(root, {
			repair_paths: REVIEWED,
			completed_rounds: 1,
			aggregation_complete: true,
		});
		delete completeReview.reviewer_repair;
		const incompleteReview = packet(root, {
			repair_paths: ORCHESTRATOR_OWNED,
			completed_rounds: 1,
			aggregation_complete: true,
		});
		delete incompleteReview.reviewer_repair;
		const writeReceipt = (name, review) => {
			const bytes = JSON.stringify(review);
			writeFileSync(path.join(dir, name), bytes);
			return { path: name, sha256: sha(bytes) };
		};
		const r1Good = writeReceipt("planning-review-1.json", completeReview);
		const r1Bad = writeReceipt("planning-review-1-bad.json", incompleteReview);
		const r2Bad = writeReceipt("planning-review-2-bad.json", {
			...incompleteReview,
			round_number: 2,
			completed_rounds: 2,
		});
		const r2Good = writeReceipt("planning-review-2.json", {
			...completeReview,
			round_number: 2,
			completed_rounds: 2,
		});
		writeFileSync(path.join(dir, "seit.json"), "{}");
		const freezeImpl = (journey_settings, enabled = true) => {
			writeFileSync(
				path.join(dir, "implementation.json"),
				JSON.stringify({
					profile_freeze: { snapshot: { reviewer_repair: { enabled } } },
					journey_settings,
				}),
			);
			return planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE);
		};

		// Round 1 complete, extra round 2 incomplete -> flags round 2 only.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2Bad,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
			],
		);

		// Both round 1 and round 2 incomplete -> flags both with round_number.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Bad,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2Bad,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 1,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
				{
					code: CODE,
					round_number: 2,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
			],
		);

		// All rounds complete, or Reviewer repair disabled -> no findings.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2Good,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl(
				{
					planning_wave: {
						review_receipt: r1Bad,
						owner_authorized_rounds: [
							{
								round_number: 2,
								owner_decision: "OD-2",
								review_receipt: r2Bad,
								repairs: 0,
							},
						],
					},
				},
				false,
			),
			[],
		);

		// Extra round inside planning_corrections reports both correction_id and round_number.
		const c1r1Good = writeReceipt("planning-review-c1-1.json", {
			...completeReview,
			correction_id: "c1",
		});
		const c1r2Bad = writeReceipt("planning-review-c1-2-bad.json", {
			...incompleteReview,
			correction_id: "c1",
			round_number: 2,
			completed_rounds: 2,
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: { review_receipt: r1Good },
				planning_corrections: [
					{
						correction_id: "c1",
						review_receipt: c1r1Good,
						owner_authorized_rounds: [
							{
								round_number: 2,
								owner_decision: "OD-C1-R2",
								review_receipt: c1r2Bad,
								repairs: 0,
							},
						],
					},
				],
			}),
			[
				{
					code: CODE,
					correction_id: "c1",
					round_number: 2,
					missing_paths: [...SPECIALIST_OWNED].sort(),
					blocking: false,
				},
			],
		);

		// Unauthorized or malformed extra-round rows (leading null, missing round_number, missing owner_decision) emit no advisory.
		const r3Bad = writeReceipt("planning-review-3-bad.json", {
			...incompleteReview,
			round_number: 3,
			completed_rounds: 3,
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						null,
						{
							round_number: 3,
							owner_decision: "OD-3",
							review_receipt: r3Bad,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							owner_decision: "OD-2",
							review_receipt: r2Bad,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							round_number: 2,
							review_receipt: r2Bad,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// Rejected receipts (digest mismatch, round mismatch, correction_id mismatch) emit no advisory.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: { path: r1Bad.path, sha256: "0".repeat(64) },
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: { path: r2Bad.path, sha256: "f".repeat(64) },
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r3Bad,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		const wrongCorrReceipt = writeReceipt("planning-review-wrong-corr.json", {
			...incompleteReview,
			correction_id: "other-corr",
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: { review_receipt: wrongCorrReceipt },
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: { review_receipt: r1Good },
				planning_corrections: [
					{
						correction_id: "c1",
						review_receipt: wrongCorrReceipt,
					},
				],
			}),
			[],
		);

		// Unbound receipts (extra round omitting round_number, correction receipt omitting correction_id) emit no advisory.
		const { round_number: _rn, ...r2MissingRound } = {
			...incompleteReview,
			completed_rounds: 2,
		};
		const r2Unbound = writeReceipt(
			"planning-review-2-no-round.json",
			r2MissingRound,
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1Good,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2Unbound,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);
		assert.deepEqual(
			freezeImpl({
				planning_wave: { review_receipt: r1Good },
				planning_corrections: [
					{
						correction_id: "c1",
						review_receipt: r1Bad,
					},
				],
			}),
			[],
		);
	});

	it("scopes package-input fallback and epoch inheritance across authorized rounds", (t) => {
		const root = checkout(t);
		const dir = path.join(root, PLAN);
		const laterFile = `${PLAN}/later-added.md`;
		for (const rel of [...REVIEWED.slice(0, -1), laterFile]) {
			writeFileSync(path.join(root, rel), rel);
		}
		const seitBytes = JSON.stringify({
			source_baseline: {
				planning_inputs: [...REVIEWED.slice(0, -1), laterFile].map((file) => ({
					path: file,
					sha256: sha(file),
				})),
			},
		});
		writeFileSync(path.join(dir, "seit.json"), seitBytes);
		const currentManifestDigest = sha(
			[
				...[...REVIEWED.slice(0, -1), laterFile].map((file) => sha(file)),
				sha(seitBytes),
			].join("\n"),
		);
		const {
			reviewer_repair: _rr,
			input_digests: _id,
			...rawReviewWithoutInputs
		} = packet(root, {
			repair_paths: [...REVIEWED],
			completed_rounds: 1,
			aggregation_complete: true,
		});
		const reviewWithoutInputs = {
			...rawReviewWithoutInputs,
			candidate: {
				...rawReviewWithoutInputs.candidate,
				candidate_digest: currentManifestDigest,
			},
		};
		const writeReceipt = (name, review) => {
			const bytes = JSON.stringify(review);
			writeFileSync(path.join(dir, name), bytes);
			return { path: name, sha256: sha(bytes) };
		};
		const r1PriorCandidate = {
			candidate_ref: "plan",
			candidate_revision: "r1-before-later",
			candidate_digest: sha(
				[
					...REVIEWED.slice(0, -1).map((file) => sha(file)),
					sha(seitBytes),
				].join("\n"),
			),
		};
		const r1NoInputs = writeReceipt("r1-no-inputs.json", {
			...reviewWithoutInputs,
			candidate: r1PriorCandidate,
		});
		const r1CurrentNoInputs = writeReceipt(
			"r1-current-no-inputs.json",
			reviewWithoutInputs,
		);
		const r2NoInputs = writeReceipt("r2-no-inputs.json", {
			...reviewWithoutInputs,
			round_number: 2,
			completed_rounds: 2,
		});
		const freezeImpl = (journey_settings) => {
			writeFileSync(
				path.join(dir, "implementation.json"),
				JSON.stringify({
					profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
					journey_settings,
				}),
			);
			return planPackage
				.freeze(dir)
				.findings.filter((finding) => finding.code === CODE);
		};

		// Round 1 is superseded by Round 2: only Round 2 falls back to current package inputs.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2NoInputs,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);

		// A trailing malformed row (null or {}) does not steal fallback eligibility from Round 2.
		for (const trailing of [null, {}]) {
			assert.deepEqual(
				freezeImpl({
					planning_wave: {
						review_receipt: r1NoInputs,
						owner_authorized_rounds: [
							{
								round_number: 2,
								owner_decision: "OD-2",
								review_receipt: r2NoInputs,
								repairs: 0,
							},
							trailing,
						],
					},
				}),
				[
					{
						code: CODE,
						round_number: 2,
						missing_paths: [laterFile],
						blocking: false,
					},
				],
			);
		}

		// When the receipt and closing candidate match an older digest while the current manifest changed, fallback does not attribute newer files to the older review.
		const olderCandidate = {
			candidate_ref: "plan",
			candidate_revision: "r1-old",
			candidate_digest: "a".repeat(64),
		};
		const r2StaleManifest = writeReceipt("r2-stale-manifest.json", {
			...reviewWithoutInputs,
			candidate: olderCandidate,
			round_number: 2,
			completed_rounds: 2,
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					closing_candidate: olderCandidate,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2StaleManifest,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// A round repaired after review does not fall back to post-repair package inputs.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2NoInputs,
							repairs: 1,
							repair: {
								from_candidate: reviewWithoutInputs.candidate,
								to_candidate: {
									candidate_ref: "plan",
									candidate_revision: "r2",
									candidate_digest: "d2",
								},
								deterministic_gate: "PASS",
							},
						},
					],
				},
			}),
			[],
		);

		// When Round 2 resubmits sessions, it does not fall back to stale Round-1 wave.input_digests.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					input_digests: REVIEWED.map((file) => ({
						path: file,
						sha256: sha(file),
					})),
					review_receipt: r1NoInputs,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							sessions: [{ session: "mbse", verdict: "READY" }],
							review_receipt: r2NoInputs,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);

		// Round 3 without sessions inherits Round 2's candidate-bound resubmitted inputs rather than Round 1's wave.input_digests.
		const r1OnlyFile = `${PLAN}/retired-after-r1.md`;
		const r2Scope = REVIEWED.slice(0, 2);
		const r2Digests = r2Scope.map((file) => ({
			path: file,
			sha256: sha(file),
		}));
		const r2Candidate = {
			candidate_ref: "plan",
			candidate_revision: "r2-resubmit",
			candidate_digest: sha(r2Digests.map((row) => row.sha256).join("\n")),
		};
		const r2WithResubmitInputs = writeReceipt("r2-resubmit.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 2,
			completed_rounds: 2,
			input_digests: r2Digests,
			repair_paths: r2Scope,
		});
		const r3Inheriting = writeReceipt("r3-inherit.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 3,
			completed_rounds: 3,
			repair_paths: r2Scope,
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					input_digests: [...r2Scope, r1OnlyFile].map((file) => ({
						path: file,
						sha256: sha(file),
					})),
					review_receipt: r1NoInputs,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							sessions: [{ session: "mbse", verdict: "READY" }],
							review_receipt: r2WithResubmitInputs,
							repairs: 0,
						},
						{
							round_number: 3,
							owner_decision: "OD-3",
							review_receipt: r3Inheriting,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 1,
					missing_paths: [r1OnlyFile],
					blocking: false,
				},
			],
		);

		// Path-only Round-1 inputs cannot be inherited as an epoch snapshot to hide missing paths on Round 2.
		const r1PathOnly = writeReceipt("r1-path-only.json", {
			...reviewWithoutInputs,
			input_digests: [{ path: REVIEWED[0] }],
			repair_paths: [...REVIEWED],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1PathOnly,
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2NoInputs,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 1,
					missing_paths: [laterFile],
					blocking: false,
				},
				{
					code: CODE,
					round_number: 2,
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);

		// Round 1's repair changes the candidate (adding laterFile): Round 2 reusing sessions falls back to current package instead of stale Round-1 epoch.
		const r1Digests = REVIEWED.map((file) => ({
			path: file,
			sha256: sha(file),
		}));
		const c1 = {
			candidate_ref: "plan",
			candidate_revision: "r1",
			candidate_digest: sha(r1Digests.map((row) => row.sha256).join("\n")),
		};
		const c2 = {
			candidate_ref: "plan",
			candidate_revision: "r2",
			candidate_digest: currentManifestDigest,
		};
		const r1WithInputs = writeReceipt("r1-with-inputs.json", {
			...reviewWithoutInputs,
			candidate: c1,
			input_digests: r1Digests,
			repair_paths: [...REVIEWED],
		});
		const r2AfterRepairNoInputs = writeReceipt("r2-after-repair.json", {
			...reviewWithoutInputs,
			candidate: c2,
			round_number: 2,
			completed_rounds: 2,
			repair_paths: [...REVIEWED],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1WithInputs,
					repairs: 1,
					repair: {
						from_candidate: c1,
						to_candidate: c2,
						deterministic_gate: "PASS",
					},
					closing_candidate: c2,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2AfterRepairNoInputs,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);

		// Epoch inheritance prefers the pinned receipt over wave.input_digests when the two disagree.
		const retiredInWaveOnly = `${PLAN}/retired-in-wave-only.md`;
		const r2InheritsPinnedReceipt = writeReceipt("r2-inherits-receipt.json", {
			...reviewWithoutInputs,
			candidate: c1,
			round_number: 2,
			completed_rounds: 2,
			repair_paths: [...REVIEWED],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					input_digests: [...REVIEWED, retiredInWaveOnly].map((file) => ({
						path: file,
						sha256: sha(file),
					})),
					review_receipt: r1WithInputs,
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2InheritsPinnedReceipt,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// Round 1 without a usable receipt cannot lend its wave.input_digests to Round 2 without candidate match.
		const unverifiedR1Only = `${PLAN}/unverified-r1-only.md`;
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					input_digests: [...REVIEWED, unverifiedR1Only].map((file) => ({
						path: file,
						sha256: sha(file),
					})),
					review_receipt: { path: r1WithInputs.path, sha256: "0".repeat(64) },
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2NoInputs,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [laterFile],
					blocking: false,
				},
			],
		);

		// A malformed non-string review_receipt.sha256 never turns a draft freeze into planning_input_unreadable.
		writeFileSync(
			path.join(dir, "implementation.json"),
			JSON.stringify({
				profile_freeze: { snapshot: { reviewer_repair: { enabled: true } } },
				journey_settings: {
					planning_wave: {
						review_receipt: {
							path: "planning-review.json",
							sha256: { toString: null },
						},
					},
				},
			}),
		);
		const draftMalformed = planPackage.freeze(dir, { stage: "draft" });
		assert.equal(
			draftMalformed.findings.some(
				(finding) => finding.code === "planning_input_unreadable",
			),
			false,
			JSON.stringify(draftMalformed),
		);

		// Unpinned wave.input_digests with a stale path cannot seed epoch inheritance to hide Round 2's missing paths.
		const staleAlias = `${PLAN}/stale-alias.md`;
		const stalePathRows = [
			...REVIEWED.slice(0, -1).map((file) => ({
				path: file === REVIEWED[0] ? staleAlias : file,
				sha256: sha(file),
			})),
			{ path: laterFile, sha256: sha(laterFile) },
			{ path: `${PLAN}/seit.json`, sha256: sha(seitBytes) },
		];
		const r2HidingFirst = writeReceipt("r2-hiding-first.json", {
			...reviewWithoutInputs,
			round_number: 2,
			completed_rounds: 2,
			repair_paths: [...REVIEWED.slice(1), staleAlias, laterFile],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					input_digests: stalePathRows,
					review_receipt: r1NoInputs,
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2HidingFirst,
							repairs: 0,
						},
					],
				},
			}).filter((finding) => finding.round_number === 2),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [REVIEWED[0]],
					blocking: false,
				},
			],
		);

		// A missing or malformed final_technical_plan is not ignored when reconstructing package fallback.
		for (const badLate of [
			{ path: `${PLAN}/pending-technical-plan.md`, sha256: sha("# Pending") },
			{ path: null, sha256: sha("# Malformed") },
		]) {
			assert.deepEqual(
				freezeImpl({
					final_technical_plan: badLate,
					planning_wave: {
						review_receipt: r1CurrentNoInputs,
						repairs: 0,
					},
				}),
				[],
			);
		}

		// Duplicate package input paths fail candidate-snapshot validation and do not emit a fallback advisory.
		const dupSeitBytes = JSON.stringify({
			source_baseline: {
				planning_inputs: [
					{ path: REVIEWED[0], sha256: sha(REVIEWED[0]) },
					{ path: REVIEWED[0], sha256: sha(REVIEWED[0]) },
				],
			},
		});
		writeFileSync(path.join(dir, "seit.json"), dupSeitBytes);
		const dupManifestDigest = sha(
			[sha(REVIEWED[0]), sha(REVIEWED[0]), sha(dupSeitBytes)].join("\n"),
		);
		const dupCandidate = {
			candidate_ref: "plan",
			candidate_revision: "r1-dup",
			candidate_digest: dupManifestDigest,
		};
		const dupReceipt = writeReceipt("r1-dup-inputs.json", {
			...reviewWithoutInputs,
			candidate: dupCandidate,
			repair_paths: [`${PLAN}/seit.json`],
		});
		assert.deepEqual(
			freezeImpl({
				planning_review: { candidate_digest: dupManifestDigest },
				planning_wave: {
					review_receipt: dupReceipt,
					closing_candidate: dupCandidate,
					repairs: 0,
				},
			}),
			[],
		);
		writeFileSync(path.join(dir, "seit.json"), seitBytes);

		// Non-array planning_inputs (e.g. object) cannot reconstruct a partial fallback snapshot from final_technical_plan + seit.json.
		const objInputsSeit = JSON.stringify({
			source_baseline: {
				planning_inputs: { path: REVIEWED[0], sha256: sha(REVIEWED[0]) },
			},
		});
		writeFileSync(path.join(dir, "seit.json"), objInputsSeit);
		const objInputsManifest = sha(
			[sha(REVIEWED[0]), sha(objInputsSeit)].join("\n"),
		);
		const objInputsCandidate = {
			candidate_ref: "plan",
			candidate_revision: "r1-obj",
			candidate_digest: objInputsManifest,
		};
		const objInputsReceipt = writeReceipt("r1-obj-inputs.json", {
			...reviewWithoutInputs,
			candidate: objInputsCandidate,
			repair_paths: [`${PLAN}/seit.json`],
		});
		assert.deepEqual(
			freezeImpl({
				planning_review: { candidate_digest: objInputsManifest },
				final_technical_plan: { path: REVIEWED[0], sha256: sha(REVIEWED[0]) },
				planning_wave: {
					review_receipt: objInputsReceipt,
					closing_candidate: objInputsCandidate,
					repairs: 0,
				},
			}),
			[],
		);
		writeFileSync(path.join(dir, "seit.json"), seitBytes);

		// Round 2 (reusing Round 1's sessions after Round 1's repair) refreshes the pinned snapshot for Round 3, and a partial round.input_digests cannot hide paths from a verified snapshot.
		const r2PinnedB = writeReceipt("r2-pinned-b.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 2,
			completed_rounds: 2,
			input_digests: r2Digests,
			repair_paths: r2Scope,
		});
		const r3MissingFirstOnB = writeReceipt("r3-missing-first-b.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 3,
			completed_rounds: 3,
			repair_paths: [r2Scope[1]],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1WithInputs,
					repairs: 1,
					repair: {
						from_candidate: c1,
						to_candidate: r2Candidate,
						deterministic_gate: "PASS",
					},
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2PinnedB,
							repairs: 0,
						},
						{
							round_number: 3,
							owner_decision: "OD-3",
							input_digests: [{ path: r2Scope[1] }],
							review_receipt: r3MissingFirstOnB,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 3,
					missing_paths: [r2Scope[0]],
					blocking: false,
				},
			],
		);

		// A partial receipt input_digests cannot shadow a verified inherited or package snapshot, and a stale round.input_digests does not expand a verified snapshot.
		const r3PartialReceiptOnB = writeReceipt("r3-partial-receipt-b.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 3,
			completed_rounds: 3,
			input_digests: [r2Digests[1]],
			repair_paths: [r2Scope[1]],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1WithInputs,
					repairs: 1,
					repair: {
						from_candidate: c1,
						to_candidate: r2Candidate,
						deterministic_gate: "PASS",
					},
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2PinnedB,
							repairs: 0,
						},
						{
							round_number: 3,
							owner_decision: "OD-3",
							review_receipt: r3PartialReceiptOnB,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 3,
					missing_paths: [r2Scope[0]],
					blocking: false,
				},
			],
		);
		const r2CompleteScope = writeReceipt("r2-complete-scope.json", {
			...reviewWithoutInputs,
			round_number: 2,
			completed_rounds: 2,
			repair_paths: [...REVIEWED, laterFile],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							input_digests: [{ path: `${PLAN}/stale-declared.md` }],
							review_receipt: r2CompleteScope,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// Pending extra-round receipts (completed_rounds < round_number or aggregation_complete !== true) emit no advisory and do not seed epoch inheritance.
		const r2Pending = writeReceipt("r2-pending.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 2,
			completed_rounds: 1,
			aggregation_complete: false,
			input_digests: r2Digests,
			repair_paths: [r2Scope[1]],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1WithInputs,
					repairs: 1,
					repair: {
						from_candidate: c1,
						to_candidate: r2Candidate,
						deterministic_gate: "PASS",
					},
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2Pending,
							repairs: 0,
						},
						{
							round_number: 3,
							owner_decision: "OD-3",
							review_receipt: r3MissingFirstOnB,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// A receipt whose slot verdict is still PENDING emits no finished-review advisory and does not seed epoch inheritance.
		const r2PendingVerdict = writeReceipt("r2-pending-verdict.json", {
			...reviewWithoutInputs,
			candidate: r2Candidate,
			round_number: 2,
			completed_rounds: 2,
			aggregation_complete: true,
			input_digests: r2Digests,
			receipts: [
				{
					slot_id: "one",
					selected_route_ref: "independent-route",
					...r2Candidate,
					independent: true,
					findings_isolated: true,
					verdict: "PENDING",
				},
			],
			repair_paths: [r2Scope[1]],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1WithInputs,
					repairs: 1,
					repair: {
						from_candidate: c1,
						to_candidate: r2Candidate,
						deterministic_gate: "PASS",
					},
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2PendingVerdict,
							repairs: 0,
						},
						{
							round_number: 3,
							owner_decision: "OD-3",
							review_receipt: r3MissingFirstOnB,
							repairs: 0,
						},
					],
				},
			}),
			[],
		);

		// A stale path in receipt input_digests with matching digests cannot hide an uncovered file in the verified current package.
		const r2StaleReceiptPath = writeReceipt("r2-stale-receipt-path.json", {
			...reviewWithoutInputs,
			round_number: 2,
			completed_rounds: 2,
			input_digests: stalePathRows,
			repair_paths: [...REVIEWED.slice(1), staleAlias, laterFile],
		});
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					repairs: 0,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2StaleReceiptPath,
							repairs: 0,
						},
					],
				},
			}),
			[
				{
					code: CODE,
					round_number: 2,
					missing_paths: [REVIEWED[0]],
					blocking: false,
				},
			],
		);

		// A finished unrepaired Round 1 matching the current manifest still uses verified package paths when Round 2 is pending or finished on the same candidate.
		const r1StaleReceiptPath = writeReceipt("r1-stale-receipt-path.json", {
			...reviewWithoutInputs,
			input_digests: stalePathRows,
			repair_paths: [...REVIEWED.slice(1), staleAlias, laterFile],
		});
		const r2PendingCurrent = writeReceipt("r2-pending-current.json", {
			...reviewWithoutInputs,
			round_number: 2,
			completed_rounds: 1,
			aggregation_complete: false,
			repair_paths: [...REVIEWED, laterFile],
		});
		for (const r2Receipt of [r2PendingCurrent, r2CompleteScope]) {
			assert.deepEqual(
				freezeImpl({
					planning_wave: {
						review_receipt: r1StaleReceiptPath,
						closing_candidate: reviewWithoutInputs.candidate,
						repairs: 0,
						owner_authorized_rounds: [
							{
								round_number: 2,
								owner_decision: "OD-2",
								review_receipt: r2Receipt,
								repairs: 0,
							},
						],
					},
				}),
				[
					{
						code: CODE,
						round_number: 1,
						missing_paths: [REVIEWED[0]],
						blocking: false,
					},
				],
			);
		}

		// When a later correction exists, Round 2 of planning_wave is not latest and does not fall back.
		assert.deepEqual(
			freezeImpl({
				planning_wave: {
					review_receipt: r1NoInputs,
					owner_authorized_rounds: [
						{
							round_number: 2,
							owner_decision: "OD-2",
							review_receipt: r2NoInputs,
							repairs: 0,
						},
					],
				},
				planning_corrections: [{ correction_id: "c1" }],
			}),
			[],
		);
	});

	it("states one precedence rule wherever review findings are routed", () => {
		const flat = (rel) =>
			readFileSync(path.join(ROOT, rel), "utf8").replace(/\s+/g, " ");
		const rule =
			/With Reviewer repair enabled(?: \(`reviewer_repair\.enabled`\))?, the Reviewer repairs (?:every|all) validated (?:planning )?review findings?, including (?:findings )?in specialist-owned artifacts/;
		for (const rel of [
			"skills/planning-and-design/SKILL.md",
			"skills/planning-and-design/references/correction-loop.md",
			"skills/bearing-lite/references/planning-assembly.md",
			"skills/reviewer/SKILL.md",
		]) {
			assert.match(flat(rel), rule, rel);
		}
		const assembly = flat(
			"skills/bearing-lite/references/planning-assembly.md",
		);
		assert.match(
			assembly,
			/never relaunch a planning author to apply review findings/,
		);
		assert.match(assembly, /repair_paths_incomplete/);
		const loop = flat(
			"skills/planning-and-design/references/correction-loop.md",
		);
		assert.match(
			loop,
			/1\. .*When Reviewer repair is enabled .*without launching an author delta packet.*When Reviewer repair is disabled, dispatch only those findings/,
		);
	});
});
