/**
 * #301: evidence keeps small records. Build output goes to a build directory
 * outside it, a check refuses oversized evidence, and Lifecycle close removes
 * the outputs that a newer repair round replaced.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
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
const storage = require("../hooks/evidence-storage.cjs");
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

describe("#301 deletion-safety and storage regressions", () => {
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

	it("1. refuses symlinked .bearing-build-outputs dir and symlinked record json", (t) => {
		const root = scratch(t);
		const outside = scratch(t);
		put(root, "release/app", "v1\n");
		symlinkSync(outside, path.join(root, storage.RECORDS_DIR));

		assert.throws(() => storage.readOutputs(root));
		assert.equal(record(root, "release").status, 2);
		assert.equal(clean(root).status, 2);
		const blockedDir = completion({ build_root: root });
		assert.equal(blockedDir.outcome, "BLOCK");
		assert.match(blockedDir.reason, /build_root_unreadable/);

		const root2 = threeRounds(t);
		const recDir = path.join(root2, storage.RECORDS_DIR);
		const recFiles = readdirSync(recDir).filter((f) => f.endsWith(".json"));
		const realRec = path.join(recDir, recFiles[0]);
		const externalRec = path.join(outside, "external.json");
		writeFileSync(
			externalRec,
			JSON.stringify({
				slice: "B1a",
				output: "release",
				path: "release",
				files: 1,
				bytes: 1,
				sha256: "a".repeat(64),
				recorded_at: 1,
			}),
		);
		rmSync(realRec);
		symlinkSync(externalRec, realRec);

		assert.throws(() => storage.readOutputs(root2));
		assert.equal(record(root2, "release-4").status, 2);
		assert.equal(clean(root2).status, 2);
		const blockedFile = completion({ build_root: root2 });
		assert.equal(blockedFile.outcome, "BLOCK");
		assert.match(blockedFile.reason, /build_root_unreadable/);
		assert.ok(existsSync(path.join(root2, "release/bin/app")));
	});

	it("2. rejects build-root, traversal, non-string, and NUL output paths", (t) => {
		for (const bad of ["./", ".", "a/..", 123, "a\0b", "a\\b"]) {
			assert.throws(
				() => storage.outputPath(bad),
				`outputPath(${JSON.stringify(bad)}) must throw`,
			);
		}
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		const res = record(root, "./");
		assert.equal(res.status, 2);
		assert.equal(res.body, null);
		assert.equal(existsSync(path.join(root, storage.RECORDS_DIR)), false);
	});

	it("3. preserves older intact round when newer round is damaged or symlinked", (t) => {
		const root1 = scratch(t);
		put(root1, "release/app", "v1\n");
		put(root1, "release-2/app", "v2\n");
		assert.equal(record(root1, "release").status, 0);
		assert.equal(record(root1, "release-2").status, 0);
		// Truncate newer round so its digest no longer matches
		truncateSync(path.join(root1, "release-2/app"), 0);
		assert.deepEqual(storage.supersededOutputs(root1), []);
		assert.deepEqual(clean(root1).body.results, []);
		assert.ok(existsSync(path.join(root1, "release/app")));

		const root2 = scratch(t);
		const outside = scratch(t);
		put(outside, "app", "v2\n");
		put(root2, "release/app", "v1\n");
		put(root2, "release-2/app", "v2\n");
		assert.equal(record(root2, "release").status, 0);
		assert.equal(record(root2, "release-2").status, 0);
		// Replace newer round with a symlink to identical content outside
		rmSync(path.join(root2, "release-2"), { recursive: true });
		symlinkSync(outside, path.join(root2, "release-2"));
		assert.deepEqual(storage.supersededOutputs(root2), []);
		assert.deepEqual(clean(root2).body.results, []);
		assert.ok(existsSync(path.join(root2, "release/app")));
	});

	it("4. rejects shared paths, duplicate/overlapping metadata, and equal timestamps", (t) => {
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		assert.equal(record(root, "release", "release", "B1a").status, 0);
		const hijack = record(root, "release", "other", "B1a");
		assert.equal(hijack.status, 2);
		const hijackSlice = record(root, "release", "release", "B1b");
		assert.equal(hijackSlice.status, 2);

		// Duplicate path in metadata fails closed
		const dupRoot = threeRounds(t);
		const dupRecDir = path.join(dupRoot, storage.RECORDS_DIR);
		const existingRecs = readdirSync(dupRecDir).filter((f) =>
			f.endsWith(".json"),
		);
		const recContent = JSON.parse(
			require("node:fs").readFileSync(
				path.join(dupRecDir, existingRecs[0]),
				"utf8",
			),
		);
		writeFileSync(
			path.join(dupRecDir, "dup.json"),
			`${JSON.stringify({ ...recContent, recorded_at: recContent.recorded_at + 999 })}\n`,
		);
		assert.throws(() => storage.readOutputs(dupRoot));
		assert.equal(clean(dupRoot).status, 2);
		assert.ok(existsSync(path.join(dupRoot, "release/bin/app")));

		// Overlapping paths in metadata fail closed
		const ovRoot = threeRounds(t);
		const ovRecDir = path.join(ovRoot, storage.RECORDS_DIR);
		writeFileSync(
			path.join(ovRecDir, "overlap.json"),
			`${JSON.stringify({
				slice: "B1a",
				output: "nested",
				path: "release/bin",
				files: 1,
				bytes: 1,
				sha256: "b".repeat(64),
				recorded_at: Date.now() + 1000,
			})}\n`,
		);
		assert.throws(() => storage.readOutputs(ovRoot));
		assert.equal(clean(ovRoot).status, 2);
		assert.ok(existsSync(path.join(ovRoot, "release/bin/app")));

		// Equal recorded_at within same (slice, output) fails closed
		const eqRoot = scratch(t);
		put(eqRoot, "r1/app", "v1\n");
		put(eqRoot, "r2/app", "v2\n");
		assert.equal(record(eqRoot, "r1").status, 0);
		assert.equal(record(eqRoot, "r2").status, 0);
		const eqDir = path.join(eqRoot, storage.RECORDS_DIR);
		const eqFiles = readdirSync(eqDir).filter((f) => f.endsWith(".json"));
		const first = JSON.parse(
			require("node:fs").readFileSync(path.join(eqDir, eqFiles[0]), "utf8"),
		);
		const second = JSON.parse(
			require("node:fs").readFileSync(path.join(eqDir, eqFiles[1]), "utf8"),
		);
		second.recorded_at = first.recorded_at;
		writeFileSync(path.join(eqDir, eqFiles[1]), `${JSON.stringify(second)}\n`);
		assert.throws(() => storage.readOutputs(eqRoot));
		assert.equal(clean(eqRoot).status, 2);
		assert.ok(existsSync(path.join(eqRoot, "r1/app")));
		assert.ok(existsSync(path.join(eqRoot, "r2/app")));
	});

	it("5. quarantine-verify-delete serializes via lock and leaves no staging or lock files behind", (t) => {
		const root = threeRounds(t);
		const recDir = path.join(root, storage.RECORDS_DIR);
		const lockFile = path.join(recDir, ".lock");
		writeFileSync(lockFile, "busy\n");
		assert.equal(clean(root).status, 2);
		assert.equal(record(root, "release-4").status, 2);
		assert.ok(existsSync(path.join(root, "release/bin/app")));
		rmSync(lockFile);

		const res = clean(root);
		assert.equal(res.status, 0);
		assert.equal(res.body.results.length, 2);
		assert.ok(existsSync(path.join(root, "release-3/bin/app")));
		const recEntries = readdirSync(recDir);
		assert.equal(
			recEntries.filter((n) => !n.endsWith(".json")).length,
			0,
			`unexpected leftover staging/lock entries: ${recEntries.join(", ")}`,
		);
		assert.equal(recEntries.length, 1);
	});

	it("6. rejects FIFOs in recorded directories without hanging", (t) => {
		const mkfifo = spawnSync("mkfifo", ["--version"], { encoding: "utf8" });
		if (mkfifo.error && mkfifo.error.code === "ENOENT") {
			t.skip("mkfifo binary unavailable");
			return;
		}
		const root = scratch(t);
		put(root, "with-fifo/app", "v1\n");
		const fifo1 = path.join(root, "with-fifo/pipe");
		assert.equal(spawnSync("mkfifo", [fifo1]).status, 0);
		const recRes = record(root, "with-fifo");
		assert.equal(recRes.status, 2);
		assert.match(recRes.stderr, /unsupported_file_type|unsupported/i);

		const root2 = threeRounds(t);
		const fifo2 = path.join(root2, "release/pipe");
		assert.equal(spawnSync("mkfifo", [fifo2]).status, 0);
		const cleanRes = clean(root2);
		assert.equal(cleanRes.status, 1);
		assert.equal(cleanRes.body.results[0].action, "refused");
		assert.equal(cleanRes.body.results[0].reason, "unsupported_file_type");
		assert.ok(existsSync(path.join(root2, "release/bin/app")));
	});

	it("7. validates record fields and blocks build_root inside evidence_dir", (t) => {
		const baseRecord = {
			slice: "B1a",
			output: "release",
			path: "release",
			files: 1,
			bytes: 3,
			sha256: "a".repeat(64),
			recorded_at: 1000,
		};
		const badVariants = [
			{ ...baseRecord, sha256: undefined },
			{ ...baseRecord, sha256: "not-a-sha" },
			{ ...baseRecord, bytes: undefined },
			{ ...baseRecord, bytes: -1 },
			{ ...baseRecord, files: undefined },
			{ ...baseRecord, files: 1.5 },
		];
		for (const variant of badVariants) {
			const root = scratch(t);
			put(root, "release/app", "v1\n");
			mkdirSync(path.join(root, storage.RECORDS_DIR), { recursive: true });
			writeFileSync(
				path.join(root, storage.RECORDS_DIR, "bad.json"),
				`${JSON.stringify(variant)}\n`,
			);
			assert.throws(() => storage.readOutputs(root));
			const blocked = completion({ build_root: root });
			assert.equal(blocked.outcome, "BLOCK");
			assert.match(blocked.reason, /build_root_unreadable/);
		}

		const ev = scratch(t);
		put(ev, "receipt.md", "ok\n");
		const sameDir = completion({ evidence_dir: ev, build_root: ev });
		assert.equal(sameDir.outcome, "BLOCK");
		assert.match(sameDir.reason, /build_root_inside_evidence/);

		const sub = path.join(ev, "nested-build");
		mkdirSync(sub, { recursive: true });
		const subDir = completion({ evidence_dir: ev, build_root: sub });
		assert.equal(subDir.outcome, "BLOCK");
		assert.match(subDir.reason, /build_root_inside_evidence/);
	});

	it("8. flags root node_modules directory and rejects overflowing --max-mb", (t) => {
		const parent = scratch(t);
		const nm = path.join(parent, "node_modules");
		put(nm, "dep/index.js", "module.exports = 1;\n");
		const res = check(nm);
		assert.equal(res.status, 1);
		assert.equal(res.body.outcome, "FAIL");
		assert.deepEqual(res.body.findings, [
			{ path: nm, code: "node_modules_directory" },
		]);

		const ev = scratch(t);
		put(ev, "receipt.md", "ok\n");
		const overflow = check("--max-mb=1e308", ev);
		assert.equal(overflow.status, 2);
		assert.equal(overflow.body, null);
	});
});

describe("#301 second-round deletion-safety regressions", () => {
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

	async function loadBuildOutputs() {
		const savedExit = process.exitCode;
		const mod = await import("../tools/build-outputs.mjs");
		process.exitCode = savedExit;
		return mod;
	}

	it("(#2) does not overwrite an occupied destination during digest-mismatch rollback", async (t) => {
		const mod = await loadBuildOutputs();
		assert.equal(typeof mod.clean, "function");
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		put(root, "release-2/app", "v2\n");
		assert.equal(record(root, "release").status, 0);
		assert.equal(record(root, "release-2").status, 0);

		const report = mod.clean(root, false, {
			afterQuarantine(entry, stagingPath) {
				writeFileSync(path.join(stagingPath, "app"), "tampered\n");
				put(root, `${entry.path}/app`, "freshly recreated\n");
			},
		});
		assert.equal(report.results.length, 1);
		assert.equal(report.results[0].action, "refused");
		assert.equal(report.results[0].reason, "restore_blocked");
		assert.equal(
			readFileSync(path.join(root, "release/app"), "utf8"),
			"freshly recreated\n",
		);
		const staged = readdirSync(path.join(root, storage.RECORDS_DIR)).filter(
			(name) => name.startsWith(".staging-"),
		);
		assert.equal(staged.length, 1);
	});

	it("(#3) re-verifies surviving replacement before deleting quarantined copy", async (t) => {
		const mod = await loadBuildOutputs();
		assert.equal(typeof mod.clean, "function");
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		put(root, "release-2/app", "v2\n");
		assert.equal(record(root, "release").status, 0);
		assert.equal(record(root, "release-2").status, 0);

		const report = mod.clean(root, false, {
			afterQuarantine() {
				rmSync(path.join(root, "release-2"), { recursive: true });
			},
		});
		assert.equal(report.results.length, 1);
		assert.equal(report.results[0].action, "refused");
		assert.equal(report.results[0].reason, "replacement_unavailable");
		assert.equal(readFileSync(path.join(root, "release/app"), "utf8"), "v1\n");
	});

	it("(#4) blocks closeout when .lock or .staging-* remains in records directory", (t) => {
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		assert.equal(record(root, "release").status, 0);
		assert.equal(completion({ build_root: root }).outcome, "ADVISE");

		const recDir = path.join(root, storage.RECORDS_DIR);
		const lockFile = path.join(recDir, ".lock");
		writeFileSync(lockFile, "99999\n");
		const lockBlocked = completion({ build_root: root });
		assert.equal(lockBlocked.outcome, "BLOCK");
		assert.match(lockBlocked.reason, /stranded_cleanup_state/);
		rmSync(lockFile);

		const stagingDir = path.join(recDir, ".staging-99999-deadbeef");
		mkdirSync(stagingDir);
		const stagingBlocked = completion({ build_root: root });
		assert.equal(stagingBlocked.outcome, "BLOCK");
		assert.match(stagingBlocked.reason, /stranded_cleanup_state/);
		rmSync(stagingDir, { recursive: true });

		assert.equal(completion({ build_root: root }).outcome, "ADVISE");
	});

	it("(#5) blocks closeout when evidence_dir is a subdirectory of build_root", (t) => {
		const buildRoot = scratch(t);
		const evSub = path.join(buildRoot, "evidence");
		put(evSub, "receipt.md", "ok\n");
		const blocked = completion({ evidence_dir: evSub, build_root: buildRoot });
		assert.equal(blocked.outcome, "BLOCK");
		assert.match(
			blocked.reason,
			/build_root_inside_evidence|build_root_overlaps_evidence/,
		);
	});

	it("(#6) refuses to delete an older round when a newer round symlinks into it", (t) => {
		const root = scratch(t);
		put(root, "release/app", "v1\n");
		put(root, "release-2/other", "v2\n");
		symlinkSync(
			path.join(root, "release/app"),
			path.join(root, "release-2/linked-app"),
		);
		assert.equal(record(root, "release").status, 0);
		assert.equal(record(root, "release-2").status, 0);

		assert.deepEqual(storage.supersededOutputs(root), []);
		const res = clean(root);
		assert.equal(res.status, 0);
		assert.deepEqual(res.body.results, []);
		assert.ok(existsSync(path.join(root, "release/app")));
		assert.equal(
			readFileSync(path.join(root, "release-2/linked-app"), "utf8"),
			"v1\n",
		);
	});

	it("(#7) detects executable permission changes in measure() and clean()", (t) => {
		const root = scratch(t);
		const bin1 = put(root, "release/app", "#!/bin/sh\necho v1\n");
		const bin2 = put(root, "release-2/app", "#!/bin/sh\necho v2\n");
		chmodSync(bin1, 0o755);
		chmodSync(bin2, 0o755);
		assert.equal(record(root, "release").status, 0);
		assert.equal(record(root, "release-2").status, 0);

		const before = storage.measure(path.join(root, "release-2")).sha256;
		chmodSync(bin2, 0o644);
		const after = storage.measure(path.join(root, "release-2")).sha256;
		assert.notEqual(after, before);

		assert.deepEqual(storage.supersededOutputs(root), []);
		const res = clean(root);
		assert.deepEqual(res.body.results, []);
		assert.ok(existsSync(bin1));
	});

	it("(#8) rejects whitespace-only --slice, --output, or --path without writing records", (t) => {
		const root = scratch(t);
		put(root, "a.bin", "data\n");
		for (const args of [
			["--slice", "   ", "--output", "dist", "--path", "a.bin"],
			["--slice", "B1a", "--output", "  ", "--path", "a.bin"],
			["--slice", "B1a", "--output", "dist", "--path", "   "],
		]) {
			const res = run(OUTPUTS, "record", "--build-root", root, ...args);
			assert.equal(res.status, 2);
			assert.equal(res.body, null);
		}
		assert.equal(existsSync(path.join(root, storage.RECORDS_DIR)), false);
	});
});

describe("#301 final surgical polish regressions", () => {
	it("executes record and clean when build-outputs.mjs is invoked via symlink", (t) => {
		const linkDir = scratch(t);
		const linkedCli = path.join(linkDir, "build-outputs-link.mjs");
		symlinkSync(OUTPUTS, linkedCli);

		const root = scratch(t);
		put(root, "release/app", "v1\n");
		put(root, "release-2/app", "v2\n");

		const rec1 = run(
			linkedCli,
			"record",
			"--build-root",
			root,
			"--slice",
			"B1a",
			"--output",
			"release",
			"--path",
			"release",
		);
		assert.equal(rec1.status, 0);
		assert.ok(rec1.body, "record via symlink must output JSON");
		assert.equal(rec1.body.path, "release");

		const rec2 = run(
			linkedCli,
			"record",
			"--build-root",
			root,
			"--slice",
			"B1a",
			"--output",
			"release",
			"--path",
			"release-2",
		);
		assert.equal(rec2.status, 0);
		assert.ok(rec2.body, "second record via symlink must output JSON");
		assert.equal(rec2.body.path, "release-2");

		const cleaned = run(linkedCli, "clean", "--build-root", root);
		assert.equal(cleaned.status, 0);
		assert.ok(cleaned.body, "clean via symlink must output JSON");
		assert.deepEqual(
			cleaned.body.results.map((entry) => [entry.path, entry.action]),
			[["release", "removed"]],
		);
	});

	it("changes measure() digest when chmodSync changes 0o755 to 0o655", (t) => {
		const root = scratch(t);
		const file = put(root, "release/app", "#!/bin/sh\necho v1\n");
		chmodSync(file, 0o755);
		const digest755 = storage.measure(path.join(root, "release")).sha256;
		chmodSync(file, 0o655);
		const digest655 = storage.measure(path.join(root, "release")).sha256;
		assert.notEqual(digest655, digest755);
	});

	it("prevents clean from deleting an older round when a symlink chain passes through it", (t) => {
		const root = scratch(t);
		const outside = scratch(t);
		const targetFile = put(outside, "target.txt", "external\n");

		put(root, "old/app", "v1\n");
		symlinkSync(targetFile, path.join(root, "old/hop"));

		const midLink = path.join(outside, "mid");
		symlinkSync(path.join(root, "old/hop"), midLink);

		put(root, "new/app", "v2\n");
		symlinkSync("../old/hop", path.join(root, "new/direct"));
		symlinkSync(midLink, path.join(root, "new/indirect"));

		assert.equal(record(root, "old").status, 0);
		assert.equal(record(root, "new").status, 0);

		assert.deepEqual(storage.supersededOutputs(root), []);
		const res = clean(root);
		assert.equal(res.status, 0);
		assert.deepEqual(res.body.results, []);
		assert.ok(existsSync(path.join(root, "old/hop")));

		// Also verify multi-hop alone (without the direct link) blocks deletion.
		const root2 = scratch(t);
		const outside2 = scratch(t);
		const targetFile2 = put(outside2, "target.txt", "external\n");
		put(root2, "old/app", "v1\n");
		symlinkSync(targetFile2, path.join(root2, "old/hop"));
		const midLink2 = path.join(outside2, "mid");
		symlinkSync(path.join(root2, "old/hop"), midLink2);
		put(root2, "new/app", "v2\n");
		symlinkSync(midLink2, path.join(root2, "new/a"));

		assert.equal(record(root2, "old").status, 0);
		assert.equal(record(root2, "new").status, 0);
		assert.deepEqual(storage.supersededOutputs(root2), []);
		const res2 = clean(root2);
		assert.equal(res2.status, 0);
		assert.deepEqual(res2.body.results, []);
		assert.ok(existsSync(path.join(root2, "old/hop")));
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
