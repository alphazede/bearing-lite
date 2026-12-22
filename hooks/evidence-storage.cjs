#!/usr/bin/env node
"use strict";

/**
 * Evidence storage check (#301). Evidence keeps small, reviewable records, so a
 * folder that holds a file over the limit or a node_modules directory fails.
 * This module also reads the build-output records that
 * tools/build-outputs.mjs writes. It never writes or deletes anything.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const DEFAULT_MAX_MB = 25;
const MB = 1024 * 1024;
/** One JSON file per recorded output, kept inside the build root. */
const RECORDS_DIR = ".bearing-build-outputs";
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const SAFE_OPEN_READ =
	fs.constants.O_RDONLY |
	(fs.constants.O_NOFOLLOW || 0) |
	(fs.constants.O_NONBLOCK || 0);

function typedError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

function maxBytes(megabytes) {
	const limit = Number(megabytes ?? DEFAULT_MAX_MB);
	const bytes = limit * MB;
	if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(bytes))
		throw new Error("the size limit must be a positive number of megabytes");
	return bytes;
}

/** Links are not followed: a link stores a path, not the file behind it. */
function checkDirectory(dir, limit, report) {
	let rootStat;
	try {
		rootStat = fs.lstatSync(dir);
	} catch (error) {
		report.findings.push({
			path: dir,
			code: "unreadable_directory",
			detail: error.code,
		});
		return;
	}
	if (rootStat.isDirectory() && path.basename(dir) === "node_modules") {
		report.findings.push({ path: dir, code: "node_modules_directory" });
		return;
	}
	let entries;
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch (error) {
		report.findings.push({
			path: dir,
			code: "unreadable_directory",
			detail: error.code,
		});
		return;
	}
	entries.sort((a, b) => (a.name < b.name ? -1 : 1));
	for (const entry of entries) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules")
				report.findings.push({ path: abs, code: "node_modules_directory" });
			else checkDirectory(abs, limit, report);
			continue;
		}
		let stat;
		try {
			stat = fs.lstatSync(abs);
		} catch (error) {
			report.findings.push({
				path: abs,
				code: "unreadable_entry",
				detail: error.code,
			});
			continue;
		}
		report.files += 1;
		report.bytes += stat.size;
		if (stat.size > limit)
			report.findings.push({
				path: abs,
				code: "file_over_limit",
				bytes: stat.size,
			});
	}
}

/**
 * @param {string | string[]} dirs evidence folders
 * @param {{ maxMb?: number | string }} [options]
 */
function checkEvidence(dirs, options = {}) {
	const limit = maxBytes(options.maxMb);
	const report = { files: 0, bytes: 0, findings: [] };
	const list = [].concat(dirs);
	if (!list.length) report.findings.push({ code: "no_evidence_directory" });
	for (const dir of list) {
		if (typeof dir === "string" && dir.trim())
			checkDirectory(path.resolve(dir), limit, report);
		else report.findings.push({ code: "no_evidence_directory" });
	}
	return {
		outcome: report.findings.length ? "FAIL" : "PASS",
		max_bytes: limit,
		...report,
	};
}

/** The real build root; anything but an ordinary directory throws. */
function resolveBuildRoot(buildRoot) {
	if (typeof buildRoot !== "string" || !buildRoot.trim())
		throw new Error("a build root is required");
	const root = fs.realpathSync(path.resolve(buildRoot));
	if (!fs.statSync(root).isDirectory())
		throw new Error(`the build root is not a directory: ${root}`);
	if (root === path.parse(root).root)
		throw new Error("the build root cannot be the filesystem root");
	return root;
}

/** An output path as recorded: relative, inside the root, never the root. */
function outputPath(rel) {
	if (
		typeof rel !== "string" ||
		!rel.trim() ||
		rel.includes("\0") ||
		rel.includes("\\") ||
		path.isAbsolute(rel)
	)
		throw new Error(`the output must be a path inside the build root: ${rel}`);
	if (rel.split("/").includes(".."))
		throw new Error(`the output must be a path inside the build root: ${rel}`);
	const clean = path.normalize(rel);
	const parts = clean.split(path.sep).filter((part) => part && part !== ".");
	if (
		!parts.length ||
		path.isAbsolute(clean) ||
		parts[0] === ".." ||
		parts[0] === RECORDS_DIR ||
		parts.some((part) => part === "." || part === "..")
	)
		throw new Error(`the output must be a path inside the build root: ${rel}`);
	return parts.join(path.sep);
}

/** Returns the records directory path if present and ordinary, null if absent. */
function checkRecordDir(root) {
	const dir = path.join(root, RECORDS_DIR);
	const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
	if (!stat) return null;
	if (stat.isSymbolicLink() || !stat.isDirectory())
		throw new Error(
			`the build-output records directory must be an ordinary directory: ${dir}`,
		);
	return dir;
}

function fileDigest(file) {
	const hash = crypto.createHash("sha256");
	const chunk = Buffer.alloc(1024 * 1024);
	const fd = fs.openSync(file, SAFE_OPEN_READ);
	try {
		const stat = fs.fstatSync(fd);
		if (!stat.isFile())
			throw typedError(
				"unsupported_file_type",
				`unsupported file type: ${file}`,
			);
		for (;;) {
			const read = fs.readSync(fd, chunk, 0, chunk.length, null);
			if (!read) return hash.digest("hex");
			hash.update(chunk.subarray(0, read));
		}
	} finally {
		fs.closeSync(fd);
	}
}

/** Digest of a file or tree: names, link targets and file contents. */
function measure(abs) {
	const hash = crypto.createHash("sha256");
	const total = { files: 0, bytes: 0 };
	const add = (...fields) => hash.update(`${JSON.stringify(fields)}\n`);
	const walk = (item, rel) => {
		const stat = fs.lstatSync(item);
		if (stat.isDirectory()) {
			add("directory", rel);
			for (const name of fs.readdirSync(item).sort())
				walk(path.join(item, name), `${rel}/${name}`);
			return;
		}
		if (stat.isFile()) {
			total.files += 1;
			total.bytes += stat.size;
			add("file", rel, (stat.mode & 0o777).toString(8), fileDigest(item));
			return;
		}
		if (stat.isSymbolicLink()) {
			total.files += 1;
			add("link", rel, fs.readlinkSync(item));
			return;
		}
		throw typedError("unsupported_file_type", `unsupported file type: ${item}`);
	};
	walk(abs, "");
	return { ...total, sha256: hash.digest("hex") };
}

/** True when any component between the root and the output is a link. */
function crossesLink(root, rel) {
	let current = root;
	for (const part of rel.split(path.sep)) {
		current = path.join(current, part);
		if (fs.lstatSync(current).isSymbolicLink()) return true;
	}
	return false;
}

function readOrdinaryRecordText(file) {
	const lstat = fs.lstatSync(file);
	if (!lstat.isFile() || lstat.nlink !== 1)
		throw new Error(
			`the build-output record must be an ordinary file: ${file}`,
		);
	const fd = fs.openSync(file, SAFE_OPEN_READ);
	try {
		const fstat = fs.fstatSync(fd);
		if (!fstat.isFile() || fstat.nlink !== 1)
			throw new Error(
				`the build-output record must be an ordinary file: ${file}`,
			);
		return fs.readFileSync(fd, "utf8");
	} finally {
		fs.closeSync(fd);
	}
}

function readRecord(file) {
	const record = JSON.parse(readOrdinaryRecordText(file));
	const isObject =
		record !== null && typeof record === "object" && !Array.isArray(record);
	const named =
		isObject &&
		[record.slice, record.output].every(
			(value) => typeof value === "string" && value.trim().length > 0,
		);
	const validFields =
		named &&
		typeof record.recorded_at === "number" &&
		Number.isFinite(record.recorded_at) &&
		typeof record.sha256 === "string" &&
		SHA256_HEX.test(record.sha256) &&
		Number.isSafeInteger(record.bytes) &&
		record.bytes >= 0 &&
		Number.isSafeInteger(record.files) &&
		record.files >= 0;
	if (!validFields)
		throw new Error(`the build-output record is malformed: ${file}`);
	return {
		...record,
		sha256: record.sha256.toLowerCase(),
		path: outputPath(record.path),
		record: file,
	};
}

function validateOutputSet(records) {
	const seenPaths = new Set();
	const seenTimestamps = new Set();
	const within = (child, parent) => child.startsWith(parent + path.sep);
	for (let i = 0; i < records.length; i += 1) {
		const current = records[i];
		if (seenPaths.has(current.path))
			throw new Error(`duplicate build-output record path: ${current.path}`);
		seenPaths.add(current.path);
		const stampKey = `${current.slice}\0${current.output}\0${current.recorded_at}`;
		if (seenTimestamps.has(stampKey))
			throw new Error(
				`duplicate recorded_at timestamp for ${current.slice}/${current.output}`,
			);
		seenTimestamps.add(stampKey);
		for (let j = i + 1; j < records.length; j += 1) {
			const other = records[j];
			if (within(current.path, other.path) || within(other.path, current.path))
				throw new Error(
					`overlapping build-output records: ${current.path} and ${other.path}`,
				);
		}
	}
}

/** Every recorded output, oldest first; `present` tells whether it exists. */
function readOutputs(root) {
	const dir = checkRecordDir(root);
	if (!dir) return [];
	const names = fs.readdirSync(dir).filter((name) => name.endsWith(".json"));
	const records = names.map((name) => {
		const record = readRecord(path.join(dir, name));
		const abs = path.resolve(root, record.path);
		if (abs === root || !abs.startsWith(root + path.sep))
			throw new Error(
				`the output must be a path inside the build root: ${record.path}`,
			);
		const present = Boolean(fs.lstatSync(abs, { throwIfNoEntry: false }));
		return { ...record, abs, present };
	});
	validateOutputSet(records);
	return records.sort((a, b) => a.recorded_at - b.recorded_at);
}

function isAtOrInside(candidate, target) {
	return candidate === target || candidate.startsWith(target + path.sep);
}

const MAX_SYMLINK_HOPS = 40;

function symlinkTouchesPath(linkPath, targetAbs) {
	let current = linkPath;
	for (let hops = 0; hops < MAX_SYMLINK_HOPS; hops += 1) {
		let stat;
		try {
			stat = fs.lstatSync(current);
		} catch {
			break;
		}
		if (!stat.isSymbolicLink()) break;
		let rawTarget;
		try {
			rawTarget = fs.readlinkSync(current);
		} catch {
			return true;
		}
		const lexical = path.resolve(path.dirname(current), rawTarget);
		if (isAtOrInside(lexical, targetAbs)) return true;
		let next = lexical;
		try {
			const realParent = fs.realpathSync(path.dirname(lexical));
			const resolvedStep = path.join(realParent, path.basename(lexical));
			if (isAtOrInside(resolvedStep, targetAbs)) return true;
			next = resolvedStep;
		} catch {
			// Parent directory may not exist; continue hopping lexically.
		}
		current = next;
	}
	try {
		if (isAtOrInside(fs.realpathSync(linkPath), targetAbs)) return true;
	} catch {
		// Dangling link or symlink loop; hop checks above cover intermediate paths.
	}
	return false;
}

/** True when sourceAbs (or any symlink inside it) resolves at or inside targetAbs. */
function linksIntoPath(sourceAbs, targetAbs) {
	const walk = (item) => {
		let stat;
		try {
			stat = fs.lstatSync(item);
		} catch {
			return false;
		}
		if (stat.isSymbolicLink()) {
			return symlinkTouchesPath(item, targetAbs);
		}
		if (stat.isDirectory()) {
			for (const name of fs.readdirSync(item)) {
				if (walk(path.join(item, name))) return true;
			}
		}
		return false;
	};
	return walk(sourceAbs);
}

/** True when an interrupted clean or record left .lock or .staging-* behind. */
function hasStrandedCleanupState(root) {
	const dir = checkRecordDir(root);
	if (!dir) return false;
	return fs
		.readdirSync(dir)
		.some((name) => name === ".lock" || name.startsWith(".staging-"));
}

function isIntactOutput(root, entry) {
	if (!entry.present) return false;
	try {
		if (crossesLink(root, entry.path)) return false;
		return measure(entry.abs).sha256 === entry.sha256;
	} catch {
		return false;
	}
}

/**
 * True when at least one newer intact round of the same slice and output
 * still exists and no present later output symlinks into entry.abs.
 */
function hasIntactReplacement(root, entry) {
	const presentLater = readOutputs(root).filter(
		(other) => other.present && other.recorded_at > entry.recorded_at,
	);
	if (presentLater.some((later) => linksIntoPath(later.abs, entry.abs)))
		return false;
	return presentLater.some(
		(later) =>
			later.slice === entry.slice &&
			later.output === entry.output &&
			isIntactOutput(root, later),
	);
}

/**
 * Outputs that a newer intact round of the same slice and output replaced.
 * Only a newer round that exists, crosses no symlinks, has no unsupported
 * entry types, matches its recorded digest, and does not symlink into the
 * older output counts as a valid replacement.
 */
function supersededOutputs(root) {
	const present = readOutputs(root).filter((entry) => entry.present);
	const intactCache = new Map();
	const isIntact = (entry) => {
		if (!intactCache.has(entry.record))
			intactCache.set(entry.record, isIntactOutput(root, entry));
		return intactCache.get(entry.record);
	};
	return present.filter((entry, index) => {
		const laterEntries = present.slice(index + 1);
		if (laterEntries.some((later) => linksIntoPath(later.abs, entry.abs)))
			return false;
		return laterEntries.some(
			(later) =>
				later.slice === entry.slice &&
				later.output === entry.output &&
				isIntact(later),
		);
	});
}

function main() {
	let report;
	try {
		const { values, positionals } = parseArgs({
			options: { "max-mb": { type: "string" } },
			allowPositionals: true,
		});
		if (!positionals.length) throw new Error("name an evidence directory");
		report = checkEvidence(positionals, { maxMb: values["max-mb"] });
	} catch (error) {
		process.stderr.write(
			`evidence-storage: ${error.message}\n` +
				"usage: node hooks/evidence-storage.cjs [--max-mb N] <evidence dir>...\n",
		);
		process.exitCode = 2;
		return;
	}
	process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	process.exitCode = report.outcome === "PASS" ? 0 : 1;
}

module.exports = {
	RECORDS_DIR,
	checkEvidence,
	checkRecordDir,
	crossesLink,
	hasIntactReplacement,
	hasStrandedCleanupState,
	linksIntoPath,
	measure,
	outputPath,
	readOutputs,
	resolveBuildRoot,
	supersededOutputs,
};

if (require.main === module) main();
