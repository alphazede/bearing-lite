/**
 * #301: evidence keeps small records. Build output goes to a build directory
 * outside it, a check refuses oversized evidence, and Lifecycle close removes
 * the outputs that a newer repair round replaced.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	assertContracts,
	assertLocalLinksResolve,
	flat,
	ROOT,
	readShipped,
} from "./skill-contract-fixture.mjs";

const require = createRequire(import.meta.url);
const closeout = require("../hooks/closeout.cjs");
const CHECK = path.join(ROOT, "hooks/evidence-storage.cjs");
const OUTPUTS = path.join(ROOT, "tools/build-outputs.mjs");
const MB = 1024 * 1024;

function scratch(t) {
	const dir = mkdtempSync(path.join(tmpdir(), "bl-evidence-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function put(root, rel, content = "x\n") {
	const file = path.join(root, rel);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, content);
	return file;
}

/** A sparse file: the right size without writing the bytes. */
function putSized(root, rel, bytes) {
	const file = put(root, rel, "");
	truncateSync(file, bytes);
	return file;
}

function run(script, ...args) {
	const child = spawnSync(process.execPath, [script, ...args], {
		encoding: "utf8",
		timeout: 30000,
	});
	return {
		status: child.status,
		stderr: child.stderr,
		body: child.stdout.trim() ? JSON.parse(child.stdout) : null,
	};
}

function check(...args) {
	return run(CHECK, ...args);
}

function record(root, rel, output = "release", slice = "B1a") {
	return run(
		OUTPUTS,
		"record",
		...["--build-root", root, "--slice", slice],
		...["--output", output, "--path", rel],
	);
}

function clean(root, ...flags) {
	return run(OUTPUTS, "clean", "--build-root", root, ...flags);
}

/** Three release rounds of one slice, as a repair loop leaves them. */
function threeRounds(t) {
	const root = scratch(t);
	for (const round of ["release", "release-2", "release-3"]) {
		put(root, `${round}/bin/app`, `binary of ${round}\n`);
		put(root, `${round}/node_modules/dep/index.js`);
		assert.equal(record(root, round).status, 0);
	}
	return root;
}

describe("#301 evidence size check", () => {
	it("passes the small records that evidence is for", (t) => {
		const dir = scratch(t);
		put(dir, "B1a/receipt.md");
		put(dir, "B1a/release/manifest.json", "{}\n");
		put(dir, "B1a/logs/build.log");
		const { status, body } = check(dir);
		assert.equal(status, 0);
		assert.equal(body.outcome, "PASS");
		assert.deepEqual(body.findings, []);
		assert.equal(body.files, 3);
	});

	it("fails a file over 25 MB and names it with its size", (t) => {
		const dir = scratch(t);
		putSized(dir, "B1a/at-limit.bin", 25 * MB);
		const big = putSized(dir, "B1a/release/collector", 25 * MB + 1);
		const { status, body } = check(dir);
		assert.equal(status, 1);
		assert.equal(body.outcome, "FAIL");
		assert.deepEqual(body.findings, [
			{ path: big, code: "file_over_limit", bytes: 25 * MB + 1 },
		]);
	});

	it("fails a node_modules directory at any depth without walking it", (t) => {
		const dir = scratch(t);
		put(dir, "B1a/content-2/app/node_modules/dep/index.js");
		put(dir, "B1a/content-2/app/server.js");
		const { status, body } = check(dir);
		assert.equal(status, 1);
		assert.deepEqual(body.findings, [
			{
				path: path.join(dir, "B1a/content-2/app/node_modules"),
				code: "node_modules_directory",
			},
		]);
		assert.equal(body.files, 1);
	});

	it("takes another limit and several folders, and refuses a bad limit", (t) => {
		const dir = scratch(t);
		putSized(dir, "one/trace.zip", 2 * MB);
		putSized(dir, "two/trace.zip", 2 * MB);
		const dirs = [path.join(dir, "one"), path.join(dir, "two")];
		assert.equal(check("--max-mb", "3", ...dirs).status, 0);
		assert.equal(check("--max-mb", "1", ...dirs).body.findings.length, 2);
		for (const bad of ["0", "-1", "lots"])
			assert.equal(check(`--max-mb=${bad}`, ...dirs).status, 2);
	});

	it("does not follow links, and never passes a folder it cannot read", (t) => {
		const dir = scratch(t);
		const big = putSized(dir, "build/app", 26 * MB);
		mkdirSync(path.join(dir, "evidence"));
		symlinkSync(big, path.join(dir, "evidence/app"));
		assert.equal(check(path.join(dir, "evidence")).status, 0);
		const missing = check(path.join(dir, "absent"));
		assert.equal(missing.status, 1);
		assert.equal(missing.body.findings[0].code, "unreadable_directory");
		assert.equal(check().status, 2);
	});
});

describe("#301 superseded build outputs", () => {
	it("records an output with a digest that follows its content", (t) => {
		const root = scratch(t);
		put(root, "release/bin/app", "one\n");
		put(root, "other/bin/app", "one\n");
		const first = record(root, "release").body;
		assert.equal(first.path, "release");
		assert.equal(first.files, 1);
		assert.equal(first.bytes, 4);
		assert.match(first.sha256, /^[0-9a-f]{64}$/);
		assert.equal(record(root, "other", "other").body.sha256, first.sha256);
		put(root, "release/bin/app", "two\n");
		assert.notEqual(record(root, "release").body.sha256, first.sha256);
	});

	it("removes replaced rounds and keeps the newest of each output", (t) => {
		const root = threeRounds(t);
		put(root, "content/server.js");
		assert.equal(record(root, "content", "content").status, 0);
		put(root, "release-other/bin/app");
		assert.equal(record(root, "release-other", "release", "B1b").status, 0);
		put(root, "notes/keep.md");
		const { status, body } = clean(root);
		assert.equal(status, 0);
		assert.deepEqual(
			body.results.map((entry) => [entry.path, entry.action]),
			[
				["release", "removed"],
				["release-2", "removed"],
			],
		);
		assert.ok(body.reclaimed_bytes > 0);
		assert.deepEqual(
			readdirSync(root)
				.filter((name) => !name.startsWith("."))
				.sort(),
			["content", "notes", "release-3", "release-other"],
		);
		assert.deepEqual(clean(root).body.results, []);
	});

	it("lists without deleting on --dry-run", (t) => {
		const root = threeRounds(t);
		const { status, body } = clean(root, "--dry-run");
		assert.equal(status, 0);
		assert.deepEqual(
			body.results.map((entry) => entry.action),
			["would_remove", "would_remove"],
		);
		assert.ok(existsSync(path.join(root, "release/bin/app")));
		assert.equal(clean(root).body.results.length, 2);
	});

	it("keeps an earlier round that is recorded again", (t) => {
		const root = threeRounds(t);
		assert.equal(record(root, "release-2").status, 0);
		clean(root);
		assert.ok(existsSync(path.join(root, "release-2/bin/app")));
		assert.ok(!existsSync(path.join(root, "release")));
		assert.ok(!existsSync(path.join(root, "release-3")));
	});

	it("never deletes the last copy when the newest round is gone", (t) => {
		const root = threeRounds(t);
		rmSync(path.join(root, "release-3"), { recursive: true });
		clean(root);
		assert.ok(existsSync(path.join(root, "release-2/bin/app")));
		assert.ok(!existsSync(path.join(root, "release")));
	});

	it("refuses an output that changed since it was recorded", (t) => {
		const root = threeRounds(t);
		put(root, "release/notes.md", "written later\n");
		const { status, body } = clean(root);
		assert.equal(status, 1);
		assert.deepEqual(
			body.results.map((entry) => [entry.path, entry.action, entry.reason]),
			[
				["release", "refused", "changed_since_recorded"],
				["release-2", "removed", undefined],
			],
		);
		assert.ok(existsSync(path.join(root, "release/notes.md")));
	});

	it("never deletes through a link that replaced an output", (t) => {
		const root = threeRounds(t);
		const outside = scratch(t);
		put(outside, "bin/app", "binary of release\n");
		put(outside, "node_modules/dep/index.js");
		rmSync(path.join(root, "release"), { recursive: true });
		symlinkSync(outside, path.join(root, "release"));
		const { status, body } = clean(root);
		assert.equal(status, 1);
		assert.equal(body.results[0].reason, "symlink");
		assert.ok(existsSync(path.join(outside, "bin/app")));
	});

	it("removes a link inside an output, not what the link points to", (t) => {
		const root = scratch(t);
		const outside = scratch(t);
		put(outside, "shared/dep.js");
		put(root, "release/app");
		symlinkSync(path.join(outside, "shared"), path.join(root, "release/dep"));
		put(root, "release-2/app");
		record(root, "release");
		record(root, "release-2");
		assert.equal(clean(root).body.results[0].action, "removed");
		assert.ok(existsSync(path.join(outside, "shared/dep.js")));
	});

	it("refuses to record a path it could not safely delete later", (t) => {
		const root = scratch(t);
		const outside = scratch(t);
		put(outside, "app");
		put(root, "release/bin/app");
		symlinkSync(outside, path.join(root, "linked"));
		const refused = [".", "..", `../${path.basename(outside)}`, outside];
		for (const rel of [...refused, "linked", "linked/app", "absent"]) {
			const { status, body } = record(root, rel);
			assert.equal(status, 2, `${rel} must be refused`);
			assert.equal(body, null);
		}
		assert.equal(record(root, "release").status, 0);
		const nested = record(root, "release/bin", "other");
		assert.equal(nested.status, 2);
		assert.match(nested.stderr, /overlaps/);
	});
});

describe("#301 Lifecycle close", () => {
	const completion = (extra) =>
		closeout.evaluate({
			mode: "protected_completion",
			candidate_matched: true,
			handoff: {
				verdict: "PASS",
				candidate_ref: "commit:abc",
				changed_paths: ["a.js"],
				tests: "node --test: 0",
				findings: "none",
				blocker: "none",
			},
			...extra,
		});

	it("blocks completion until superseded build outputs are removed", (t) => {
		const root = threeRounds(t);
		const before = completion({ build_root: root });
		assert.equal(before.outcome, "BLOCK");
		assert.match(before.reason, /superseded_build_outputs:2/);
		assert.match(before.recovery, /build-outputs\.mjs clean/);
		assert.equal(clean(root).status, 0);
		const after = completion({ build_root: root });
		assert.equal(after.outcome, "ADVISE");
		assert.equal(after.reason, "protected_completion_ready");
	});

	it("blocks completion while evidence holds build output", (t) => {
		const dir = scratch(t);
		put(dir, "receipt.md");
		assert.equal(completion({ evidence_dir: dir }).outcome, "ADVISE");
		put(dir, "content/node_modules/dep/index.js");
		putSized(dir, "release/app", 26 * MB);
		const blocked = completion({ evidence_dir: [dir] });
		assert.equal(blocked.outcome, "BLOCK");
		assert.match(
			blocked.reason,
			/evidence_storage:node_modules_directory,file_over_limit/,
		);
		assert.equal(blocked.evidence_storage.findings.length, 2);
		rmSync(path.join(dir, "content"), { recursive: true });
		const raised = { evidence_dir: dir, evidence_max_mb: 30 };
		assert.equal(completion(raised).outcome, "ADVISE");
	});

	it("blocks a storage path it cannot read instead of passing it", (t) => {
		const absent = path.join(scratch(t), "absent");
		for (const evidence_dir of [absent, "", 7, []])
			assert.equal(completion({ evidence_dir }).outcome, "BLOCK");
		const badLimit = { evidence_dir: tmpdir(), evidence_max_mb: "lots" };
		assert.equal(completion(badLimit).outcome, "BLOCK");
		for (const build_root of [absent, "", 7]) {
			const verdict = completion({ build_root });
			assert.equal(verdict.outcome, "BLOCK");
			assert.match(verdict.reason, /build_root_unreadable/);
		}
	});

	it("leaves completion unchanged when no storage path is given", () => {
		const verdict = completion({});
		assert.equal(verdict.outcome, "ADVISE");
		assert.equal("evidence_storage" in verdict, false);
	});
});

describe("#301 packet guidance", () => {
	const STORAGE = "skills/bearing-lite/references/storage-lifecycle.md";

	it("sends implementers' build output outside the evidence folder", () => {
		for (const rel of [
			"skills/implementer/SKILL.md",
			"skills/light-implementer/SKILL.md",
		]) {
			const text = readShipped(rel);
			assertContracts(
				flat(text),
				{
					"build output goes to the packet's build directory":
						/build output[^.]*packet's build directory/,
					"never the evidence folder": /never[^.]*evidence folder/,
					"evidence keeps only small records":
						/evidence keeps only[^.]*exit code[^.]*manifest[^.]*hashes[^.]*logs/,
				},
				rel,
			);
			assert.match(text, /storage-lifecycle\.md/);
			assertLocalLinksResolve(rel);
		}
	});

	it("makes the build directory a packet field", () => {
		assertContracts(
			flat(readShipped("skills/bearing-lite/references/pre-packet.md")),
			{
				"packet names a build directory":
					/build directory[^.]*outside[^.]*evidence/,
			},
			"pre-packet.md",
		);
	});

	it("documents the check, the record and the close-time clean-up", () => {
		assertContracts(
			flat(readShipped(STORAGE)),
			{
				"check command": /hooks\/evidence-storage\.cjs/,
				"record command": /build-outputs\.mjs record/,
				"clean at closeout": /closeout[^.]*build-outputs\.mjs clean/,
				"closeout receives both paths": /evidence_dir[^.]*build_root/,
				"synced workspaces": /synced workspace/,
			},
			STORAGE,
		);
		assertLocalLinksResolve(STORAGE);
	});
});
