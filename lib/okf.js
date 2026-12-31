#!/usr/bin/env node
// okf.js TOOLCHAIN_VERSION = "2026.12.31.3" (OKF toolchain of @local/dsh-okf; generated, do not edit)
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
//#region src/host/frontmatter.ts
/**
* Read a YAML scalar.
* @param raw - the text after `key:`, trimmed.
* @returns the scalar value.
*/
function scalar$1(raw) {
	const text = raw.replace(/\s+#.*$/, "").trim();
	if (text === "" || text === "~" || text === "null") return null;
	if (text === "true") return true;
	if (text === "false") return false;
	const quoted = /^(['"])(.*)\1$/.exec(text);
	if (quoted !== null) return quoted[1] === "'" ? (quoted[2] ?? "").replace(/''/g, "'") : unescapeDouble(quoted[2] ?? "");
	if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
	return text;
}
/**
* Undo the common escapes of a double-quoted YAML string.
* @param text - the inside of the quotes.
* @returns the plain string.
*/
function unescapeDouble(text) {
	return text.replace(/\\(["\\nt])/g, (_, ch) => ch === "n" ? "\n" : ch === "t" ? "	" : ch);
}
/**
* Read an inline flow list such as `[a, "b c", d]`.
* @param raw - the text including the brackets.
* @returns the items as strings.
*/
function inlineList(raw) {
	const inner = raw.trim().slice(1, -1).trim();
	if (inner === "") return [];
	return inner.split(",").map((item) => String(scalar$1(item.trim()) ?? "")).filter((item) => item !== "");
}
/**
* Split a markdown file into frontmatter and body.
* @param source - the whole file.
* @returns the understood keys, and the body.
*/
function parsePage(source) {
	const text = source.replace(/^\uFEFF/, "");
	const open = /^---[ \t]*\r?\n/.exec(text);
	if (open === null) return {
		meta: {},
		hasFrontmatter: false,
		body: text
	};
	const rest = text.slice(open[0].length);
	const close = /^---[ \t]*(\r?\n|$)/m.exec(rest);
	if (close === null) return {
		meta: {},
		hasFrontmatter: false,
		body: text
	};
	const block = rest.slice(0, close.index);
	const body = rest.slice(close.index + close[0].length);
	const meta = {};
	const lines = block.split(/\r?\n/);
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index] ?? "";
		const match = /^([A-Za-z_][\w-]*)\s*:(.*)$/.exec(line);
		if (match === null) continue;
		const key = match[1] ?? "";
		const value = (match[2] ?? "").trim();
		if (value.startsWith("[") && value.endsWith("]")) {
			meta[key] = inlineList(value);
			continue;
		}
		if (value !== "" && !value.startsWith("#") && value !== "|" && value !== ">") {
			meta[key] = scalar$1(value);
			continue;
		}
		const items = [];
		let nested = false;
		while (index + 1 < lines.length && /^(\s+|-\s|-$)/.test(lines[index + 1] ?? "")) {
			index += 1;
			const child = lines[index] ?? "";
			const item = /^\s*-\s+(.*)$/.exec(child);
			if (item !== null && !/^[A-Za-z_][\w-]*\s*:/.test(item[1] ?? "") && !/^\s{4,}/.test(child)) items.push(String(scalar$1(item[1] ?? "") ?? ""));
			else if (child.trim() !== "") nested = true;
		}
		if (!nested) meta[key] = items;
	}
	return {
		meta,
		hasFrontmatter: true,
		body
	};
}
/**
* Read a key as a string.
* @param meta - the parsed frontmatter.
* @param key - the key.
* @returns the value as text, or undefined when absent or not a scalar.
*/
function text(meta, key) {
	const value = meta[key];
	if (value === null || value === void 0 || Array.isArray(value)) return void 0;
	return String(value);
}
/**
* Read a key as a list of strings.
* @param meta - the parsed frontmatter.
* @param key - the key.
* @returns the list; a scalar becomes a one-item list.
*/
function list(meta, key) {
	const value = meta[key];
	if (Array.isArray(value)) return [...value];
	if (value === null || value === void 0 || value === "") return [];
	return [String(value)];
}
//#endregion
//#region src/host/stage.ts
/** The tag that flags a stable page for re-checking. */
const REVIEW_TAG$1 = "needs-review";
const STAGES = /* @__PURE__ */ new Set([
	"draft",
	"active",
	"needs_review",
	"deprecated",
	"archived"
]);
/**
* A page's stage.
* @param page - its `status`, legacy `lifecycle`, `tags`, and bundle-relative path.
* @returns the stage, or undefined when the page states none.
*/
function pageStage(page) {
	const flagged = page.tags?.includes(REVIEW_TAG$1) === true;
	const archived = page.path !== void 0 && /^\/?archive\//.test(page.path);
	const legacy = page.lifecycle !== void 0 && STAGES.has(page.lifecycle) ? page.lifecycle : void 0;
	if (legacy !== void 0) return legacy === "active" && flagged ? "needs_review" : legacy;
	switch (page.status ?? "stable") {
		case "draft": return "draft";
		case "":
		case "stable": return flagged ? "needs_review" : "active";
		case "deprecated": return archived ? "archived" : "deprecated";
		default: return;
	}
}
//#endregion
//#region src/okf/time.ts
/**
* OKF v0.3 timestamps (SPEC §5): an RFC 3339 date-time with an offset, or a
* date alone, which means the start of that day in UTC. Anything else does
* not parse, and a `stale_after` that does not parse is never fresh (§5.5).
*
* @module
*/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
/**
* Read an OKF timestamp.
* @param value - the raw value (quotes already dropped), or a YAML-native date.
* @returns milliseconds since the epoch, or undefined when it is absent or malformed.
*/
function parseInstant(value) {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? void 0 : value.getTime();
	if (typeof value !== "string") return void 0;
	const raw = value.trim();
	if (raw === "") return void 0;
	if (DATE.test(raw)) {
		const ms = Date.parse(`${raw}T00:00:00Z`);
		return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw ? void 0 : ms;
	}
	if (!DATE_TIME.test(raw)) return void 0;
	const ms = Date.parse(raw.replace(" ", "T"));
	return Number.isNaN(ms) ? void 0 : ms;
}
/**
* Freshness of a page by its `stale_after` (SPEC §5.5).
* @param staleAfter - the raw value, if any.
* @param now - the current instant, in ms.
* @returns `fresh` when absent or in the future, `stale` when `now >= stale_after`, `malformed` when it does not parse.
*/
function freshness(staleAfter, now) {
	if (staleAfter === void 0 || staleAfter.trim() === "") return "fresh";
	const at = parseInstant(staleAfter);
	if (at === void 0) return "malformed";
	return now >= at ? "stale" : "fresh";
}
//#endregion
//#region src/host/review.ts
/**
* Review state of a wiki page, and the frontmatter stamp an agent edit leaves.
*
* The bundle has no separate "reviewed" field. A page's OKF v0.3 trust tier
* (SPEC §5.3) comes from its *current* `verified` events, those whose `at` is
* on or after `generated.at` (all of them when `generated` is absent):
* none is `unverified`, only non-`human:` actors is `machine-confirmed`, and a
* `human:<id>` actor is `human-reviewed`. Earlier events stay in the file as
* history ("verified before the last change").
*
* A page counts as **reviewed** on the Team Wiki page when it is
* human-reviewed and current knowledge: `status: stable` (or no status, which
* OKF reads as stable), without the `needs-review` tag (and, on a page that
* still carries the retired `lifecycle` key, `lifecycle: active`).
*
* Everything else is **unreviewed**. An agent edit therefore resets a page to
* unreviewed by construction: it replaces `generated` with `{ by: <agent>, at:
* now }`, sets `status: draft` (dropping a legacy `lifecycle` key), and keeps
* `verified` as history. A `human:` event is written by Mark reviewed, or by
* an agent only when that person confirmed the content and gave their id
* (the okf-generate skill's rule).
*
* The Host ships with no YAML library, so this edits the frontmatter as text,
* one top-level key block at a time, and leaves every other key untouched.
*/
/**
* Split a markdown file into its frontmatter lines and body.
* @param source - the file.
* @returns the split, or undefined when the file has no frontmatter.
*/
function splitPage(source) {
	const text = source.replace(/^﻿/, "");
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const open = /^---[ \t]*\r?\n/.exec(text);
	if (open === null) return void 0;
	const rest = text.slice(open[0].length);
	const close = /^---[ \t]*(\r?\n|$)/m.exec(rest);
	if (close === null) return void 0;
	const block = rest.slice(0, close.index).replace(/\r?\n$/, "");
	return {
		block: block === "" ? [] : block.split(/\r?\n/),
		body: rest.slice(close.index + close[0].length),
		eol
	};
}
/**
* Put a split page back together.
* @param page - the split.
* @returns the file.
*/
function joinPage(page) {
	return [
		"---",
		...page.block,
		"---",
		""
	].join(page.eol) + page.body;
}
/**
* Group frontmatter lines by top-level key. Comment and blank lines stay with
* the key above them; lines before the first key form a keyless block.
* @param lines - the frontmatter lines.
* @returns the blocks in order.
*/
function blocks(lines) {
	const out = [];
	for (const line of lines) {
		const match = /^([A-Za-z_][\w-]*)\s*:/.exec(line);
		if (match !== null) out.push({
			key: match[1],
			lines: [line]
		});
		else if (out.length === 0) out.push({
			key: void 0,
			lines: [line]
		});
		else out[out.length - 1]?.lines.push(line);
	}
	return out;
}
/**
* The lines of one top-level key.
* @param lines - the frontmatter lines.
* @param key - the key.
* @returns its lines, or undefined when absent.
*/
function keyLines(lines, key) {
	return blocks(lines).find((block) => block.key === key)?.lines;
}
/**
* Remove top-level keys with every line that belongs to them.
* @param lines - the frontmatter lines.
* @param keys - the keys.
* @returns the new frontmatter lines.
*/
function dropKeys(lines, keys) {
	return blocks(lines).filter((block) => block.key === void 0 || !keys.includes(block.key)).flatMap((block) => block.lines);
}
/**
* The `tags` list, inline (`[a, b]`), block (`- a`) or a single scalar.
* @param lines - the frontmatter lines.
* @returns the tags.
*/
function tagsIn(lines) {
	const own = keyLines(lines, "tags");
	if (own === void 0) return [];
	const head = scalar((own[0] ?? "").replace(/^tags\s*:/, "")) ?? "";
	const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
	if (head.startsWith("[")) return head.replace(/^\[|\]$/g, "").split(",").map(unquote).filter((tag) => tag !== "");
	if (head !== "") return [unquote(head)];
	return own.slice(1).flatMap((line) => {
		const item = /^\s*-\s*(.*)$/.exec(line);
		const value = item === null ? void 0 : scalar(item[1] ?? "");
		return value === void 0 ? [] : [unquote(value)];
	});
}
/**
* Replace or add top-level keys.
* @param lines - the frontmatter lines.
* @param values - key → the replacement lines (the first starts with `key:`).
* @returns the new frontmatter lines. New keys go at the end, in the given order.
*/
function setKeys(lines, values) {
	const all = blocks(lines);
	const done = /* @__PURE__ */ new Set();
	const out = [];
	for (const block of all) {
		const replacement = block.key === void 0 ? void 0 : values[block.key];
		if (replacement === void 0 || block.key === void 0) {
			out.push(...block.lines);
			continue;
		}
		if (done.has(block.key)) continue;
		done.add(block.key);
		const trailing = [];
		for (let index = block.lines.length - 1; index > 0; index -= 1) {
			const line = block.lines[index] ?? "";
			if (line.trim() === "" || /^#/.test(line)) trailing.unshift(line);
			else break;
		}
		out.push(...replacement, ...trailing);
	}
	for (const [key, replacement] of Object.entries(values)) if (!done.has(key)) out.push(...replacement);
	return out;
}
/**
* Read a scalar, dropping quotes and a trailing comment.
* @param raw - the text after `key:`.
* @returns the value, or undefined when blank.
*/
function scalar(raw) {
	const text = raw.replace(/\s+#.*$/, "").trim();
	if (text === "" || text === "~" || text === "null") return void 0;
	const quoted = /^(['"])(.*)\1$/.exec(text);
	return quoted === null ? text : quoted[2];
}
/**
* Read `{ by, at }` from either flow style (`{by: x, at: y}`) or block style
* (`by: x` / `at: y` on their own lines).
* @param lines - the lines holding one actor record.
* @returns the fields found.
*/
function actor(lines) {
	const joined = lines.join("\n");
	const out = {};
	for (const field of ["by", "at"]) {
		const match = new RegExp(`(?:^|[\\s{,-])${field}\\s*:\\s*([^,}\\n]+)`).exec(joined);
		const value = match === null ? void 0 : scalar(match[1] ?? "");
		if (value !== void 0) out[field] = value;
	}
	return out;
}
/**
* Read the `verified` list: one actor record per `- ` item.
* @param lines - the key's lines.
* @returns the records in file order.
*/
function verifiedEntries(lines) {
	const head = lines[0] ?? "";
	const inline = /^verified\s*:\s*\[(.*)\]\s*$/.exec(head);
	if (inline !== null) return [...(inline[1] ?? "").matchAll(/\{[^}]*\}/g)].map((match) => actor([match[0]]));
	const bare = /^verified\s*:\s*(\{.*\})\s*$/.exec(head);
	if (bare !== null) return [actor([bare[1] ?? ""])];
	if (lines.length > 1 && lines.slice(1).every((line) => !/^\s*-/.test(line))) return [actor(lines.slice(1))];
	const items = [];
	for (const line of lines.slice(1)) if (/^\s*-/.test(line)) items.push([line]);
	else if (items.length > 0 && line.trim() !== "") items[items.length - 1]?.push(line);
	return items.map(actor);
}
/**
* A page's `sources` entries (OKF mappings with a `resource`), block or flow style.
* @param source - the file.
* @returns each entry's `resource`, `id` and `title`, in file order; entries without a `resource` are left out.
*/
function sourceEntries(source) {
	const page = splitPage(source);
	const lines = page === void 0 ? void 0 : keyLines(page.block, "sources");
	if (lines === void 0) return [];
	const items = [];
	const inline = /^sources\s*:\s*\[(.*)\]\s*$/.exec(lines[0] ?? "");
	if (inline !== null) for (const match of (inline[1] ?? "").matchAll(/\{[^}]*\}|[^,{}\s][^,{}]*/g)) items.push([match[0]]);
	else for (const line of lines.slice(1)) if (/^\s*-/.test(line)) items.push([line.replace(/^(\s*)-\s*/, "$1  ")]);
	else if (items.length > 0 && line.trim() !== "") items[items.length - 1]?.push(line);
	const out = [];
	for (const item of items) {
		const joined = item.join("\n").trim();
		if (!/^\{|\w+\s*:/.test(joined)) {
			const bare = scalar(joined);
			if (bare !== void 0) out.push({ resource: bare });
			continue;
		}
		const flow = joined.startsWith("{");
		const field = (name) => {
			const match = flow ? new RegExp(`(?:^|[\\s{,])${name}\\s*:\\s*([^,}\\n]+)`).exec(joined) : new RegExp(`^\\s*${name}\\s*:(.*)$`, "m").exec(joined);
			return match === null ? void 0 : scalar(match[1] ?? "");
		};
		const resource = field("resource");
		if (resource === void 0) continue;
		const id = field("id");
		const title = field("title");
		const blob = field("blob");
		const sha256 = field("sha256")?.replace(/^sha256:/i, "");
		out.push({
			resource,
			...id === void 0 ? {} : { id },
			...title === void 0 ? {} : { title },
			...blob === void 0 ? {} : { blob },
			...sha256 === void 0 ? {} : { sha256 }
		});
	}
	return out;
}
/**
* Whether a verification event is current (SPEC §5.3): its `at` is on or
* after `generated.at`, or the page has no `generated`. Timestamps compare as
* instants; a date alone is the start of that day in UTC. An `at` that does
* not parse is never current.
* @param at - the event's `at`.
* @param generatedAt - the page's `generated.at`, if any.
* @returns true when the event counts toward the trust tier.
*/
function isCurrent(at, generatedAt) {
	const when = parseInstant(at);
	if (when === void 0) return false;
	if (generatedAt === void 0) return true;
	const changed = parseInstant(generatedAt);
	return changed === void 0 ? true : when >= changed;
}
/**
* The review state of a page.
* @param source - the file.
* @returns the state.
*/
function reviewState(source) {
	const page = splitPage(source);
	if (page === void 0) return {
		state: "unreviewed",
		tier: "unverified"
	};
	const stage = pageStage({
		status: scalar((keyLines(page.block, "status")?.[0] ?? "").replace(/^status\s*:/, "")),
		lifecycle: scalar((keyLines(page.block, "lifecycle")?.[0] ?? "").replace(/^lifecycle\s*:/, "")),
		tags: tagsIn(page.block)
	});
	const generatedLines = keyLines(page.block, "generated");
	const generated = generatedLines === void 0 ? {} : actor([generatedLines[0]?.replace(/^generated\s*:/, "") ?? "", ...generatedLines.slice(1)]);
	const verifiedLines = keyLines(page.block, "verified");
	const verified = (verifiedLines === void 0 ? [] : verifiedEntries(verifiedLines)).filter((item) => item.by !== void 0 && item.at !== void 0);
	const current = verified.filter((item) => isCurrent(item.at, generated.at));
	const humans = current.filter((item) => item.by?.startsWith("human:") === true);
	const base = {
		tier: humans.length > 0 ? "human-reviewed" : current.length > 0 ? "machine-confirmed" : "unverified",
		...verified.length > 0 && current.length === 0 ? { verifiedBeforeChange: true } : {},
		...stage === void 0 ? {} : { stage },
		...generated.by === void 0 ? {} : { generatedBy: generated.by },
		...generated.at === void 0 ? {} : { generatedAt: generated.at }
	};
	const latest = humans.reduce((best, item) => best === void 0 || (parseInstant(item.at) ?? 0) >= (parseInstant(best.at) ?? 0) ? item : best, void 0);
	if (stage === "active" && latest !== void 0) return {
		state: "reviewed",
		...base,
		reviewer: latest.by?.slice(6) ?? "",
		reviewedAt: latest.at ?? ""
	};
	return {
		state: "unreviewed",
		...base
	};
}
/**
* Frontmatter keys the wiki no longer uses, dropped when a page is written:
* `lifecycle` is read off `status`, and `created` / `updated` repeated OKF's
* `generated.at` (the last change in meaning) and git's history.
*/
const RETIRED_KEYS = [
	"lifecycle",
	"created",
	"updated"
];
/**
* The toolchain's own version, as a date. Bump it on every change to this
* module, and to the hub's rules (templates/hub/AGENTS.md), checker and workflows, which travel with it: the plugin compares it with a wiki repository's `scripts/okf.js`
* to decide whether that copy is out of date.
*/
const TOOLCHAIN_VERSION = "2026.12.31.3";
/** OKF `status` values (SPEC §5.4). */
const OKF_STATUSES = /* @__PURE__ */ new Set([
	"draft",
	"stable",
	"deprecated"
]);
/** The persistent "re-check this" flag on a stable page. */
const REVIEW_TAG = "needs-review";
/** Files OKF reserves at every level (SPEC §3.1). */
const RESERVED = /* @__PURE__ */ new Set(["index.md", "log.md"]);
/** Top-level folders of a bundle that is its project's root: tools, never pages. */
const ROOT_TOOL_DIRS = /* @__PURE__ */ new Set([
	"scripts",
	"skills",
	"node_modules",
	"dist",
	"__pycache__"
]);
/** Project files beside the pages of a bundle that is its project's root. */
const ROOT_PROJECT_FILES = /* @__PURE__ */ new Set([
	"AGENTS.md",
	"CLAUDE.md",
	"README.md",
	"CONTRIBUTING.md",
	"CHANGELOG.md",
	"LICENSE.md"
]);
/** The top-level properties OKF v0.3 defines (`KNOWN_KEYS` in the official validate.py): always allowed. */
const OKF_PROPERTIES = /* @__PURE__ */ new Set([
	"type",
	"title",
	"description",
	"resource",
	"tags",
	"sources",
	"usage_window",
	"generated",
	"verified",
	"status",
	"superseded_by",
	"stale_after",
	"runtime",
	"parameters",
	"computation",
	"executor",
	"attester",
	"timestamp"
]);
/**
* Properties lint does not call unregistered: the toolchain's own `supersedes`,
* and the retired ones old pages keep until their next edit (`lifecycle` and
* `review_after` have their own warnings).
*/
const TOOLCHAIN_PROPERTIES = /* @__PURE__ */ new Set([
	"supersedes",
	"review_after",
	...RETIRED_KEYS
]);
/** Properties of SCHEMA.md itself: the project wiki's display name. */
const SCHEMA_PROPERTIES = /* @__PURE__ */ new Set(["wiki_name"]);
/** The retired `lifecycle` key and the status each value maps to. */
const LEGACY_LIFECYCLE_STATUS = {
	draft: "draft",
	active: "stable",
	needs_review: "stable",
	deprecated: "deprecated",
	archived: "deprecated"
};
/** A source file past this size is heavy for git; past the second, a git host refuses it. */
const SOURCE_FILE_WARN_BYTES = 52428800;
const SOURCE_FILE_MAX_BYTES = 104857600;
const SOURCE_FILE_IGNORE = /* @__PURE__ */ new Set([
	".gitkeep",
	".ds_store",
	"thumbs.db",
	"desktop.ini"
]);
/** Folders `init` makes. */
const BUNDLE_DIRS = [];
/** Where saved answers (`type: Query` pages) live, and nothing else. */
const QUERY_DIR = "queries";
/** Folders with a fixed meaning: saved answers, files handed over as-is (never Markdown), and retired pages. Never topic folders. */
const FIXED_DIRS = /* @__PURE__ */ new Set([
	QUERY_DIR,
	"sources",
	"archive"
]);
/** How an index describes a fixed folder. */
const FIXED_DIR_DESCRIPTIONS = {
	[QUERY_DIR]: "saved answers to real questions",
	sources: "files handed over as-is",
	archive: "retired pages"
};
/** The index sections, in order; other top-level folders follow alphabetically. */
const SECTION_LAST = ["sources", "archive"];
const LINK_RE = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
const FOOTNOTE_REF_RE = /\[\^([^\]\s]+)\](?!:)/g;
const TAG_DEF_RE = /^\s*[-*]\s+`([A-Za-z0-9_-]+)`/gm;
const TYPE_ROW_RE = /^\|\s*`([A-Za-z0-9 _-]+)`\s*\|/gm;
const PROPERTY_ROW_RE = /^\|\s*`([^`\n]+)`\s*\|([^|\n]*)\|/gm;
const FOLDER_DEF_RE = /^\s*[-*]\s+`([^`\n]+)`(.*)$/gm;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
/**
* Bundle-relative path with a leading slash and forward slashes.
* @param root - the bundle root.
* @param path - an absolute path inside it.
* @returns the path, e.g. `/concepts/foo.md`.
*/
function rel(root, path) {
	return `/${relative(root, path).split(sep).join("/")}`;
}
/**
* Every file of the bundle (SPEC §3.2): hidden paths are not part of it, and
* neither are the tool folders and project files at its top level.
* @param root - the bundle root.
* @returns absolute paths, sorted.
*/
function bundleFiles(root) {
	const out = [];
	const walk = (dir, top) => {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".")) continue;
			if (top && entry.isDirectory() && ROOT_TOOL_DIRS.has(entry.name)) continue;
			if (top && entry.isFile() && ROOT_PROJECT_FILES.has(entry.name)) continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path, false);
			else if (entry.isFile()) out.push(path);
		}
	};
	walk(root, true);
	return out.sort();
}
/**
* The markdown files of the bundle, reserved ones included.
* @param root - the bundle root.
* @returns absolute paths.
*/
function markdownFiles(root) {
	return bundleFiles(root).filter((path) => path.endsWith(".md"));
}
/**
* The concept candidates: markdown files that are not reserved.
* @param root - the bundle root.
* @returns absolute paths.
*/
function conceptFiles(root) {
	return markdownFiles(root).filter((path) => !RESERVED.has(path.split(sep).at(-1) ?? ""));
}
/**
* Files under `sources/` kept as-is (workbooks, PDFs, decks, images …):
* everything there but the `.md` captures.
* @param root - the bundle root.
* @returns absolute paths.
*/
function sourceFiles(root) {
	const base = join(root, "sources");
	return bundleFiles(root).filter((path) => path.startsWith(`${base}${sep}`) && !path.endsWith(".md") && !SOURCE_FILE_IGNORE.has((path.split(sep).at(-1) ?? "").toLowerCase()));
}
/**
* Source capture pages: Markdown copies of a source (`type: Source`, or any
* page under `sources/`). A bundle keeps none in git: pages cite their sources
* by URL in `sources[].resource`, pinned to a commit where it is a repository file.
* @param root - the bundle root.
* @returns the files.
*/
function capturePages(root) {
	const base = join(root, "sources");
	return markdownFiles(root).filter((path) => {
		if (RESERVED.has(path.split(sep).at(-1) ?? "")) return false;
		if (path.startsWith(`${base}${sep}`)) return true;
		return (text(parsePage(read(path) ?? "").meta, "type") ?? "").trim().toLowerCase() === "source";
	});
}
/**
* Read a file as UTF-8, or undefined.
* @param path - the file.
* @returns its text.
*/
function read(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return;
	}
}
/**
* Write a file with `\n` line endings, as the toolchain always has.
* @param path - the file.
* @param content - its text.
*/
function write(path, content) {
	writeFileSync(path, content, "utf8");
}
/**
* Resolve a link target or path field value (SPEC §6): a value with a scheme
* is external, `/x` resolves from the bundle root, anything else from the
* directory of its file.
* @param target - the value.
* @param from - the file that holds it.
* @param root - the bundle root.
* @returns the absolute path, or undefined when external or empty.
*/
function resolveTarget(target, from, root) {
	const raw = target.split("#")[0]?.trim() ?? "";
	if (raw === "" || SCHEME_RE.test(raw) || raw.startsWith("//")) return void 0;
	let path = raw;
	try {
		path = decodeURI(raw);
	} catch {}
	return path.startsWith("/") ? resolve(root, `.${path}`) : resolve(dirname(from), path);
}
/**
* Whether a path lies inside a folder.
* @param path - absolute path.
* @param dir - absolute folder.
* @returns true when inside (or equal).
*/
function inside(path, dir) {
	return path === dir || path.startsWith(`${dir}${sep}`);
}
/**
* Remove fenced blocks and inline code, so example links are not linted.
* @param body - markdown.
* @returns the prose.
*/
function stripCode(body) {
	return body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "").replace(/`[^`\n]*`/g, "");
}
/**
* Offset ranges of fenced blocks and inline code, where nothing is rewritten.
* @param body - markdown.
* @returns [start, end) pairs.
*/
function codeSpans(body) {
	const spans = [];
	for (const match of body.matchAll(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm)) spans.push([match.index, match.index + match[0].length]);
	for (const match of body.matchAll(/`[^`\n]*`/g)) if (!spans.some(([start, end]) => start <= match.index && match.index < end)) spans.push([match.index, match.index + match[0].length]);
	return spans;
}
/**
* Whether an offset is inside code.
* @param spans - from {@link codeSpans}.
* @param at - the offset.
* @returns true inside code.
*/
function inCode(spans, at) {
	return spans.some(([start, end]) => start <= at && at < end);
}
/**
* The tag taxonomy SCHEMA.md declares (`# Tag taxonomy` bullets with a backticked tag).
* @param root - the bundle root.
* @returns the tags, or undefined when SCHEMA.md or the section is absent.
*/
function taxonomy(root) {
	const schema = read(join(root, "SCHEMA.md"));
	const section = schema === void 0 ? void 0 : /^#+\s*Tag taxonomy\s*$([\s\S]*?)(?=^#\s|$(?![\s\S]))/m.exec(schema)?.[1];
	if (section === void 0) return void 0;
	return new Set([...section.matchAll(TAG_DEF_RE)].map((match) => match[1] ?? ""));
}
/**
* A section of SCHEMA.md: from its heading to the next one of the same or a
* higher level, so the tables of a following section are never read as its own.
* HTML comments (examples) are left out.
* @param root - the bundle root.
* @param heading - the heading's text.
* @returns the section's text, or undefined when SCHEMA.md or the section is absent.
*/
function schemaSection(root, heading) {
	const schema = read(join(root, "SCHEMA.md"))?.replace(/<!--[\s\S]*?-->/g, "");
	const start = schema === void 0 ? null : new RegExp(`^(#+)[ \\t]*${heading}[ \\t]*\\r?$`, "m").exec(schema);
	if (schema === void 0 || start === null) return void 0;
	const rest = schema.slice(start.index + start[0].length);
	const end = new RegExp(`^#{1,${String(start[1]?.length ?? 1)}}[ \\t]`, "m").exec(rest);
	return end === null ? rest : rest.slice(0, end.index);
}
/**
* SCHEMA.md's property registry: the frontmatter properties pages may carry
* besides OKF's own ({@link OKF_PROPERTIES}), from the `# Property registry`
* table (`| property | types | meaning |`). A section without rows still
* counts: it allows nothing extra.
* @param root - the bundle root.
* @returns property → the page types it is for (undefined: any), or undefined when there is no such section.
*/
function propertyRegistry(root) {
	const section = schemaSection(root, "Property registry");
	if (section === void 0) return void 0;
	const properties = /* @__PURE__ */ new Map();
	for (const match of section.matchAll(PROPERTY_ROW_RE)) {
		const types = (match[2] ?? "").split(/,|<br\s*\/?>/i).map((type) => type.replace(/`/g, "").trim()).filter((type) => type !== "");
		const any = types.length === 0 || types.some((type) => /^(any|all|\*|-|—)$/i.test(type));
		properties.set((match[1] ?? "").trim(), any ? void 0 : new Set(types));
	}
	return properties;
}
/**
* The top-level property names of a page's frontmatter, whatever their value
* (the page reader leaves nested ones out) and however they are written
* (quoted, with spaces, not in Latin script).
* @param source - the page.
* @returns the names, each once.
*/
function propertyNames(source) {
	const names = /* @__PURE__ */ new Set();
	for (const line of splitPage(source)?.block ?? []) {
		const match = /^(?:"([^"]+)"|'([^']+)'|([^\s#"'\-[\]{}][^:]*?))\s*:(?:\s|$)/.exec(line);
		if (match !== null) names.add(match[1] ?? match[2] ?? match[3] ?? "");
	}
	return [...names];
}
/**
* SCHEMA.md's type registry: the page types it declares (the first column of
* the `# Type registry` table). Older schemas carried a folder column too; it
* is ignored, since a page's type is its `type` field, not its folder.
* @param root - the bundle root.
* @returns the types, or undefined when SCHEMA.md or the section is absent.
*/
function typeRegistry(root) {
	const section = schemaSection(root, "Type registry");
	if (section === void 0) return void 0;
	const types = new Set([...section.matchAll(TYPE_ROW_RE)].map((match) => (match[1] ?? "").trim()));
	return types.size === 0 ? void 0 : types;
}
/**
* SCHEMA.md's topic folders (`# Folders` bullets with a backticked folder,
* e.g. ``- `payments/` — taking and refunding payments``), the folders pages
* may live in besides the bundle root. Nested folders are listed by their path.
* @param root - the bundle root.
* @returns folder path → description, or undefined when SCHEMA.md has no `# Folders` section.
*/
function folderRegistry(root) {
	const schema = read(join(root, "SCHEMA.md"));
	const section = schema === void 0 ? void 0 : /^#+\s*Folders\s*$([\s\S]*?)(?=^#\s|$(?![\s\S]))/m.exec(schema)?.[1];
	if (section === void 0) return void 0;
	const folders = /* @__PURE__ */ new Map();
	for (const match of section.replace(/<!--[\s\S]*?-->/g, "").matchAll(FOLDER_DEF_RE)) {
		const folder = (match[1] ?? "").trim().replace(/^\/+|\/+$/g, "");
		if (folder !== "") folders.set(folder, (match[2] ?? "").replace(/^\s*[—–:-]\s*/, "").trim());
	}
	return folders;
}
/**
* The git blob sha of a file (the working tree, so an uncommitted edit counts).
* @param path - the file.
* @returns the sha, or undefined when git cannot hash it.
*/
function gitBlob(path) {
	try {
		return execFileSync("git", ["hash-object", path], {
			cwd: dirname(path),
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"ignore"
			],
			timeout: 2e4
		}).trim() || void 0;
	} catch {
		return;
	}
}
/**
* The SHA-256 of a file's bytes, lower-case hex.
* @param path - the file.
* @returns the hash, or undefined when the file cannot be read.
*/
function fileSha256(path) {
	try {
		return createHash("sha256").update(readFileSync(path)).digest("hex");
	} catch {
		return;
	}
}
/**
* The local file a `sources[].resource` names: a bundle or relative path
* (see {@link resolveTarget}) or a `file:` URL.
* @param resource - the value.
* @param from - the page that holds it.
* @param root - the bundle root.
* @returns the absolute path, or undefined for any other URL.
*/
function localSource(resource, from, root) {
	const raw = resource.trim();
	if (/^file:/i.test(raw)) try {
		return fileURLToPath(raw);
	} catch {
		try {
			return decodeURI(raw.replace(/^file:\/*/i, "/"));
		} catch {
			return;
		}
	}
	return resolveTarget(raw, from, root);
}
/**
* Read a page.
* @param root - the bundle root.
* @param path - the file.
* @returns the page.
*/
function load(root, path) {
	const source = read(path) ?? "";
	const page = parsePage(source);
	return {
		path,
		rel: rel(root, path),
		source,
		meta: page.meta,
		hasFrontmatter: page.hasFrontmatter,
		body: page.body
	};
}
/**
* Map lower-cased file stems and titles to pages, for `[[slug]]` shorthand.
* @param pages - the pages.
* @returns key → pages.
*/
function resolver(pages) {
	const byKey = /* @__PURE__ */ new Map();
	for (const page of pages) {
		const keys = /* @__PURE__ */ new Set([(page.path.split(sep).at(-1) ?? "").replace(/\.md$/, "").toLowerCase()]);
		const title = text(page.meta, "title")?.trim().toLowerCase();
		if (title !== void 0 && title !== "") keys.add(title);
		for (const key of keys) byKey.set(key, [...byKey.get(key) ?? [], page]);
	}
	return byKey;
}
/**
* Resolve a `[[target]]`: an explicit path, or a unique stem or title.
* @param target - the text inside the brackets.
* @param byKey - from {@link resolver}.
* @param root - the bundle root.
* @returns the target file, or why there is none.
*/
function resolveWikilink(target, byKey, root) {
	const wanted = target.trim();
	if (wanted.includes("/") || wanted.toLowerCase().endsWith(".md")) {
		const path = resolve(root, `.${wanted.startsWith("/") ? "" : "/"}${wanted}`);
		return existsSync(path) ? { path } : { missing: true };
	}
	const hits = byKey.get(wanted.toLowerCase()) ?? [];
	if (hits.length === 1 && hits[0] !== void 0) return { path: hits[0].path };
	return hits.length > 1 ? { ambiguous: true } : { missing: true };
}
/**
* A link from one file to another, relative to the first one's folder (SPEC §6 rule 3).
* @param from - the linking file.
* @param to - the target.
* @returns e.g. `../concepts/foo.md`, percent-encoded where needed.
*/
function relativeLink(from, to) {
	return encodeURI(posix.relative(dirname(from).split(sep).join("/"), to.split(sep).join("/")));
}
/**
* Human size of a byte count.
* @param bytes - the size.
* @returns e.g. `1.2 MB`.
*/
function humanSize(bytes) {
	const units = [
		"B",
		"KB",
		"MB",
		"GB"
	];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${units[unit] ?? ""}`;
}
/**
* Compare each pinned source entry with its file: `blob:` with the file's git
* blob sha (needs git), `sha256:` with the SHA-256 of its bytes (no git: for a
* local knowledge base, a `file:` URL, or a file under `sources/`). An entry
* may carry both. Pins match by prefix, case ignored.
* @param root - the bundle root.
* @param pages - the concept files; default all.
* @returns the results, and whether `blob:` pins were skipped for lack of git.
*/
function drift(root, pages = conceptFiles(root)) {
	const results = [];
	let git;
	let gitUnavailable = false;
	for (const path of pages) {
		const source = read(path);
		if (source === void 0) continue;
		for (const entry of sourceEntries(source)) {
			const blob = entry.blob?.trim() ?? "";
			const sha256 = entry.sha256?.trim().toLowerCase() ?? "";
			if (blob === "" && sha256 === "") continue;
			const target = localSource(entry.resource, path, root);
			if (target === void 0) continue;
			const base = {
				page: rel(root, path),
				resource: entry.resource
			};
			const present = existsSync(target);
			if (sha256 !== "") {
				const current = present ? fileSha256(target) : void 0;
				if (!present) results.push({
					...base,
					kind: "sha256",
					state: "gone",
					pinned: sha256
				});
				else if (current !== void 0) results.push({
					...base,
					kind: "sha256",
					state: current.startsWith(sha256) ? "ok" : "moved",
					pinned: sha256,
					current
				});
			}
			if (blob === "") continue;
			if (git === void 0) git = gitBlob(path) !== void 0;
			if (!git) {
				gitUnavailable = true;
				continue;
			}
			if (!present) {
				results.push({
					...base,
					kind: "blob",
					state: "gone",
					pinned: blob
				});
				continue;
			}
			const current = gitBlob(target);
			if (current === void 0) continue;
			results.push({
				...base,
				kind: "blob",
				state: current.startsWith(blob.toLowerCase()) ? "ok" : "moved",
				pinned: blob,
				current
			});
		}
	}
	return {
		results,
		gitUnavailable
	};
}
/**
* Check a bundle against its own conventions and the spec rules it must keep.
* @param root - the bundle root.
* @param options - `now` for staleness (ms); default the current time.
* @returns the findings.
*/
function lint(root, options = {}) {
	const errors = [];
	const warnings = [];
	const infos = [];
	const now = options.now ?? Date.now();
	const tagsKnown = taxonomy(root);
	const typesKnown = typeRegistry(root);
	const propertiesKnown = propertyRegistry(root);
	const foldersKnown = folderRegistry(root);
	/** Report the properties of a page that neither OKF nor SCHEMA.md's Property registry defines. */
	const checkProperties = (page, type, own = /* @__PURE__ */ new Set()) => {
		const extra = propertyNames(page.source).filter((name) => !OKF_PROPERTIES.has(name) && !TOOLCHAIN_PROPERTIES.has(name) && !own.has(name));
		const quoted = (names) => names.map((name) => `'${name}'`).join(", ");
		const fix = "put the facts in the body (a table, with citations), or have a person agree to the property and add it to the registry first";
		const unlisted = extra.filter((name) => propertiesKnown?.has(name) !== true);
		if (unlisted.length > 0) {
			if (propertiesKnown === void 0) warnings.push(`${page.rel}: not OKF properties: ${quoted(unlisted)} (SCHEMA.md has no Property registry yet, so this is only a warning); ${fix}`);
			else errors.push(`${page.rel}: properties not in SCHEMA.md's property registry: ${quoted(unlisted)}; ${fix}`);
		}
		for (const name of extra) {
			const types = propertiesKnown?.get(name);
			if (types !== void 0 && !types.has(type)) errors.push(`${page.rel}: property '${name}' is registered for ${[...types].join(", ")} pages, not '${type}'; ${fix}`);
		}
	};
	let rootPages = 0;
	const files = conceptFiles(root);
	const pages = files.map((path) => load(root, path));
	const concepts = pages.filter((page) => page.hasFrontmatter && (text(page.meta, "type") ?? "").trim() !== "");
	const byKey = resolver(concepts);
	const known = new Set(files);
	const inbound = /* @__PURE__ */ new Map();
	const outbound = /* @__PURE__ */ new Map();
	const cited = /* @__PURE__ */ new Set();
	const pageFile = (target) => known.has(target) && relative(root, target) !== "SCHEMA.md";
	const linkPages = (from, to) => {
		if (from === to) return;
		inbound.set(to, /* @__PURE__ */ new Set([...inbound.get(to) ?? [], from]));
		if (pageFile(to)) outbound.set(from, /* @__PURE__ */ new Set([...outbound.get(from) ?? [], to]));
	};
	for (const path of markdownFiles(root)) {
		if (RESERVED.has(path.split(sep).at(-1) ?? "")) continue;
		const body = stripCode(parsePage(read(path) ?? "").body);
		for (const match of body.matchAll(LINK_RE)) {
			const target = resolveTarget(match[1] ?? "", path, root);
			if (target === void 0) continue;
			linkPages(path, target);
			cited.add(target);
		}
		for (const match of body.matchAll(WIKILINK_RE)) {
			const found = resolveWikilink(match[1] ?? "", byKey, root);
			if ("path" in found) linkPages(path, found.path);
		}
	}
	for (const page of concepts) {
		for (const entry of sourceEntries(page.source)) {
			const target = resolveTarget(entry.resource, page.path, root);
			if (target === void 0) continue;
			inbound.set(target, /* @__PURE__ */ new Set([...inbound.get(target) ?? [], page.path]));
			cited.add(target);
		}
		const superseded = text(page.meta, "superseded_by");
		const replacement = superseded === void 0 ? void 0 : resolveTarget(superseded, page.path, root);
		if (replacement !== void 0) linkPages(page.path, replacement);
	}
	for (const page of pages) {
		const r = page.rel;
		const top = relative(root, page.path).split(sep);
		const archived = top[0] === "archive";
		const isSource = top[0] === "sources";
		if (isSource && !page.hasFrontmatter) {
			errors.push(`${r}: Markdown under sources/; only files handed over as-is (a workbook, PDF, image) live there, and no capture is kept in git`);
			continue;
		}
		if (!page.hasFrontmatter) {
			warnings.push(`${r}: not a concept (no frontmatter), so OKF readers skip it`);
			continue;
		}
		const type = (text(page.meta, "type") ?? "").trim();
		if (type === "") {
			warnings.push(`${r}: not a concept (no 'type' in the frontmatter), so OKF readers skip it`);
			continue;
		}
		if (typesKnown !== void 0 && !typesKnown.has(type)) errors.push(`${r}: type '${type}' is not in SCHEMA.md's type registry; use a listed type, or have a person add it to the registry first`);
		const folder = top.slice(0, -1).join("/");
		if (folder === "") {
			if (relative(root, page.path) !== "SCHEMA.md") rootPages += 1;
		} else if (foldersKnown !== void 0 && !FIXED_DIRS.has(top[0] ?? "") && !foldersKnown.has(folder)) warnings.push(`${r}: folder '${folder}/' is not in SCHEMA.md's Folders; add it there (a SCHEMA change a person reviews) or move the page with 'okf.js move'`);
		const status = (text(page.meta, "status") ?? "").trim();
		if (status !== "" && !OKF_STATUSES.has(status)) errors.push(`${r}: status '${status}' is not an OKF value (draft | stable | deprecated); flag a page for review with the '${REVIEW_TAG}' tag instead`);
		if ("lifecycle" in page.meta) {
			const life = (text(page.meta, "lifecycle") ?? "").trim();
			const implied = LEGACY_LIFECYCLE_STATUS[life];
			if (implied !== void 0 && status !== "" && implied !== status) errors.push(`${r}: legacy lifecycle '${life}' implies status '${implied}', found '${status}'`);
			warnings.push(`${r}: legacy 'lifecycle' key; run 'okf.js migrate' to fold it into status (+ tag ${REVIEW_TAG})`);
		}
		if (relative(root, page.path) === "SCHEMA.md") {
			checkProperties(page, type, SCHEMA_PROPERTIES);
			continue;
		}
		if (isSource || type.toLowerCase() === "source") {
			errors.push(`${r}: a source capture page; no capture is kept in git: cite the source by URL in the citing page's sources[].resource (pinned to a commit for a repository file). 'okf.js migrate' replaces captures that carry a source_url with it`);
			continue;
		}
		if (!archived) checkProperties(page, type);
		if (!archived) {
			const isQuery = type.toLowerCase() === "query";
			const inQueries = top[0] === QUERY_DIR;
			if (isQuery && !inQueries) warnings.push(`${r}: a Query page (saved answer) belongs in ${QUERY_DIR}/; move it with 'okf.js move ${relative(root, page.path).split(sep).join("/")} ${QUERY_DIR}/'`);
			if (!isQuery && inQueries) warnings.push(`${r}: only Query pages (saved answers) live in ${QUERY_DIR}/; this one is '${type}': move it to the root or a topic folder with 'okf.js move'`);
		}
		for (const field of ["title", "description"]) if (text(page.meta, field) === void 0) warnings.push(`${r}: missing '${field}'`);
		if (text(page.meta, "review_after") !== void 0) warnings.push(`${r}: legacy 'review_after'; OKF names this field 'stale_after'`);
		const superseded = text(page.meta, "superseded_by");
		if (status === "deprecated" && !archived && superseded === void 0 && !/^##\s*Deprecation\s*$/m.test(page.body)) errors.push(`${r}: deprecated without superseded_by or a '## Deprecation' section`);
		if (superseded !== void 0 && status !== "deprecated") warnings.push(`${r}: superseded_by means something only with status: deprecated`);
		if (archived && status !== "" && status !== "deprecated") warnings.push(`${r}: under /archive/ but status is '${status}'; archived pages are 'deprecated'`);
		const tags = list(page.meta, "tags");
		const fresh = freshness(text(page.meta, "stale_after"), now);
		if (fresh === "malformed") warnings.push(`${r}: stale_after '${text(page.meta, "stale_after") ?? ""}' does not parse, so readers treat the page as stale`);
		else if (fresh === "stale" && (status === "" || status === "stable") && !tags.includes("needs-review")) warnings.push(`${r}: review overdue since ${text(page.meta, "stale_after") ?? ""}; re-verify it, or tag it ${REVIEW_TAG} if that cannot be done now`);
		const entries = sourceEntries(page.source);
		const sourcesLines = splitPage(page.source) === void 0 ? void 0 : keyLines(splitPage(page.source)?.block ?? [], "sources");
		const declared = sourcesLines === void 0 ? 0 : sourcesLines.slice(1).filter((line) => /^\s*-/.test(line)).length || (/\[.+\]/.test(sourcesLines[0] ?? "") ? entries.length : 0);
		if (declared > entries.length) errors.push(`${r}: ${String(declared - entries.length)} source entr${declared - entries.length === 1 ? "y has" : "ies have"} no 'resource'`);
		const ids = /* @__PURE__ */ new Set();
		for (const entry of entries) {
			const target = resolveTarget(entry.resource, page.path, root);
			if (target !== void 0 && entry.blob === void 0 && entry.sha256 === void 0 && !existsSync(target) && !/\s/.test(entry.resource)) warnings.push(`${r}: source file ${entry.resource} does not exist`);
			if (entry.sha256 === void 0 || entry.sha256 === "") {
				if (/^file:/i.test(entry.resource.trim())) warnings.push(`${r}: local source ${entry.resource} has no sha256; pin it ('okf.js drift --sha256 <file>') so drift notices when the file changes`);
				else if (target !== void 0 && inside(target, join(root, "sources")) && !target.endsWith(".md") && existsSync(target)) warnings.push(`${r}: source file ${entry.resource} has no sha256; pin it ('okf.js drift --sha256 <file>') so drift notices when it is replaced`);
			}
			if (entry.id !== void 0) {
				if (ids.has(entry.id)) errors.push(`${r}: duplicate source id '${entry.id}'`);
				ids.add(entry.id);
			}
		}
		const prose = stripCode(page.body);
		for (const label of new Set([...prose.matchAll(FOOTNOTE_REF_RE)].map((match) => match[1] ?? ""))) if (!ids.has(label) && !/^\d+$/.test(label)) warnings.push(`${r}: footnote [^${label}] has no sources entry with that id`);
		const bare = [...ids].filter((id) => new RegExp(`(?<![!^\\]])\\[${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\](?![(:[])`).test(prose));
		if (bare.length > 0) infos.push(`${r}: cites ${bare.map((id) => `[${id}]`).join(", ")} inline; OKF v0.3 cites with footnotes ([^id]), which 'okf.js migrate' converts`);
		if (/^#+\s*Citations\s*$/m.test(page.body)) warnings.push(`${r}: '# Citations' section; cite with [^source-id] footnotes and the 'sources' frontmatter instead`);
		if (tagsKnown !== void 0) {
			for (const tag of tags) if (!tagsKnown.has(tag)) warnings.push(`${r}: tag '${tag}' is not in SCHEMA.md's tag taxonomy`);
		}
		for (const match of prose.matchAll(LINK_RE)) {
			const target = resolveTarget(match[1] ?? "", page.path, root);
			if (target === void 0) continue;
			if (!inside(target, root)) continue;
			if (target.endsWith(".md") && !known.has(target) && !RESERVED.has(target.split(sep).at(-1) ?? "") && !existsSync(target)) infos.push(`${r}: link to a not-yet-written page (${match[1] ?? ""})`);
		}
		for (const match of prose.matchAll(WIKILINK_RE)) {
			const found = resolveWikilink(match[1] ?? "", byKey, root);
			if ("ambiguous" in found) warnings.push(`${r}: ambiguous wiki-link [[${match[1] ?? ""}]] matches several pages; use [[/path.md|text]]`);
			else if ("missing" in found) infos.push(`${r}: unresolved wiki-link [[${match[1] ?? ""}]] (target not yet written)`);
			else warnings.push(`${r}: unexpanded wiki-link [[${match[1] ?? ""}]]; run 'okf.js links' (OKF readers do not follow [[…]])`);
		}
		if (!archived) {
			if (!inbound.has(page.path) && type.toLowerCase() !== "query") warnings.push(`${r}: orphan: no other page links to it (index.md and log.md do not count); link it from a related page`);
			if (!outbound.has(page.path)) infos.push(`${r}: dead end: it links to no other page; link the pages a reader goes to next`);
		}
	}
	for (const path of sourceFiles(root)) {
		const r = rel(root, path);
		const size = statSync(path).size;
		if (size > SOURCE_FILE_MAX_BYTES) errors.push(`${r}: ${humanSize(size)}, over the 100 MB a git host accepts; keep it at its own home and cite its URL instead`);
		else if (size > SOURCE_FILE_WARN_BYTES) warnings.push(`${r}: ${humanSize(size)}, large for git; prefer citing the file's own URL`);
		if (!cited.has(path)) warnings.push(`${r}: source file no page cites; add it to a page's sources, or remove it`);
		if (!/^\d{4}-\d{2}-\d{2}-/.test(path.split(sep).at(-1) ?? "")) infos.push(`${r}: source file name lacks the YYYY-MM-DD- prefix`);
	}
	for (const result of drift(root, concepts.map((page) => page.path)).results) {
		const pin = result.kind === "sha256" ? `sha256 ${result.pinned.slice(0, 12)}` : result.pinned;
		if (result.state === "moved") warnings.push(`${result.page}: pinned source ${result.resource} changed since ${pin}; run 'okf.js drift' and re-verify`);
		else if (result.state === "gone") warnings.push(`${result.page}: pinned source ${result.resource} ${/^file:/i.test(result.resource) ? "is not on this machine" : "no longer exists"}`);
	}
	for (const path of markdownFiles(root)) {
		const name = path.split(sep).at(-1) ?? "";
		if (name === "index.md" && dirname(path) !== resolve(root) && parsePage(read(path) ?? "").hasFrontmatter) errors.push(`${rel(root, path)}: an index.md below the bundle root has no frontmatter (OKF §8)`);
		if (name === "log.md") {
			const source = read(path) ?? "";
			if (parsePage(source).hasFrontmatter) errors.push(`${rel(root, path)}: log.md has no frontmatter (OKF §9)`);
			const dates = [...source.matchAll(/^##\s+(.+?)\s*$/gm)].map((match) => match[1] ?? "");
			for (const heading of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(heading)) errors.push(`${rel(root, path)}: log heading '## ${heading}' is not YYYY-MM-DD (OKF §9)`);
			const sorted = [...dates].sort().reverse();
			if (dates.join() !== sorted.join()) warnings.push(`${rel(root, path)}: log.md puts the newest date first`);
		}
	}
	if (rootPages > 20) infos.push(`${String(rootPages)} pages at the bundle root; propose topic folders (for a code project, one per main module) in SCHEMA.md's Folders, or use the ones listed there, and move pages with 'okf.js move'`);
	const index = read(join(root, "index.md"));
	if (index === void 0) warnings.push("/index.md: missing; run 'okf.js index'");
	else if (text(parsePage(index).meta, "okf_version") !== "0.3") warnings.push(`/index.md: okf_version is not "0.3"; run 'okf.js migrate'`);
	return {
		errors,
		warnings,
		infos,
		concepts: concepts.length
	};
}
/**
* A folder name as a heading: `team-wiki` → `Team Wiki`.
* @param segment - the folder name.
* @returns the title.
*/
function folderTitle(segment) {
	return segment.split(/[-_\s]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || segment;
}
/**
* Regenerate the bundle's index files from the tree and the frontmatter.
*
* Every index lists only its own folder (SPEC §8, progressive disclosure):
* the pages and kept-as-is files in it, then its subfolders, each linked to
* its own `index.md`. The root `index.md` keeps its frontmatter (SPEC §8.1),
* with `okf_version` set to the current version; `title` and `description`
* are filled in only when given and absent. Every other folder that holds
* pages or files (`sources/` and `archive/` included) gets an `index.md`
* without frontmatter.
* @param root - the bundle root.
* @param meta - bundle metadata to add when the index has none.
* @returns how many entries the root index lists (pages and folders).
*/
function writeIndex(root, meta = {}) {
	const pages = conceptFiles(root).map((path) => load(root, path)).filter((page) => page.hasFrontmatter && (text(page.meta, "type") ?? "") !== "");
	const described = folderRegistry(root) ?? /* @__PURE__ */ new Map();
	const relOf = (path) => relative(root, path).split(sep).join("/");
	const entry = (page, fromDir) => {
		const path = relOf(page.path);
		const title = (text(page.meta, "title") ?? path.split("/").at(-1)?.replace(/\.md$/, "") ?? "").replace(/[[\]]/g, "");
		const description = (text(page.meta, "description") ?? "").trim();
		const status = (text(page.meta, "status") ?? "").trim();
		const badge = path.startsWith("archive/") ? " *(archived)*" : status === "deprecated" ? " *(deprecated)*" : (status === "stable" || status === "") && list(page.meta, "tags").includes("needs-review") ? " *(needs review)*" : status === "draft" ? " *(draft)*" : "";
		return `* [${title}](${encodeURI(posix.relative(fromDir === "" ? "." : fromDir, path))}) - ${description}${badge}`;
	};
	const folderEntry = (folder, fromDir) => {
		const link = `${posix.relative(fromDir === "" ? "." : fromDir, folder)}/`;
		return `* [${folderTitle(folder.split("/").at(-1) ?? folder)}](${encodeURI(link)}) - ${described.get(folder) ?? FIXED_DIR_DESCRIPTIONS[folder] ?? `the pages under ${folder}/`}`;
	};
	const dirOf = (page) => posix.dirname(relOf(page.path)).replace(/^\.$/, "");
	const dirs = /* @__PURE__ */ new Set();
	const addDirs = (dir) => {
		const parts = dir.split("/").filter(Boolean);
		for (let depth = 1; depth <= parts.length; depth += 1) dirs.add(parts.slice(0, depth).join("/"));
	};
	for (const page of pages) addDirs(dirOf(page));
	const titles = /* @__PURE__ */ new Map();
	for (const page of pages) for (const source of sourceEntries(page.source)) {
		const target = resolveTarget(source.resource, page.path, root);
		if (target !== void 0 && source.title !== void 0 && !titles.has(target)) titles.set(target, source.title);
	}
	const files = sourceFiles(root).map((path) => ({
		path,
		dir: posix.dirname(relOf(path)).replace(/^\.$/, "")
	}));
	for (const file of files) addDirs(file.dir);
	const fileEntry = (path, fromDir) => {
		const name = path.split(sep).at(-1) ?? "";
		const kind = name.includes(".") ? (name.split(".").at(-1) ?? "").toUpperCase() : "binary";
		return `* [${titles.get(path) ?? name}](${encodeURI(posix.relative(fromDir === "" ? "." : fromDir, relOf(path)))}) - ${kind} file, ${humanSize(statSync(path).size)}, kept as-is`;
	};
	/** One folder's listing: its own pages and files, then its subfolders (SPEC §8: progressive disclosure). */
	const listing = (dir) => ({
		entries: [...pages.filter((page) => dirOf(page) === dir).map((page) => entry(page, dir)).sort(), ...files.filter((file) => file.dir === dir).map((file) => fileEntry(file.path, dir)).sort()],
		subs: [...dirs].filter((other) => posix.dirname(other).replace(/^\.$/, "") === dir).sort((x, y) => Number(SECTION_LAST.includes(x)) - Number(SECTION_LAST.includes(y)) || x.localeCompare(y)).map((other) => folderEntry(other, dir))
	});
	const indexPath = join(root, "index.md");
	const block = splitPage(read(indexPath) ?? "")?.block ?? [];
	const values = { okf_version: [`okf_version: "0.3"`] };
	if (meta.title !== void 0 && keyLines(block, "title") === void 0) values.title = [`title: ${JSON.stringify(meta.title)}`];
	if (meta.description !== void 0 && keyLines(block, "description") === void 0) values.description = [`description: ${JSON.stringify(meta.description)}`];
	const front = setKeys(block, values);
	const top = listing("");
	const lines = [
		"# Bundle Index",
		"",
		...top.entries
	];
	if (top.subs.length > 0) lines.push(...top.entries.length > 0 ? [""] : [], "# Folders", "", ...top.subs);
	write(indexPath, joinPage({
		block: front,
		body: `\n${lines.join("\n")}\n`,
		eol: "\n"
	}));
	const total = top.entries.length + top.subs.length;
	for (const dir of dirs) {
		const own = listing(dir);
		const body = [
			`# ${folderTitle(dir.split("/").at(-1) ?? dir)}`,
			"",
			...own.entries.length > 0 ? own.entries : ["*(nothing directly in this folder)*"]
		];
		if (own.subs.length > 0) body.push("", "# Folders", "", ...own.subs);
		const path = join(root, ...dir.split("/"), "index.md");
		const next = `${body.join("\n")}\n`;
		if (read(path) !== next) write(path, next);
	}
	return total;
}
/**
* Move a page (or a source file) within the bundle and repoint everything
* that refers to it: Markdown links in every file, and the path fields
* (`sources[].resource`, `superseded_by`, `supersedes`) of every page. The
* moved page's own relative links and path fields are rewritten for its new
* folder. Index files are not regenerated; run {@link writeIndex} after.
* @param root - the bundle root.
* @param from - the file, bundle-relative (`/a.md` or `a.md`).
* @param to - where it goes, bundle-relative; a path ending in `/` keeps the file name.
* @returns the new path and how many files were rewritten.
*/
function movePage(root, from, to) {
	const source = resolve(root, `.${from.startsWith("/") ? "" : "/"}${from}`);
	let target = resolve(root, `.${to.startsWith("/") ? "" : "/"}${to}`);
	if (to.endsWith("/")) target = join(target, source.split(sep).at(-1) ?? "");
	if (!inside(source, root) || !inside(target, root)) throw new Error("both paths must be inside the bundle");
	if (!existsSync(source)) throw new Error(`${rel(root, source)} does not exist`);
	if (existsSync(target)) throw new Error(`${rel(root, target)} already exists`);
	const name = target.split(sep).at(-1) ?? "";
	if (RESERVED.has(name) || RESERVED.has(source.split(sep).at(-1) ?? "")) throw new Error("index.md and log.md are not moved");
	const PATH_FIELD_RE = /^(\s*(?:-\s+)?(?:resource|superseded_by|supersedes):\s*)(["']?)([^"'\s#][^"'\s]*)\2\s*$/;
	/** Rewrite one file's references; `was` is where the file itself lived when its relative links were written. */
	const rewrite = (file, was, now) => {
		const before = read(file) ?? "";
		const repoint = (value) => {
			if (SCHEME_RE.test(value) || value.startsWith("//") || value.startsWith("#")) return void 0;
			const [path = "", anchor] = value.split("#", 2);
			const resolved = resolveTarget(path, was, root);
			if (resolved === void 0) return void 0;
			const dest = resolved === source ? target : resolved;
			if (dest === resolved && was === now) return void 0;
			if (path.startsWith("/")) return dest === resolved ? void 0 : `/${encodeURI(relative(root, dest).split(sep).join("/"))}${anchor === void 0 ? "" : `#${anchor}`}`;
			return `${relativeLink(now, dest)}${anchor === void 0 ? "" : `#${anchor}`}`;
		};
		const page = splitPage(before);
		const front = page === void 0 ? void 0 : page.block.map((line) => {
			const match = PATH_FIELD_RE.exec(line);
			if (match === null) return line;
			const next = repoint(match[3] ?? "");
			return next === void 0 ? line : `${match[1] ?? ""}${match[2] ?? ""}${next}${match[2] ?? ""}`;
		});
		const body = page === void 0 ? before : page.body;
		const spans = codeSpans(body);
		const relinked = body.replace(LINK_RE, (whole, href, offset) => {
			if (inCode(spans, offset)) return whole;
			const next = repoint(href);
			return next === void 0 ? whole : whole.replace(href, next);
		});
		const after = page === void 0 || front === void 0 ? relinked : joinPage({
			...page,
			block: front,
			body: relinked
		});
		if (after === before) return false;
		write(file, after);
		return true;
	};
	mkdirSync(dirname(target), { recursive: true });
	renameSync(source, target);
	let rewritten = 0;
	for (const file of markdownFiles(root)) if (file === target ? rewrite(file, source, target) : rewrite(file, file, file)) rewritten += 1;
	return {
		to: rel(root, target),
		rewritten
	};
}
/**
* Expand `[[slug]]` / `[[slug|text]]` into file-relative markdown links, in
* place. Ambiguous and not-yet-written targets stay as written.
* @param root - the bundle root.
* @returns how many links were expanded, in how many files, and what was left.
*/
function expandLinks(root) {
	const pages = conceptFiles(root).map((path) => load(root, path));
	const byKey = resolver(pages.filter((page) => page.hasFrontmatter));
	const titleOf = new Map(pages.map((page) => [page.path, (text(page.meta, "title") ?? (page.path.split(sep).at(-1) ?? "").replace(/\.md$/, "")).trim()]));
	let expanded = 0;
	let files = 0;
	let ambiguous = 0;
	let missing = 0;
	for (const page of pages) {
		const spans = codeSpans(page.source);
		let count = 0;
		const next = page.source.replace(WIKILINK_RE, (whole, target, label, offset) => {
			if (inCode(spans, offset)) return whole;
			const found = resolveWikilink(target, byKey, root);
			if ("ambiguous" in found) {
				ambiguous += 1;
				return whole;
			}
			if ("missing" in found) {
				missing += 1;
				return whole;
			}
			count += 1;
			return `[${(label ?? titleOf.get(found.path) ?? target).trim()}](${relativeLink(page.path, found.path)})`;
		});
		if (count > 0) {
			write(page.path, next);
			files += 1;
			expanded += count;
		}
	}
	return {
		expanded,
		files,
		ambiguous,
		missing
	};
}
/**
* Today as `YYYY-MM-DD`, local time.
* @returns the date.
*/
function localDate() {
	const now = /* @__PURE__ */ new Date();
	const pad = (value) => String(value).padStart(2, "0");
	return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
/**
* Add an entry to `log.md` under today's heading, newest date first.
* @param root - the bundle root.
* @param message - the entry, e.g. `**Update**: [Refunds](concepts/refunds.md) — new policy`.
* @param date - the heading date; default today.
* @returns how many entries the log holds.
*/
function appendLog(root, message, date = localDate()) {
	const path = join(root, "log.md");
	const source = read(path) ?? "# Bundle Update Log\n";
	const entry = `* ${message.trim()}`;
	const heading = `## ${date}`;
	const lines = source.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
	const at = lines.findIndex((line) => line.trim() === heading);
	if (at >= 0) lines.splice(at + 1, 0, entry);
	else {
		const h1 = lines.findIndex((line) => line.startsWith("# "));
		const firstDate = lines.findIndex((line) => line.startsWith("## "));
		const insert = firstDate >= 0 ? firstDate : h1 + 1;
		lines.splice(insert, 0, ...insert > 0 && lines[insert - 1]?.trim() !== "" ? [""] : [], heading, entry, ...firstDate >= 0 ? [""] : []);
	}
	const out = `${lines.join("\n")}\n`;
	write(path, out);
	return out.split("\n").filter((line) => /^[*-]\s/.test(line)).length;
}
/**
* Fold a legacy `lifecycle` key into `status` (+ the review tag).
* @param block - the frontmatter lines.
* @returns the new lines and what changed.
*/
function foldLifecycle(block) {
	const own = keyLines(block, "lifecycle");
	if (own === void 0) return {
		block: [...block],
		notes: []
	};
	const life = (own[0] ?? "").replace(/^lifecycle\s*:/, "").replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
	const notes = [`lifecycle ${life || "(empty)"} dropped`];
	let next = dropKeys(block, ["lifecycle"]);
	const want = LEGACY_LIFECYCLE_STATUS[life];
	const status = (keyLines(next, "status")?.[0] ?? "").replace(/^status\s*:/, "").replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
	if (want !== void 0 && status !== want) {
		next = setKeys(next, { status: [`status: ${want}`] });
		notes.push(status === "" ? `status: ${want} added` : `status ${status} -> ${want}`);
	}
	if (life === "needs_review") {
		const tags = tagLines(next);
		if (!tags.includes("needs-review")) next = setKeys(next, { tags: [`tags: [${[...tags, REVIEW_TAG].join(", ")}]`] });
		notes.push(`tag ${REVIEW_TAG}`);
	}
	return {
		block: next,
		notes
	};
}
/**
* The tags of a frontmatter block, a scalar read as one tag.
* @param block - the frontmatter lines.
* @returns the tags.
*/
function tagLines(block) {
	const own = keyLines(block, "tags");
	if (own === void 0) return [];
	const head = (own[0] ?? "").replace(/^tags\s*:/, "").replace(/\s+#.*$/, "").trim();
	const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
	if (head.startsWith("[")) return head.replace(/^\[|\]$/g, "").split(",").map(unquote).filter(Boolean);
	if (head !== "") return [unquote(head)];
	return own.slice(1).flatMap((line) => /^\s*-\s*(.+)$/.exec(line)?.[1] ?? []).map(unquote).filter(Boolean);
}
/**
* Migrate one page's text to OKF v0.3. Edits the frontmatter as text, so
* every other key, comment and the key order survive.
* @param source - the page.
* @param path - its absolute path.
* @param root - the bundle root.
* @returns the new text and what changed (empty when nothing did).
*/
function migratePage(source, path, root) {
	const page = splitPage(source);
	if (page === void 0) return {
		text: source,
		notes: []
	};
	const folded = foldLifecycle(page.block);
	let block = folded.block;
	const notes = [...folded.notes];
	const tagHead = (keyLines(block, "tags")?.[0] ?? "").replace(/^tags\s*:/, "").replace(/\s+#.*$/, "").trim();
	if (tagHead !== "" && !tagHead.startsWith("[")) {
		const items = tagHead.replace(/^(['"])(.*)\1$/, "$2").split(",").map((item) => item.trim()).filter(Boolean);
		block = setKeys(block, { tags: [`tags: [${items.join(", ")}]`] });
		notes.push("tags written as a list");
	}
	block = block.map((line) => {
		const match = /^(\s*(?:-\s+)?(?:resource|superseded_by|computation)\s*:\s*)(['"]?)([^'"#\s][^'"#]*?)\2(\s*(?:#.*)?)$/.exec(line);
		if (match === null) return line;
		const value = match[3] ?? "";
		if (value.startsWith("/") || value.startsWith(".") || SCHEME_RE.test(value) || /\s/.test(value)) return line;
		const local = resolveTarget(value, path, root);
		const fromRoot = resolveTarget(`/${value}`, path, root);
		if (local === void 0 || fromRoot === void 0 || existsSync(local) || !existsSync(fromRoot)) return line;
		notes.push(`${value} -> /${value}`);
		return `${match[1] ?? ""}${match[2] ?? ""}/${value}${match[2] ?? ""}${match[4] ?? ""}`;
	});
	let body = page.body;
	const entries = sourceEntries(joinPage({
		...page,
		block
	}));
	const spans = codeSpans(body);
	const converted = /* @__PURE__ */ new Set();
	for (const entry of entries) {
		if (entry.id === void 0) continue;
		const id = entry.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		body = body.replace(new RegExp(`(?<![!^\\]\\w])\\[${id}\\](?![(:[])`, "g"), (whole, offset) => {
			if (inCode(spans, offset)) return whole;
			converted.add(entry.id ?? "");
			return `[^${entry.id ?? ""}]`;
		});
	}
	if (converted.size > 0) {
		const missing = entries.filter((entry) => entry.id !== void 0 && converted.has(entry.id) && !new RegExp(`^\\[\\^${entry.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]:`, "m").test(body));
		if (missing.length > 0) body = `${body.replace(/\s*$/, "")}\n\n${missing.map((entry) => `[^${entry.id ?? ""}]: ${entry.title ?? entry.resource}`).join("\n")}\n`;
		notes.push(`citations as footnotes: ${[...converted].join(", ")}`);
	}
	if (notes.length === 0) return {
		text: source,
		notes
	};
	return {
		text: joinPage({
			...page,
			block,
			body
		}),
		notes
	};
}
/**
* Migrate a bundle to OKF v0.3: every page (captures under `sources/` are
* immutable and left alone), `log.md` files without frontmatter, and the root
* `index.md` declaring `okf_version: "0.3"`.
* @param root - the bundle root.
* @param options - `dryRun` lists the changes without writing.
* @returns the changed files and what changed in each.
*/
function migrateBundle(root, options = {}) {
	const changed = retireCaptures(root, options);
	for (const path of conceptFiles(root)) {
		if (inside(path, join(root, "sources"))) continue;
		if (!existsSync(path)) continue;
		const source = read(path);
		if (source === void 0) continue;
		const out = migratePage(source, path, root);
		if (out.notes.length === 0) continue;
		changed.push({
			path: rel(root, path),
			notes: out.notes
		});
		if (options.dryRun !== true) write(path, out.text);
	}
	for (const path of markdownFiles(root).filter((file) => file.endsWith(`${sep}log.md`))) {
		const page = splitPage(read(path) ?? "");
		if (page === void 0) continue;
		changed.push({
			path: rel(root, path),
			notes: ["frontmatter removed (OKF §9)"]
		});
		if (options.dryRun !== true) write(path, page.body.replace(/^\s+/, ""));
	}
	const index = read(join(root, "index.md"));
	const outdated = index === void 0 || text(parsePage(index).meta, "okf_version") !== "0.3";
	if (outdated) changed.push({
		path: "/index.md",
		notes: [`okf_version "0.3"`]
	});
	if ((outdated || changed.length > 0) && options.dryRun !== true) writeIndex(root);
	return changed;
}
/**
* The starter SCHEMA.md: the bundle's own conventions, layered on the OKF
* v0.3 spec and the official okf-generate skill.
* @param name - the knowledge base's display name.
* @returns the text.
*/
function schemaSeed(name) {
	return `---
type: Schema
title: ${JSON.stringify(`${name} — Schema & Conventions`)}
description: Conventions for this OKF bundle — page types, folders, tags and team rules, layered on the OKF v0.3 spec.
status: stable
---

# ${name} — Schema & Conventions

Pages follow [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
as the official \`okf-generate\` skill writes them. This file adds what is
particular to this bundle: its domain, page types, properties, folders, tags and team rules.

# Domain

*(one paragraph: what this knowledge base covers, for whom, and which sources it draws on)*

# Type registry

| type | meaning |
|------|---------|
| \`Concept\` | An idea, definition, method, or explanation |
| \`Entity\` | A concrete nameable thing (person, org, system, dataset, tool) |
| \`Comparison\` | Structured X-vs-Y: options set side by side, each of them valid |
| \`Query\` | A saved answer to a real question (see *Saved answers* below) |
| \`Conflict\` | Contradictory claims about the same fact (sources or pages that disagree): what each says, the evidence, and how it was settled or that it is still open. To weigh options, use Comparison |
| \`Schema\` | This file only |

Every page's \`type\` is one of these, spelled exactly as listed; folders do not
encode it. The example types in \`okf-generate\` do not apply to this bundle.
Never make up a type. When none fits, ask the owner: a new type is added to
this table only after they agree, before any page uses it;
\`okf.js lint\` fails on a page whose type is not listed.

# Property registry

The frontmatter properties a page may carry besides the ones OKF v0.3 defines
(\`type\`, \`title\`, \`description\`, \`resource\`, \`tags\`, \`status\`, \`sources\`,
\`generated\`, \`verified\`, \`stale_after\`, \`superseded_by\` …), which need no row.

| property | types | meaning |
|----------|-------|---------|

*(none yet: pages use OKF's own properties only)*

<!-- one row per property; types is \`any\` or the page types it is for, e.g.
| \`owner_team\` | \`Entity\` | The team that runs the system |
-->

Never make up a property. Facts about the subject (versions, sizes, endpoints,
states) go in the body, in a table when there are several, where each can be
cited. When a property is really needed, ask the owner: it is added to this
table, with its meaning and page types, only after they agree, before any page
uses it; \`okf.js lint\` fails on a property that is not listed.

# Folders

Pages live at the bundle root until the bundle grows. Then they move into
topic folders: for a code project, one per main module or area, not one per
type. Only the folders listed here may hold pages, besides the fixed ones:
\`queries/\` (saved answers, \`type: Query\` pages only), \`archive/\` (retired
pages) and \`sources/\`, which holds no pages, only files handed over as-is. Adding a folder is a
change to this file, which a person reviews. Move pages with
\`node scripts/okf.js move <page> <folder>/\`, which repoints every link, then
run \`index\`: each folder gets its own \`index.md\`.

*(none yet: every page is at the bundle root)*

<!-- one line per folder, e.g.
- \`payments/\` — taking and refunding payments
-->

# Team rules

- **Drafts first.** A page an agent writes or changes is \`status: draft\`,
  with \`generated: { by: "<tool>/<model>", at: "<RFC 3339 date-time>" }\`.
  \`generated.at\` is the page's date: write no \`created\` or \`updated\` key.
- **Reviews are people.** A \`verified\` entry by \`human:<id>\` is written by
  the Team Wiki page's *Mark reviewed*, or by an agent when that person asks
  for it, confirms the content and gives their id. A review counts only while it is
  not older than \`generated.at\`.
- **Review cycle.** A reviewed page carries \`stale_after\` (Mark reviewed sets
  it); a stable page to re-check sooner carries the \`needs-review\` tag.
- **Retire, don't delete.** Set \`status: deprecated\` with \`superseded_by\`, or
  explain why in a \`## Deprecation\` section. Archived pages are deprecated
  pages under \`archive/\`.
- **Cite sources by URL; keep no captures.** A page lists what it rests on in
  \`sources\`, each by its URL (a repository file pinned to a commit). No source
  is copied into the bundle as Markdown: \`okf.js lint\` fails on a
  \`type: Source\` page or any Markdown under \`sources/\`. Only a file a person
  hands over (a workbook, PDF, deck) is kept as-is under \`sources/\`, named
  \`YYYY-MM-DD-<slug>.<ext>\` and never edited; a file over 50 MB stays at its
  own home and is cited by URL.
- **Cite each claim** with a footnote whose label is a \`sources[].id\`
  (\`…excludes tax.[^refund-policy]\`).
- **Pin what can change under you**, so \`okf.js drift\` notices:
  - a file in a git repository: \`blob:\` (\`node scripts/okf.js drift --hash <file>\`);
    a URL already pinned to a commit (\`…/blob/<commit>/…\`) needs nothing more;
  - a local file (\`file:///…\`, a folder that is not committed to git) or a file
    kept under \`sources/\`: \`sha256:\` (\`node scripts/okf.js drift --sha256 <file>\`);
    lint warns when one has none;
  - an ordinary web page: no hash (its ads and dates change every fetch); give
    \`last_modified\` or the date read and rely on \`stale_after\`. If losing it would
    hurt, save a PDF snapshot under \`sources/\`, pin that with \`sha256:\`, and
    cite both.
- **Link** related pages with ordinary relative Markdown links where it helps
  the reader. There is no minimum, but lint warns about an orphan (no other
  page's body links to it; index.md and log.md do not count) and notes a dead
  end (a page that links to no other page).
- **Saved answers.** Answering with \`okf-consume\` writes nothing. When an
  answer took real work and the user asks to keep it, write it with
  \`okf-generate\` as a \`type: Query\` page in \`queries/\`, \`status: draft\`: the question as
  the title, the conclusion first, then the reasoning. Link the pages it drew
  on and list their own \`sources\` it relies on. It is reviewed like any page;
  when the answer later becomes a stable fact, fold it into a Concept and
  deprecate the Query with \`superseded_by\`.
- **Folders come from this file.** Put a page at the root or in a folder
  listed under *Folders*. Past about ${String(20)} pages at the root, propose topic
  folders (a change to this file) instead of making them up.
- **Log every change**: \`node scripts/okf.js log "**Update**: [Page](page.md) — why"\`.
  Then run \`links\`, \`index\` and \`lint\` and fix what lint reports.

# Tag taxonomy

- \`unverified\` — claims not yet checked against a second source
- \`contested\` — sources actively disagree
- \`needs-review\` — a stable page to re-check (contradiction found, source changed)
`;
}
/**
* Replace source capture pages ({@link capturePages}) by the URL they were
* captured from: every link and path field (`sources[].resource`,
* `superseded_by`, `supersedes`) that points at a capture gets its
* `source_url` (or `resource`), and the capture is deleted. A capture with
* no URL is deleted when nothing cites it, else kept and reported.
* @param root - the bundle root.
* @param options - `dryRun` reports without writing.
* @returns what changed (or would).
*/
function retireCaptures(root, options = {}) {
	const changed = [];
	const urls = /* @__PURE__ */ new Map();
	for (const path of capturePages(root)) {
		const meta = parsePage(read(path) ?? "").meta;
		const url = text(meta, "source_url") ?? text(meta, "resource");
		urls.set(path, url === void 0 || url.trim() === "" ? void 0 : url.trim());
	}
	if (urls.size === 0) return changed;
	const cited = /* @__PURE__ */ new Set();
	const PATH_FIELD_RE = /^(\s*(?:-\s+)?(?:resource|superseded_by|supersedes):\s*)(["']?)([^"'\s#][^"'\s]*)\2\s*$/;
	for (const file of markdownFiles(root)) {
		if (urls.has(file)) continue;
		const before = read(file) ?? "";
		const swap = (value) => {
			const target = resolveTarget(value.split("#")[0] ?? "", file, root);
			if (target === void 0 || !urls.has(target)) return void 0;
			cited.add(target);
			return urls.get(target);
		};
		const page = splitPage(before);
		const front = page?.block.map((line) => {
			const match = PATH_FIELD_RE.exec(line);
			const next = match === null ? void 0 : swap(match[3] ?? "");
			return match === null || next === void 0 ? line : `${match[1] ?? ""}${JSON.stringify(next)}`;
		});
		const body = page === void 0 ? before : page.body;
		const spans = codeSpans(body);
		const relinked = body.replace(LINK_RE, (whole, href, offset) => {
			if (inCode(spans, offset)) return whole;
			const next = swap(href);
			return next === void 0 || /\s/.test(next) ? whole : whole.replace(href, next);
		});
		const after = page === void 0 || front === void 0 ? relinked : joinPage({
			...page,
			block: front,
			body: relinked
		});
		if (after === before) continue;
		changed.push({
			path: rel(root, file),
			notes: ["cites the original source instead of a capture page"]
		});
		if (options.dryRun !== true) write(file, after);
	}
	for (const [path, url] of urls) {
		if (url === void 0 && cited.has(path)) {
			changed.push({
				path: rel(root, path),
				notes: ["capture kept: it names no source_url, and a page cites it; cite the original source instead, then delete it"]
			});
			continue;
		}
		changed.push({
			path: rel(root, path),
			notes: [url === void 0 ? "capture deleted (nothing cites it)" : `capture deleted; citations now point at ${url}`]
		});
		if (options.dryRun !== true) rmSync(path, { force: true });
	}
	const base = join(root, "sources");
	if (options.dryRun !== true && existsSync(base) && readdirSync(base).every((name) => name === "index.md")) rmSync(base, {
		recursive: true,
		force: true
	});
	return changed;
}
/**
* Lay out a new bundle: the folders, SCHEMA.md and log.md when missing, and
* the root index.md with bundle metadata (SPEC §8.1).
* @param root - the bundle root (made when missing).
* @param options - the display name, a one-sentence description, and today.
* @returns the files and folders made.
*/
function initBundle(root, options) {
	const date = options.date ?? localDate();
	const made = [];
	mkdirSync(root, { recursive: true });
	for (const dir of BUNDLE_DIRS) if (!existsSync(join(root, dir))) {
		mkdirSync(join(root, dir), { recursive: true });
		made.push(`${dir}/`);
	}
	if (!existsSync(join(root, "SCHEMA.md"))) {
		write(join(root, "SCHEMA.md"), schemaSeed(options.name));
		made.push("SCHEMA.md");
	}
	if (!existsSync(join(root, "log.md"))) {
		write(join(root, "log.md"), `# Bundle Update Log\n\n## ${date}\n* **Initialization**: Bundle skeleton created by \`okf.js init\`.\n`);
		made.push("log.md");
	}
	const fresh = !existsSync(join(root, "index.md"));
	writeIndex(root, {
		title: options.name,
		...options.description === void 0 ? {} : { description: options.description }
	});
	if (fresh) made.push("index.md");
	return made;
}
/**
* Run the official OKF validator (`okf-generate/scripts/validate.py`) on a bundle.
* @param root - the bundle root.
* @param validator - the script.
* @param python - the Python executable.
* @returns its findings, or why it did not run.
*/
function runOfficialValidator(root, validator, python) {
	if (!existsSync(validator)) return {
		ran: false,
		errors: [],
		warnings: [],
		infos: [],
		skipped: `${validator} is missing`
	};
	const result = spawnSync(python, [
		validator,
		root,
		"--json"
	], {
		encoding: "utf8",
		timeout: 12e4,
		windowsHide: true,
		env: {
			...process.env,
			PYTHONIOENCODING: "utf-8",
			PYTHONUTF8: "1"
		}
	});
	if (result.error !== void 0) return {
		ran: false,
		errors: [],
		warnings: [],
		infos: [],
		skipped: `${python} could not run (${result.error.message})`
	};
	if (result.status === 2) return {
		ran: false,
		errors: [],
		warnings: [],
		infos: [],
		skipped: (result.stderr || result.stdout).trim().split("\n").at(-1) ?? "usage or setup problem"
	};
	let report;
	try {
		report = JSON.parse(result.stdout);
	} catch {
		return {
			ran: false,
			errors: [],
			warnings: [],
			infos: [],
			skipped: "its output was not JSON"
		};
	}
	const errors = [];
	const warnings = [];
	const infos = [];
	for (const finding of report.findings ?? []) {
		if (finding.code === "I203") continue;
		const line = `${`/${finding.path.replace(/^\/+/, "")}${finding.line === null ? "" : `:${String(finding.line)}`}`}: ${finding.code} ${finding.message}`;
		if (finding.level === "error") errors.push(line);
		else if (finding.level === "warning") warnings.push(line);
		else infos.push(line);
	}
	return {
		ran: true,
		errors,
		warnings,
		infos
	};
}
/**
* Format lint findings the way the CLI prints them.
* @param report - the findings.
* @returns the lines, ending with a count.
*/
function formatLint(report) {
	const lines = [
		...report.errors.map((line) => `ERROR: ${line}`),
		...report.warnings.map((line) => `WARN: ${line}`),
		...report.infos.map((line) => `INFO: ${line}`)
	];
	lines.push("", `lint: ${String(report.errors.length)} error(s), ${String(report.warnings.length)} warning(s), ${String(report.infos.length)} info(s) across ${String(report.concepts)} concept file(s)`);
	return lines.join("\n");
}
/**
* Find a bundle under a folder: the folder itself when it holds SCHEMA.md,
* else its one top-level folder that does.
* @param dir - the folder.
* @returns the bundle root, or undefined (none, or several).
*/
function detectBundle(dir) {
	if (existsSync(join(dir, "SCHEMA.md"))) return dir;
	let found = [];
	try {
		found = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !ROOT_TOOL_DIRS.has(entry.name) && existsSync(join(dir, entry.name, "SCHEMA.md"))).map((entry) => join(dir, entry.name));
	} catch {
		return;
	}
	return found.length === 1 ? found[0] : void 0;
}
//#endregion
//#region src/okf/search.ts
/**
* Keyword search over wiki pages: a small BM25 index, used by the MCP server's
* `search` tool and by `okf.js search`, and the duplicate check behind
* `okf.js similar`.
*
* Tokens are lower-cased runs of letters and digits. A code name also yields
* its parts (`WikiWorkbench` → `wikiworkbench`, `wiki`, `workbench`), and
* an English plural counts as its singular (`refunds` → `refund`). A run of
* CJK characters becomes its character bigrams (a lone character stays
* itself), so Chinese and Japanese text matches without a dictionary. Fields
* are weighted by repeating their tokens: title ×3, description,
* tags and headings ×2, path and body ×1.
*
* @module
*/
const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/u;
const WORD = /[\p{L}\p{N}]+/gu;
/** Where a code name splits: `wiki|Workbench`, `v2|Api`, `HTTP|Server` (but not the plural `APIs`). */
const CASE_BOUNDARY = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll}{2})/u;
/** Words that end like a plural and are none. */
const NOT_PLURAL = /* @__PURE__ */ new Set([
	"always",
	"does",
	"https",
	"perhaps"
]);
/** Three-letter plurals; other short words in -s are mostly names (`aws`, `dns`, `ios`). */
const SHORT_PLURAL = /* @__PURE__ */ new Set([
	"dbs",
	"ids",
	"kbs",
	"prs",
	"uis",
	"vms"
]);
/**
* Fold a regular English plural to its singular. It runs on pages and queries
* alike, so a word it cuts oddly still matches itself; irregular plurals
* (`indices`) stay as they are.
* @param word - a lower-cased token.
* @returns the singular, or the word unchanged.
*/
function singular(word) {
	if (!/^[a-z]{3,}s$/.test(word)) return SHORT_PLURAL.has(word) ? word.slice(0, -1) : word;
	if (NOT_PLURAL.has(word)) return word;
	if (/[a-z]{2}[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
	if (/(?:ss|x|sh|[^a]ch|ias|[bt]us)es$/.test(word)) return word.slice(0, -2);
	if (/(?:s|ia|[^pu]i|[^np]u)s$/.test(word)) return word;
	return word.slice(0, -1);
}
/**
* Split text into search tokens.
* @param text - any text.
* @param whole - also keep a code name unsplit, beside its parts.
* @returns the tokens, in order, repeats kept.
*/
function tokenize(text, whole = true) {
	const out = [];
	const latin = (word) => {
		const parts = word.split(CASE_BOUNDARY);
		if (whole && parts.length > 1) parts.unshift(word);
		for (const part of parts) if (part.length > 1 || /\d/.test(part)) out.push(singular(part.toLowerCase()));
	};
	for (const match of text.matchAll(WORD)) {
		const word = match[0];
		if (!CJK.test(word)) {
			latin(word);
			continue;
		}
		for (const part of word.match(/[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+|[^぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+/gu) ?? []) {
			if (!CJK.test(part)) {
				latin(part);
				continue;
			}
			const chars = [...part];
			if (chars.length === 1) out.push(part);
			for (let index = 0; index + 1 < chars.length; index += 1) out.push(`${chars[index]}${chars[index + 1]}`);
		}
	}
	return out;
}
/**
* The headings of a page, without those inside code fences.
* @param body - markdown.
* @returns their text.
*/
function headings(body) {
	const out = [];
	let fence;
	for (const line of body.split(/\r?\n/)) {
		const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence !== void 0) {
			if (mark !== void 0 && mark.startsWith(fence) && line.trim() === mark) fence = void 0;
			continue;
		}
		if (mark !== void 0) {
			fence = mark;
			continue;
		}
		const heading = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1];
		if (heading !== void 0) out.push(heading);
	}
	return out;
}
/**
* How a page's trust moves its score: what a person has checked first, retired pages down.
* @param reviewed - whether a person's review of it stands.
* @param retired - whether it is deprecated or archived.
* @returns the factor.
*/
function trustWeight(reviewed, retired) {
	return (reviewed ? 1.15 : 1) * (retired ? .5 : 1);
}
/** A BM25 index over documents identified by their position. */
var Bm25 = class {
	k1;
	b;
	freqs = [];
	lengths = [];
	docFreq = /* @__PURE__ */ new Map();
	average = 0;
	/**
	* Index the documents.
	* @param docs - one entry per document.
	* @param k1 - term-frequency saturation.
	* @param b - length normalization.
	*/
	constructor(docs, k1 = 1.2, b = .75) {
		this.k1 = k1;
		this.b = b;
		for (const doc of docs) {
			const tokens = [
				...repeat(tokenize(doc.title), 3),
				...repeat(tokenize(`${doc.description} ${doc.tags.join(" ")}`), 2),
				...tokenize(doc.path.replace(/[/_.-]/g, " ")),
				...tokenize(doc.body),
				...tokenize(headings(doc.body).filter((heading) => heading !== doc.title).join(" "))
			];
			const freq = /* @__PURE__ */ new Map();
			for (const token of tokens) freq.set(token, (freq.get(token) ?? 0) + 1);
			for (const token of freq.keys()) this.docFreq.set(token, (this.docFreq.get(token) ?? 0) + 1);
			this.freqs.push(freq);
			this.lengths.push(tokens.length);
		}
		this.average = this.lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, this.lengths.length);
	}
	/**
	* Score every document against a query.
	* @param query - the query text.
	* @returns score per document position (0 when nothing matches).
	*/
	scores(query) {
		const terms = [...new Set(tokenize(query))];
		const total = this.freqs.length;
		return this.freqs.map((freq, index) => {
			let score = 0;
			const norm = this.k1 * (1 - this.b + this.b * ((this.lengths[index] ?? 0) / (this.average || 1)));
			for (const term of terms) {
				const tf = freq.get(term) ?? 0;
				if (tf === 0) continue;
				const df = this.docFreq.get(term) ?? 0;
				const idf = Math.log(1 + (total - df + .5) / (df + .5));
				score += idf * (tf * (this.k1 + 1)) / (tf + norm);
			}
			return score;
		});
	}
};
/**
* Repeat a list.
* @param items - the list.
* @param times - how often.
* @returns the concatenation.
*/
function repeat(items, times) {
	const out = [];
	for (let index = 0; index < times; index += 1) out.push(...items);
	return out;
}
/**
* A short excerpt of a body around the first line that holds a query term.
* @param body - markdown.
* @param query - the query.
* @param width - the most characters to return.
* @returns the excerpt, '' for an empty body.
*/
function snippet(body, query, width = 240) {
	const terms = [...new Set(tokenize(query))];
	const lines = body.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("```"));
	const matches = (line) => {
		const tokens = new Set(tokenize(line));
		return terms.some((term) => tokens.has(term));
	};
	const prose = lines.filter((line) => !line.startsWith("#"));
	const hit = prose.find(matches) ?? lines.find(matches) ?? prose[0] ?? "";
	return hit.length > width ? `${hit.slice(0, width - 1)}…` : hit;
}
/**
* The current page that replaced a retired one, following `superseded_by` from page to page.
* @param page - the page.
* @param byFile - every page, by its absolute path.
* @returns the replacement; undefined when the page is current, or the trail ends nowhere or in a circle.
*/
function replacementOf(page, byFile) {
	const seen = /* @__PURE__ */ new Set();
	let current = page;
	while (current !== void 0 && isRetired(current)) {
		if (seen.has(current)) return void 0;
		seen.add(current);
		current = current.supersededBy === void 0 ? void 0 : byFile.get(current.supersededBy);
	}
	return current === page ? void 0 : current;
}
/**
* Let a match on a retired page count for the page that replaced it, so an old name finds the new page.
* @param pages - the pages.
* @param scores - the score of each.
* @returns the scores with each replacement at least as high as the pages it
*   replaced, and per replacement the matching pages it replaced, best first.
*/
function followReplacements(pages, scores) {
	const byFile = new Map(pages.map((page) => [page.file, page]));
	const position = new Map(pages.map((page, index) => [page, index]));
	const out = [...scores];
	const replaced = /* @__PURE__ */ new Map();
	const matches = pages.map((page, index) => ({
		page,
		score: scores[index] ?? 0
	})).filter((match) => match.score > 0).sort((a, b) => b.score - a.score);
	for (const { page, score } of matches) {
		const next = replacementOf(page, byFile);
		const index = next === void 0 ? void 0 : position.get(next);
		if (next === void 0 || index === void 0) continue;
		out[index] = Math.max(out[index] ?? 0, score);
		replaced.set(next, [...replaced.get(next) ?? [], page]);
	}
	return {
		scores: out,
		replaced
	};
}
/**
* Load a bundle's pages (SCHEMA.md holds conventions, not knowledge, so it is left out).
* @param root - the bundle root.
* @returns the pages.
*/
function loadPages(root) {
	return conceptFiles(root).filter((file) => file !== join(root, "SCHEMA.md")).map((file) => {
		const source = readFileSync(file, "utf8");
		const { meta, body } = parsePage(source);
		const path = rel(root, file);
		const tags = list(meta, "tags");
		const stage = pageStage({
			status: text(meta, "status") ?? "stable",
			lifecycle: text(meta, "lifecycle"),
			tags,
			path
		});
		const superseded = text(meta, "superseded_by");
		const supersededBy = superseded === void 0 ? void 0 : resolveTarget(superseded, file, root);
		return {
			file,
			...supersededBy === void 0 ? {} : { supersededBy },
			path,
			title: text(meta, "title") ?? headings(body)[0] ?? path,
			description: text(meta, "description") ?? "",
			tags,
			type: text(meta, "type") ?? "",
			...stage === void 0 ? {} : { stage },
			reviewed: reviewState(source).state === "reviewed",
			body
		};
	});
}
/**
* Whether a page is deprecated or archived.
* @param page - the page.
* @returns true when it is.
*/
function isRetired(page) {
	return page.stage === "deprecated" || page.stage === "archived";
}
/**
* Search one bundle. A retired page that matches brings up the page that replaced it.
* @param root - the bundle root.
* @param query - keywords or a short question.
* @param options - `type` keeps one page type, `limit` the best hits, `deprecated` also returns retired pages.
* @returns the hits, best first, how many pages match in all, and how many retired ones were left out with no replacement to show.
*/
function searchBundle(root, query, options = {}) {
	const pages = loadPages(root);
	const { scores, replaced } = followReplacements(pages, new Bm25(pages).scores(query));
	const followed = new Set([...replaced.values()].flat());
	const type = options.type?.trim().toLowerCase();
	const hits = [];
	let hidden = 0;
	pages.forEach((page, index) => {
		const score = scores[index] ?? 0;
		if (score <= 0 || type !== void 0 && page.type.toLowerCase() !== type) return;
		if (isRetired(page) && options.deprecated !== true) {
			if (!followed.has(page)) hidden += 1;
			return;
		}
		hits.push({
			path: page.path,
			title: page.title,
			type: page.type,
			...page.stage === void 0 ? {} : { stage: page.stage },
			reviewed: page.reviewed,
			score: score * trustWeight(page.reviewed, isRetired(page)),
			snippet: snippet(page.body, query),
			replaces: (replaced.get(page) ?? []).map((old) => old.path)
		});
	});
	hits.sort((a, b) => b.score - a.score);
	return {
		hits: hits.slice(0, options.limit ?? 10),
		total: hits.length,
		hidden
	};
}
/** Words that say nothing about what a page covers. */
const FILLER = /* @__PURE__ */ new Set([
	"an",
	"and",
	"are",
	"as",
	"at",
	"by",
	"do",
	"does",
	"for",
	"from",
	"how",
	"in",
	"is",
	"it",
	"its",
	"of",
	"on",
	"or",
	"our",
	"the",
	"to",
	"we",
	"what",
	"when",
	"why",
	"with"
]);
/** From this share of common words on, two names count as similar. */
const SIMILAR_NAMES = .45;
/** From this share of the planned name's words found in a page's title and one heading on, the page counts as similar. */
const SIMILAR_COVERAGE = .6;
/**
* A name reduced to what must be equal for two names to be the same: case,
* spacing and punctuation do not count (`Wiki Workbench`, `wiki-workbench`,
* `WikiWorkbench`), but digits stay apart (`1.1` is not `11`) and so do `C++` and `C#`.
* @param name - a title or file stem.
* @returns the key.
*/
function nameKey(name) {
	return name.normalize("NFKC").toLowerCase().replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, "$1.").replace(/[^\p{L}\p{N}.+#]+|(?<!\d)\.|\.(?!\d)/gu, "");
}
/**
* The words of a name that carry its meaning: code names split, filler dropped.
* @param name - a title, file stem or heading.
* @returns the words.
*/
function nameWords(name) {
	const words = tokenize(name.normalize("NFKC"), false);
	const telling = words.filter((word) => !FILLER.has(word));
	return new Set(telling.length > 0 ? telling : words);
}
/**
* How many of a set's words another set holds.
* @param a - the words counted.
* @param b - the words looked in.
* @returns the count.
*/
function shared(a, b) {
	let count = 0;
	for (const word of a) if (b.has(word)) count += 1;
	return count;
}
/**
* Look for pages that may already cover a page about to be written. Retired
* pages count too: the name is taken, and what replaced them may be the page to update.
* @param root - the bundle root.
* @param name - the planned title.
* @param limit - the most pages to return.
* @returns the pages, closest first.
*/
function similarPages(root, name, limit = 5) {
	const pages = loadPages(root);
	const scores = new Bm25(pages).scores(name);
	const byFile = new Map(pages.map((page) => [page.file, page]));
	const key = nameKey(name);
	const words = nameWords(name);
	const found = [];
	pages.forEach((page, index) => {
		const stem = page.path.replace(/^.*\//, "").replace(/\.md$/i, "");
		const names = [page.title, stem];
		const score = scores[index] ?? 0;
		let closeness = 0;
		let match;
		if (key !== "" && names.some((other) => nameKey(other) === key)) {
			match = "same";
			closeness = 1;
		} else if (words.size > 0) {
			const nameSets = names.map(nameWords);
			const overlap = Math.max(...nameSets.map((other) => {
				const common = shared(words, other);
				return common === 0 ? 0 : common / (words.size + other.size - common);
			}));
			const title = new Set(nameSets.flatMap((other) => [...other]));
			const coverage = Math.max(...["", ...headings(page.body)].map((heading) => shared(words, /* @__PURE__ */ new Set([...title, ...nameWords(heading)])) / words.size));
			closeness = Math.max(overlap, coverage * .85);
			if (overlap >= SIMILAR_NAMES || coverage >= SIMILAR_COVERAGE) match = "similar";
			else if (score > 0) match = "related";
		}
		if (match === void 0) return;
		const replacedBy = replacementOf(page, byFile)?.path;
		found.push({
			page: {
				path: page.path,
				title: page.title,
				type: page.type,
				...page.stage === void 0 ? {} : { stage: page.stage },
				reviewed: page.reviewed,
				match,
				...replacedBy === void 0 ? {} : { replacedBy }
			},
			rank: match === "same" ? 2 : match === "similar" ? 1 : 0,
			closeness: match === "related" ? 0 : closeness,
			score
		});
	});
	return found.sort((a, b) => b.rank - a.rank || b.closeness - a.closeness || b.score - a.score).slice(0, limit).map((entry) => entry.page);
}
//#endregion
//#region src/okf/cli.ts
/**
* `okf.js`: the OKF toolchain as a command, for wiki repositories (their CI
* and the agents working in them) and new knowledge bases. Built to
* `lib/okf.js`; the plugin copies it to `scripts/okf.js`.
*
*     node scripts/okf.js <command> [--bundle DIR] …
*
*     init [--name NAME] [--description TEXT]   lay out a new bundle
*     lint [--official] [--python PY] [--validator FILE]
*                                              the bundle's conventions; with
*                                              --official also the official
*                                              OKF validator (validate.py)
*     search "QUERY" [--type T] [--limit N] [--deprecated]
*                                              find pages by keyword, best first;
*                                              a retired page brings up the one that
*                                              replaced it; --deprecated also lists
*                                              the retired ones
*     similar "TITLE" [--limit N]              before writing a new page: the pages
*                                              that may already cover it
*     index                                    regenerate index.md (and one per folder)
*     move FROM TO                             move a page (TO ending in / keeps its
*                                              name) and repoint every link to it
*     links                                    expand [[wiki-links]]
*     log "MESSAGE"                            add a log.md entry for today
*     drift [--hash FILE | --sha256 FILE]      check pinned sources (blob: and sha256:);
*                                              --hash prints a file's blob pin,
*                                              --sha256 its sha256 pin
*     migrate [--dry-run]                      move the bundle to OKF v0.3
*     version
*
* `--bundle` is relative to the current folder; without it the folder itself
* is the bundle when it holds SCHEMA.md, else its one subfolder that does.
* Exit 0 on success, 1 when lint finds errors or drift finds moved sources,
* 2 on a usage problem.
*/
const [command, ...rest] = process.argv.slice(2);
const flags = /* @__PURE__ */ new Map();
const positional = [];
for (let index = 0; index < rest.length; index += 1) {
	const arg = rest[index] ?? "";
	if (!arg.startsWith("--")) {
		positional.push(arg);
		continue;
	}
	const [key, inline] = arg.slice(2).split(/=(.*)/s, 2);
	const next = rest[index + 1];
	if (inline !== void 0) flags.set(key ?? "", inline);
	else if ([
		"bundle",
		"name",
		"description",
		"python",
		"validator",
		"hash",
		"sha256",
		"type",
		"limit"
	].includes(key ?? "") && next !== void 0) {
		flags.set(key ?? "", next);
		index += 1;
	} else flags.set(key ?? "", true);
}
const flag = (name) => {
	const value = flags.get(name);
	return typeof value === "string" ? value : void 0;
};
/**
* Stop with a usage error.
* @param message - what is wrong.
* @returns never.
*/
function usage(message) {
	console.error(`okf.js: ${message}`);
	console.error("usage: node okf.js <init|lint|search|similar|index|links|log|move|drift|migrate|version> [--bundle DIR] …");
	process.exit(2);
}
if (command === void 0) usage("no command");
if (command === "version" || command === "--version") {
	console.log(`okf.js ${TOOLCHAIN_VERSION} (OKF 0.3)`);
	process.exit(0);
}
const given = flag("bundle");
const root = given !== void 0 ? resolve(given) : command === "init" ? process.cwd() : detectBundle(process.cwd());
if (root === void 0) usage("no bundle here (no SCHEMA.md, or several folders hold one); pass --bundle DIR");
if (command !== "init" && !existsSync(root)) usage(`bundle not found at ${root}; run 'okf.js init'`);
switch (command) {
	case "init": {
		const name = flag("name") ?? root.split(/[\\/]/).filter(Boolean).at(-1) ?? "Knowledge base";
		const description = flag("description");
		for (const made of initBundle(root, {
			name,
			...description === void 0 ? {} : { description }
		})) console.log(`created ${made}`);
		const report = lint(root);
		console.log(`\nhealth check:\n${formatLint(report)}`);
		process.exit(report.errors.length > 0 ? 1 : 0);
		break;
	}
	case "lint": {
		const report = lint(root);
		if (flags.has("official")) {
			const here = dirname(fileURLToPath(import.meta.url));
			const validator = flag("validator") ?? [
				join(process.cwd(), "skills", "okf-generate", "scripts", "validate.py"),
				join(process.cwd(), ".agents", "skills", "okf-generate", "scripts", "validate.py"),
				join(here, "..", "skills", "okf-generate", "scripts", "validate.py"),
				join(here, "..", "okf-generate", "scripts", "validate.py")
			].find((path) => existsSync(path));
			const python = flag("python") ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
			const result = validator === void 0 ? {
				ran: false,
				errors: [],
				warnings: [],
				infos: [],
				skipped: "no skills/okf-generate/scripts/validate.py found"
			} : runOfficialValidator(root, validator, python);
			if (result.ran) {
				report.errors.push(...result.errors.map((line) => `official ${line}`));
				report.warnings.push(...result.warnings.map((line) => `official ${line}`));
				report.infos.push(...result.infos.map((line) => `official ${line}`));
			} else report.warnings.push(`official validator skipped: ${result.skipped ?? "it could not run"} (it needs Python 3.9+ and PyYAML)`);
		}
		console.log(formatLint(report));
		process.exit(report.errors.length > 0 ? 1 : 0);
		break;
	}
	case "search": {
		const query = unmojibake(positional.join(" ").trim());
		if (query === "") usage("search needs a query");
		const type = flag("type");
		const { hits, total, hidden } = searchBundle(root, query, {
			...type === void 0 ? {} : { type },
			limit: limitFlag(10),
			deprecated: flags.has("deprecated")
		});
		for (const hit of hits) console.log(`${pageLine(hit)}${hit.replaces.length === 0 ? "" : `, replaces ${hit.replaces.join(", ")}`}${hit.snippet === "" ? "" : `\n    ${hit.snippet}`}`);
		console.log(`${hits.length === 0 ? "" : "\n"}search: ${String(hits.length)} of ${String(total)} matching page(s)${hidden === 0 ? "" : `; ${String(hidden)} deprecated with no replacement left out, --deprecated lists them`}`);
		break;
	}
	case "similar": {
		const title = unmojibake(positional.join(" ").trim());
		if (title === "") usage("similar needs the title of the page you plan to write");
		const pages = similarPages(root, title, limitFlag(5));
		const labels = {
			same: "SAME NAME",
			similar: "SIMILAR",
			related: "related"
		};
		for (const page of pages) console.log(`${labels[page.match]}: ${pageLine(page)}${page.replacedBy === void 0 ? "" : `, replaced by ${page.replacedBy}`}`);
		const same = pages.some((page) => page.match === "same");
		const close = pages.some((page) => page.match === "similar");
		console.log(`${pages.length === 0 ? "" : "\n"}similar: ${same ? `"${title}" already exists; update that page (if it is deprecated, the one that replaced it) instead of writing a new one` : close ? "read the SIMILAR page(s) first; update one if it covers the same thing, write a new page only if none does" : `no page covers "${title}" by name${pages.length === 0 ? "" : "; the related page(s) only mention its words and may be worth linking"}`}`);
		break;
	}
	case "index":
		console.log(`index.md regenerated: ${String(writeIndex(root))} entries`);
		break;
	case "links": {
		const result = expandLinks(root);
		console.log(`links: expanded ${String(result.expanded)} wiki-link(s) in ${String(result.files)} file(s)`);
		if (result.ambiguous > 0) console.log(`  ${String(result.ambiguous)} ambiguous, left as-is; disambiguate with [[/path.md|text]]`);
		if (result.missing > 0) console.log(`  ${String(result.missing)} unresolved, left as-is; the target page is not written yet`);
		break;
	}
	case "log": {
		const message = unmojibake(positional.join(" ").trim());
		if (message === "") usage("log needs a message");
		const count = appendLog(root, message);
		console.log(`logged (${String(count)} entries total)`);
		if (count > 500) console.log("WARN: log.md exceeds 500 entries; move old years to archive/log-YYYY.md");
		break;
	}
	case "drift": {
		const file = flag("hash");
		if (file !== void 0) {
			const sha = gitBlob(resolve(file));
			if (sha === void 0) usage(`cannot hash ${file}`);
			console.log(sha.slice(0, 12));
			break;
		}
		const hashed = flag("sha256");
		if (hashed !== void 0) {
			const sha = fileSha256(resolve(hashed));
			if (sha === void 0) usage(`cannot read ${hashed}`);
			console.log(sha);
			break;
		}
		const report = drift(root);
		const stale = report.results.filter((result) => result.state !== "ok");
		for (const result of stale) {
			const pinned = result.kind === "sha256" ? `sha256 ${result.pinned.slice(0, 12)}` : result.pinned;
			console.log(result.state === "gone" ? `GONE:  ${result.page} -> ${result.resource} (pinned ${pinned}; the file is missing)` : `MOVED: ${result.page} -> ${result.resource} (pinned ${pinned}, now ${(result.current ?? "").slice(0, 12)})`);
		}
		if (report.gitUnavailable) console.log("drift: git unavailable; blob: pins not checked");
		console.log(`\ndrift: ${String(stale.length)} stale of ${String(report.results.length)} pinned source(s)`);
		if (stale.length > 0) console.log("re-verify each page against its file, then re-pin it: 'okf.js drift --hash <file>' for blob:, 'okf.js drift --sha256 <file>' for sha256:; tag the page needs-review if its claims moved");
		process.exit(stale.length > 0 ? 1 : 0);
		break;
	}
	case "move": {
		const [from, to] = positional;
		if (from === void 0 || to === void 0 || positional.length !== 2) usage("move needs FROM and TO (bundle-relative paths)");
		try {
			const moved = movePage(root, from, to);
			console.log(`moved to ${moved.to}; repointed references in ${String(moved.rewritten)} file(s)`);
			console.log("next: run index and lint, and add a log entry");
		} catch (error) {
			usage(`move: ${error.message}`);
		}
		break;
	}
	case "migrate": {
		const dryRun = flags.has("dry-run");
		const changed = migrateBundle(root, { dryRun });
		for (const item of changed) console.log(`${dryRun ? "would migrate" : "migrated"} ${item.path}: ${item.notes.join(", ")}`);
		console.log(`\nmigrate: ${String(changed.length)} file(s) ${dryRun ? "to change" : "changed"}`);
		if (changed.length > 0 && !dryRun) console.log("next: run links, index and lint, then add a log entry");
		break;
	}
	default: usage(`unknown command '${command}'`);
}
/**
* The `--limit` flag.
* @param fallback - the value without one.
* @returns the limit.
*/
function limitFlag(fallback) {
	if (!flags.has("limit")) return fallback;
	const value = Number(flag("limit"));
	if (!Number.isInteger(value) || value < 1) usage("--limit needs a whole number from 1");
	return value;
}
/**
* One page as search and similar print it.
* @param page - the page.
* @returns `path — title (type, stage, reviewed or not)`.
*/
function pageLine(page) {
	return `${page.path} — ${page.title} (${[
		page.type,
		page.stage,
		page.reviewed ? "reviewed" : "unreviewed"
	].filter((part) => part !== void 0 && part !== "").join(", ")})`;
}
/**
* Undo UTF-8 text read as Windows-1252 on its way in (Windows PowerShell 5.1
* passing a UTF-8 command line: `—` arrives as `â€”`, `中` as `ä¸­`). Only when
* the whole message maps back to bytes that are valid UTF-8; else unchanged.
* @param text - the message as received.
* @returns the repaired message, or the same text.
*/
function unmojibake(text) {
	if (!/[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-‚“-„†-•…‰‹›€™]/.test(text)) return text;
	const high = {
		"€": 128,
		"‚": 130,
		"ƒ": 131,
		"„": 132,
		"…": 133,
		"†": 134,
		"‡": 135,
		"ˆ": 136,
		"‰": 137,
		"Š": 138,
		"‹": 139,
		"Œ": 140,
		"Ž": 142,
		"‘": 145,
		"’": 146,
		"“": 147,
		"”": 148,
		"•": 149,
		"–": 150,
		"—": 151,
		"˜": 152,
		"™": 153,
		"š": 154,
		"›": 155,
		"œ": 156,
		"ž": 158,
		"Ÿ": 159
	};
	const bytes = [];
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		const byte = code <= 255 ? code : high[char];
		if (byte === void 0) return text;
		bytes.push(byte);
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
	} catch {
		return text;
	}
}
//#endregion
export {};
