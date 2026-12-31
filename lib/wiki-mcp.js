#!/usr/bin/env node
// wiki-mcp.js (team wiki MCP server of @local/dsh-okf, toolchain 2026.12.31.3; generated, do not edit)
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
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
* One line describing a review state, for tool output.
* @param review - the state.
* @returns the line.
*/
function describeReview(review) {
	const life = review.stage === void 0 ? "" : `, ${review.stage.replace("_", " ")}`;
	if (review.state === "reviewed") return `reviewed by ${review.reviewer ?? "?"} on ${review.reviewedAt ?? "?"}${life}`;
	return `unreviewed${review.generatedBy === void 0 ? "" : `, written by ${review.generatedBy}${review.generatedAt === void 0 ? "" : ` on ${review.generatedAt}`}`}${review.tier === "unverified" ? review.verifiedBeforeChange === true ? ", verified only before the last change" : "" : `, ${review.tier}`}${life}`;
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
/** Where saved answers (`type: Query` pages) live, and nothing else. */
const QUERY_DIR = "queries";
/** Folders with a fixed meaning: saved answers, files handed over as-is (never Markdown), and retired pages. Never topic folders. */
const FIXED_DIRS = /* @__PURE__ */ new Set([
	QUERY_DIR,
	"sources",
	"archive"
]);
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
* Read a file as UTF-8, or undefined.
* @param path - the file.
* @returns its text.
*/
function read$1(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return;
	}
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
function inside$1(path, dir) {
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
* The tag taxonomy SCHEMA.md declares (`# Tag taxonomy` bullets with a backticked tag).
* @param root - the bundle root.
* @returns the tags, or undefined when SCHEMA.md or the section is absent.
*/
function taxonomy(root) {
	const schema = read$1(join(root, "SCHEMA.md"));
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
	const schema = read$1(join(root, "SCHEMA.md"))?.replace(/<!--[\s\S]*?-->/g, "");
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
	const schema = read$1(join(root, "SCHEMA.md"));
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
	const source = read$1(path) ?? "";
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
		const source = read$1(path);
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
		const body = stripCode(parsePage(read$1(path) ?? "").body);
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
				else if (target !== void 0 && inside$1(target, join(root, "sources")) && !target.endsWith(".md") && existsSync(target)) warnings.push(`${r}: source file ${entry.resource} has no sha256; pin it ('okf.js drift --sha256 <file>') so drift notices when it is replaced`);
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
			if (!inside$1(target, root)) continue;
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
		if (name === "index.md" && dirname(path) !== resolve(root) && parsePage(read$1(path) ?? "").hasFrontmatter) errors.push(`${rel(root, path)}: an index.md below the bundle root has no frontmatter (OKF §8)`);
		if (name === "log.md") {
			const source = read$1(path) ?? "";
			if (parsePage(source).hasFrontmatter) errors.push(`${rel(root, path)}: log.md has no frontmatter (OKF §9)`);
			const dates = [...source.matchAll(/^##\s+(.+?)\s*$/gm)].map((match) => match[1] ?? "");
			for (const heading of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(heading)) errors.push(`${rel(root, path)}: log heading '## ${heading}' is not YYYY-MM-DD (OKF §9)`);
			const sorted = [...dates].sort().reverse();
			if (dates.join() !== sorted.join()) warnings.push(`${rel(root, path)}: log.md puts the newest date first`);
		}
	}
	if (rootPages > 20) infos.push(`${String(rootPages)} pages at the bundle root; propose topic folders (for a code project, one per main module) in SCHEMA.md's Folders, or use the ones listed there, and move pages with 'okf.js move'`);
	const index = read$1(join(root, "index.md"));
	if (index === void 0) warnings.push("/index.md: missing; run 'okf.js index'");
	else if (text(parsePage(index).meta, "okf_version") !== "0.3") warnings.push(`/index.md: okf_version is not "0.3"; run 'okf.js migrate'`);
	return {
		errors,
		warnings,
		infos,
		concepts: concepts.length
	};
}
//#endregion
//#region src/mcp/tools.ts
/**
* The wiki MCP server's tools: five read-only views of the team wiki.
*
* Every page a tool returns carries its trust: whether a person reviewed it,
* its lifecycle stage and whether its `stale_after` has passed, so an agent
* can say how far to rely on an answer (the okf-consume skill's rule).
*
* @module
*/
const READ_ONLY = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false
};
const PROJECT = {
	type: "string",
	description: "Project name or bundle folder, as list_projects gives it."
};
const PATH = {
	type: "string",
	description: "Page path inside the project's bundle, e.g. /payments/refunds.md (as search gives it)."
};
const TOOLS = [
	{
		name: "list_projects",
		title: "List wiki projects",
		description: "List the team wiki's projects (from the hub's AGENTS.md registry) with their summary, owner, code repository (or repositories) and page counts. Start here to find which project a question belongs to.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		annotations: {
			title: "List wiki projects",
			...READ_ONLY
		}
	},
	{
		name: "search",
		title: "Search the wiki",
		description: "Keyword search (BM25) over page titles, descriptions, tags, headings and text; a part of a code name finds the whole (Workbench finds WikiWorkbench), and English singular and plural match. Each hit carries its trust: reviewed or not, lifecycle stage, and whether it is overdue for review. Deprecated and archived pages are left out unless asked for; when one matches, the page that replaced it is returned, with the old page in `replaces`. Read the best hits with read_page before answering.",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "What to look for: keywords or a short question."
				},
				project: {
					...PROJECT,
					description: "Only this project (optional)."
				},
				type: {
					type: "string",
					description: "Only pages of this OKF type, e.g. Concept, Runbook, Decision, Query (optional)."
				},
				limit: {
					type: "integer",
					minimum: 1,
					maximum: 50,
					default: 10
				},
				reviewed_only: {
					type: "boolean",
					default: false,
					description: "Only pages a person has reviewed."
				},
				include_deprecated: {
					type: "boolean",
					default: false,
					description: "Also return deprecated and archived pages."
				}
			},
			required: ["query"],
			additionalProperties: false
		},
		annotations: {
			title: "Search the wiki",
			...READ_ONLY
		}
	},
	{
		name: "read_page",
		title: "Read a wiki page",
		description: "Read one page: its frontmatter, trust, body, the pages it links to and the pages linking to it. Also reads a bundle's index.md (its catalog), SCHEMA.md (its conventions) and log.md (recent changes).",
		inputSchema: {
			type: "object",
			properties: {
				project: PROJECT,
				path: PATH,
				max_chars: {
					type: "integer",
					minimum: 1e3,
					maximum: 2e5,
					default: 6e4,
					description: "Cut the text after this many characters."
				}
			},
			required: ["project", "path"],
			additionalProperties: false
		},
		annotations: {
			title: "Read a wiki page",
			...READ_ONLY
		}
	},
	{
		name: "get_sources",
		title: "Get page sources",
		description: "The sources a page cites (its OKF `sources` entries): URLs, code files pinned to a commit, and files kept in the bundle. Use them to check a claim or to open the code it describes.",
		inputSchema: {
			type: "object",
			properties: {
				project: PROJECT,
				path: PATH
			},
			required: ["project", "path"],
			additionalProperties: false
		},
		annotations: {
			title: "Get page sources",
			...READ_ONLY
		}
	},
	{
		name: "lint",
		title: "Check wiki health",
		description: "Health check of a project's bundle (okf.js lint): broken links, missing frontmatter, overdue reviews, orphans. Without a project, a summary for every project.",
		inputSchema: {
			type: "object",
			properties: {
				project: {
					...PROJECT,
					description: "The project; leave out for a summary of all projects."
				},
				max_findings: {
					type: "integer",
					minimum: 1,
					maximum: 500,
					default: 100
				}
			},
			additionalProperties: false
		},
		annotations: {
			title: "Check wiki health",
			...READ_ONLY
		}
	}
];
/** A tool input problem, reported to the caller as a tool error. */
var ToolInputError = class extends Error {};
/**
* The trust of a page, for tool output.
* @param page - the page.
* @returns the fields.
*/
function trust(page) {
	const flags = [];
	if (page.review.state !== "reviewed") flags.push("unreviewed");
	if (page.stage === "draft") flags.push("draft");
	if (page.stage === "needs_review") flags.push("needs-review");
	if (page.freshness === "stale" && page.stage !== "deprecated" && page.stage !== "archived") flags.push("overdue-review");
	if (page.stage === "deprecated" || page.stage === "archived") flags.push(page.stage);
	return {
		reviewed: page.review.state === "reviewed",
		tier: page.review.tier,
		...page.review.reviewer === void 0 ? {} : {
			reviewer: page.review.reviewer,
			reviewed_at: page.review.reviewedAt
		},
		status: page.status,
		...page.stage === void 0 ? {} : { stage: page.stage },
		...page.staleAfter === void 0 ? {} : { stale_after: page.staleAfter },
		overdue: page.freshness === "stale",
		flags,
		summary: `${describeReview(page.review)}${page.freshness === "stale" ? `, overdue for review since ${page.staleAfter ?? "?"}` : ""}`
	};
}
function str(args, key, required = false) {
	const value = args[key];
	if (value === void 0 || value === null || value === "") {
		if (required) throw new ToolInputError(`'${key}' is required`);
		return;
	}
	if (typeof value !== "string") throw new ToolInputError(`'${key}' must be a string`);
	return value;
}
/**
* Read an integer argument.
* @param args - the arguments.
* @param key - the key.
* @param fallback - the default.
* @param max - the cap.
* @returns the value.
*/
function int(args, key, fallback, max) {
	const value = args[key];
	if (value === void 0 || value === null) return fallback;
	if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolInputError(`'${key}' must be a number`);
	return Math.max(1, Math.min(Math.floor(value), max));
}
/**
* Find the project an argument names.
* @param wiki - the snapshot.
* @param name - the argument.
* @returns the project.
*/
function projectOf(wiki, name) {
	const project = wiki.project(name);
	if (project === void 0) throw new ToolInputError(`no project '${name}'; known: ${wiki.projects.map((item) => item.name).join(", ") || "(none)"}`);
	return project;
}
/**
* A result whose text is the JSON of its data.
* @param data - the data.
* @returns the result.
*/
function json(data) {
	return {
		content: [{
			type: "text",
			text: JSON.stringify(data, null, 2)
		}],
		structuredContent: data
	};
}
/**
* Run a tool.
* @param wiki - the snapshot to answer from.
* @param name - the tool.
* @param args - its arguments.
* @returns the result.
*/
function callTool(wiki, name, args) {
	try {
		switch (name) {
			case "list_projects": return listProjects(wiki);
			case "search": return search(wiki, args);
			case "read_page": return readPage(wiki, args);
			case "get_sources": return getSources(wiki, args);
			case "lint": return lintTool(wiki, args);
			default: throw new ToolInputError(`unknown tool '${name}'`);
		}
	} catch (error) {
		if (!(error instanceof ToolInputError)) throw error;
		return {
			content: [{
				type: "text",
				text: error.message
			}],
			isError: true
		};
	}
}
/**
* `list_projects`.
* @param wiki - the snapshot.
* @returns the result.
*/
function listProjects(wiki) {
	return json({
		projects: wiki.projects.map((project) => {
			const pages = wiki.pages.filter((page) => page.project === project.name);
			return {
				name: project.name,
				bundle: project.bundle === "" ? "/" : `${project.bundle}/`,
				...project.summary === void 0 ? {} : { summary: project.summary },
				...project.owner === void 0 ? {} : { owner: project.owner },
				...project.repos === void 0 ? {} : project.repos.length === 1 ? { repo: project.repos[0] } : { repos: project.repos },
				pages: pages.length,
				reviewed: pages.filter((page) => page.review.state === "reviewed").length,
				overdue: pages.filter((page) => page.freshness === "stale").length
			};
		}),
		...wiki.stamp?.commit === void 0 ? {} : { commit: wiki.stamp.commit },
		...wiki.stamp?.synced_at === void 0 ? {} : { synced_at: wiki.stamp.synced_at }
	});
}
/**
* `search`.
* @param wiki - the snapshot.
* @param args - the arguments.
* @returns the result.
*/
function search(wiki, args) {
	const query = str(args, "query", true);
	const project = str(args, "project");
	if (project !== void 0) projectOf(wiki, project);
	const type = str(args, "type");
	return json({
		query,
		results: wiki.search(query, {
			...project === void 0 ? {} : { project },
			...type === void 0 ? {} : { type },
			limit: int(args, "limit", 10, 50),
			reviewedOnly: args.reviewed_only === true,
			includeDeprecated: args.include_deprecated === true
		}).map((hit) => {
			const owner = wiki.project(hit.page.project);
			const url = owner === void 0 ? void 0 : wiki.webUrl(owner, hit.page.path);
			return {
				project: hit.page.project,
				path: hit.page.path,
				title: hit.page.title,
				description: hit.page.description,
				type: hit.page.type,
				score: Math.round(hit.score * 1e3) / 1e3,
				trust: trust(hit.page),
				snippet: hit.snippet,
				...hit.replaces.length === 0 ? {} : { replaces: hit.replaces },
				...url === void 0 ? {} : { url }
			};
		})
	});
}
/**
* Cut text to a length.
* @param text - the text.
* @param max - the most characters.
* @returns the text and whether it was cut.
*/
function cut(text, max) {
	return text.length <= max ? {
		text,
		truncated: false
	} : {
		text: `${text.slice(0, max)}\n\n… (cut at ${max} characters)`,
		truncated: true
	};
}
/**
* `read_page`.
* @param wiki - the snapshot.
* @param args - the arguments.
* @returns the result.
*/
function readPage(wiki, args) {
	const project = projectOf(wiki, str(args, "project", true));
	const path = str(args, "path", true);
	const max = int(args, "max_chars", 6e4, 2e5);
	const page = wiki.page(project, path);
	if (page === void 0) {
		const file = wiki.raw(project, path);
		if (file === void 0) throw new ToolInputError(`no page '${path}' in ${project.name}; use search, or read_page on /index.md for the catalog`);
		const body = cut(file.text, max);
		const url = wiki.webUrl(project, file.path);
		return {
			content: [{
				type: "text",
				text: body.text
			}],
			structuredContent: {
				project: project.name,
				path: file.path,
				kind: "file",
				truncated: body.truncated,
				...url === void 0 ? {} : { url }
			}
		};
	}
	const t = trust(page);
	const body = cut(page.body.replace(/^\s+/, ""), max);
	const url = wiki.webUrl(project, page.path);
	const backlinks = wiki.backlinksOf(page);
	const header = [
		`# ${page.title}`,
		"",
		`Project: ${page.project} · Path: ${page.path} · Type: ${page.type}`,
		`Trust: ${String(t.summary)}${t.flags.length > 0 ? ` [${t.flags.join(", ")}]` : ""}`,
		...page.description === "" ? [] : [`Description: ${page.description}`],
		...url === void 0 ? [] : [`URL: ${url}`],
		"",
		"---",
		""
	].join("\n");
	const footer = [
		"",
		"---",
		page.links.length === 0 ? "Links to: (none)" : `Links to: ${page.links.join(", ")}`,
		backlinks.length === 0 ? "Linked from: (none)" : `Linked from: ${backlinks.join(", ")}`
	].join("\n");
	return {
		content: [{
			type: "text",
			text: `${header}${body.text}\n${footer}`
		}],
		structuredContent: {
			project: page.project,
			path: page.path,
			kind: "page",
			title: page.title,
			description: page.description,
			type: page.type,
			tags: page.tags,
			...page.review.generatedAt === void 0 ? {} : { generated_at: page.review.generatedAt },
			trust: t,
			links: page.links,
			backlinks,
			truncated: body.truncated,
			...url === void 0 ? {} : { url }
		}
	};
}
/**
* `get_sources`.
* @param wiki - the snapshot.
* @param args - the arguments.
* @returns the result.
*/
function getSources(wiki, args) {
	const project = projectOf(wiki, str(args, "project", true));
	const path = str(args, "path", true);
	const page = wiki.page(project, path);
	if (page === void 0) throw new ToolInputError(`no page '${path}' in ${project.name}`);
	return json({
		project: page.project,
		path: page.path,
		title: page.title,
		trust: trust(page),
		sources: wiki.sources(page)
	});
}
/**
* `lint`.
* @param wiki - the snapshot.
* @param args - the arguments.
* @returns the result.
*/
function lintTool(wiki, args) {
	const name = str(args, "project");
	const max = int(args, "max_findings", 100, 500);
	if (name === void 0) return json({ projects: wiki.projects.map((project) => {
		const report = wiki.lint(project);
		return {
			name: project.name,
			pages: report.concepts,
			errors: report.errors.length,
			warnings: report.warnings.length,
			infos: report.infos.length
		};
	}) });
	const project = projectOf(wiki, name);
	const report = wiki.lint(project);
	return json({
		project: project.name,
		pages: report.concepts,
		healthy: report.errors.length === 0,
		errors: report.errors.slice(0, max),
		warnings: report.warnings.slice(0, max),
		infos: report.infos.slice(0, max),
		counts: {
			errors: report.errors.length,
			warnings: report.warnings.length,
			infos: report.infos.length
		}
	});
}
//#endregion
//#region src/shared/gitweb.ts
/**
* Browser links into a git repository: the web page of a remote and of one
* file in it at a commit or branch. Shared by the Host (task prompts,
* publishing) and the Client (source links), so it uses no Node API.
*
* GitHub, GitHub Enterprise, GitLab, Gitea and most other hosts show a file
* at `<web>/blob/<ref>/<path>`. Azure DevOps does not: its file page is
* `<web>?path=/<path>&version=GC<sha>` (GB<branch> for a branch), and a
* `/blob/` link there is a 404.
*/
/**
* A browsable URL for a git remote.
* @param url - https or ssh (scp-style or ssh://).
* @returns the web URL, without credentials or `.git`.
*/
function webUrl(url) {
	const trimmed = url.trim();
	const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(trimmed);
	const web = (scp !== null && !trimmed.includes("://") ? `https://${scp[1] ?? ""}/${scp[2] ?? ""}` : trimmed.replace(/^ssh:\/\/[^@/]+@/, "https://").replace(/\/\/[^@/]+@/, "//")).replace(/\.git$/, "").replace(/\/$/, "");
	const ado = /^https?:\/\/(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?\/(?:v3\/)?([^/]+)\/([^/]+)\/([^/]+)$/i.exec(web);
	if (ado !== null) {
		const [, host = "", org = "", project = "", repo = ""] = ado;
		return host.toLowerCase() === "ssh.dev.azure.com" ? `https://dev.azure.com/${org}/${project}/_git/${repo}` : `https://${org}.visualstudio.com/${project}/_git/${repo}`;
	}
	return web;
}
/**
* What identifies a repository whatever way its URL is written (https or ssh,
* with or without a user name or `.git`, any case).
* @param url - the remote.
* @returns the key to compare.
*/
function repoKey(url) {
	return webUrl(url).toLowerCase();
}
//#endregion
//#region src/host/registry.ts
/**
* The project registry of a team wiki hub: a Markdown table in the hub's
* `AGENTS.md`, one row per project.
*
*     ## Project registry
*
*     | Project | Repo | Summary | Owner | Bundle |
*     |---|---|---|---|---|
*     | Payments | https://dev.azure.com/acme/pay/_git/payments | Card and wallet payments | @alice | `payments/` |
*
* Columns are found by header name, case-insensitively and in any order:
* `Project` (or Name), `Repo` (Repository, Code), `Summary` (Description),
* `Owner` (Owners), `Bundle` (Bundle dir, Directory, Folder, Path). Only
* `Project` and `Bundle` are required. Cells may use backticks and
* `[text](url)` links. The first table with both required columns wins.
*
* A project whose code is in several repositories lists them all in its Repo
* cell, separated by `<br>` (commas or spaces between URLs are read too).
*
* Pure text in, data out: the Host, the CI checker and the tests share it.
*/
const COLUMNS = {
	project: /^(project|name|project name)$/,
	bundle: /^(bundle|bundle dir|bundle directory|bundle folder|directory|folder|path|wiki)$/,
	repos: /^(repos?|repository|repositories|repo urls?|code|code repos?)$/,
	summary: /^(summary|description|about)$/,
	owner: /^(owner|owners|maintainer|contact)$/
};
/**
* Split a table row into cells.
* @param line - `| a | b |`.
* @returns the trimmed cells.
*/
function cells(line) {
	return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}
/**
* A cell as plain text: backticks dropped, a link reduced to its target or text.
* @param cell - the cell.
* @param preferUrl - take a link's URL rather than its text.
* @returns the text.
*/
function plain(cell, preferUrl = false) {
	const link = /\[([^\]]*)\]\(([^)\s]+)\)/.exec(cell);
	return (link === null ? cell : preferUrl ? link[2] ?? "" : cell.replace(link[0], link[1] ?? "")).replace(/`/g, "").replace(/<([^>]+)>/g, "$1").trim();
}
/** A git remote: https, ssh:// or scp-style. */
const REMOTE = /^(https?:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)\S+$/;
/**
* The repositories a Repo cell (or a form field) names.
* @param value - one, or several separated by `<br>`; URLs may also be separated by commas or spaces.
* @returns the repositories as written, without repeats.
*/
function splitRepos(value) {
	const out = [];
	for (const piece of value.split(/<br\s*\/?>/i)) {
		const links = [...piece.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1] ?? "");
		const text = plain(piece);
		const words = text.split(/[\s,;]+/).filter((word) => word !== "");
		out.push(...links.length > 0 ? links : words.length > 1 && words.every((word) => REMOTE.test(word)) ? words : [text]);
	}
	return uniqueRepos(out.filter((repo) => repo !== "" && repo !== "-" && repo !== "—"));
}
/**
* Drop repeats of the same repository, however its URL is written.
* @param repos - the repositories.
* @returns the first of each.
*/
function uniqueRepos(repos) {
	const seen = /* @__PURE__ */ new Set();
	return repos.filter((repo) => {
		const key = repoKey(repo);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}
/**
* Normalize a bundle folder.
* @param value - as written.
* @returns `a/b`, or '' when it names the repository root or is unsafe.
*/
function cleanBundle(value) {
	const path = value.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "").trim();
	if (path === "." || path.split("/").some((part) => part === ".." || part === "")) return "";
	return path;
}
/**
* Parse the registry out of AGENTS.md.
* @param source - the file.
* @returns the registry, or undefined when the file has no registry table.
*/
function parseRegistry(source) {
	const lines = source.split(/\r?\n/);
	for (let index = 0; index + 1 < lines.length; index += 1) {
		const header = lines[index] ?? "";
		const rule = lines[index + 1] ?? "";
		if (!header.trim().startsWith("|") || !/^\s*\|?\s*:?-{3,}/.test(rule)) continue;
		const names = cells(header).map((name) => plain(name).toLowerCase());
		const column = (key) => names.findIndex((name) => COLUMNS[key].test(name));
		const at = {
			project: column("project"),
			bundle: column("bundle"),
			repos: column("repos"),
			summary: column("summary"),
			owner: column("owner")
		};
		if (at.project < 0 || at.bundle < 0) continue;
		const entries = [];
		const rows = [];
		let line = index + 2;
		for (; line < lines.length && (lines[line] ?? "").trim().startsWith("|"); line += 1) {
			const row = cells(lines[line] ?? "");
			const project = plain(row[at.project] ?? "");
			const bundle = cleanBundle(plain(row[at.bundle] ?? ""));
			if (project === "" || bundle === "") continue;
			const optional = (key) => {
				const value = at[key] < 0 ? "" : plain(row[at[key]] ?? "");
				return value === "" || value === "-" || value === "—" ? void 0 : value;
			};
			const repos = at.repos < 0 ? [] : splitRepos(row[at.repos] ?? "");
			const summary = optional("summary");
			const owner = optional("owner");
			entries.push({
				project,
				bundle,
				...repos.length === 0 ? {} : { repos },
				...summary === void 0 ? {} : { summary },
				...owner === void 0 ? {} : { owner }
			});
			rows.push(line);
		}
		return {
			entries,
			startLine: index,
			rows,
			endLine: line
		};
	}
}
//#endregion
//#region src/okf/search.ts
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
* Whether a page is deprecated or archived.
* @param page - the page.
* @returns true when it is.
*/
function isRetired(page) {
	return page.stage === "deprecated" || page.stage === "archived";
}
//#endregion
//#region src/mcp/archive.ts
/**
* Unpack a `.tar.gz` snapshot of the hub, with Node built-ins only.
*
* The sync job uploads the hub as one immutable archive per commit; the
* server unpacks it to local disk and serves that, so a request never sees a
* half-copied hub and page reads never go over the network.
*
* Reads ustar, GNU long names (`L`) and pax `path` records. Only regular files
* are written; links, devices and any path that is absolute or climbs out
* (`..`) are skipped.
*
* @module
*/
/**
* A NUL-terminated field as text.
* @param block - the header.
* @param start - offset.
* @param length - field length.
* @returns the text.
*/
function field(block, start, length) {
	const slice = block.subarray(start, start + length);
	const end = slice.indexOf(0);
	return slice.subarray(0, end < 0 ? length : end).toString("utf8");
}
/**
* Extract an archive into a folder.
* @param gz - the `.tar.gz` bytes.
* @param target - the folder (created).
* @returns how many files were written.
*/
function extractTarGz(gz, target) {
	const tar = gunzipSync(gz);
	const base = resolve(target);
	mkdirSync(base, { recursive: true });
	let offset = 0;
	let count = 0;
	let longName;
	while (offset + 512 <= tar.length) {
		const header = tar.subarray(offset, offset + 512);
		if (header.every((byte) => byte === 0)) break;
		const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8);
		const type = String.fromCharCode(header[156] ?? 0);
		const prefix = field(header, 345, 155);
		let name = longName ?? (prefix === "" ? field(header, 0, 100) : `${prefix}/${field(header, 0, 100)}`);
		longName = void 0;
		const dataStart = offset + 512;
		const data = tar.subarray(dataStart, dataStart + size);
		offset = dataStart + Math.ceil(size / 512) * 512;
		if (type === "L") {
			longName = data.toString("utf8").replace(/\0+$/, "");
			continue;
		}
		if (type === "x") {
			const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString("utf8"))?.[1];
			if (path !== void 0) longName = path;
			continue;
		}
		if (type !== "0" && type !== "\0") continue;
		name = name.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
		if (name === "" || name.startsWith("/") || name.split("/").some((part) => part === "..")) continue;
		const file = resolve(base, name);
		if (!file.startsWith(`${base}${sep}`)) continue;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, data);
		count += 1;
	}
	return count;
}
/**
* The folder an archive is unpacked to.
* @param cache - the cache root.
* @param key - a name for this snapshot (the commit).
* @returns the folder.
*/
function snapshotDir(cache, key) {
	return join(cache, key.replace(/[^\w.-]/g, "_").slice(0, 80) || "snapshot");
}
//#endregion
//#region src/mcp/wiki.ts
/**
* The team wiki as the MCP server sees it: a read-only snapshot of a hub
* folder (the AGENTS.md registry and one OKF bundle per project), or of a
* single bundle.
*
* The snapshot is rebuilt when the hub changes. On Cloud Run the served
* folder is a read-only Cloud Storage mount that the sync job
* (`examples/wiki-sync-to-gcs.yml`) fills with one immutable archive per commit
* (`snapshots/<commit>.tar.gz`) and then `.wiki-sync.json`, which names that
* archive and its `repo`/`commit` (for page links). A changed stamp is the
* reload signal; the archive is unpacked to local disk and served from there,
* so a request never sees a half-synced hub. A plain folder (a local clone)
* is served as it is and re-read every refresh period.
*
* @module
*/
/** The sync stamp the CI job leaves at the hub root. */
const STAMP_FILE = ".wiki-sync.json";
/**
* Read a file, or undefined.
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
* Find the projects of a hub folder.
* @param hub - the hub root.
* @returns the projects, in registry order (or folder order without a registry).
*/
function findProjects(hub) {
	const registry = parseRegistry(read(join(hub, "AGENTS.md")) ?? "");
	if (registry !== void 0 && registry.entries.length > 0) return registry.entries.map((entry) => ({
		name: entry.project,
		bundle: entry.bundle,
		root: resolve(hub, entry.bundle),
		...entry.repos === void 0 ? {} : { repos: entry.repos },
		...entry.summary === void 0 ? {} : { summary: entry.summary },
		...entry.owner === void 0 ? {} : { owner: entry.owner }
	})).filter((project) => inside(project.root, hub) && existsSync(project.root));
	if (existsSync(join(hub, "SCHEMA.md"))) return [{
		name: projectTitle(hub) ?? hub.split(sep).filter(Boolean).at(-1) ?? "wiki",
		bundle: "",
		root: hub
	}];
	const out = [];
	const walk = (dir, depth) => {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const path = join(dir, entry.name);
			if (existsSync(join(path, "SCHEMA.md"))) {
				const bundle = relative(hub, path).split(sep).join("/");
				out.push({
					name: projectTitle(path) ?? bundle,
					bundle,
					root: path
				});
			} else if (depth < 2) walk(path, depth + 1);
		}
	};
	walk(hub, 1);
	return out.sort((a, b) => a.bundle.localeCompare(b.bundle));
}
/**
* A bundle's title from its root index.md frontmatter or first heading.
* @param root - the bundle root.
* @returns the title, if stated.
*/
function projectTitle(root) {
	const index = read(join(root, "index.md"));
	if (index === void 0) return void 0;
	const parsed = parsePage(index);
	return text(parsed.meta, "title") ?? /^#\s+(.+)$/m.exec(parsed.body)?.[1]?.trim();
}
/**
* Whether a path lies inside a folder (or is it).
* @param path - absolute path.
* @param dir - absolute folder.
* @returns true when inside.
*/
function inside(path, dir) {
	return path === dir || path.startsWith(`${dir}${sep}`);
}
/**
* The bundle-relative path of a file.
* @param root - the bundle root.
* @param file - an absolute path inside it.
* @returns `/a/b.md`.
*/
function bundlePath(root, file) {
	return `/${relative(root, file).split(sep).join("/")}`;
}
/**
* Load one page.
* @param project - its project.
* @param file - its absolute path.
* @param now - the time, for freshness.
* @returns the page.
*/
function loadPage(project, file, now) {
	const source = read(file);
	if (source === void 0) return void 0;
	const parsed = parsePage(source);
	const type = text(parsed.meta, "type") ?? "";
	if (!parsed.hasFrontmatter || type.trim() === "") return void 0;
	const path = bundlePath(project.root, file);
	const status = text(parsed.meta, "status") ?? "stable";
	const lifecycle = text(parsed.meta, "lifecycle");
	const tags = list(parsed.meta, "tags");
	const stage = pageStage({
		status,
		lifecycle,
		tags,
		path
	});
	const staleAfter = text(parsed.meta, "stale_after");
	const superseded = text(parsed.meta, "superseded_by");
	const supersededBy = superseded === void 0 ? void 0 : resolveTarget(superseded, file, project.root);
	const links = /* @__PURE__ */ new Set();
	const prose = parsed.body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
	for (const match of prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
		const target = resolveTarget(match[1] ?? "", file, project.root);
		if (target !== void 0 && inside(target, project.root) && target.endsWith(".md")) links.add(bundlePath(project.root, target));
	}
	return {
		project: project.name,
		path,
		file,
		title: text(parsed.meta, "title") ?? /^#\s+(.+)$/m.exec(parsed.body)?.[1]?.trim() ?? path,
		description: text(parsed.meta, "description") ?? "",
		type,
		tags,
		status,
		...stage === void 0 ? {} : { stage },
		...supersededBy === void 0 || !inside(supersededBy, project.root) ? {} : { supersededBy },
		review: reviewState(source),
		freshness: freshness(staleAfter, now),
		...staleAfter === void 0 ? {} : { staleAfter },
		body: parsed.body,
		source,
		links: [...links]
	};
}
/** One immutable view of the hub. */
var Snapshot = class {
	hub;
	stamp;
	signature;
	pages;
	index;
	backlinks = /* @__PURE__ */ new Map();
	lints = /* @__PURE__ */ new Map();
	/**
	* Load the hub.
	* @param hub - the hub root.
	* @param stamp - the sync stamp, if any.
	* @param signature - what this snapshot was built from.
	* @param now - the time, for freshness.
	*/
	constructor(hub, stamp, signature, now = Date.now()) {
		this.hub = hub;
		this.stamp = stamp;
		this.signature = signature;
		this.projects = findProjects(hub);
		this.pages = [];
		for (const project of this.projects) for (const file of conceptFiles(project.root)) {
			if (this.projects.some((other) => other !== project && other.root.length > project.root.length && inside(file, other.root))) continue;
			if (file === join(project.root, "SCHEMA.md")) continue;
			const page = loadPage(project, file, now);
			if (page !== void 0) this.pages.push(page);
		}
		for (const page of this.pages) for (const link of page.links) {
			const key = `${page.project}\u0000${link}`;
			const set = this.backlinks.get(key) ?? /* @__PURE__ */ new Set();
			set.add(page.path);
			this.backlinks.set(key, set);
		}
		this.index = new Bm25(this.pages);
		this.loadedAt = new Date(now).toISOString();
	}
	projects;
	loadedAt;
	/**
	* Find a project by name or bundle folder, case-insensitively.
	* @param name - the name.
	* @returns the project.
	*/
	project(name) {
		const key = name.trim().toLowerCase().replace(/\/+$/, "");
		return this.projects.find((project) => project.name.toLowerCase() === key || project.bundle.toLowerCase() === key) ?? (this.projects.length === 1 && key === "" ? this.projects[0] : void 0);
	}
	/**
	* Search the pages. A deprecated page that matches brings up the page that replaced it.
	* @param query - the query.
	* @param options - filters.
	* @returns the best hits, best first.
	*/
	search(query, options = {}) {
		const { scores, replaced } = followReplacements(this.pages, this.index.scores(query));
		const project = options.project === void 0 || options.project === "" ? void 0 : this.project(options.project);
		const type = options.type?.trim().toLowerCase();
		const hits = [];
		this.pages.forEach((page, index) => {
			const score = scores[index] ?? 0;
			if (score <= 0) return;
			if (project !== void 0 && page.project !== project.name) return;
			if (type !== void 0 && type !== "" && page.type.toLowerCase() !== type) return;
			const retired = page.stage === "deprecated" || page.stage === "archived";
			if (retired && options.includeDeprecated !== true) return;
			if (options.reviewedOnly === true && page.review.state !== "reviewed") return;
			hits.push({
				page,
				score: score * trustWeight(page.review.state === "reviewed", retired),
				snippet: snippet(page.body, query),
				replaces: (replaced.get(page) ?? []).map((old) => old.path)
			});
		});
		return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(options.limit ?? 10, 50)));
	}
	/**
	* Find a page.
	* @param project - the project.
	* @param path - its bundle-relative path (leading slash optional).
	* @returns the page, if it is a concept page.
	*/
	page(project, path) {
		const key = `/${path.replace(/\\/g, "/").replace(/^\/+/, "")}`;
		return this.pages.find((page) => page.project === project.name && (page.path === key || page.path === `${key}.md`));
	}
	/**
	* Read any Markdown file of a bundle (index.md, log.md and SCHEMA.md included).
	* @param project - the project.
	* @param path - bundle-relative.
	* @returns the file's text, or undefined when it is not a Markdown file inside the bundle.
	*/
	raw(project, path) {
		const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
		const file = resolve(project.root, clean.endsWith(".md") ? clean : `${clean}.md`);
		if (!inside(file, project.root) || !file.endsWith(".md")) return void 0;
		if (relative(project.root, file).split(sep).some((part) => part.startsWith("."))) return void 0;
		try {
			if (!statSync(file).isFile()) return void 0;
		} catch {
			return;
		}
		const content = read(file);
		return content === void 0 ? void 0 : {
			path: bundlePath(project.root, file),
			text: content
		};
	}
	/**
	* The pages that link to a page.
	* @param page - the page.
	* @returns bundle-relative paths.
	*/
	backlinksOf(page) {
		return [...this.backlinks.get(`${page.project}\u0000${page.path}`) ?? []].sort();
	}
	/**
	* A page's sources.
	* @param page - the page.
	* @returns its `sources` entries, local ones resolved to bundle paths.
	*/
	sources(page) {
		const project = this.project(page.project);
		return sourceEntries(page.source).map((entry) => {
			if (/^[a-z][a-z0-9+.-]*:/i.test(entry.resource)) return {
				...entry,
				kind: "url",
				url: entry.resource
			};
			const target = project === void 0 ? void 0 : resolveTarget(entry.resource, page.file, project.root);
			const local = target !== void 0 && project !== void 0 && inside(target, project.root) ? bundlePath(project.root, target) : entry.resource;
			const url = project === void 0 ? void 0 : this.webUrl(project, local);
			return {
				...entry,
				resource: local,
				kind: "file",
				...url === void 0 ? {} : { url }
			};
		});
	}
	/**
	* The web address of a bundle file, when the hub's repository is known.
	* @param project - the project.
	* @param path - bundle-relative.
	* @returns the URL, or undefined.
	*/
	webUrl(project, path) {
		const base = process.env.WIKI_WEB_BASE?.replace(/\/+$/, "") ?? (this.stamp?.repo === void 0 ? void 0 : `${this.stamp.repo.replace(/\.git$/, "").replace(/\/+$/, "")}/blob/${this.stamp.commit ?? this.stamp.ref ?? "HEAD"}`);
		if (base === void 0) return void 0;
		return `${base}/${[project.bundle, path.replace(/^\/+/, "")].filter((part) => part !== "").join("/").split("/").map(encodeURIComponent).join("/")}`;
	}
	/**
	* Lint a project's bundle (cached for this snapshot).
	* @param project - the project.
	* @returns the report.
	*/
	lint(project) {
		const cached = this.lints.get(project.name);
		if (cached !== void 0) return cached;
		const report = lint(project.root);
		this.lints.set(project.name, report);
		return report;
	}
};
/** Keeps the current snapshot and rebuilds it when the hub changes. */
var WikiStore = class {
	hub;
	refreshMs;
	log;
	cache;
	current;
	checkedAt = 0;
	loading;
	/**
	* @param hub - the folder to serve: a hub (or one bundle), or a synced
	*   folder whose `.wiki-sync.json` names an `archive` of the hub.
	* @param refreshMs - how often to look for a change.
	* @param log - diagnostics sink.
	* @param cache - where archives are unpacked.
	*/
	constructor(hub, refreshMs = 6e4, log = () => {}, cache = join(tmpdir(), "wiki-mcp")) {
		this.hub = hub;
		this.refreshMs = refreshMs;
		this.log = log;
		this.cache = cache;
	}
	/**
	* The change signal: the stamp's content, or the time bucket without one.
	* @returns the signature and the parsed stamp.
	*/
	async signature() {
		let raw;
		try {
			raw = await readFile(join(this.hub, STAMP_FILE), "utf8");
		} catch {
			raw = void 0;
		}
		if (raw !== void 0) try {
			return {
				signature: `stamp:${raw}`,
				stamp: JSON.parse(raw)
			};
		} catch {
			return { signature: `stamp:${raw}` };
		}
		return { signature: `time:${Math.floor(Date.now() / Math.max(this.refreshMs, 1e3))}` };
	}
	/**
	* The current snapshot, loading the first one if needed. Later changes are
	* picked up in the background, so a request never waits for a rebuild.
	* @returns the snapshot.
	*/
	async get() {
		if (this.current === void 0) {
			this.reload();
			await this.loading;
			if (this.current === void 0) throw new Error(`could not load the wiki at ${this.hub}`);
			return this.current;
		}
		if (Date.now() - this.checkedAt >= this.refreshMs && this.loading === void 0) {
			this.checkedAt = Date.now();
			const current = this.current;
			this.loading = (async () => {
				const { signature } = await this.signature();
				this.loading = void 0;
				if (signature !== current.signature) this.reload();
			})().catch(() => {
				this.loading = void 0;
			});
		}
		return this.current;
	}
	/**
	* Where to serve a stamp from: the unpacked archive it names, or the hub folder itself.
	* @param stamp - the stamp.
	* @returns the folder to load.
	*/
	async prepare(stamp) {
		if (stamp?.archive === void 0) return this.hub;
		const file = resolve(this.hub, stamp.archive);
		if (!inside(file, this.hub)) throw new Error(`archive ${stamp.archive} is outside ${this.hub}`);
		const dir = snapshotDir(this.cache, stamp.commit ?? stamp.archive);
		if (existsSync(join(dir, ".complete"))) return dir;
		rmSync(dir, {
			recursive: true,
			force: true
		});
		const files = extractTarGz(await readFile(file), dir);
		writeFileSync(join(dir, ".complete"), "");
		this.log(`unpacked ${stamp.archive}: ${files} file(s)`);
		return dir;
	}
	/** Rebuild the snapshot (one at a time). */
	reload() {
		if (this.loading !== void 0) return;
		this.loading = (async () => {
			const started = Date.now();
			try {
				const { signature, stamp } = await this.signature();
				const root = await this.prepare(stamp);
				const next = new Snapshot(root, stamp, signature);
				const previous = this.current;
				this.current = next;
				this.checkedAt = Date.now();
				if (previous !== void 0 && previous.hub !== root && previous.hub !== this.hub && inside(previous.hub, this.cache)) rmSync(previous.hub, {
					recursive: true,
					force: true
				});
				this.log(`loaded ${next.projects.length} project(s), ${next.pages.length} page(s)${stamp?.commit === void 0 ? "" : ` at ${stamp.commit.slice(0, 12)}`} in ${Date.now() - started} ms`);
			} catch (error) {
				this.log(`reload failed: ${error instanceof Error ? error.message : String(error)}`);
			} finally {
				this.loading = void 0;
			}
		})();
	}
};
//#endregion
//#region src/mcp/server.ts
/**
* `wiki-mcp.js`: a read-only MCP server for the team wiki.
*
*     node wiki-mcp.js [--wiki DIR] [--stdio] [--port N]
*
* It serves the hub folder `--wiki` (env `WIKI_DIR`, default the current
* folder): the AGENTS.md project registry and one OKF bundle per project.
* Five tools: list_projects, search, read_page, get_sources, lint (tools.ts).
*
* Transports:
* - Streamable HTTP (default): `POST /mcp`, stateless, JSON responses. Port
*   from `--port` or `PORT` (Cloud Run sets it), default 8080. `GET /healthz`.
*   On Cloud Run, access is enforced by Cloud Run IAM (`roles/run.invoker`)
*   before a request reaches this process. `MCP_BEARER_TOKEN`, when set, also
*   requires `Authorization: Bearer <token>` (for hosts without IAM).
*   Browser `Origin`s are refused unless listed in `MCP_ALLOWED_ORIGINS`.
* - stdio (`--stdio`): newline-delimited JSON-RPC, for a local clone of the hub.
*
* Node built-ins only, like the rest of the plugin.
*
* @module
*/
const SERVER_NAME = "team-wiki";
const PROTOCOL_VERSIONS = [
	"2025-11-25",
	"2025-06-18",
	"2025-03-26",
	"2024-11-05"
];
const MAX_BODY = 1048576;
const INSTRUCTIONS = [
	"The team wiki: one OKF knowledge bundle per project. Start with list_projects (or search across all projects), read the best hits with read_page, and cite each page you use by its project and path (or URL).",
	"Every page carries its trust. Say so in your answer when a page is unreviewed, a draft, flagged needs-review, overdue for review, or deprecated; prefer reviewed pages when they disagree.",
	"This server is read-only. To change the wiki, propose a pull request to the hub repository."
].join(" ");
/**
* Log a line to stderr (stdout carries the stdio protocol; Cloud Run collects both).
* @param line - the line.
*/
function log(line) {
	process.stderr.write(`[wiki-mcp] ${line}\n`);
}
/**
* Handle one JSON-RPC message.
* @param store - the wiki.
* @param message - the request or notification.
* @returns the response, or undefined for a notification.
*/
async function handle(store, message) {
	const id = message.id;
	const isRequest = id !== void 0 && id !== null;
	const fail = (code, text) => isRequest ? {
		jsonrpc: "2.0",
		id,
		error: {
			code,
			message: text
		}
	} : void 0;
	if (typeof message !== "object" || message === null || typeof message.method !== "string") return isRequest ? {
		jsonrpc: "2.0",
		id,
		error: {
			code: -32600,
			message: "invalid request"
		}
	} : void 0;
	if (!isRequest) return void 0;
	const ok = (result) => ({
		jsonrpc: "2.0",
		id,
		result
	});
	switch (message.method) {
		case "initialize": {
			const asked = typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : "";
			return ok({
				protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: {
					name: SERVER_NAME,
					title: "Team wiki",
					version: TOOLCHAIN_VERSION
				},
				instructions: INSTRUCTIONS
			});
		}
		case "ping": return ok({});
		case "tools/list": return ok({ tools: TOOLS });
		case "tools/call": {
			const name = message.params?.name;
			if (typeof name !== "string") return fail(-32602, "tools/call needs a 'name'");
			if (!TOOLS.some((tool) => tool.name === name)) return fail(-32602, `unknown tool '${name}'`);
			const args = message.params?.arguments;
			return ok(callTool(await store.get(), name, typeof args === "object" && args !== null ? args : {}));
		}
		case "resources/list": return ok({ resources: [] });
		case "prompts/list": return ok({ prompts: [] });
		default: return fail(-32601, `method not found: ${message.method}`);
	}
}
/**
* Handle a parsed body: one message or a batch.
* @param store - the wiki.
* @param body - the parsed JSON.
* @returns the reply body, or undefined when nothing needs one.
*/
async function handleBody(store, body) {
	const run = async (message) => {
		try {
			return await handle(store, message);
		} catch (error) {
			log(`error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
			const id = message?.id;
			return id === void 0 || id === null ? void 0 : {
				jsonrpc: "2.0",
				id,
				error: {
					code: -32603,
					message: "internal error"
				}
			};
		}
	};
	if (Array.isArray(body)) {
		const replies = (await Promise.all(body.map(run))).filter((reply) => reply !== void 0);
		return replies.length === 0 ? void 0 : replies;
	}
	return run(body);
}
/**
* Compare two secrets in constant time.
* @param a - one.
* @param b - the other.
* @returns true when equal.
*/
function same(a, b) {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}
/**
* Write a JSON reply.
* @param res - the response.
* @param status - HTTP status.
* @param body - the body.
*/
function send(res, status, body) {
	const text = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json",
		"cache-control": "no-store"
	});
	res.end(text);
}
/**
* Read a request body, up to a cap.
* @param req - the request.
* @returns the text, or undefined when too large.
*/
async function readBody(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		const buffer = chunk;
		size += buffer.length;
		if (size > MAX_BODY) return void 0;
		chunks.push(buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}
/**
* Serve Streamable HTTP.
* @param store - the wiki.
* @param port - the port.
* @returns the server.
*/
function serveHttp(store, port) {
	const token = process.env.MCP_BEARER_TOKEN?.trim() ?? "";
	const origins = new Set((process.env.MCP_ALLOWED_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean));
	const path = process.env.MCP_PATH ?? "/mcp";
	const server = createServer((req, res) => {
		(async () => {
			const url = new URL(req.url ?? "/", "http://localhost");
			if (url.pathname === "/healthz" || url.pathname === "/") {
				if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
				try {
					const wiki = await store.get();
					return send(res, 200, {
						ok: true,
						projects: wiki.projects.length,
						pages: wiki.pages.length,
						loaded_at: wiki.loadedAt,
						...wiki.stamp?.commit === void 0 ? {} : { commit: wiki.stamp.commit }
					});
				} catch (error) {
					return send(res, 503, {
						ok: false,
						error: error instanceof Error ? error.message : String(error)
					});
				}
			}
			if (url.pathname !== path) return send(res, 404, { error: "not found" });
			const origin = req.headers.origin;
			if (origin !== void 0 && !origins.has(origin) && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return send(res, 403, {
				jsonrpc: "2.0",
				id: null,
				error: {
					code: -32e3,
					message: "origin not allowed"
				}
			});
			if (token !== "") {
				if (!same(/^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1]?.trim() ?? "", token)) {
					res.setHeader("www-authenticate", "Bearer");
					return send(res, 401, {
						jsonrpc: "2.0",
						id: null,
						error: {
							code: -32001,
							message: "unauthorized"
						}
					});
				}
			}
			if (req.method !== "POST") {
				res.setHeader("allow", "POST");
				return send(res, 405, {
					jsonrpc: "2.0",
					id: null,
					error: {
						code: -32e3,
						message: "method not allowed"
					}
				});
			}
			const raw = await readBody(req);
			if (raw === void 0) return send(res, 413, {
				jsonrpc: "2.0",
				id: null,
				error: {
					code: -32600,
					message: "body too large"
				}
			});
			let body;
			try {
				body = JSON.parse(raw);
			} catch {
				return send(res, 400, {
					jsonrpc: "2.0",
					id: null,
					error: {
						code: -32700,
						message: "parse error"
					}
				});
			}
			const reply = await handleBody(store, body);
			if (reply === void 0) {
				res.writeHead(202);
				return res.end();
			}
			return send(res, 200, reply);
		})().catch((error) => {
			log(`http error: ${error instanceof Error ? error.message : String(error)}`);
			if (!res.headersSent) send(res, 500, { error: "internal error" });
		});
	});
	server.listen(port, () => log(`serving ${store.hub} on :${port}${path}`));
	return server;
}
/**
* Serve stdio: one JSON-RPC message per line.
* @param store - the wiki.
*/
function serveStdio(store) {
	createInterface({
		input: process.stdin,
		crlfDelay: Infinity
	}).on("line", (line) => {
		if (line.trim() === "") return;
		(async () => {
			let body;
			try {
				body = JSON.parse(line);
			} catch {
				process.stdout.write(`${JSON.stringify({
					jsonrpc: "2.0",
					id: null,
					error: {
						code: -32700,
						message: "parse error"
					}
				})}\n`);
				return;
			}
			const reply = await handleBody(store, body);
			if (reply !== void 0) process.stdout.write(`${JSON.stringify(reply)}\n`);
		})();
	});
	log(`serving ${store.hub} on stdio`);
}
/**
* Read the command line and start.
* @param argv - the arguments after the script.
*/
function main(argv) {
	const flag = (name) => {
		const index = argv.indexOf(`--${name}`);
		if (index >= 0) return argv[index + 1];
		return argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
	};
	if (argv.includes("--version")) {
		console.log(`wiki-mcp ${TOOLCHAIN_VERSION}`);
		return;
	}
	const hub = resolve(flag("wiki") ?? process.env.WIKI_DIR ?? process.cwd());
	const refresh = Number(process.env.WIKI_REFRESH_SECONDS ?? "60");
	const cache = process.env.WIKI_CACHE_DIR;
	const store = new WikiStore(hub, (Number.isFinite(refresh) && refresh > 0 ? refresh : 60) * 1e3, log, ...cache === void 0 || cache === "" ? [] : [resolve(cache)]);
	store.get().catch((error) => log(error instanceof Error ? error.message : String(error)));
	if (argv.includes("--stdio")) serveStdio(store);
	else serveHttp(store, Number(flag("port") ?? process.env.PORT ?? "8080"));
}
main(process.argv.slice(2));
//#endregion
export { handle, serveHttp, serveStdio };
