/**
 * #277: the DoD Manifest intro tells the owner what work is about to be done.
 * The freeze says so, without blocking, when it does not.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import closeout from "../hooks/closeout.cjs";
import planPackage from "../hooks/plan-package.cjs";

const { checkManifestIntro } = planPackage;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const journey_settings = { planning_wave: { required_sessions: [] } };
const intro = (fields) =>
	checkManifestIntro({ journey_settings, dod_manifest: fields });
const unclear = (...missing) => [
	{ code: "manifest_intro_unclear", missing, blocking: false },
];

describe("#277 DoD Manifest intro", () => {
	it("reports an intro made of plan structure", () => {
		// The opening of a real plan kept in this repository.
		const real = JSON.parse(
			read(
				"docs/plans/2026-09-22-assurance-gate-and-review-flow/implementation.json",
			),
		).dod_manifest;
		assert.match(real.bluf, /S1-S4/);
		assert.deepEqual(intro(real), unclear("kind_of_work", "deliverable"));
		assert.deepEqual(
			intro({
				bluf: "Approve this plan to start work.",
				lede: "10 slices in 3 waves cover 47 requirements. SPEC-BATCH-2 follows SPEC-BATCH-1. 2 choices are open.",
			}),
			unclear("kind_of_work", "deliverable"),
		);
	});

	it("accepts a plain intro in either opening field", () => {
		const plain =
			"This is a specification revision. It rewrites ten interface specifications so they agree with each other. The result is ten updated documents for your approval. No code changes.";
		assert.deepEqual(intro({ lede: plain }), []);
		assert.deepEqual(intro({ bluf: plain }), []);
		assert.deepEqual(
			intro({
				lede: "We are fixing the sign-in timeout.",
				bluf: "You will get a tested patch to approve.",
			}),
			[],
		);
	});

	it("names the one part that is missing", () => {
		assert.deepEqual(
			intro({ lede: "This is a code change to the export screen." }),
			unclear("deliverable"),
		);
		assert.deepEqual(
			intro({ lede: "The result is one approved plan." }),
			unclear("kind_of_work"),
		);
	});

	it("accepts plain-English work verbs, contractions, line breaks, and deliverable phrases", () => {
		for (const sentence of [
			"Documents the webhook retry policy. The result is an operator guide.",
			"Hardens the token parser against malformed input. The result is a tested patch.",
			"Audits session cookie flags across services. The result is a security report.",
			"Defines the billing event schema. The result is a versioned schema file.",
			"Benchmarks the query planner under load. The result is a latency report.",
			"Speeds up cold starts in the worker. The result is a faster worker.",
			"Optimizes image resizing in the pipeline. The result is a tested patch.",
			"Cleans up dead feature flags in checkout. The result is a smaller bundle.",
			"Deploys the billing webhook service. The result is a live endpoint.",
			"Verifies backup restores on staging. The result is a signed report.",
		]) {
			assert.deepEqual(intro({ lede: sentence }), [], sentence);
		}
		for (const sentence of [
			"Fixes the sign-in timeout. You'll get a tested patch.",
			"Audits the export job. You\u2019ll receive a report.",
			"This fixes login.\nThe result\nis a tested patch.",
			"Audits the export job. It outputs a report.",
			"Configures the gateway rules. It yields a verified config.",
			"Fixes the sign-in timeout. It ships a tested patch.",
			"Documents the release steps. It leaves you with a guide.",
		]) {
			assert.deepEqual(intro({ lede: sentence }), [], sentence);
		}
	});

	it("does not let negated exclusions satisfy kind_of_work", () => {
		assert.deepEqual(
			intro({ lede: "The result is three waves of work. No code changes." }),
			unclear("kind_of_work"),
		);
		assert.deepEqual(
			intro({
				lede: "This is a specification revision. It rewrites ten specs. The result is ten updated documents. No code changes.",
			}),
			[],
		);
	});

	it("accepts test/tests/testing work phrasing", () => {
		assert.deepEqual(
			intro({
				lede: "We will run the login limit tests. The result is a report of which cases passed. Production stays untouched.",
			}),
			[],
		);
	});

	it("accepts colon forms for result and deliverable", () => {
		assert.deepEqual(
			intro({
				lede: "Fix the sign-in timeout. The result: a tested patch. The sign-in flow stays the same.",
			}),
			[],
		);
		assert.deepEqual(
			intro({
				lede: "Fix the sign-in timeout. Deliverable: a tested patch. The sign-in flow stays the same.",
			}),
			[],
		);
	});

	it("strips coordinated negated code and configuration exclusions", () => {
		assert.deepEqual(
			intro({
				lede: "No code changes or configuration changes. The result is three waves of work.",
			}),
			unclear("kind_of_work"),
		);
	});

	it("reports a missing intro, and skips packages without a Manifest or from before the planning wave", () => {
		assert.deepEqual(
			intro({ title: "Plan", lede: "  " }),
			unclear("kind_of_work", "deliverable"),
		);
		for (const doc of [
			undefined,
			{ journey_settings },
			{ journey_settings, dod_manifest: 42 },
			{ dod_manifest: { title: "Historical plan" } },
		])
			assert.deepEqual(checkManifestIntro(doc), []);
	});

	it("documents what the intro must say, with examples that pass the check", () => {
		const grammar = read(
			"skills/planning-and-design/references/artifact-grammar.md",
		);
		const start = grammar.indexOf("## DoD Manifest intro");
		assert.ok(start > 0, "the grammar has an intro section");
		const section = grammar.slice(start, grammar.indexOf("\n## ", start + 1));
		for (const part of ["kind of work", "subject", "deliverable", "exclusion"])
			assert.match(section, new RegExp(part, "i"));
		assert.match(
			section.replace(/\s+/g, " "),
			/Keep slice counts, plan identifiers and internal names out/,
		);
		const examples = [
			...section.matchAll(/^- \*\*(.+?):\*\* ([\s\S]+?)(?=\n- |\n\n)/gm),
		];
		const kinds = examples.map((example) => example[1]);
		for (const kind of [
			"Code change",
			"Specification revision",
			"Document writing",
			"Test evidence",
		])
			assert.ok(
				kinds.some((name) => name.startsWith(kind)),
				kind,
			);
		for (const [, kind, text] of examples) {
			assert.deepEqual(intro({ lede: text.replace(/\s+/g, " ") }), [], kind);
			assert.doesNotMatch(text, /\bS\d|\bslices?\b|\bwaves?\b/i, kind);
		}
		assert.match(
			read("skills/planning-and-design/SKILL.md").replace(/\s+/g, " "),
			/`references\/artifact-grammar\.md#dod-manifest-intro`/,
		);
	});

	it("allows closeout handoff when final freeze PASS receipt has only advisory findings", () => {
		const result = closeout.evaluate({
			mode: "handoff",
			final_freeze_receipt: {
				stage: "final",
				outcome: "PASS",
				manifest_digest: "a".repeat(64),
				findings: unclear("kind_of_work"),
				exit_code: 0,
			},
			manifest_delivery: {
				path: "plan-dod-manifest.html",
				sha256: "b".repeat(64),
				opened_in: "Chrome",
				delivered_at: "2026-12-21T00:00:00Z",
			},
		});
		assert.equal(result.outcome, "ADVISE");
		assert.equal(result.reason, "handoff_complete");
	});

	it("still refuses closeout handoff when final freeze PASS receipt has blocking or non-object findings", () => {
		for (const [label, findings] of [
			[
				"finding omitting blocking",
				[{ code: "manifest_intro_unclear", missing: ["kind_of_work"] }],
			],
			[
				"finding with blocking: true",
				[
					{
						code: "manifest_intro_unclear",
						missing: ["kind_of_work"],
						blocking: true,
					},
				],
			],
			[
				"mixed advisory and blocking findings",
				[
					{
						code: "manifest_intro_unclear",
						missing: ["kind_of_work"],
						blocking: false,
					},
					{ code: "other_issue", blocking: true },
				],
			],
			["non-object string finding", ["manifest_intro_unclear"]],
			["null finding", [null]],
			["array finding", [[]]],
		]) {
			const result = closeout.evaluate({
				mode: "handoff",
				final_freeze_receipt: {
					stage: "final",
					outcome: "PASS",
					manifest_digest: "a".repeat(64),
					findings,
					exit_code: 0,
				},
				manifest_delivery: {
					path: "plan-dod-manifest.html",
					sha256: "b".repeat(64),
					opened_in: "Chrome",
					delivered_at: "2026-12-21T00:00:00Z",
				},
			});
			assert.equal(result.outcome, "REROUTE", label);
			assert.equal(
				result.reason,
				"handoff_refused:final_freeze_receipt_invalid",
				label,
			);
		}
	});
});
