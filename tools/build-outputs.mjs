#!/usr/bin/env node
/**
 * Build outputs of a Lifecycle, kept outside its evidence (#301).
 *
 *   node <plugin root>/tools/build-outputs.mjs record --build-root R
 *        --slice S --output NAME --path REL
 *   node <plugin root>/tools/build-outputs.mjs clean --build-root R [--dry-run]
 *
 * `record` registers one finished output and prints its path, size and digest
 * for the evidence receipt. A later record of the same slice and output
 * replaces the earlier one. `clean` deletes only replaced outputs, and only
 * while they are unchanged; it never touches an unrecorded path.
 */
import { createHash, randomBytes } from "node:crypto";
import {
	closeSync,
	constants as fsConstants,
	fsyncSync,
	lstatSync,
	mkdirSync,
	openSync,
	realpathSync,
	renameSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import storage from "../hooks/evidence-storage.cjs";

const {
	RECORDS_DIR,
	checkRecordDir,
	crossesLink,
	hasIntactReplacement,
	measure,
	outputPath,
	readOutputs,
	resolveBuildRoot,
	supersededOutputs,
} = storage;
const USAGE =
	"usage: node tools/build-outputs.mjs record --build-root R --slice S --output NAME --path REL\n" +
	"       node tools/build-outputs.mjs clean --build-root R [--dry-run]\n";
const LOCK_FLAGS =
	fsConstants.O_WRONLY |
	fsConstants.O_CREAT |
	fsConstants.O_EXCL |
	(fsConstants.O_NOFOLLOW || 0);

function assertContainedTarget(root, rel) {
	const target = path.resolve(root, rel);
	if (target === root || !target.startsWith(root + path.sep))
		throw new Error(`the output must be a path inside the build root: ${rel}`);
	return target;
}

function unlinkOrdinaryFile(file, expectedDir) {
	if (path.dirname(file) !== expectedDir)
		throw new Error(`refusing to unlink outside records directory: ${file}`);
	const stat = lstatSync(file);
	if (!stat.isFile() || stat.nlink !== 1)
		throw new Error(`refusing to unlink non-ordinary file: ${file}`);
	unlinkSync(file);
}

function withLock(root, createDir, fn) {
	let dir = checkRecordDir(root);
	if (!dir) {
		if (!createDir) return fn(null);
		mkdirSync(path.join(root, RECORDS_DIR));
		dir = checkRecordDir(root);
	}
	const lockPath = path.join(dir, ".lock");
	let lockFd;
	try {
		lockFd = openSync(lockPath, LOCK_FLAGS, 0o600);
	} catch (error) {
		if (error.code === "EEXIST")
			throw new Error(`build-output records are locked: ${lockPath}`);
		throw error;
	}
	try {
		writeFileSync(lockFd, `${process.pid}\n`);
		closeSync(lockFd);
		lockFd = undefined;
		return fn(dir);
	} finally {
		if (lockFd !== undefined) closeSync(lockFd);
		try {
			if (checkRecordDir(root) === dir) unlinkOrdinaryFile(lockPath, dir);
		} catch {
			// Leave error handling to caller if directory state was altered.
		}
	}
}

function writeRecordAtomically(dir, recordName, entry) {
	const recordPath = path.join(dir, recordName);
	const existing = lstatSync(recordPath, { throwIfNoEntry: false });
	if (existing && (!existing.isFile() || existing.nlink !== 1))
		throw new Error(
			`the build-output record must be an ordinary file: ${recordPath}`,
		);
	const tmpName = `.tmp-${process.pid}-${randomBytes(8).toString("hex")}`;
	const tmpPath = path.join(dir, tmpName);
	const fd = openSync(tmpPath, LOCK_FLAGS, 0o600);
	try {
		writeFileSync(fd, `${JSON.stringify(entry)}\n`);
		fsyncSync(fd);
		closeSync(fd);
		renameSync(tmpPath, recordPath);
	} catch (error) {
		try {
			closeSync(fd);
		} catch {
			// Already closed.
		}
		try {
			unlinkOrdinaryFile(tmpPath, dir);
		} catch {
			// Already moved or removed.
		}
		throw error;
	}
}

function record(root, { slice, output, path: given }) {
	if (!slice?.trim() || !output?.trim() || !given?.trim())
		throw new Error("record needs --slice, --output and --path");
	const rel = outputPath(given);
	const target = assertContainedTarget(root, rel);
	if (crossesLink(root, rel)) throw new Error(`the output is a link: ${rel}`);
	return withLock(root, true, (dir) => {
		if (crossesLink(root, rel)) throw new Error(`the output is a link: ${rel}`);
		const existing = readOutputs(root);
		const samePath = existing.find((entry) => entry.path === rel);
		if (samePath && (samePath.slice !== slice || samePath.output !== output))
			throw new Error(
				`${rel} is already recorded for ${samePath.slice}/${samePath.output}`,
			);
		const others = existing.filter((entry) => entry.path !== rel);
		const within = (child, parent) => child.startsWith(parent + path.sep);
		const overlap = others.find(
			(entry) => within(rel, entry.path) || within(entry.path, rel),
		);
		if (overlap)
			throw new Error(`${rel} overlaps the recorded output ${overlap.path}`);
		const entry = {
			slice,
			output,
			path: rel,
			...measure(target),
			// Two records in one millisecond still keep their order.
			recorded_at: Math.max(
				Date.now(),
				...existing.map((other) => other.recorded_at + 1),
			),
		};
		const name = `${createHash("sha256").update(rel).digest("hex").slice(0, 32)}.json`;
		writeRecordAtomically(dir, name, entry);
		return entry;
	});
}

/** Why a replaced output must stay, or null when it can go. */
function refusal(root, entry) {
	const target = path.resolve(root, entry.path);
	if (
		target !== entry.abs ||
		target === root ||
		!target.startsWith(root + path.sep)
	)
		return "invalid_path";
	if (crossesLink(root, entry.path)) return "symlink";
	if (measure(entry.abs).sha256 !== entry.sha256)
		return "changed_since_recorded";
	return null;
}

function restoreQuarantined(stagingPath, targetPath) {
	if (lstatSync(targetPath, { throwIfNoEntry: false })) return false;
	renameSync(stagingPath, targetPath);
	return true;
}

function cleanOne(root, dir, entry, dryRun, options = {}) {
	const base = { path: entry.path, slice: entry.slice, output: entry.output };
	try {
		const reason = refusal(root, entry);
		if (reason) return { ...base, action: "refused", reason };
		if (dryRun) return { ...base, action: "would_remove", bytes: entry.bytes };
		if (checkRecordDir(root) !== dir)
			return { ...base, action: "refused", reason: "invalid_records_dir" };

		const stagingPath = path.join(
			dir,
			`.staging-${process.pid}-${randomBytes(8).toString("hex")}`,
		);
		renameSync(entry.abs, stagingPath);
		let quarantined = true;
		try {
			options.afterQuarantine?.(entry, stagingPath);
			const stagedStat = lstatSync(stagingPath);
			if (stagedStat.isSymbolicLink()) {
				const restored = restoreQuarantined(stagingPath, entry.abs);
				quarantined = false;
				return {
					...base,
					action: "refused",
					reason: restored ? "symlink" : "restore_blocked",
				};
			}
			const measured = measure(stagingPath);
			if (measured.sha256 !== entry.sha256) {
				const restored = restoreQuarantined(stagingPath, entry.abs);
				quarantined = false;
				return {
					...base,
					action: "refused",
					reason: restored ? "changed_since_recorded" : "restore_blocked",
				};
			}
			if (!hasIntactReplacement(root, entry)) {
				const restored = restoreQuarantined(stagingPath, entry.abs);
				quarantined = false;
				return {
					...base,
					action: "refused",
					reason: restored ? "replacement_unavailable" : "restore_blocked",
				};
			}
			rmSync(stagingPath, { recursive: true });
			quarantined = false;
			if (checkRecordDir(root) !== dir)
				throw new Error("records directory changed during clean");
			unlinkOrdinaryFile(entry.record, dir);
			return { ...base, action: "removed", bytes: entry.bytes };
		} catch (error) {
			if (quarantined) {
				try {
					restoreQuarantined(stagingPath, entry.abs);
				} catch {
					// If restore fails, surface the original error below.
				}
			}
			throw error;
		}
	} catch (error) {
		return { ...base, action: "refused", reason: error.code || error.message };
	}
}

function clean(root, dryRun, options = {}) {
	return withLock(root, false, (dir) => {
		if (!dir) return { build_root: root, results: [], reclaimed_bytes: 0 };
		const results = supersededOutputs(root).map((entry) =>
			cleanOne(root, dir, entry, dryRun, options),
		);
		return {
			build_root: root,
			results,
			reclaimed_bytes: results
				.filter((result) => result.action === "removed")
				.reduce((sum, result) => sum + result.bytes, 0),
		};
	});
}

function main() {
	const { values, positionals } = parseArgs({
		options: {
			"build-root": { type: "string" },
			slice: { type: "string" },
			output: { type: "string" },
			path: { type: "string" },
			"dry-run": { type: "boolean", default: false },
		},
		allowPositionals: true,
	});
	const [command, ...extra] = positionals;
	if (extra.length || !["record", "clean"].includes(command))
		throw new Error("name one command: record or clean");
	const root = resolveBuildRoot(values["build-root"]);
	if (command === "record") return record(root, values);
	const report = clean(root, values["dry-run"]);
	if (report.results.some((result) => result.action === "refused"))
		process.exitCode = 1;
	return report;
}

export { clean, record };

// import.meta.url is the real path; argv[1] may run through a symlinked path.
const invoked = (() => {
	if (!process.argv[1]) return false;
	try {
		return (
			realpathSync(path.resolve(process.argv[1])) ===
			realpathSync(fileURLToPath(import.meta.url))
		);
	} catch {
		return false;
	}
})();

if (invoked) {
	try {
		process.stdout.write(`${JSON.stringify(main(), null, 2)}\n`);
	} catch (error) {
		process.stderr.write(`build-outputs: ${error.message}\n${USAGE}`);
		process.exitCode = 2;
	}
}
