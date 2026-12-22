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
import { createHash } from "node:crypto";
import {
	closeSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readlinkSync,
	readSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import storage from "../hooks/evidence-storage.cjs";

const {
	RECORDS_DIR,
	outputPath,
	readOutputs,
	resolveBuildRoot,
	supersededOutputs,
} = storage;
const USAGE =
	"usage: node tools/build-outputs.mjs record --build-root R --slice S --output NAME --path REL\n" +
	"       node tools/build-outputs.mjs clean --build-root R [--dry-run]\n";

function fileDigest(file) {
	const hash = createHash("sha256");
	const chunk = Buffer.alloc(1024 * 1024);
	const fd = openSync(file, "r");
	try {
		for (;;) {
			const read = readSync(fd, chunk, 0, chunk.length, null);
			if (!read) return hash.digest("hex");
			hash.update(chunk.subarray(0, read));
		}
	} finally {
		closeSync(fd);
	}
}

/** Digest of a file or tree: names, link targets and file contents. */
function measure(abs) {
	const hash = createHash("sha256");
	const total = { files: 0, bytes: 0 };
	const add = (...fields) => hash.update(`${JSON.stringify(fields)}\n`);
	const walk = (item, rel) => {
		const stat = lstatSync(item);
		if (stat.isDirectory()) {
			add("directory", rel);
			for (const name of readdirSync(item).sort())
				walk(path.join(item, name), `${rel}/${name}`);
			return;
		}
		total.files += 1;
		if (stat.isFile()) {
			total.bytes += stat.size;
			add("file", rel, fileDigest(item));
		} else if (stat.isSymbolicLink()) add("link", rel, readlinkSync(item));
		else add("other", rel);
	};
	walk(abs, "");
	return { ...total, sha256: hash.digest("hex") };
}

/** True when any component between the root and the output is a link. */
function crossesLink(root, rel) {
	let current = root;
	for (const part of rel.split(path.sep)) {
		current = path.join(current, part);
		if (lstatSync(current).isSymbolicLink()) return true;
	}
	return false;
}

function record(root, { slice, output, path: given }) {
	if (!slice || !output || !given)
		throw new Error("record needs --slice, --output and --path");
	const rel = outputPath(given);
	if (crossesLink(root, rel)) throw new Error(`the output is a link: ${rel}`);
	const others = readOutputs(root).filter((entry) => entry.path !== rel);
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
		...measure(path.join(root, rel)),
		// Two records in one millisecond still keep their order.
		recorded_at: Math.max(
			Date.now(),
			...others.map((other) => other.recorded_at + 1),
		),
	};
	const dir = path.join(root, RECORDS_DIR);
	mkdirSync(dir, { recursive: true });
	const name = createHash("sha256").update(rel).digest("hex").slice(0, 32);
	writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify(entry)}\n`);
	return entry;
}

/** Why a replaced output must stay, or null when it can go. */
function refusal(root, entry) {
	if (crossesLink(root, entry.path)) return "symlink";
	if (measure(entry.abs).sha256 !== entry.sha256)
		return "changed_since_recorded";
	return null;
}

function cleanOne(root, entry, dryRun) {
	const base = { path: entry.path, slice: entry.slice, output: entry.output };
	try {
		const reason = refusal(root, entry);
		if (reason) return { ...base, action: "refused", reason };
		if (dryRun) return { ...base, action: "would_remove", bytes: entry.bytes };
		rmSync(entry.abs, { recursive: true });
		rmSync(entry.record);
		return { ...base, action: "removed", bytes: entry.bytes };
	} catch (error) {
		return { ...base, action: "refused", reason: error.code || error.message };
	}
}

function clean(root, dryRun) {
	const results = supersededOutputs(root).map((entry) =>
		cleanOne(root, entry, dryRun),
	);
	return {
		build_root: root,
		results,
		reclaimed_bytes: results
			.filter((result) => result.action === "removed")
			.reduce((sum, result) => sum + result.bytes, 0),
	};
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

try {
	process.stdout.write(`${JSON.stringify(main(), null, 2)}\n`);
} catch (error) {
	process.stderr.write(`build-outputs: ${error.message}\n${USAGE}`);
	process.exitCode = 2;
}
