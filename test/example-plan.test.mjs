/**
 * #298: the sample plan under docs/examples/ stays a real, complete package. It
 * passes the final freeze, and its page is what the renderer makes from it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLE = "docs/examples/json-output";
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const node = (...args) =>
	spawnSync(process.execPath, args, {
		cwd: ROOT,
		encoding: "utf8",
		timeout: 30_000,
	});

describe("#298 sample plan", () => {
	it("holds exactly the five planning artifacts, each introduced in the guide", () => {
		const files = readdirSync(path.join(ROOT, EXAMPLE)).sort();
		assert.deepEqual(files, [
			"design.md",
			"implementation.json",
			"json-output-dod-manifest.html",
			"json-output-technical-plan.md",
			"seit.json",
		]);
		const guide = read("docs/examples/README.md");
		for (const file of files)
			assert.ok(guide.includes(`](json-output/${file})`), file);
		assert.match(read("README.md"), /\]\(docs\/examples\/README\.md\)/);
	});

	it("passes the final freeze with no findings", () => {
		const result = node("hooks/plan-package.cjs", EXAMPLE);
		const { outcome, stage, findings } = JSON.parse(result.stdout);
		assert.deepEqual(
			{ outcome, stage, findings },
			{ outcome: "PASS", stage: "final", findings: [] },
		);
	});

	it("ships the page that the renderer makes from it", () => {
		const result = node(
			"tools/render-dod-manifest.mjs",
			`${EXAMPLE}/implementation.json`,
			"--check",
		);
		assert.equal(
			result.status,
			0,
			`${result.stderr}\nRender it again: node tools/render-dod-manifest.mjs ${EXAMPLE}/implementation.json`,
		);
	});

	it("fails the freeze after an edit, as the guide says", (t) => {
		const root = mkdtempSync(path.join(tmpdir(), "example-plan-"));
		t.after(() => rmSync(root, { recursive: true, force: true }));
		mkdirSync(path.join(root, ".git"));
		const copy = path.join(root, EXAMPLE);
		cpSync(path.join(ROOT, EXAMPLE), copy, { recursive: true });
		const freeze = () => node("hooks/plan-package.cjs", copy).status;
		assert.equal(freeze(), 0);
		writeFileSync(
			path.join(copy, "design.md"),
			`${read(`${EXAMPLE}/design.md`)}\nOne more decision.\n`,
		);
		assert.equal(freeze(), 1);
	});

	it("traces every requirement to a proof case, a command and a slice", () => {
		const seit = JSON.parse(read(`${EXAMPLE}/seit.json`));
		const plan = JSON.parse(read(`${EXAMPLE}/implementation.json`));
		const commands = seit.procedures_and_commands.map((row) => row.id);
		const text = read(`${EXAMPLE}/json-output-technical-plan.md`);
		const required = [...text.matchAll(/^- \*\*(AC-WC-\d+):\*\*/gm)].map(
			(match) => match[1],
		);
		assert.equal(required.length, 3);
		for (const id of required) {
			const proof = seit.proof_cases.find((row) => row.requirement_id === id);
			assert.ok(proof, id);
			assert.ok(commands.includes(proof.command_id), proof.id);
			assert.ok(
				plan.slices.some(
					(slice) =>
						slice.requirement_ids.includes(id) &&
						slice.seit_proof_rows.includes(proof.id) &&
						slice.command_ids.includes(proof.command_id),
				),
				id,
			);
		}
	});

	it("exposes non-empty command pass rules in the W1 wave view", () => {
		const result = node("hooks/plan-package.cjs", "wave", EXAMPLE, "W1");
		assert.equal(result.status, 0, result.stderr);
		const wave = JSON.parse(result.stdout);
		assert.equal(wave.outcome, "PASS");
		const sliceCommands = wave.slices.flatMap((slice) => slice.commands);
		assert.ok(sliceCommands.length > 0);
		assert.ok(wave.exit_commands.length > 0);
		for (const cmd of [...sliceCommands, ...wave.exit_commands]) {
			assert.equal(typeof cmd.pass, "string", cmd.id);
			assert.ok(cmd.pass.trim().length > 0, cmd.id);
		}
	});

	it("keeps SEIT-WC-001 and SEIT-WC-003 pass_fail_rule faithful to contracts", () => {
		const seit = JSON.parse(read(`${EXAMPLE}/seit.json`));
		const wc001 = seit.proof_cases.find((row) => row.id === "SEIT-WC-001");
		const wc003 = seit.proof_cases.find((row) => row.id === "SEIT-WC-003");
		assert.ok(wc001, "SEIT-WC-001");
		assert.ok(wc003, "SEIT-WC-003");
		assert.match(wc001.pass_fail_rule, /one line|single[- ]line/i);
		assert.match(wc001.pass_fail_rule, /newline/i);
		assert.match(wc003.pass_fail_rule, /standard error|stderr/i);
	});

	it("checks raw stdout single-line and trailing newline in SEIT-WC-001 procedure and evidence", () => {
		const seit = JSON.parse(read(`${EXAMPLE}/seit.json`));
		const wc001 = seit.proof_cases.find((row) => row.id === "SEIT-WC-001");
		assert.ok(wc001, "SEIT-WC-001");
		for (const field of ["stimulus_or_procedure", "observable_evidence"]) {
			assert.match(wc001[field], /raw (standard output|stdout)/i, field);
			assert.match(wc001[field], /one line|single[- ]line/i, field);
			assert.match(wc001[field], /newline/i, field);
		}
	});

	it("carries all wave W1 entry and exit criteria from the technical plan", () => {
		const plan = JSON.parse(read(`${EXAMPLE}/implementation.json`));
		const wave = plan.waves[0];
		assert.ok(wave, "W1");
		assert.match(wave.entry, /baseline/i);
		assert.match(wave.entry, /pass/i);
		assert.match(wave.exit, /user guide/i);
		assert.match(wave.exit, /real output/i);
	});
});
