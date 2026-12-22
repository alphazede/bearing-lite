#!/usr/bin/env node
"use strict";

/**
 * Evidence storage check (#301). Evidence keeps small, reviewable records, so a
 * folder that holds a file over the limit or a node_modules directory fails.
 * This module also reads the build-output records that
 * tools/build-outputs.mjs writes. It never writes or deletes anything.
 */

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const DEFAULT_MAX_MB = 25;
const MB = 1024 * 1024;
/** One JSON file per recorded output, kept inside the build root. */
const RECORDS_DIR = ".bearing-build-outputs";

function maxBytes(megabytes) {
	const limit = Number(megabytes ?? DEFAULT_MAX_MB);
	if (!Number.isFinite(limit) || limit <= 0)
		throw new Error("the size limit must be a positive number of megabytes");
	return limit * MB;
}

/** Links are not followed: a link stores a path, not the file behind it. */
function checkDirectory(dir, limit, report) {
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
		const { size } = fs.lstatSync(abs);
		report.files += 1;
		report.bytes += size;
		if (size > limit)
			report.findings.push({ path: abs, code: "file_over_limit", bytes: size });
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
	const clean = typeof rel === "string" ? path.normalize(rel) : "";
	const parts = clean.split(path.sep).filter(Boolean);
	if (
		!rel ||
		path.isAbsolute(clean) ||
		clean === "." ||
		parts[0] === ".." ||
		parts[0] === RECORDS_DIR
	)
		throw new Error(`the output must be a path inside the build root: ${rel}`);
	return parts.join(path.sep);
}

function readRecord(file) {
	const record = JSON.parse(fs.readFileSync(file, "utf8"));
	const named = [record.slice, record.output].every(
		(value) => typeof value === "string" && value,
	);
	if (!named || !Number.isFinite(record.recorded_at))
		throw new Error(`the build-output record is malformed: ${file}`);
	return { ...record, path: outputPath(record.path), record: file };
}

/** Every recorded output, oldest first; `present` tells whether it exists. */
function readOutputs(root) {
	const dir = path.join(root, RECORDS_DIR);
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (error) {
		if (error.code === "ENOENT") return [];
		throw error;
	}
	return names
		.filter((name) => name.endsWith(".json"))
		.map((name) => {
			const record = readRecord(path.join(dir, name));
			const abs = path.join(root, record.path);
			const present = Boolean(fs.lstatSync(abs, { throwIfNoEntry: false }));
			return { ...record, abs, present };
		})
		.sort((a, b) => a.recorded_at - b.recorded_at);
}

/**
 * Outputs that a newer round of the same slice and output replaced. Only a
 * newer round that still exists replaces one, so the last copy is never listed.
 */
function supersededOutputs(root) {
	const present = readOutputs(root).filter((entry) => entry.present);
	return present.filter((entry, index) =>
		present
			.slice(index + 1)
			.some(
				(later) => later.slice === entry.slice && later.output === entry.output,
			),
	);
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
	outputPath,
	readOutputs,
	resolveBuildRoot,
	supersededOutputs,
};

if (require.main === module) main();
