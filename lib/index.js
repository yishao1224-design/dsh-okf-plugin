import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chmod, copyFile, cp, mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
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
function text$1(meta, key) {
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
/**
* Now as an RFC 3339 date-time in UTC, to the second (`2026-12-09T05:21:46Z`):
* the form OKF asks for in `generated.at` and `verified[].at`.
* @param date - the instant; default now.
* @returns the text.
*/
function instantText(date = /* @__PURE__ */ new Date()) {
	return date.toISOString().replace(/\.\d+Z$/, "Z");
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
* A day as `YYYY-MM-DD` in local time.
* @param now - the day; default today.
* @returns the date.
*/
function today(now = /* @__PURE__ */ new Date()) {
	const pad = (value) => String(value).padStart(2, "0");
	return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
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
* Stamp an agent edit: the page becomes an unreviewed draft written by `actor`.
* Keeps `verified` (it is history) and every other key, except the retired
* ones ({@link RETIRED_KEYS}).
* `generated.at` is a date-time, because consumers compare it with `verified[].at`.
* @param source - the file after the edit.
* @param agent - the `generated.by` actor, e.g. `dsh/deepseek-v4`.
* @param at - the instant of the edit, for `generated.at`; default now.
* @returns the stamped file.
* @throws {Error} when the file has no frontmatter.
*/
function stampAgentEdit(source, agent, at = instantText()) {
	const page = splitPage(source);
	if (page === void 0) throw new Error("The page has no YAML frontmatter.");
	const values = {
		status: ["status: draft"],
		generated: [
			"generated:",
			`  by: ${JSON.stringify(agent)}`,
			`  at: ${JSON.stringify(at)}`
		]
	};
	return joinPage({
		...page,
		block: setKeys(dropKeys(page.block, RETIRED_KEYS), values)
	});
}
/**
* Mark a page reviewed by a person: append `{ by: human:<id>, at: <date> }` to
* `verified` (earlier entries stay, they are history), set `status: stable`,
* and `stale_after`, and clear the `needs-review` tag and the retired keys
* ({@link RETIRED_KEYS}).
* @param source - the page.
* @param reviewer - the person's id, without `human:`.
* @param staleAfter - when the page is due for another look.
* @param at - the instant of the review, for `verified[].at`; default now.
* @returns the marked page.
* @throws {Error} when the page has no frontmatter.
*/
function markReviewed(source, reviewer, staleAfter, at = instantText()) {
	const page = splitPage(source);
	if (page === void 0) throw new Error("The page has no YAML frontmatter.");
	const entry = {
		by: `human:${reviewer}`,
		at
	};
	const before = keyLines(page.block, "verified");
	const earlier = before === void 0 ? [] : verifiedEntries(before).filter((item) => item.by !== void 0 || item.at !== void 0);
	const quote = (value) => /^".*"$/.test(value) ? value : JSON.stringify(value);
	const verified = ["verified:", ...[...earlier, entry].flatMap((item) => [`  - by: ${quote(item.by ?? "?")}`, ...item.at === void 0 ? [] : [`    at: ${quote(item.at)}`]])];
	const tags = tagsIn(page.block);
	const kept = tags.filter((tag) => tag !== REVIEW_TAG$1);
	return joinPage({
		...page,
		block: setKeys(dropKeys(page.block, RETIRED_KEYS), {
			status: ["status: stable"],
			...kept.length === tags.length ? {} : { tags: [`tags: [${kept.join(", ")}]`] },
			stale_after: [`stale_after: ${JSON.stringify(staleAfter)}`],
			verified
		})
	});
}
//#endregion
//#region src/host/bundle.ts
/**
* Find and read OKF bundles.
*
* OKF v0.3 defines a bundle as a directory of markdown files with YAML
* frontmatter; the root `index.md` may declare `okf_version`, and the OKF
* toolchain (`okf.js`) marks the root with a `SCHEMA.md`. Either marker makes a
* folder a bundle root here. Reading is permissive, as the spec asks of
* consumers: unknown keys, unknown types and broken links never fail a read.
*/
/** Files OKF reserves; they need no `type`. */
const RESERVED$2 = /* @__PURE__ */ new Set(["index.md", "log.md"]);
/** Folders never walked. */
const SKIP$2 = /* @__PURE__ */ new Set([
	".git",
	"node_modules",
	".obsidian",
	".github",
	".claude",
	".vscode"
]);
/** At a bundle's top level: the toolchain's folders, never pages (see okf/toolchain.ts). */
const ROOT_TOOL_DIRS$1 = /* @__PURE__ */ new Set([
	"scripts",
	"skills",
	"dist",
	"__pycache__"
]);
/** At a bundle's top level: project files beside the pages (see okf/toolchain.ts). */
const ROOT_PROJECT_FILES$1 = /* @__PURE__ */ new Set([
	"AGENTS.md",
	"CLAUDE.md",
	"README.md",
	"CONTRIBUTING.md",
	"CHANGELOG.md",
	"LICENSE.md"
]);
/** The largest page served whole. */
const PAGE_BYTES_CAP = 2097152;
/**
* Whether an `index.md` text declares `okf_version` in its frontmatter.
* @param source - the file text.
* @returns true when it does.
*/
function declaresOkf(source) {
	return text$1(parsePage(source).meta, "okf_version") !== void 0;
}
/**
* Pick the bundle roots out of a repository file listing.
* @param files - repository-relative paths, forward slashes.
* @param readIndex - reads an `index.md` by path, to check for `okf_version`.
* @returns repository-relative roots (`''` for the repository root), shallowest first.
*/
async function findBundleRoots(files, readIndex) {
	const roots = /* @__PURE__ */ new Set();
	for (const file of files) {
		const parts = file.split("/");
		const name = parts.pop() ?? "";
		if (parts.some((part) => SKIP$2.has(part))) continue;
		const dir = parts.join("/");
		if (name === "SCHEMA.md") roots.add(dir);
		else if (name === "index.md") try {
			if (declaresOkf(await readIndex(file))) roots.add(dir);
		} catch {}
	}
	const sorted = [...roots].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
	return sorted.filter((root) => !sorted.some((outer) => outer !== root && (outer === "" || root.startsWith(`${outer}/`))));
}
/**
* Find the bundle roots under a local folder.
* @param dir - the folder.
* @param depth - how deep to look.
* @returns absolute roots, shallowest first.
*/
async function findLocalBundleRoots(dir, depth = 3) {
	const files = [];
	const walk = async (current, level) => {
		let entries;
		try {
			entries = await readdir(current, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) if (entry.isDirectory() && level < depth && !SKIP$2.has(entry.name)) await walk(join(current, entry.name), level + 1);
		else if (entry.isFile() && (entry.name === "SCHEMA.md" || entry.name === "index.md")) files.push(relative(dir, join(current, entry.name)).split(sep).join("/"));
	};
	await walk(dir, 0);
	return (await findBundleRoots(files, (path) => readFile(join(dir, path), "utf8"))).map((root) => root === "" ? resolve(dir) : resolve(dir, root));
}
/**
* Collect every markdown file under a bundle root.
* @param root - the bundle root.
* @returns bundle-relative paths with forward slashes, sorted, and whether the cap cut the list.
*/
async function markdownFiles$1(root) {
	const files = [];
	let truncated = false;
	const walk = async (current) => {
		const top = current === root;
		const entries = await readdir(current, { withFileTypes: true });
		for (const entry of entries) {
			if (files.length >= 5e3) {
				truncated = true;
				return;
			}
			if (entry.isDirectory()) {
				if (!SKIP$2.has(entry.name) && !entry.name.startsWith(".") && !(top && ROOT_TOOL_DIRS$1.has(entry.name))) await walk(join(current, entry.name));
			} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !(top && ROOT_PROJECT_FILES$1.has(entry.name))) files.push(relative(root, join(current, entry.name)).split(sep).join("/"));
		}
	};
	await walk(root);
	return {
		files: files.sort((a, b) => a.localeCompare(b)),
		truncated
	};
}
/**
* The first `# Heading` of a body, used as the title when frontmatter has none.
* @param body - markdown.
* @returns the heading text, or undefined.
*/
function firstHeading$1(body) {
	return /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
}
/**
* Read a whole bundle's catalog.
* @param entry - the library entry.
* @returns the summary the preview draws.
*/
async function summarize(entry) {
	const { files, truncated } = await markdownFiles$1(entry.root);
	const pages = [];
	const types = {};
	const states = {};
	const untyped = [];
	let okfVersion;
	for (const path of files) {
		const name = path.split("/").pop() ?? path;
		const reserved = RESERVED$2.has(name);
		let source = "";
		try {
			source = await readFile(join(entry.root, path), "utf8");
		} catch {}
		const { meta, body } = parsePage(source);
		if (path === "index.md") okfVersion = text$1(meta, "okf_version");
		const type = text$1(meta, "type");
		const tags = list(meta, "tags");
		const status = text$1(meta, "status");
		const stage = pageStage({
			status,
			lifecycle: text$1(meta, "lifecycle"),
			tags,
			path
		});
		const state = stage ?? status;
		if (!reserved) {
			if (type === void 0) untyped.push(path);
			else types[type] = (types[type] ?? 0) + 1;
			if (state !== void 0) states[state] = (states[state] ?? 0) + 1;
		}
		const description = text$1(meta, "description");
		const { generatedAt } = reviewState(source);
		pages.push({
			path,
			title: text$1(meta, "title") ?? firstHeading$1(body) ?? name.replace(/\.md$/i, ""),
			...type === void 0 ? {} : { type },
			...description === void 0 ? {} : { description },
			...status === void 0 ? {} : { status },
			...stage === void 0 ? {} : { stage },
			...generatedAt === void 0 ? {} : { generatedAt },
			tags,
			reserved
		});
	}
	return {
		entry,
		...okfVersion === void 0 ? {} : { okfVersion },
		pages,
		types,
		states,
		untyped,
		truncated
	};
}
/**
* Resolve a bundle-relative page path, refusing anything that leaves the bundle.
* @param root - the bundle root.
* @param path - the requested path (`concepts/foo.md` or `/concepts/foo.md`).
* @returns the absolute file path.
* @throws {Error} when the path is not a markdown file inside the bundle.
*/
function resolvePage(root, path) {
	const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
	if (clean === "" || !clean.toLowerCase().endsWith(".md") || clean.split("/").some((part) => part === ".." || part === ".git")) throw new Error("Not a markdown page inside the bundle.");
	const base = resolve(root);
	const full = resolve(base, clean);
	if (full !== base && !full.startsWith(base + sep)) throw new Error("Not a markdown page inside the bundle.");
	return full;
}
/**
* Resolve a bundle-relative file of any kind (a source kept as-is), refusing
* anything that leaves the bundle or reaches into `.git`.
* @param root - the bundle root.
* @param path - the requested path (`sources/budget.xlsx` or `/sources/budget.xlsx`).
* @returns the absolute file path.
* @throws {Error} when the path leaves the bundle.
*/
function resolveFile(root, path) {
	const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
	if (clean === "" || clean.split("/").some((part) => part === ".." || part.toLowerCase() === ".git")) throw new Error("Not a file inside the bundle.");
	const base = resolve(root);
	const full = resolve(base, clean);
	if (!full.startsWith(base + sep)) throw new Error("Not a file inside the bundle.");
	return full;
}
/**
* Read one page.
* @param entry - the library entry.
* @param path - bundle-relative path.
* @returns the page's frontmatter and body.
*/
async function readPage(entry, path) {
	const full = resolvePage(entry.root, path);
	if ((await stat(full)).size > 2097152) throw new Error(`The page is larger than ${String(PAGE_BYTES_CAP / 1024 / 1024)} MB.`);
	const source = await readFile(full, "utf8");
	const { meta, body } = parsePage(source);
	const sources = sourceEntries(source);
	return {
		path: path.replace(/\\/g, "/").replace(/^\/+/, ""),
		meta,
		body,
		...sources.length === 0 ? {} : { sources }
	};
}
/**
* Whether a folder is a bundle root.
* @param dir - the folder.
* @returns true when it holds a SCHEMA.md or an index.md declaring okf_version.
*/
async function isBundleRoot(dir) {
	try {
		if ((await stat(join(dir, "SCHEMA.md"))).isFile()) return true;
	} catch {}
	try {
		return declaresOkf(await readFile(join(dir, "index.md"), "utf8"));
	} catch {
		return false;
	}
}
//#endregion
//#region src/host/git.ts
/**
* Run `git` to bring a remote OKF bundle into a local folder.
*
* Authentication is git's own: whatever credential helper the user already
* set up (Git Credential Manager on Windows covers GitHub and Azure DevOps),
* or SSH keys. A token can also come from an environment variable; it is
* handed to git as an `http.extraHeader` through `GIT_CONFIG_*` variables, so
* it never appears in the process arguments, the remote URL, `.git/config`,
* or the library file.
*
* Git never prompts: `GIT_TERMINAL_PROMPT=0` and a null askpass turn a missing
* credential into an error the browser can show, instead of a hung process.
*/
/** A git failure with the part of stderr worth showing. */
var GitError = class extends Error {
	/** A short code the browser maps to a hint. */
	code;
	/**
	* @param code - the failure class.
	* @param message - what git said, credential-free.
	*/
	constructor(code, message) {
		super(message);
		this.name = "GitError";
		this.code = code;
	}
};
/**
* Recognize a remote. Accepts HTTPS and SSH forms of GitHub and Azure DevOps
* (`dev.azure.com/{org}/{project}/_git/{repo}`, `{org}.visualstudio.com/...`,
* `git@ssh.dev.azure.com:v3/{org}/{project}/{repo}`), and any other git URL.
* @param url - the remote as the user typed it.
* @returns what was recognized.
* @throws {Error} when the text is not a git remote, or carries a credential.
*/
function parseRemote(url) {
	const text = url.trim();
	if (text === "" || /\s/.test(text)) throw new Error("The repository URL is empty or contains spaces.");
	if (text.startsWith("-")) throw new Error("The repository URL cannot start with \"-\".");
	const scp = /^([\w.-]+)@([\w.-]+):(.+)$/.exec(text);
	if (scp !== null && !text.includes("://")) {
		const host = (scp[2] ?? "").toLowerCase();
		const parts = (scp[3] ?? "").replace(/\.git$/, "").split("/").filter(Boolean);
		if (host === "ssh.dev.azure.com" || host.endsWith("vs-ssh.visualstudio.com")) {
			const tail = parts[0] === "v3" ? parts.slice(1) : parts;
			return azure(tail[0], tail[1], tail[2], false);
		}
		return {
			provider: host === "github.com" ? "github" : "git",
			repo: parts.at(-1) ?? "repo",
			...parts.length > 1 ? { owner: parts[0] ?? "" } : {},
			http: false
		};
	}
	let parsed;
	try {
		parsed = new URL(text);
	} catch {
		throw new Error("Not a repository URL. Use https://… or git@host:path.");
	}
	if (![
		"https:",
		"http:",
		"ssh:",
		"git:",
		"file:"
	].includes(parsed.protocol)) throw new Error(`Unsupported protocol ${parsed.protocol}`);
	if (parsed.password !== "") throw new Error("Remove the credential from the URL. Use a git credential helper or the token environment variable instead.");
	const http = parsed.protocol === "https:" || parsed.protocol === "http:";
	const host = parsed.hostname.toLowerCase();
	const parts = decodeURIComponent(parsed.pathname).replace(/\.git$/, "").split("/").filter(Boolean);
	if (host === "dev.azure.com") {
		const git = parts.indexOf("_git");
		return git > 0 ? azure(parts[0], parts[git - 1], parts[git + 1], http) : azure(parts[0], parts[1], parts[2], http);
	}
	if (host.endsWith(".visualstudio.com")) {
		const org = host.split(".")[0];
		const git = parts.indexOf("_git");
		if (host.startsWith("vs-ssh.")) return azure(parts[1], parts[2], parts[3], http);
		return azure(org, git > 0 ? parts[git - 1] : parts[0], git >= 0 ? parts[git + 1] : parts[1], http);
	}
	if (host === "ssh.dev.azure.com") {
		const tail = parts[0] === "v3" ? parts.slice(1) : parts;
		return azure(tail[0], tail[1], tail[2], http);
	}
	return {
		provider: host === "github.com" ? "github" : "git",
		repo: parts.at(-1) ?? "repo",
		...parts.length > 1 ? { owner: parts[0] ?? "" } : {},
		http
	};
}
/**
* Build an Azure DevOps remote record.
* @param org - organization.
* @param project - project.
* @param repo - repository; Azure DevOps names the default repo after the project.
* @param http - whether the remote is HTTP(S).
* @returns the record.
*/
function azure(org, project, repo, http) {
	if (org === void 0 || project === void 0) throw new Error("An Azure DevOps URL needs an organization, a project and a repository.");
	return {
		provider: "azure-devops",
		owner: org,
		project,
		repo: repo ?? project,
		http
	};
}
/**
* The environment git runs with: never prompt, and carry the token header
* (if any) through `GIT_CONFIG_*` so it stays out of argv and config files.
* @param options - token and provider.
* @returns the environment.
*/
function gitEnv(options) {
	const env = {
		...process.env,
		GIT_TERMINAL_PROMPT: "0",
		GIT_ASKPASS: "",
		SSH_ASKPASS: "",
		GCM_INTERACTIVE: "never",
		GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes"
	};
	if (options.token !== void 0 && options.token !== "") {
		const header = options.provider === "github" ? `Authorization: Bearer ${options.token}` : `Authorization: Basic ${Buffer.from(`:${options.token}`).toString("base64")}`;
		const index = Number(env.GIT_CONFIG_COUNT ?? "0") || 0;
		env.GIT_CONFIG_COUNT = String(index + 1);
		env[`GIT_CONFIG_KEY_${String(index)}`] = "http.extraHeader";
		env[`GIT_CONFIG_VALUE_${String(index)}`] = header;
	}
	return env;
}
/**
* Remove anything that looks like a credential from git output.
* @param text - stderr or stdout.
* @param token - the token in use, if any.
* @returns the text, safe to show.
*/
function redact(text, token) {
	let out = text.replace(/(https?:\/\/)[^@\s/]+@/g, "$1***@").replace(/(Authorization:\s*\w+\s+)\S+/gi, "$1***");
	if (token !== void 0 && token !== "") out = out.split(token).join("***");
	return out;
}
/**
* Sort a git failure into a class the browser can explain.
* @param stderr - what git printed.
* @returns the class.
*/
function classify(stderr) {
	if (/authentication failed|could not read username|terminal prompts disabled|permission denied \(publickey\)|403|401|access denied|not authorized/i.test(stderr)) return "auth";
	if (/remote branch .* not found|couldn't find remote ref|invalid refspec|did not match any/i.test(stderr)) return "ref";
	if (/repository .* not found|does not appear to be a git repository|not found|TF401019/i.test(stderr)) return "not-found";
	return "failed";
}
/**
* Run one git command.
* @param args - arguments after `git`.
* @param options - cwd, token, deadline.
* @returns stdout, trimmed.
* @throws {GitError} on a non-zero exit, a timeout, or no git on PATH.
*/
function runGit(args, options = {}) {
	return new Promise((resolve, reject) => {
		execFile(options.gitPath ?? "git", [...args], {
			cwd: options.cwd,
			env: gitEnv(options),
			timeout: options.timeoutMs ?? 3e5,
			maxBuffer: 16777216,
			windowsHide: true
		}, (error, stdout, stderr) => {
			if (error === null) {
				resolve(stdout.trim());
				return;
			}
			const err = error;
			if (err.code === "ENOENT") {
				reject(new GitError("missing-git", "git was not found on PATH. Install Git, or set gitPath on the plugin row."));
				return;
			}
			const said = redact(String(stderr || err.message), options.token).trim();
			if (err.killed === true) {
				reject(new GitError("timeout", `git ${args[0] ?? ""} took too long and was stopped.`));
				return;
			}
			reject(new GitError(classify(said), said.split(/\r?\n/).slice(-6).join("\n")));
		});
	});
}
/**
* Shallow, blobless clone with nothing checked out yet. File contents arrive
* only for what is later read or checked out, so finding the bundle in a large
* repository costs one tree listing.
* @param url - the remote.
* @param ref - branch or tag; undefined takes the remote's default branch.
* @param dir - target folder; must not exist yet.
* @param options - token and deadline.
* @returns the commit fetched.
*/
async function cloneNoCheckout(url, ref, dir, options = {}) {
	const args = [
		"clone",
		"--depth",
		"1",
		"--single-branch",
		"--no-tags",
		"--filter=blob:none",
		"--no-checkout"
	];
	if (ref !== void 0) args.push("--branch", ref);
	args.push("--", url, dir);
	await runGit(args, options);
	return runGit(["rev-parse", "HEAD"], {
		...options,
		cwd: dir
	});
}
/**
* The top folder of the git working tree holding `dir`.
* @param dir - any folder.
* @param options - git settings.
* @returns the absolute top level, or undefined when `dir` is not in a working tree.
*/
async function topLevel(dir, options = {}) {
	try {
		const out = await runGit(["rev-parse", "--show-toplevel"], {
			...options,
			cwd: dir
		});
		return out === "" ? void 0 : out;
	} catch {
		return;
	}
}
/**
* List every file path in the fetched commit.
* @param dir - the clone.
* @param options - token and deadline.
* @returns repository-relative paths with forward slashes.
*/
async function listFiles(dir, options = {}) {
	return (await runGit([
		"ls-tree",
		"-r",
		"--name-only",
		"-z",
		"HEAD"
	], {
		...options,
		cwd: dir
	})).split("\0").filter(Boolean);
}
/**
* Read one file of the fetched commit without checking it out.
* @param dir - the clone.
* @param path - repository-relative path.
* @param options - token and deadline.
* @returns the file text.
*/
function showFile(dir, path, options = {}) {
	return runGit(["show", `HEAD:${path}`], {
		...options,
		cwd: dir
	});
}
/**
* Check out only one folder of the fetched commit, or all of it.
* @param dir - the clone.
* @param path - repository subfolder, `''` for the whole repository.
* @param options - token and deadline.
*/
async function checkoutPath(dir, path, options = {}) {
	const local = {
		...options,
		cwd: dir
	};
	if (path !== "") await runGit([
		"sparse-checkout",
		"set",
		"--no-cone",
		`/${path}/`
	], local);
	await runGit(["checkout", "--quiet"], local);
}
/**
* Turn the library's shallow mirror into a normal clone, so the user can
* branch, rebase and push from it. Commits and trees arrive now; file contents
* stay on demand (the clone's blob filter is kept).
* @param dir - the clone.
* @param options - token and deadline.
*/
async function unshallow(dir, options = {}) {
	const local = {
		...options,
		cwd: dir
	};
	if (await runGit(["rev-parse", "--is-shallow-repository"], local) === "true") await runGit([
		"fetch",
		"--unshallow",
		"--no-tags",
		"origin"
	], local);
}
/**
* Describe work in a checkout that a reset or a delete would lose.
* @param dir - the clone.
* @param options - git settings.
* @returns e.g. "uncommitted changes and commits not pushed", or undefined when there is none.
*/
async function unsavedWork(dir, options = {}) {
	const local = {
		...options,
		cwd: dir
	};
	const found = [];
	if (await runGit(["status", "--porcelain"], local) !== "") found.push("uncommitted changes");
	if (await runGit([
		"log",
		"--branches",
		"--not",
		"--remotes",
		"--oneline"
	], local) !== "") found.push("commits not pushed");
	return found.length === 0 ? void 0 : found.join(" and ");
}
/**
* Bring an edited clone to the remote's latest commit without ever discarding
* work: a fast-forward only, refused while anything is uncommitted.
* @param dir - the clone.
* @param options - token and deadline.
* @returns the commit before and after.
* @throws {GitError} `failed` when there are uncommitted changes, or the branch has commits the remote does not.
*/
async function fastForward(dir, options = {}) {
	const local = {
		...options,
		cwd: dir
	};
	const before = await runGit(["rev-parse", "HEAD"], local);
	if (await runGit(["status", "--porcelain"], local) !== "") throw new GitError("failed", "This bundle has uncommitted changes. Commit or discard them in its workspace, then update.");
	await runGit([
		"fetch",
		"--no-tags",
		"origin"
	], local);
	try {
		await runGit([
			"merge",
			"--ff-only",
			"FETCH_HEAD"
		], local);
	} catch {
		throw new GitError("failed", "This bundle has commits the remote does not have. Push or rebase them in its workspace, then update.");
	}
	return {
		before,
		after: await runGit(["rev-parse", "HEAD"], local)
	};
}
/**
* Bring an existing shallow clone to the remote's latest commit of its branch.
* Local edits are refused rather than overwritten.
* @param dir - the clone.
* @param options - token and deadline.
* @param force - discard local edits.
* @returns the commit before and after.
* @throws {GitError} `failed` when the checkout has local changes and `force` is off.
*/
async function pull(dir, options = {}, force = false) {
	const local = {
		...options,
		cwd: dir
	};
	const before = await runGit(["rev-parse", "HEAD"], local);
	if (!force) {
		if (await runGit([
			"status",
			"--porcelain",
			"--untracked-files=no"
		], local) !== "") throw new GitError("failed", "The local copy has edits. Commit or discard them, or update with force to overwrite.");
	}
	await runGit([
		"fetch",
		"--depth",
		"1",
		"--no-tags",
		"origin"
	], local);
	await runGit([
		"reset",
		"--hard",
		"FETCH_HEAD"
	], local);
	return {
		before,
		after: await runGit(["rev-parse", "HEAD"], local)
	};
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
* Whether a web URL is an Azure DevOps repository (or a page under one).
* @param web - the URL.
* @returns true for dev.azure.com and *.visualstudio.com `_git` URLs.
*/
function isAzureWeb(web) {
	return /^https?:\/\/(?:[^/@]+@)?(?:dev\.azure\.com|[\w-]+\.visualstudio\.com)\/.*\/_git\/[^/?#]+/i.test(web);
}
/**
* The web page of one file of a repository.
* @param remote - the remote (any form {@link webUrl} takes).
* @param ref - the commit or branch.
* @param path - repository-relative; '<path>' is kept as a placeholder.
* @returns the URL.
*/
function fileUrl(remote, ref, path) {
	const web = webUrl(remote);
	const clean = path.replace(/^\/+/, "");
	const encoded = clean === "<path>" ? clean : clean.split("/").map(encodeURIComponent).join("/");
	if (isAzureWeb(web)) return `${web}?path=/${encoded}&version=${"commit" in ref ? `GC${ref.commit}` : `GB${encodeURIComponent(ref.branch)}`}`;
	return `${web}/blob/${"commit" in ref ? ref.commit : ref.branch}/${encoded}`;
}
/**
* The `resource` a page's `sources` entry gets for a file of the code
* repository, with `<path>` left for the agent to fill in.
* @param remote - the code remote.
* @param commit - the commit the wiki reflects.
* @returns a URL template, or a plain description for a non-HTTP remote.
*/
function sourceTemplate(remote, commit) {
	const web = webUrl(remote);
	return /^https?:\/\//.test(web) ? fileUrl(remote, { commit }, "<path>") : `${remote} at ${commit}, <path>`;
}
/**
* Repair an Azure DevOps file link written in GitHub's shape
* (`…/_git/<repo>/blob/<ref>/<path>`, which Azure DevOps answers with a
* 404) into the shape it serves. Any other URL comes back unchanged.
* @param url - a link, e.g. a page's `sources[].resource`.
* @returns the working link.
*/
function fixSourceLink(url) {
	const match = /^(https?:\/\/(?:[^/@]+@)?(?:dev\.azure\.com|[\w-]+\.visualstudio\.com)\/.*?\/_git\/[^/?#]+)\/blob\/([^/?#]+)\/([^?#]*)(#.*)?$/i.exec(url.trim());
	if (match === null) return url;
	const [, web = "", ref = "", path = "", hash = ""] = match;
	const version = /^[0-9a-f]{7,40}$/i.test(ref) ? `GC${ref}` : `GB${ref}`;
	const line = /^#L(\d+)(?:-L?(\d+))?$/i.exec(hash);
	const lines = line === null ? "" : `&line=${line[1] ?? ""}&lineEnd=${line[2] ?? line[1] ?? ""}&lineStartColumn=1&lineEndColumn=1&lineStyle=plain&_a=contents`;
	return `${web.replace(/\/\/[^/@]+@/, "//")}?path=/${path}&version=${version}${lines}`;
}
/**
* The commits a text's file links pin: `/blob/<sha>/` (GitHub shape) and
* `version=GC<sha>` (Azure DevOps).
* @param text - e.g. a page's frontmatter.
* @returns the commits, in order of appearance (repeats kept).
*/
function linkedCommits(text) {
	return [...text.matchAll(/\/blob\/([0-9a-f]{7,40})\/|[?&]version=GC([0-9a-f]{7,40})\b/gi)].map((match) => (match[1] ?? match[2] ?? "").toLowerCase());
}
/**
* {@link fixSourceLink} applied to every Azure DevOps `/blob/` link in a text.
* @param text - e.g. a whole page.
* @returns the text with working links, and how many were rewritten.
*/
function fixSourceLinks(text) {
	let count = 0;
	return {
		text: text.replace(/https?:\/\/(?:[^/@\s]+@)?(?:dev\.azure\.com|[\w-]+\.visualstudio\.com)\/[^\s)'"<>\]]*?\/_git\/[^/?#\s]+\/blob\/[^\s)'"<>\]]+/gi, (link) => {
			const fixed = fixSourceLink(link);
			if (fixed !== link) count += 1;
			return fixed;
		}),
		count
	};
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
/**
* A short name for a repository: the last part of its URL.
* @param url - the remote.
* @returns e.g. `payments-service`.
*/
function repoLabel(url) {
	const last = webUrl(url).split(/[/:]/).filter((part) => part !== "").at(-1) ?? url;
	try {
		return decodeURIComponent(last);
	} catch {
		return last;
	}
}
/**
* Whether a text links to a repository, and not only to one whose name starts the same.
* @param text - e.g. a line of a page's frontmatter.
* @param url - the remote.
* @returns true when a link into that repository is in the text.
*/
function mentionsRepo(text, url) {
	const key = repoKey(url);
	if (key === "") return false;
	const plain = text.toLowerCase().replace(/\/\/[^@/\s]+@/g, "//");
	for (let at = plain.indexOf(key); at >= 0; at = plain.indexOf(key, at + 1)) if (/^(\.git)?([/?#&"'`\s)\]>,;]|$)/.test(plain.slice(at + key.length, at + key.length + 5))) return true;
	return false;
}
//#endregion
//#region src/host/publish.ts
/**
* kb-publish: render a project's OKF bundle into Azure DevOps wiki pages.
*
* The output lives in the hub at `published/Projects/<Project>.md` (the
* project's landing page) and `published/Projects/<Project>/…` (one page per
* concept), the layout an Azure DevOps wiki expects: a page `X.md` with its
* sub-pages in the folder `X/`. After the pull request merges,
* examples/wiki-publish-to-ado.yml mirrors `published/Projects/` into the
* wiki's `Projects/` section.
*
* Rendering is pure and deterministic (no clock), so publishing an unchanged
* bundle changes nothing:
* - frontmatter is dropped; the review state becomes a line under the title;
* - `index.md` becomes the landing page; `log.md`, `SCHEMA.md`, `sources/`,
*   `archive/` and deprecated or archived pages are not published;
* - file and folder names follow the wiki's title rules (space → `-`,
*   `-` and `:<>*?|"%` percent-encoded), from each page's `title`;
* - each folder gets a page listing its pages;
* - links between published pages become wiki paths (`/Projects/P/Concepts/X`);
*   links to anything else in the bundle go to the file in the hub (an
*   embedded image to its raw bytes); links to nothing become plain text;
* - a page's `sources` become a `## Sources` list, so a reader can reach the
*   workbook, PDF or URL a claim rests on: files kept as-is under `sources/`
*   are not copied into the wiki, they link to the file in the hub.
*/
/**
* The landing page's mention of the project's code.
* @param repos - the code repositories.
* @returns the text, or undefined without one.
*/
function codeLine(repos) {
	const web = (repo) => /^https?:\/\//.test(repo);
	const [only] = repos;
	if (only === void 0) return void 0;
	if (repos.length === 1) return web(only) ? `[Code repository](${only})` : `Code: ${only}`;
	return `Code repositories: ${repos.map((repo) => web(repo) ? `[${repoLabel(repo)}](${repo})` : repo).join(", ")}`;
}
/**
* A page or folder name as an Azure DevOps wiki file name.
* @param title - the title shown in the wiki.
* @returns the name (without `.md`).
*/
function adoName(title) {
	return (title.replace(/[\\/#\r\n\t]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "Untitled").replace(/%/g, "%25").replace(/[:<>*?|"-]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`).replace(/ /g, "-");
}
/**
* The published folder of a project, hub-relative.
* @param name - the project name.
* @returns `published/Projects/<name>`.
*/
function publishedDir(name) {
	return `published/Projects/${adoName(name)}`;
}
/**
* The project a `published/Projects/…` path belongs to, as its file name.
* @param path - hub-relative.
* @returns the encoded project name, or undefined.
*/
function publishedProject(path) {
	return /^published\/Projects\/([^/]+?)(?:\.md$|\/)/.exec(path)?.[1];
}
/** Folder names: `concepts` → `Concepts`, `how-to` → `How To`. */
function folderTitle$1(segment) {
	return segment.split(/[-_\s]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || segment;
}
/** The first `# ` heading of a body. */
function firstHeading(body) {
	return /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(body);
}
/** Whether a bundle file is published as a page. */
function skipReason(path, source) {
	if (!path.endsWith(".md")) return "not markdown";
	if (path === "index.md" || path === "log.md" || path === "SCHEMA.md" || path.endsWith("/index.md")) return "bundle bookkeeping";
	if (path.startsWith("sources/")) return "raw source capture";
	if (path.startsWith("archive/")) return "archived";
	const meta = parsePage(source).meta;
	const stage = pageStage({
		status: text$1(meta, "status"),
		lifecycle: text$1(meta, "lifecycle"),
		path
	});
	if (stage === "deprecated" || stage === "archived") return stage;
}
/**
* Render a bundle.
* @param files - every file of the bundle (pages and others).
* @param project - the project.
* @returns the pages to write.
*/
function renderBundle(files, project) {
	const dir = publishedDir(project.name);
	const wikiRoot = `/Projects/${adoName(project.name)}`;
	const known = new Set(files.map((file) => file.path));
	const skipped = [];
	const target = /* @__PURE__ */ new Map();
	const titleOf = /* @__PURE__ */ new Map();
	const descriptionOf = /* @__PURE__ */ new Map();
	const taken = /* @__PURE__ */ new Set();
	const pages = files.filter((file) => {
		const reason = skipReason(file.path, file.source);
		if (reason !== void 0 && reason !== "not markdown" && file.path !== "index.md") skipped.push({
			path: file.path,
			reason
		});
		return reason === void 0;
	}).sort((a, b) => a.path.localeCompare(b.path));
	for (const file of pages) {
		const meta = parsePage(file.source).meta;
		const split = splitPage(file.source);
		const title = text$1(meta, "title") ?? firstHeading(split?.body ?? file.source)?.[1] ?? folderTitle$1(posix.basename(file.path, ".md"));
		const folders = posix.dirname(file.path) === "." ? [] : posix.dirname(file.path).split("/").map((segment) => adoName(folderTitle$1(segment)));
		let name = adoName(title);
		for (let n = 2; taken.has([...folders, name].join("/").toLowerCase()); n += 1) name = adoName(`${title} (${String(n)})`);
		const out = [...folders, name].join("/");
		taken.add(out.toLowerCase());
		target.set(file.path, out);
		titleOf.set(file.path, title);
		const description = text$1(meta, "description");
		if (description !== void 0) descriptionOf.set(file.path, description);
	}
	const hubFile = (path) => fileUrl(project.hubWeb, { branch: project.branch }, `${project.folder === "" ? "" : `${project.folder}/`}${path}`);
	const rawSuffix = isAzureWeb(project.hubWeb) ? "" : "?raw=true";
	const wikiLink = (out) => `${wikiRoot}/${out}`;
	/** Rewrite the links of a body that lives at `from` in the bundle. */
	const relink = (body, from) => {
		let fence = false;
		return body.split("\n").map((line) => {
			if (/^\s*(```|~~~)/.test(line)) fence = !fence;
			if (fence) return line;
			return line.replace(/(!?)\[([^\]\n]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g, (whole, bang, label, href, title) => {
				if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("//")) return whole;
				const [rawPath = "", anchor] = href.split("#", 2);
				let path;
				try {
					path = decodeURIComponent(rawPath);
				} catch {
					path = rawPath;
				}
				const resolved = path.startsWith("/") ? posix.normalize(path.slice(1)) : posix.normalize(posix.join(posix.dirname(from), path));
				if (resolved.startsWith("..")) return bang === "" ? label : whole;
				const page = target.get(resolved);
				if (page !== void 0 && bang === "") return `[${label}](${wikiLink(page)}${anchor === void 0 ? "" : `#${anchor}`}${title})`;
				const folder = resolved.endsWith("/index.md") ? resolved.slice(0, -9) : path.endsWith("/") ? resolved.replace(/\/$/, "") : void 0;
				if (folder !== void 0 && folder !== "" && folder !== "." && bang === "") {
					const out = folder.split("/").map((segment) => adoName(folderTitle$1(segment))).join("/");
					if ([...target.values()].some((value) => value.startsWith(`${out}/`))) return `[${label}](${wikiLink(out)}${title})`;
				}
				if (resolved === "index.md" && bang === "") return `[${label}](${wikiRoot}${title})`;
				if (known.has(resolved)) return `${bang}[${label}](${hubFile(resolved)}${bang === "" ? "" : rawSuffix}${anchor === void 0 ? "" : `#${anchor}`}${title})`;
				return bang === "" ? label : whole;
			});
		}).join("\n");
	};
	/**
	* The page's `sources` as a list: the wiki strips frontmatter, so this is
	* where a reader finds the workbook or PDF a claim rests on (a link to the
	* file in the hub) or the URL it came from.
	*/
	const sourcesSection = (source, body, from) => {
		const entries = sourceEntries(source);
		if (entries.length === 0 || /^#{1,3}\s+Sources\s*$/im.test(body)) return "";
		return `\n## Sources\n\n${entries.map((entry) => {
			const label = (entry.title ?? entry.id ?? entry.resource).replace(/[[\]]/g, "");
			const cite = entry.id === void 0 ? "" : `\`${entry.id}\` `;
			if (/^https?:\/\//i.test(entry.resource)) return `- ${cite}[${label}](${fixSourceLink(entry.resource)})`;
			const rawPath = entry.resource.split("#")[0] ?? "";
			const resolved = rawPath.startsWith("/") ? posix.normalize(rawPath.slice(1)) : posix.normalize(posix.join(posix.dirname(from), rawPath));
			const page = target.get(resolved);
			if (!resolved.startsWith("..") && page !== void 0) return `- ${cite}[${label}](${wikiLink(page)})`;
			if (!resolved.startsWith("..") && known.has(resolved)) return `- ${cite}[${label}](${hubFile(resolved)})`;
			return `- ${cite}${label}`;
		}).join("\n")}\n`;
	};
	const footer = (from) => `\n---\n\n_Published from [${project.folder === "" ? "" : `${project.folder}/`}${from}](${hubFile(from)}) in the team wiki hub. Edit the bundle there, not this page; it is overwritten on the next publish._\n`;
	const out = [];
	for (const file of pages) {
		let body = (splitPage(file.source)?.body ?? file.source).replace(/\r\n/g, "\n").replace(/^\n+/, "");
		const review = reviewState(file.source);
		const status = review.state === "reviewed" ? `> Reviewed by ${review.reviewer ?? "?"} on ${review.reviewedAt ?? "?"}.` : review.stage === "needs_review" ? "> **Due for re-review.** Its sources changed or its review date passed; check before relying on it." : `> **Unreviewed.** ${review.generatedBy === void 0 ? "Written by an agent" : `Written by ${review.generatedBy}${review.generatedAt === void 0 ? "" : ` on ${review.generatedAt}`}`}; a person has not checked it yet.`;
		const heading = firstHeading(body);
		if (heading !== null && body.slice(0, heading.index).trim() === "") {
			const end = heading.index + heading[0].length;
			body = `${body.slice(0, end)}\n\n${status}\n${body.slice(end)}`;
		} else body = `# ${titleOf.get(file.path) ?? file.path}\n\n${status}\n\n${body}`;
		out.push({
			path: `${dir}/${target.get(file.path) ?? ""}.md`,
			content: `${relink(body, file.path).replace(/\s*$/, "\n")}${sourcesSection(file.source, body, file.path)}${footer(file.path)}`
		});
	}
	const folders = /* @__PURE__ */ new Map();
	for (const file of pages) {
		const parts = (target.get(file.path) ?? "").split("/");
		for (let depth = 1; depth < parts.length; depth += 1) {
			const folder = parts.slice(0, depth).join("/");
			if (!folders.has(folder)) folders.set(folder, []);
		}
		if (parts.length > 1) folders.get(parts.slice(0, -1).join("/"))?.push(file.path);
	}
	const pageNames = new Set([...target.values()].map((path) => path.toLowerCase()));
	for (const [folder, members] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
		if (pageNames.has(folder.toLowerCase())) continue;
		const title = decodeURIComponent(folder.split("/").at(-1) ?? folder).replace(/-/g, " ");
		const lines = members.sort((a, b) => (titleOf.get(a) ?? a).localeCompare(titleOf.get(b) ?? b)).map((path) => `- [${titleOf.get(path) ?? path}](${wikiLink(target.get(path) ?? "")})${descriptionOf.has(path) ? ` — ${descriptionOf.get(path) ?? ""}` : ""}`);
		const sub = [...folders.keys()].filter((other) => other.startsWith(`${folder}/`) && !other.slice(folder.length + 1).includes("/"));
		out.push({
			path: `${dir}/${folder}.md`,
			content: `# ${title}\n\n${[...sub.map((other) => `- [${decodeURIComponent(other.split("/").at(-1) ?? other).replace(/-/g, " ")}](${wikiLink(other)})`), ...lines].join("\n") || "_Nothing published here yet._"}\n`
		});
	}
	const index = files.find((file) => file.path === "index.md");
	const about = [project.summary, [project.owner === void 0 ? void 0 : `Owner: ${project.owner}`, codeLine(project.repos ?? [])].filter(Boolean).join(" · ")].filter((text) => text !== void 0 && text !== "");
	let landing = `# ${project.name}\n\n${about.map((line) => `${line ?? ""}\n\n`).join("")}> Published from the OKF bundle \`${project.folder === "" ? "/" : `${project.folder}/`}\` in [the team wiki hub](${project.hubWeb}). Pages marked **Unreviewed** were written by an agent and not yet checked by a person.\n`;
	if (index !== void 0) {
		const body = (splitPage(index.source)?.body ?? index.source).replace(/\r\n/g, "\n").replace(/^\s*#[ \t]+.*\n/, "").split("\n").map((line) => /^#{1,5}[ \t]/.test(line) ? `#${line}` : line).join("\n");
		landing += `\n${relink(body, "index.md").trim()}\n`;
	} else {
		const top = [...folders.keys()].filter((folder) => !folder.includes("/"));
		const loose = pages.filter((file) => !(target.get(file.path) ?? "").includes("/"));
		landing += `\n${[...top.map((folder) => `- [${decodeURIComponent(folder).replace(/-/g, " ")}](${wikiLink(folder)})`), ...loose.map((file) => `- [${titleOf.get(file.path) ?? file.path}](${wikiLink(target.get(file.path) ?? "")})`)].join("\n")}\n`;
	}
	return {
		dir,
		landing: `${dir}.md`,
		pages: [{
			path: `${dir}.md`,
			content: landing
		}, ...out],
		skipped
	};
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/identity.js
const ALIAS = Symbol.for("yaml.alias");
const DOC = Symbol.for("yaml.document");
const MAP = Symbol.for("yaml.map");
const PAIR = Symbol.for("yaml.pair");
const SCALAR$1 = Symbol.for("yaml.scalar");
const SEQ = Symbol.for("yaml.seq");
const NODE_TYPE = Symbol.for("yaml.node.type");
const isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS;
const isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC;
const isMap = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP;
const isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR;
const isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR$1;
const isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ;
function isCollection(node) {
	if (node && typeof node === "object") switch (node[NODE_TYPE]) {
		case MAP:
		case SEQ: return true;
	}
	return false;
}
function isNode(node) {
	if (node && typeof node === "object") switch (node[NODE_TYPE]) {
		case ALIAS:
		case MAP:
		case SCALAR$1:
		case SEQ: return true;
	}
	return false;
}
const hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;
//#endregion
//#region node_modules/yaml/browser/dist/visit.js
const BREAK$1 = Symbol("break visit");
const SKIP$1 = Symbol("skip children");
const REMOVE$1 = Symbol("remove node");
/**
* Apply a visitor to an AST node or document.
*
* Walks through the tree (depth-first) starting from `node`, calling a
* `visitor` function with three arguments:
*   - `key`: For sequence values and map `Pair`, the node's index in the
*     collection. Within a `Pair`, `'key'` or `'value'`, correspondingly.
*     `null` for the root node.
*   - `node`: The current node.
*   - `path`: The ancestry of the current node.
*
* The return value of the visitor may be used to control the traversal:
*   - `undefined` (default): Do nothing and continue
*   - `visit.SKIP`: Do not visit the children of this node, continue with next
*     sibling
*   - `visit.BREAK`: Terminate traversal completely
*   - `visit.REMOVE`: Remove the current node, then continue with the next one
*   - `Node`: Replace the current node, then continue by visiting it
*   - `number`: While iterating the items of a sequence or map, set the index
*     of the next step. This is useful especially if the index of the current
*     node has changed.
*
* If `visitor` is a single function, it will be called with all values
* encountered in the tree, including e.g. `null` values. Alternatively,
* separate visitor functions may be defined for each `Map`, `Pair`, `Seq`,
* `Alias` and `Scalar` node. To define the same visitor function for more than
* one node type, use the `Collection` (map and seq), `Value` (map, seq & scalar)
* and `Node` (alias, map, seq & scalar) targets. Of all these, only the most
* specific defined one will be used for each node.
*/
function visit$1(node, visitor) {
	const visitor_ = initVisitor(visitor);
	if (isDocument(node)) {
		if (visit_(null, node.contents, visitor_, Object.freeze([node])) === REMOVE$1) node.contents = null;
	} else visit_(null, node, visitor_, Object.freeze([]));
}
/** Terminate visit traversal completely */
visit$1.BREAK = BREAK$1;
/** Do not visit the children of the current node */
visit$1.SKIP = SKIP$1;
/** Remove the current node */
visit$1.REMOVE = REMOVE$1;
function visit_(key, node, visitor, path) {
	const ctrl = callVisitor(key, node, visitor, path);
	if (isNode(ctrl) || isPair(ctrl)) {
		replaceNode(key, path, ctrl);
		return visit_(key, ctrl, visitor, path);
	}
	if (typeof ctrl !== "symbol") {
		if (isCollection(node)) {
			path = Object.freeze(path.concat(node));
			for (let i = 0; i < node.items.length; ++i) {
				const ci = visit_(i, node.items[i], visitor, path);
				if (typeof ci === "number") i = ci - 1;
				else if (ci === BREAK$1) return BREAK$1;
				else if (ci === REMOVE$1) {
					node.items.splice(i, 1);
					i -= 1;
				}
			}
		} else if (isPair(node)) {
			path = Object.freeze(path.concat(node));
			const ck = visit_("key", node.key, visitor, path);
			if (ck === BREAK$1) return BREAK$1;
			else if (ck === REMOVE$1) node.key = null;
			const cv = visit_("value", node.value, visitor, path);
			if (cv === BREAK$1) return BREAK$1;
			else if (cv === REMOVE$1) node.value = null;
		}
	}
	return ctrl;
}
/**
* Apply an async visitor to an AST node or document.
*
* Walks through the tree (depth-first) starting from `node`, calling a
* `visitor` function with three arguments:
*   - `key`: For sequence values and map `Pair`, the node's index in the
*     collection. Within a `Pair`, `'key'` or `'value'`, correspondingly.
*     `null` for the root node.
*   - `node`: The current node.
*   - `path`: The ancestry of the current node.
*
* The return value of the visitor may be used to control the traversal:
*   - `Promise`: Must resolve to one of the following values
*   - `undefined` (default): Do nothing and continue
*   - `visit.SKIP`: Do not visit the children of this node, continue with next
*     sibling
*   - `visit.BREAK`: Terminate traversal completely
*   - `visit.REMOVE`: Remove the current node, then continue with the next one
*   - `Node`: Replace the current node, then continue by visiting it
*   - `number`: While iterating the items of a sequence or map, set the index
*     of the next step. This is useful especially if the index of the current
*     node has changed.
*
* If `visitor` is a single function, it will be called with all values
* encountered in the tree, including e.g. `null` values. Alternatively,
* separate visitor functions may be defined for each `Map`, `Pair`, `Seq`,
* `Alias` and `Scalar` node. To define the same visitor function for more than
* one node type, use the `Collection` (map and seq), `Value` (map, seq & scalar)
* and `Node` (alias, map, seq & scalar) targets. Of all these, only the most
* specific defined one will be used for each node.
*/
async function visitAsync(node, visitor) {
	const visitor_ = initVisitor(visitor);
	if (isDocument(node)) {
		if (await visitAsync_(null, node.contents, visitor_, Object.freeze([node])) === REMOVE$1) node.contents = null;
	} else await visitAsync_(null, node, visitor_, Object.freeze([]));
}
/** Terminate visit traversal completely */
visitAsync.BREAK = BREAK$1;
/** Do not visit the children of the current node */
visitAsync.SKIP = SKIP$1;
/** Remove the current node */
visitAsync.REMOVE = REMOVE$1;
async function visitAsync_(key, node, visitor, path) {
	const ctrl = await callVisitor(key, node, visitor, path);
	if (isNode(ctrl) || isPair(ctrl)) {
		replaceNode(key, path, ctrl);
		return visitAsync_(key, ctrl, visitor, path);
	}
	if (typeof ctrl !== "symbol") {
		if (isCollection(node)) {
			path = Object.freeze(path.concat(node));
			for (let i = 0; i < node.items.length; ++i) {
				const ci = await visitAsync_(i, node.items[i], visitor, path);
				if (typeof ci === "number") i = ci - 1;
				else if (ci === BREAK$1) return BREAK$1;
				else if (ci === REMOVE$1) {
					node.items.splice(i, 1);
					i -= 1;
				}
			}
		} else if (isPair(node)) {
			path = Object.freeze(path.concat(node));
			const ck = await visitAsync_("key", node.key, visitor, path);
			if (ck === BREAK$1) return BREAK$1;
			else if (ck === REMOVE$1) node.key = null;
			const cv = await visitAsync_("value", node.value, visitor, path);
			if (cv === BREAK$1) return BREAK$1;
			else if (cv === REMOVE$1) node.value = null;
		}
	}
	return ctrl;
}
function initVisitor(visitor) {
	if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) return Object.assign({
		Alias: visitor.Node,
		Map: visitor.Node,
		Scalar: visitor.Node,
		Seq: visitor.Node
	}, visitor.Value && {
		Map: visitor.Value,
		Scalar: visitor.Value,
		Seq: visitor.Value
	}, visitor.Collection && {
		Map: visitor.Collection,
		Seq: visitor.Collection
	}, visitor);
	return visitor;
}
function callVisitor(key, node, visitor, path) {
	if (typeof visitor === "function") return visitor(key, node, path);
	if (isMap(node)) return visitor.Map?.(key, node, path);
	if (isSeq(node)) return visitor.Seq?.(key, node, path);
	if (isPair(node)) return visitor.Pair?.(key, node, path);
	if (isScalar(node)) return visitor.Scalar?.(key, node, path);
	if (isAlias(node)) return visitor.Alias?.(key, node, path);
}
function replaceNode(key, path, node) {
	const parent = path[path.length - 1];
	if (isCollection(parent)) parent.items[key] = node;
	else if (isPair(parent)) {
		if (key === "key") parent.key = node;
		else parent.value = node;
	} else if (isDocument(parent)) parent.contents = node;
	else {
		const pt = isAlias(parent) ? "alias" : "scalar";
		throw new Error(`Cannot replace node with ${pt} parent`);
	}
}
//#endregion
//#region node_modules/yaml/browser/dist/doc/directives.js
const escapeChars = {
	"!": "%21",
	",": "%2C",
	"[": "%5B",
	"]": "%5D",
	"{": "%7B",
	"}": "%7D"
};
const escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
var Directives = class Directives {
	constructor(yaml, tags) {
		/**
		* The directives-end/doc-start marker `---`. If `null`, a marker may still be
		* included in the document's stringified representation.
		*/
		this.docStart = null;
		/** The doc-end marker `...`.  */
		this.docEnd = false;
		this.yaml = Object.assign({}, Directives.defaultYaml, yaml);
		this.tags = Object.assign({}, Directives.defaultTags, tags);
	}
	clone() {
		const copy = new Directives(this.yaml, this.tags);
		copy.docStart = this.docStart;
		return copy;
	}
	/**
	* During parsing, get a Directives instance for the current document and
	* update the stream state according to the current version's spec.
	*/
	atDocument() {
		const res = new Directives(this.yaml, this.tags);
		switch (this.yaml.version) {
			case "1.1":
				this.atNextDocument = true;
				break;
			case "1.2":
				this.atNextDocument = false;
				this.yaml = {
					explicit: Directives.defaultYaml.explicit,
					version: "1.2"
				};
				this.tags = Object.assign({}, Directives.defaultTags);
		}
		return res;
	}
	/**
	* @param onError - May be called even if the action was successful
	* @returns `true` on success
	*/
	add(line, onError) {
		if (this.atNextDocument) {
			this.yaml = {
				explicit: Directives.defaultYaml.explicit,
				version: "1.1"
			};
			this.tags = Object.assign({}, Directives.defaultTags);
			this.atNextDocument = false;
		}
		const parts = line.trim().split(/[ \t]+/);
		const name = parts.shift();
		switch (name) {
			case "%TAG": {
				if (parts.length !== 2) {
					onError(0, "%TAG directive should contain exactly two parts");
					if (parts.length < 2) return false;
				}
				const [handle, prefix] = parts;
				this.tags[handle] = prefix;
				return true;
			}
			case "%YAML": {
				this.yaml.explicit = true;
				if (parts.length !== 1) {
					onError(0, "%YAML directive should contain exactly one part");
					return false;
				}
				const [version] = parts;
				if (version === "1.1" || version === "1.2") {
					this.yaml.version = version;
					return true;
				} else {
					const isValid = /^\d+\.\d+$/.test(version);
					onError(6, `Unsupported YAML version ${version}`, isValid);
					return false;
				}
			}
			default:
				onError(0, `Unknown directive ${name}`, true);
				return false;
		}
	}
	/**
	* Resolves a tag, matching handles to those defined in %TAG directives.
	*
	* @returns Resolved tag, which may also be the non-specific tag `'!'` or a
	*   `'!local'` tag, or `null` if unresolvable.
	*/
	tagName(source, onError) {
		if (source === "!") return "!";
		if (source[0] !== "!") {
			onError(`Not a valid tag: ${source}`);
			return null;
		}
		if (source[1] === "<") {
			const verbatim = source.slice(2, -1);
			if (verbatim === "!" || verbatim === "!!") {
				onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
				return null;
			}
			if (source[source.length - 1] !== ">") onError("Verbatim tags must end with a >");
			return verbatim;
		}
		const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
		if (!suffix) onError(`The ${source} tag has no suffix`);
		const prefix = this.tags[handle];
		if (prefix) try {
			return prefix + decodeURIComponent(suffix);
		} catch (error) {
			onError(String(error));
			return null;
		}
		if (handle === "!") return source;
		onError(`Could not resolve tag: ${source}`);
		return null;
	}
	/**
	* Given a fully resolved tag, returns its printable string form,
	* taking into account current tag prefixes and defaults.
	*/
	tagString(tag) {
		for (const [handle, prefix] of Object.entries(this.tags)) if (tag.startsWith(prefix)) return handle + escapeTagName(tag.substring(prefix.length));
		return tag[0] === "!" ? tag : `!<${tag}>`;
	}
	toString(doc) {
		const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
		const tagEntries = Object.entries(this.tags);
		let tagNames;
		if (doc && tagEntries.length > 0 && isNode(doc.contents)) {
			const tags = {};
			visit$1(doc.contents, (_key, node) => {
				if (isNode(node) && node.tag) tags[node.tag] = true;
			});
			tagNames = Object.keys(tags);
		} else tagNames = [];
		for (const [handle, prefix] of tagEntries) {
			if (handle === "!!" && prefix === "tag:yaml.org,2002:") continue;
			if (!doc || tagNames.some((tn) => tn.startsWith(prefix))) lines.push(`%TAG ${handle} ${prefix}`);
		}
		return lines.join("\n");
	}
};
Directives.defaultYaml = {
	explicit: false,
	version: "1.2"
};
Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };
//#endregion
//#region node_modules/yaml/browser/dist/doc/anchors.js
/**
* Verify that the input string is a valid anchor.
*
* Will throw on errors.
*/
function anchorIsValid(anchor) {
	if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
		const msg = `Anchor must not contain whitespace or control characters: ${JSON.stringify(anchor)}`;
		throw new Error(msg);
	}
	return true;
}
function anchorNames(root) {
	const anchors = /* @__PURE__ */ new Set();
	visit$1(root, { Value(_key, node) {
		if (node.anchor) anchors.add(node.anchor);
	} });
	return anchors;
}
/** Find a new anchor name with the given `prefix` and a one-indexed suffix. */
function findNewAnchor(prefix, exclude) {
	for (let i = 1;; ++i) {
		const name = `${prefix}${i}`;
		if (!exclude.has(name)) return name;
	}
}
function createNodeAnchors(doc, prefix) {
	const aliasObjects = [];
	const sourceObjects = /* @__PURE__ */ new Map();
	let prevAnchors = null;
	return {
		onAnchor: (source) => {
			aliasObjects.push(source);
			prevAnchors ?? (prevAnchors = anchorNames(doc));
			const anchor = findNewAnchor(prefix, prevAnchors);
			prevAnchors.add(anchor);
			return anchor;
		},
		/**
		* With circular references, the source node is only resolved after all
		* of its child nodes are. This is why anchors are set only after all of
		* the nodes have been created.
		*/
		setAnchors: () => {
			for (const source of aliasObjects) {
				const ref = sourceObjects.get(source);
				if (typeof ref === "object" && ref.anchor && (isScalar(ref.node) || isCollection(ref.node))) ref.node.anchor = ref.anchor;
				else {
					const error = /* @__PURE__ */ new Error("Failed to resolve repeated object (this should not happen)");
					error.source = source;
					throw error;
				}
			}
		},
		sourceObjects
	};
}
//#endregion
//#region node_modules/yaml/browser/dist/doc/applyReviver.js
/**
* Applies the JSON.parse reviver algorithm as defined in the ECMA-262 spec,
* in section 24.5.1.1 "Runtime Semantics: InternalizeJSONProperty" of the
* 2021 edition: https://tc39.es/ecma262/#sec-json.parse
*
* Includes extensions for handling Map and Set objects.
*/
function applyReviver(reviver, obj, key, val) {
	if (val && typeof val === "object") {
		if (Array.isArray(val)) for (let i = 0, len = val.length; i < len; ++i) {
			const v0 = val[i];
			const v1 = applyReviver(reviver, val, String(i), v0);
			if (v1 === void 0) delete val[i];
			else if (v1 !== v0) val[i] = v1;
		}
		else if (val instanceof Map) for (const k of Array.from(val.keys())) {
			const v0 = val.get(k);
			const v1 = applyReviver(reviver, val, k, v0);
			if (v1 === void 0) val.delete(k);
			else if (v1 !== v0) val.set(k, v1);
		}
		else if (val instanceof Set) for (const v0 of Array.from(val)) {
			const v1 = applyReviver(reviver, val, v0, v0);
			if (v1 === void 0) val.delete(v0);
			else if (v1 !== v0) {
				val.delete(v0);
				val.add(v1);
			}
		}
		else for (const [k, v0] of Object.entries(val)) {
			const v1 = applyReviver(reviver, val, k, v0);
			if (v1 === void 0) delete val[k];
			else if (v1 !== v0) val[k] = v1;
		}
	}
	return reviver.call(obj, key, val);
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/toJS.js
/**
* Recursively convert any node or its contents to native JavaScript
*
* @param value - The input value
* @param arg - If `value` defines a `toJSON()` method, use this
*   as its first argument
* @param ctx - Conversion context, originally set in Document#toJS(). If
*   `{ keep: true }` is not set, output should be suitable for JSON
*   stringification.
*/
function toJS(value, arg, ctx) {
	if (Array.isArray(value)) return value.map((v, i) => toJS(v, String(i), ctx));
	if (value && typeof value.toJSON === "function") {
		if (!ctx || !hasAnchor(value)) return value.toJSON(arg, ctx);
		const data = {
			aliasCount: 0,
			count: 1,
			res: void 0
		};
		ctx.anchors.set(value, data);
		ctx.onCreate = (res) => {
			data.res = res;
			delete ctx.onCreate;
		};
		const res = value.toJSON(arg, ctx);
		if (ctx.onCreate) ctx.onCreate(res);
		return res;
	}
	if (typeof value === "bigint" && !ctx?.keep) return Number(value);
	return value;
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/Node.js
var NodeBase = class {
	constructor(type) {
		Object.defineProperty(this, NODE_TYPE, { value: type });
	}
	/** Create a copy of this node.  */
	clone() {
		const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
		if (this.range) copy.range = this.range.slice();
		return copy;
	}
	/** A plain JavaScript representation of this node. */
	toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
		if (!isDocument(doc)) throw new TypeError("A document argument is required");
		const ctx = {
			anchors: /* @__PURE__ */ new Map(),
			doc,
			keep: true,
			mapAsMap: mapAsMap === true,
			mapKeyWarned: false,
			maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
		};
		const res = toJS(this, "", ctx);
		if (typeof onAnchor === "function") for (const { count, res } of ctx.anchors.values()) onAnchor(res, count);
		return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/nodes/Alias.js
var Alias = class extends NodeBase {
	constructor(source) {
		super(ALIAS);
		this.source = source;
		Object.defineProperty(this, "tag", { set() {
			throw new Error("Alias nodes cannot have tags");
		} });
	}
	/**
	* Resolve the value of this alias within `doc`, finding the last
	* instance of the `source` anchor before this node.
	*/
	resolve(doc, ctx) {
		if (ctx?.maxAliasCount === 0) throw new ReferenceError("Alias resolution is disabled");
		let nodes;
		if (ctx?.aliasResolveCache) nodes = ctx.aliasResolveCache;
		else {
			nodes = [];
			visit$1(doc, { Node: (_key, node) => {
				if (isAlias(node) || hasAnchor(node)) nodes.push(node);
			} });
			if (ctx) ctx.aliasResolveCache = nodes;
		}
		let found = void 0;
		for (const node of nodes) {
			if (node === this) break;
			if (node.anchor === this.source) found = node;
		}
		if (found && ctx) {
			const { anchors, doc, maxAliasCount } = ctx;
			let data = anchors.get(found);
			if (!data) {
				toJS(found, null, ctx);
				data = anchors.get(found);
			}
			/* istanbul ignore if */
			if (data?.res === void 0) throw new ReferenceError("This should not happen: Alias anchor was not resolved?");
			if (maxAliasCount >= 0) {
				data.count += 1;
				if (data.aliasCount === 0) data.aliasCount = getAliasCount(doc, found, anchors);
				if (data.count * data.aliasCount > maxAliasCount) throw new ReferenceError("Excessive alias count indicates a resource exhaustion attack");
			}
		}
		return found;
	}
	toJSON(_arg, ctx) {
		if (!ctx) return { source: this.source };
		const source = this.resolve(ctx.doc, ctx);
		if (!source) {
			const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
			throw new ReferenceError(msg);
		}
		return ctx.anchors.get(source).res;
	}
	toString(ctx, _onComment, _onChompKeep) {
		const src = `*${this.source}`;
		if (ctx) {
			anchorIsValid(this.source);
			if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
				const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
				throw new Error(msg);
			}
			if (ctx.implicitKey) return `${src} `;
		}
		return src;
	}
};
function getAliasCount(doc, node, anchors) {
	if (isAlias(node)) {
		const source = node.resolve(doc);
		const anchor = anchors && source && anchors.get(source);
		return anchor ? anchor.count * anchor.aliasCount : 0;
	} else if (isCollection(node)) {
		let count = 0;
		for (const item of node.items) {
			const c = getAliasCount(doc, item, anchors);
			if (c > count) count = c;
		}
		return count;
	} else if (isPair(node)) {
		const kc = getAliasCount(doc, node.key, anchors);
		const vc = getAliasCount(doc, node.value, anchors);
		return Math.max(kc, vc);
	}
	return 1;
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/Scalar.js
const isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
var Scalar = class extends NodeBase {
	constructor(value) {
		super(SCALAR$1);
		this.value = value;
	}
	toJSON(arg, ctx) {
		return ctx?.keep ? this.value : toJS(this.value, arg, ctx);
	}
	toString() {
		return String(this.value);
	}
};
Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
Scalar.PLAIN = "PLAIN";
Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";
//#endregion
//#region node_modules/yaml/browser/dist/doc/createNode.js
const defaultTagPrefix = "tag:yaml.org,2002:";
function findTagObject(value, tagName, tags) {
	if (tagName) {
		const match = tags.filter((t) => t.tag === tagName);
		const tagObj = match.find((t) => !t.format) ?? match[0];
		if (!tagObj) throw new Error(`Tag ${tagName} not found`);
		return tagObj;
	}
	return tags.find((t) => t.identify?.(value) && !t.format);
}
function createNode(value, tagName, ctx) {
	if (isDocument(value)) value = value.contents;
	if (isNode(value)) return value;
	if (isPair(value)) {
		const map = ctx.schema[MAP].createNode?.(ctx.schema, null, ctx);
		map.items.push(value);
		return map;
	}
	if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) value = value.valueOf();
	const { aliasDuplicateObjects, onAnchor, onTagObj, schema, sourceObjects } = ctx;
	let ref = void 0;
	if (aliasDuplicateObjects && value && typeof value === "object") {
		ref = sourceObjects.get(value);
		if (ref) {
			ref.anchor ?? (ref.anchor = onAnchor(value));
			return new Alias(ref.anchor);
		} else {
			ref = {
				anchor: null,
				node: null
			};
			sourceObjects.set(value, ref);
		}
	}
	if (tagName?.startsWith("!!")) tagName = defaultTagPrefix + tagName.slice(2);
	let tagObj = findTagObject(value, tagName, schema.tags);
	if (!tagObj) {
		if (value && typeof value.toJSON === "function") value = value.toJSON();
		if (!value || typeof value !== "object") {
			const node = new Scalar(value);
			if (ref) ref.node = node;
			return node;
		}
		tagObj = value instanceof Map ? schema[MAP] : Symbol.iterator in Object(value) ? schema[SEQ] : schema[MAP];
	}
	if (onTagObj) {
		onTagObj(tagObj);
		delete ctx.onTagObj;
	}
	const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar(value);
	if (tagName) node.tag = tagName;
	else if (!tagObj.default) node.tag = tagObj.tag;
	if (ref) ref.node = node;
	return node;
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/Collection.js
function collectionFromPath(schema, path, value) {
	let v = value;
	for (let i = path.length - 1; i >= 0; --i) {
		const k = path[i];
		if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
			const a = [];
			a[k] = v;
			v = a;
		} else v = /* @__PURE__ */ new Map([[k, v]]);
	}
	return createNode(v, void 0, {
		aliasDuplicateObjects: false,
		keepUndefined: false,
		onAnchor: () => {
			throw new Error("This should not happen, please report a bug.");
		},
		schema,
		sourceObjects: /* @__PURE__ */ new Map()
	});
}
const isEmptyPath = (path) => path == null || typeof path === "object" && !!path[Symbol.iterator]().next().done;
var Collection = class extends NodeBase {
	constructor(type, schema) {
		super(type);
		Object.defineProperty(this, "schema", {
			value: schema,
			configurable: true,
			enumerable: false,
			writable: true
		});
	}
	/**
	* Create a copy of this collection.
	*
	* @param schema - If defined, overwrites the original's schema
	*/
	clone(schema) {
		const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
		if (schema) copy.schema = schema;
		copy.items = copy.items.map((it) => isNode(it) || isPair(it) ? it.clone(schema) : it);
		if (this.range) copy.range = this.range.slice();
		return copy;
	}
	/**
	* Adds a value to the collection. For `!!map` and `!!omap` the value must
	* be a Pair instance or a `{ key, value }` object, which may not have a key
	* that already exists in the map.
	*/
	addIn(path, value) {
		if (isEmptyPath(path)) this.add(value);
		else {
			const [key, ...rest] = path;
			const node = this.get(key, true);
			if (isCollection(node)) node.addIn(rest, value);
			else if (node === void 0 && this.schema) this.set(key, collectionFromPath(this.schema, rest, value));
			else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
		}
	}
	/**
	* Removes a value from the collection.
	* @returns `true` if the item was found and removed.
	*/
	deleteIn(path) {
		const [key, ...rest] = path;
		if (rest.length === 0) return this.delete(key);
		const node = this.get(key, true);
		if (isCollection(node)) return node.deleteIn(rest);
		else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
	}
	/**
	* Returns item at `key`, or `undefined` if not found. By default unwraps
	* scalar values from their surrounding node; to disable set `keepScalar` to
	* `true` (collections are always returned intact).
	*/
	getIn(path, keepScalar) {
		const [key, ...rest] = path;
		const node = this.get(key, true);
		if (rest.length === 0) return !keepScalar && isScalar(node) ? node.value : node;
		else return isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
	}
	hasAllNullValues(allowScalar) {
		return this.items.every((node) => {
			if (!isPair(node)) return false;
			const n = node.value;
			return n == null || allowScalar && isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
		});
	}
	/**
	* Checks if the collection includes a value with the key `key`.
	*/
	hasIn(path) {
		const [key, ...rest] = path;
		if (rest.length === 0) return this.has(key);
		const node = this.get(key, true);
		return isCollection(node) ? node.hasIn(rest) : false;
	}
	/**
	* Sets a value in this collection. For `!!set`, `value` needs to be a
	* boolean to add/remove the item from the set.
	*/
	setIn(path, value) {
		const [key, ...rest] = path;
		if (rest.length === 0) this.set(key, value);
		else {
			const node = this.get(key, true);
			if (isCollection(node)) node.setIn(rest, value);
			else if (node === void 0 && this.schema) this.set(key, collectionFromPath(this.schema, rest, value));
			else throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
		}
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyComment.js
/**
* Stringifies a comment.
*
* Empty comment lines are left empty,
* lines consisting of a single space are replaced by `#`,
* and all other lines are prefixed with a `#`.
*/
const stringifyComment = (str) => str.replace(/^(?!$)(?: $)?/gm, "#");
function indentComment(comment, indent) {
	if (/^\n+$/.test(comment)) return comment.substring(1);
	return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
}
const lineComment = (str, indent, comment) => str.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str.endsWith(" ") ? "" : " ") + comment;
//#endregion
//#region node_modules/yaml/browser/dist/stringify/foldFlowLines.js
const FOLD_FLOW = "flow";
const FOLD_BLOCK = "block";
const FOLD_QUOTED = "quoted";
/**
* Tries to keep input at up to `lineWidth` characters, splitting only on spaces
* not followed by newlines or spaces unless `mode` is `'quoted'`. Lines are
* terminated with `\n` and started with `indent`.
*/
function foldFlowLines(text, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
	if (!lineWidth || lineWidth < 0) return text;
	if (lineWidth < minContentWidth) minContentWidth = 0;
	const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
	if (text.length <= endStep) return text;
	const folds = [];
	const escapedFolds = {};
	let end = lineWidth - indent.length;
	if (typeof indentAtStart === "number") {
		if (indentAtStart > lineWidth - Math.max(2, minContentWidth)) folds.push(0);
		else end = lineWidth - indentAtStart;
	}
	let split = void 0;
	let prev = void 0;
	let overflow = false;
	let i = -1;
	let escStart = -1;
	let escEnd = -1;
	if (mode === "block") {
		i = consumeMoreIndentedLines(text, i, indent.length);
		if (i !== -1) end = i + endStep;
	}
	for (let ch; ch = text[i += 1];) {
		if (mode === "quoted" && ch === "\\") {
			escStart = i;
			switch (text[i + 1]) {
				case "x":
					i += 3;
					break;
				case "u":
					i += 5;
					break;
				case "U":
					i += 9;
					break;
				default: i += 1;
			}
			escEnd = i;
		}
		if (ch === "\n") {
			if (mode === "block") i = consumeMoreIndentedLines(text, i, indent.length);
			end = i + indent.length + endStep;
			split = void 0;
		} else {
			if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
				const next = text[i + 1];
				if (next && next !== " " && next !== "\n" && next !== "	") split = i;
			}
			if (i >= end) {
				if (split) {
					folds.push(split);
					end = split + endStep;
					split = void 0;
				} else if (mode === "quoted") {
					while (prev === " " || prev === "	") {
						prev = ch;
						ch = text[i += 1];
						overflow = true;
					}
					const j = i > escEnd + 1 ? i - 2 : escStart - 1;
					if (escapedFolds[j]) return text;
					folds.push(j);
					escapedFolds[j] = true;
					end = j + endStep;
					split = void 0;
				} else overflow = true;
			}
		}
		prev = ch;
	}
	if (overflow && onOverflow) onOverflow();
	if (folds.length === 0) return text;
	if (onFold) onFold();
	let res = text.slice(0, folds[0]);
	for (let i = 0; i < folds.length; ++i) {
		const fold = folds[i];
		const end = folds[i + 1] || text.length;
		if (fold === 0) res = `\n${indent}${text.slice(0, end)}`;
		else {
			if (mode === "quoted" && escapedFolds[fold]) res += `${text[fold]}\\`;
			res += `\n${indent}${text.slice(fold + 1, end)}`;
		}
	}
	return res;
}
/**
* Presumes `i + 1` is at the start of a line
* @returns index of last newline in more-indented block
*/
function consumeMoreIndentedLines(text, i, indent) {
	let end = i;
	let start = i + 1;
	let ch = text[start];
	while (ch === " " || ch === "	") if (i < start + indent) ch = text[++i];
	else {
		do
			ch = text[++i];
		while (ch && ch !== "\n");
		end = i;
		start = i + 1;
		ch = text[start];
	}
	return end;
}
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyString.js
const getFoldOptions = (ctx, isBlock) => ({
	indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
	lineWidth: ctx.options.lineWidth,
	minContentWidth: ctx.options.minContentWidth
});
const containsDocumentMarker = (str) => /^(%|---|\.\.\.)/m.test(str);
function lineLengthOverLimit(str, lineWidth, indentLength) {
	if (!lineWidth || lineWidth < 0) return false;
	const limit = lineWidth - indentLength;
	const strLen = str.length;
	if (strLen <= limit) return false;
	for (let i = 0, start = 0; i < strLen; ++i) if (str[i] === "\n") {
		if (i - start > limit) return true;
		start = i + 1;
		if (strLen - start <= limit) return false;
	}
	return true;
}
function doubleQuotedString(value, ctx) {
	const json = JSON.stringify(value);
	if (ctx.options.doubleQuotedAsJSON) return json;
	const { implicitKey } = ctx;
	const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
	const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
	let str = "";
	let start = 0;
	for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
		if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
			str += json.slice(start, i) + "\\ ";
			i += 1;
			start = i;
			ch = "\\";
		}
		if (ch === "\\") switch (json[i + 1]) {
			case "u":
				{
					str += json.slice(start, i);
					const code = json.substr(i + 2, 4);
					switch (code) {
						case "0000":
							str += "\\0";
							break;
						case "0007":
							str += "\\a";
							break;
						case "000b":
							str += "\\v";
							break;
						case "001b":
							str += "\\e";
							break;
						case "0085":
							str += "\\N";
							break;
						case "00a0":
							str += "\\_";
							break;
						case "2028":
							str += "\\L";
							break;
						case "2029":
							str += "\\P";
							break;
						default: if (code.substr(0, 2) === "00") str += "\\x" + code.substr(2);
						else str += json.substr(i, 6);
					}
					i += 5;
					start = i + 1;
				}
				break;
			case "n":
				if (implicitKey || json[i + 2] === "\"" || json.length < minMultiLineLength) i += 1;
				else {
					str += json.slice(start, i) + "\n\n";
					while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== "\"") {
						str += "\n";
						i += 2;
					}
					str += indent;
					if (json[i + 2] === " ") str += "\\";
					i += 1;
					start = i + 1;
				}
				break;
			default: i += 1;
		}
	}
	str = start ? str + json.slice(start) : json;
	return implicitKey ? str : foldFlowLines(str, indent, FOLD_QUOTED, getFoldOptions(ctx, false));
}
function singleQuotedString(value, ctx) {
	if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value)) return doubleQuotedString(value, ctx);
	const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
	const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&\n${indent}`) + "'";
	return ctx.implicitKey ? res : foldFlowLines(res, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function quotedString(value, ctx) {
	const { singleQuote } = ctx.options;
	let qs;
	if (singleQuote === false) qs = doubleQuotedString;
	else {
		const hasDouble = value.includes("\"");
		const hasSingle = value.includes("'");
		if (hasDouble && !hasSingle) qs = singleQuotedString;
		else if (hasSingle && !hasDouble) qs = doubleQuotedString;
		else qs = singleQuote ? singleQuotedString : doubleQuotedString;
	}
	return qs(value, ctx);
}
let blockEndNewlines;
try {
	blockEndNewlines = /* @__PURE__ */ new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
} catch {
	blockEndNewlines = /\n+(?!\n|$)/g;
}
function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
	const { blockQuote, commentString, lineWidth } = ctx.options;
	if (!blockQuote || /\n[\t ]+$/.test(value)) return quotedString(value, ctx);
	const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
	const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.BLOCK_FOLDED ? false : type === Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
	if (!value) return literal ? "|\n" : ">\n";
	let chomp;
	let endStart;
	for (endStart = value.length; endStart > 0; --endStart) {
		const ch = value[endStart - 1];
		if (ch !== "\n" && ch !== "	" && ch !== " ") break;
	}
	let end = value.substring(endStart);
	const endNlPos = end.indexOf("\n");
	if (endNlPos === -1) chomp = "-";
	else if (value === end || endNlPos !== end.length - 1) {
		chomp = "+";
		if (onChompKeep) onChompKeep();
	} else chomp = "";
	if (end) {
		value = value.slice(0, -end.length);
		if (end[end.length - 1] === "\n") end = end.slice(0, -1);
		end = end.replace(blockEndNewlines, `$&${indent}`);
	}
	let startWithSpace = false;
	let startEnd;
	let startNlPos = -1;
	for (startEnd = 0; startEnd < value.length; ++startEnd) {
		const ch = value[startEnd];
		if (ch === " ") startWithSpace = true;
		else if (ch === "\n") startNlPos = startEnd;
		else break;
	}
	let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
	if (start) {
		value = value.substring(start.length);
		start = start.replace(/\n+/g, `$&${indent}`);
	}
	let header = (startWithSpace ? indent ? "2" : "1" : "") + chomp;
	if (comment) {
		header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
		if (onComment) onComment();
	}
	if (!literal) {
		const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
		let literalFallback = false;
		const foldOptions = getFoldOptions(ctx, true);
		if (blockQuote !== "folded" && type !== Scalar.BLOCK_FOLDED) foldOptions.onOverflow = () => {
			literalFallback = true;
		};
		const body = foldFlowLines(`${start}${foldedValue}${end}`, indent, FOLD_BLOCK, foldOptions);
		if (!literalFallback) return `>${header}\n${indent}${body}`;
	}
	value = value.replace(/\n+/g, `$&${indent}`);
	return `|${header}\n${indent}${start}${value}${end}`;
}
function plainString(item, ctx, onComment, onChompKeep) {
	const { type, value } = item;
	const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
	if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) return quotedString(value, ctx);
	if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
	if (!implicitKey && !inFlow && type !== Scalar.PLAIN && value.includes("\n")) return blockString(item, ctx, onComment, onChompKeep);
	if (containsDocumentMarker(value)) {
		if (indent === "") {
			ctx.forceBlockIndent = true;
			return blockString(item, ctx, onComment, onChompKeep);
		} else if (implicitKey && indent === indentStep) return quotedString(value, ctx);
	}
	const str = value.replace(/\n+/g, `$&\n${indent}`);
	if (actualString) {
		const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str);
		const { compat, tags } = ctx.doc.schema;
		if (tags.some(test) || compat?.some(test)) return quotedString(value, ctx);
	}
	return implicitKey ? str : foldFlowLines(str, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function stringifyString(item, ctx, onComment, onChompKeep) {
	const { implicitKey, inFlow } = ctx;
	const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
	let { type } = item;
	if (type !== Scalar.QUOTE_DOUBLE) {
		if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value)) type = Scalar.QUOTE_DOUBLE;
	}
	const _stringify = (_type) => {
		switch (_type) {
			case Scalar.BLOCK_FOLDED:
			case Scalar.BLOCK_LITERAL: return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
			case Scalar.QUOTE_DOUBLE: return doubleQuotedString(ss.value, ctx);
			case Scalar.QUOTE_SINGLE: return singleQuotedString(ss.value, ctx);
			case Scalar.PLAIN: return plainString(ss, ctx, onComment, onChompKeep);
			default: return null;
		}
	};
	let res = _stringify(type);
	if (res === null) {
		const { defaultKeyType, defaultStringType } = ctx.options;
		const t = implicitKey && defaultKeyType || defaultStringType;
		res = _stringify(t);
		if (res === null) throw new Error(`Unsupported default string type ${t}`);
	}
	return res;
}
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringify.js
function createStringifyContext(doc, options) {
	const opt = Object.assign({
		blockQuote: true,
		commentString: stringifyComment,
		defaultKeyType: null,
		defaultStringType: "PLAIN",
		directives: null,
		doubleQuotedAsJSON: false,
		doubleQuotedMinMultiLineLength: 40,
		falseStr: "false",
		flowCollectionPadding: true,
		indentSeq: true,
		lineWidth: 80,
		minContentWidth: 20,
		nullStr: "null",
		simpleKeys: false,
		singleQuote: null,
		trailingComma: false,
		trueStr: "true",
		verifyAliasOrder: true
	}, doc.schema.toStringOptions, options);
	let inFlow;
	switch (opt.collectionStyle) {
		case "block":
			inFlow = false;
			break;
		case "flow":
			inFlow = true;
			break;
		default: inFlow = null;
	}
	return {
		anchors: /* @__PURE__ */ new Set(),
		doc,
		flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
		indent: "",
		indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
		inFlow,
		options: opt
	};
}
function getTagObject(tags, item) {
	if (item.tag) {
		const match = tags.filter((t) => t.tag === item.tag);
		if (match.length > 0) return match.find((t) => t.format === item.format) ?? match[0];
	}
	let tagObj = void 0;
	let obj;
	if (isScalar(item)) {
		obj = item.value;
		let match = tags.filter((t) => t.identify?.(obj));
		if (match.length > 1) {
			const testMatch = match.filter((t) => t.test);
			if (testMatch.length > 0) match = testMatch;
		}
		tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
	} else {
		obj = item;
		tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
	}
	if (!tagObj) {
		const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
		throw new Error(`Tag not resolved for ${name} value`);
	}
	return tagObj;
}
function stringifyProps(node, tagObj, { anchors, doc }) {
	if (!doc.directives) return "";
	const props = [];
	const anchor = (isScalar(node) || isCollection(node)) && node.anchor;
	if (anchor && anchorIsValid(anchor)) {
		anchors.add(anchor);
		props.push(`&${anchor}`);
	}
	const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
	if (tag) props.push(doc.directives.tagString(tag));
	return props.join(" ");
}
function stringify(item, ctx, onComment, onChompKeep) {
	if (isPair(item)) return item.toString(ctx, onComment, onChompKeep);
	if (isAlias(item)) {
		if (ctx.doc.directives) return item.toString(ctx);
		if (ctx.resolvedAliases?.has(item)) throw new TypeError(`Cannot stringify circular structure without alias nodes`);
		else {
			if (ctx.resolvedAliases) ctx.resolvedAliases.add(item);
			else ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
			item = item.resolve(ctx.doc);
		}
	}
	let tagObj = void 0;
	const node = isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
	tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
	const props = stringifyProps(node, tagObj, ctx);
	if (props.length > 0) ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
	const str = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : isScalar(node) ? stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
	if (!props) return str;
	return isScalar(node) || str[0] === "{" || str[0] === "[" ? `${props} ${str}` : `${props}\n${ctx.indent}${str}`;
}
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyPair.js
function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
	const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
	let keyComment = isNode(key) && key.comment || null;
	if (simpleKeys) {
		if (keyComment) throw new Error("With simple keys, key nodes cannot have comments");
		if (isCollection(key) || !isNode(key) && typeof key === "object") throw new Error("With simple keys, collection cannot be used as a key value");
	}
	let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || isCollection(key) || (isScalar(key) ? key.type === Scalar.BLOCK_FOLDED || key.type === Scalar.BLOCK_LITERAL : typeof key === "object"));
	ctx = Object.assign({}, ctx, {
		allNullValues: false,
		implicitKey: !explicitKey && (simpleKeys || !allNullValues),
		indent: indent + indentStep
	});
	let keyCommentDone = false;
	let chompKeep = false;
	let str = stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
	if (!explicitKey && !ctx.inFlow && str.length > 1024) {
		if (simpleKeys) throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
		explicitKey = true;
	}
	if (ctx.inFlow) {
		if (allNullValues || value == null) {
			if (keyCommentDone && onComment) onComment();
			return str === "" ? "?" : explicitKey ? `? ${str}` : str;
		}
	} else if (allNullValues && !simpleKeys || value == null && explicitKey) {
		str = `? ${str}`;
		if (keyComment && !keyCommentDone) str += lineComment(str, ctx.indent, commentString(keyComment));
		else if (chompKeep && onChompKeep) onChompKeep();
		return str;
	}
	if (keyCommentDone) keyComment = null;
	if (explicitKey) {
		if (keyComment) str += lineComment(str, ctx.indent, commentString(keyComment));
		str = `? ${str}\n${indent}:`;
	} else {
		str = `${str}:`;
		if (keyComment) str += lineComment(str, ctx.indent, commentString(keyComment));
	}
	let vsb, vcb, valueComment;
	if (isNode(value)) {
		vsb = !!value.spaceBefore;
		vcb = value.commentBefore;
		valueComment = value.comment;
	} else {
		vsb = false;
		vcb = null;
		valueComment = null;
		if (value && typeof value === "object") value = doc.createNode(value);
	}
	ctx.implicitKey = false;
	if (!explicitKey && !keyComment && isScalar(value)) ctx.indentAtStart = str.length + 1;
	chompKeep = false;
	if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && isSeq(value) && !value.flow && !value.tag && !value.anchor) ctx.indent = ctx.indent.substring(2);
	let valueCommentDone = false;
	const valueStr = stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
	let ws = " ";
	if (keyComment || vsb || vcb) {
		ws = vsb ? "\n" : "";
		if (vcb) {
			const cs = commentString(vcb);
			ws += `\n${indentComment(cs, ctx.indent)}`;
		}
		if (valueStr === "" && !ctx.inFlow) {
			if (ws === "\n" && valueComment) ws = "\n\n";
		} else ws += `\n${ctx.indent}`;
	} else if (!explicitKey && isCollection(value)) {
		const vs0 = valueStr[0];
		const nl0 = valueStr.indexOf("\n");
		const hasNewline = nl0 !== -1;
		const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
		if (hasNewline || !flow) {
			let hasPropsLine = false;
			if (hasNewline && (vs0 === "&" || vs0 === "!")) {
				let sp0 = valueStr.indexOf(" ");
				if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") sp0 = valueStr.indexOf(" ", sp0 + 1);
				if (sp0 === -1 || nl0 < sp0) hasPropsLine = true;
			}
			if (!hasPropsLine) ws = `\n${ctx.indent}`;
		}
	} else if (valueStr === "" || valueStr[0] === "\n") ws = "";
	str += ws + valueStr;
	if (ctx.inFlow) {
		if (valueCommentDone && onComment) onComment();
	} else if (valueComment && !valueCommentDone) str += lineComment(str, ctx.indent, commentString(valueComment));
	else if (chompKeep && onChompKeep) onChompKeep();
	return str;
}
//#endregion
//#region node_modules/yaml/browser/dist/log.js
function warn(logLevel, warning) {
	if (logLevel === "debug" || logLevel === "warn") console.warn(warning);
}
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/merge.js
const MERGE_KEY = "<<";
const merge = {
	identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
	default: "key",
	tag: "tag:yaml.org,2002:merge",
	test: /^<<$/,
	resolve: () => Object.assign(new Scalar(Symbol(MERGE_KEY)), { addToJSMap: addMergeToJSMap }),
	stringify: () => MERGE_KEY
};
const isMergeKey = (ctx, key) => (merge.identify(key) || isScalar(key) && (!key.type || key.type === Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default);
function addMergeToJSMap(ctx, map, value) {
	const source = resolveAliasValue(ctx, value);
	if (isSeq(source)) for (const it of source.items) mergeValue(ctx, map, it);
	else if (Array.isArray(source)) for (const it of source) mergeValue(ctx, map, it);
	else mergeValue(ctx, map, source);
}
function mergeValue(ctx, map, value) {
	const source = resolveAliasValue(ctx, value);
	if (!isMap(source)) throw new Error("Merge sources must be maps or map aliases");
	const srcMap = source.toJSON(null, ctx, Map);
	for (const [key, value] of srcMap) if (map instanceof Map) {
		if (!map.has(key)) map.set(key, value);
	} else if (map instanceof Set) map.add(key);
	else if (!Object.prototype.hasOwnProperty.call(map, key)) Object.defineProperty(map, key, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
	return map;
}
function resolveAliasValue(ctx, value) {
	return ctx && isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/addPairToJSMap.js
function addPairToJSMap(ctx, map, { key, value }) {
	if (isNode(key) && key.addToJSMap) key.addToJSMap(ctx, map, value);
	else if (isMergeKey(ctx, key)) addMergeToJSMap(ctx, map, value);
	else {
		const jsKey = toJS(key, "", ctx);
		if (map instanceof Map) map.set(jsKey, toJS(value, jsKey, ctx));
		else if (map instanceof Set) map.add(jsKey);
		else {
			const stringKey = stringifyKey(key, jsKey, ctx);
			const jsValue = toJS(value, stringKey, ctx);
			if (stringKey in map) Object.defineProperty(map, stringKey, {
				value: jsValue,
				writable: true,
				enumerable: true,
				configurable: true
			});
			else map[stringKey] = jsValue;
		}
	}
	return map;
}
function stringifyKey(key, jsKey, ctx) {
	if (jsKey === null) return "";
	if (typeof jsKey !== "object") return String(jsKey);
	if (isNode(key) && ctx?.doc) {
		const strCtx = createStringifyContext(ctx.doc, {});
		strCtx.anchors = /* @__PURE__ */ new Set();
		for (const node of ctx.anchors.keys()) strCtx.anchors.add(node.anchor);
		strCtx.inFlow = true;
		strCtx.inStringifyKey = true;
		const strKey = key.toString(strCtx);
		if (!ctx.mapKeyWarned) {
			let jsonStr = JSON.stringify(strKey);
			if (jsonStr.length > 40) jsonStr = jsonStr.substring(0, 36) + "...\"";
			warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
			ctx.mapKeyWarned = true;
		}
		return strKey;
	}
	return JSON.stringify(jsKey);
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/Pair.js
function createPair(key, value, ctx) {
	return new Pair(createNode(key, void 0, ctx), createNode(value, void 0, ctx));
}
var Pair = class Pair {
	constructor(key, value = null) {
		Object.defineProperty(this, NODE_TYPE, { value: PAIR });
		this.key = key;
		this.value = value;
	}
	clone(schema) {
		let { key, value } = this;
		if (isNode(key)) key = key.clone(schema);
		if (isNode(value)) value = value.clone(schema);
		return new Pair(key, value);
	}
	toJSON(_, ctx) {
		return addPairToJSMap(ctx, ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {}, this);
	}
	toString(ctx, onComment, onChompKeep) {
		return ctx?.doc ? stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyCollection.js
function stringifyCollection(collection, ctx, options) {
	return (ctx.inFlow ?? collection.flow ? stringifyFlowCollection : stringifyBlockCollection)(collection, ctx, options);
}
function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
	const { indent, options: { commentString } } = ctx;
	const itemCtx = Object.assign({}, ctx, {
		indent: itemIndent,
		type: null
	});
	let chompKeep = false;
	const lines = [];
	for (let i = 0; i < items.length; ++i) {
		const item = items[i];
		let comment = null;
		if (isNode(item)) {
			if (!chompKeep && item.spaceBefore) lines.push("");
			addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
			if (item.comment) comment = item.comment;
		} else if (isPair(item)) {
			const ik = isNode(item.key) ? item.key : null;
			if (ik) {
				if (!chompKeep && ik.spaceBefore) lines.push("");
				addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
			}
		}
		chompKeep = false;
		let str = stringify(item, itemCtx, () => comment = null, () => chompKeep = true);
		if (comment) str += lineComment(str, itemIndent, commentString(comment));
		if (chompKeep && comment) chompKeep = false;
		lines.push(blockItemPrefix + str);
	}
	let str;
	if (lines.length === 0) str = flowChars.start + flowChars.end;
	else {
		str = lines[0];
		for (let i = 1; i < lines.length; ++i) {
			const line = lines[i];
			str += line ? `\n${indent}${line}` : "\n";
		}
	}
	if (comment) {
		str += "\n" + indentComment(commentString(comment), indent);
		if (onComment) onComment();
	} else if (chompKeep && onChompKeep) onChompKeep();
	return str;
}
function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
	const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
	itemIndent += indentStep;
	const itemCtx = Object.assign({}, ctx, {
		indent: itemIndent,
		inFlow: true,
		type: null
	});
	let reqNewline = false;
	let linesAtValue = 0;
	const lines = [];
	for (let i = 0; i < items.length; ++i) {
		const item = items[i];
		let comment = null;
		if (isNode(item)) {
			if (item.spaceBefore) lines.push("");
			addCommentBefore(ctx, lines, item.commentBefore, false);
			if (item.comment) comment = item.comment;
		} else if (isPair(item)) {
			const ik = isNode(item.key) ? item.key : null;
			if (ik) {
				if (ik.spaceBefore) lines.push("");
				addCommentBefore(ctx, lines, ik.commentBefore, false);
				if (ik.comment) reqNewline = true;
			}
			const iv = isNode(item.value) ? item.value : null;
			if (iv) {
				if (iv.comment) comment = iv.comment;
				if (iv.commentBefore) reqNewline = true;
			} else if (item.value == null && ik?.comment) comment = ik.comment;
		}
		if (comment) reqNewline = true;
		let str = stringify(item, itemCtx, () => comment = null);
		reqNewline || (reqNewline = lines.length > linesAtValue || str.includes("\n"));
		if (i < items.length - 1) str += ",";
		else if (ctx.options.trailingComma) {
			if (ctx.options.lineWidth > 0) reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str.length + 2) > ctx.options.lineWidth);
			if (reqNewline) str += ",";
		}
		if (comment) str += lineComment(str, itemIndent, commentString(comment));
		lines.push(str);
		linesAtValue = lines.length;
	}
	const { start, end } = flowChars;
	if (lines.length === 0) return start + end;
	else {
		if (!reqNewline) {
			const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
			reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
		}
		if (reqNewline) {
			let str = start;
			for (const line of lines) str += line ? `\n${indentStep}${indent}${line}` : "\n";
			return `${str}\n${indent}${end}`;
		} else return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
	}
}
function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
	if (comment && chompKeep) comment = comment.replace(/^\n+/, "");
	if (comment) {
		const ic = indentComment(commentString(comment), indent);
		lines.push(ic.trimStart());
	}
}
//#endregion
//#region node_modules/yaml/browser/dist/nodes/YAMLMap.js
function findPair(items, key) {
	const k = isScalar(key) ? key.value : key;
	for (const it of items) if (isPair(it)) {
		if (it.key === key || it.key === k) return it;
		if (isScalar(it.key) && it.key.value === k) return it;
	}
}
var YAMLMap = class extends Collection {
	static get tagName() {
		return "tag:yaml.org,2002:map";
	}
	constructor(schema) {
		super(MAP, schema);
		this.items = [];
	}
	/**
	* A generic collection parsing method that can be extended
	* to other node classes that inherit from YAMLMap
	*/
	static from(schema, obj, ctx) {
		const { keepUndefined, replacer } = ctx;
		const map = new this(schema);
		const add = (key, value) => {
			if (typeof replacer === "function") value = replacer.call(obj, key, value);
			else if (Array.isArray(replacer) && !replacer.includes(key)) return;
			if (value !== void 0 || keepUndefined) map.items.push(createPair(key, value, ctx));
		};
		if (obj instanceof Map) for (const [key, value] of obj) add(key, value);
		else if (obj && typeof obj === "object") for (const key of Object.keys(obj)) add(key, obj[key]);
		if (typeof schema.sortMapEntries === "function") map.items.sort(schema.sortMapEntries);
		return map;
	}
	/**
	* Adds a value to the collection.
	*
	* @param overwrite - If not set `true`, using a key that is already in the
	*   collection will throw. Otherwise, overwrites the previous value.
	*/
	add(pair, overwrite) {
		let _pair;
		if (isPair(pair)) _pair = pair;
		else if (!pair || typeof pair !== "object" || !("key" in pair)) _pair = new Pair(pair, pair?.value);
		else _pair = new Pair(pair.key, pair.value);
		const prev = findPair(this.items, _pair.key);
		const sortEntries = this.schema?.sortMapEntries;
		if (prev) {
			if (!overwrite) throw new Error(`Key ${_pair.key} already set`);
			if (isScalar(prev.value) && isScalarValue(_pair.value)) prev.value.value = _pair.value;
			else prev.value = _pair.value;
		} else if (sortEntries) {
			const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
			if (i === -1) this.items.push(_pair);
			else this.items.splice(i, 0, _pair);
		} else this.items.push(_pair);
	}
	delete(key) {
		const it = findPair(this.items, key);
		if (!it) return false;
		return this.items.splice(this.items.indexOf(it), 1).length > 0;
	}
	get(key, keepScalar) {
		const node = findPair(this.items, key)?.value;
		return (!keepScalar && isScalar(node) ? node.value : node) ?? void 0;
	}
	has(key) {
		return !!findPair(this.items, key);
	}
	set(key, value) {
		this.add(new Pair(key, value), true);
	}
	/**
	* @param ctx - Conversion context, originally set in Document#toJS()
	* @param {Class} Type - If set, forces the returned collection type
	* @returns Instance of Type, Map, or Object
	*/
	toJSON(_, ctx, Type) {
		const map = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
		if (ctx?.onCreate) ctx.onCreate(map);
		for (const item of this.items) addPairToJSMap(ctx, map, item);
		return map;
	}
	toString(ctx, onComment, onChompKeep) {
		if (!ctx) return JSON.stringify(this);
		for (const item of this.items) if (!isPair(item)) throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
		if (!ctx.allNullValues && this.hasAllNullValues(false)) ctx = Object.assign({}, ctx, { allNullValues: true });
		return stringifyCollection(this, ctx, {
			blockItemPrefix: "",
			flowChars: {
				start: "{",
				end: "}"
			},
			itemIndent: ctx.indent || "",
			onChompKeep,
			onComment
		});
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/common/map.js
const map = {
	collection: "map",
	default: true,
	nodeClass: YAMLMap,
	tag: "tag:yaml.org,2002:map",
	resolve(map, onError) {
		if (!isMap(map)) onError("Expected a mapping for this tag");
		return map;
	},
	createNode: (schema, obj, ctx) => YAMLMap.from(schema, obj, ctx)
};
//#endregion
//#region node_modules/yaml/browser/dist/nodes/YAMLSeq.js
var YAMLSeq = class extends Collection {
	static get tagName() {
		return "tag:yaml.org,2002:seq";
	}
	constructor(schema) {
		super(SEQ, schema);
		this.items = [];
	}
	add(value) {
		this.items.push(value);
	}
	/**
	* Removes a value from the collection.
	*
	* `key` must contain a representation of an integer for this to succeed.
	* It may be wrapped in a `Scalar`.
	*
	* @returns `true` if the item was found and removed.
	*/
	delete(key) {
		const idx = asItemIndex(key);
		if (typeof idx !== "number") return false;
		return this.items.splice(idx, 1).length > 0;
	}
	get(key, keepScalar) {
		const idx = asItemIndex(key);
		if (typeof idx !== "number") return void 0;
		const it = this.items[idx];
		return !keepScalar && isScalar(it) ? it.value : it;
	}
	/**
	* Checks if the collection includes a value with the key `key`.
	*
	* `key` must contain a representation of an integer for this to succeed.
	* It may be wrapped in a `Scalar`.
	*/
	has(key) {
		const idx = asItemIndex(key);
		return typeof idx === "number" && idx < this.items.length;
	}
	/**
	* Sets a value in this collection. For `!!set`, `value` needs to be a
	* boolean to add/remove the item from the set.
	*
	* If `key` does not contain a representation of an integer, this will throw.
	* It may be wrapped in a `Scalar`.
	*/
	set(key, value) {
		const idx = asItemIndex(key);
		if (typeof idx !== "number") throw new Error(`Expected a valid index, not ${key}.`);
		const prev = this.items[idx];
		if (isScalar(prev) && isScalarValue(value)) prev.value = value;
		else this.items[idx] = value;
	}
	toJSON(_, ctx) {
		const seq = [];
		if (ctx?.onCreate) ctx.onCreate(seq);
		let i = 0;
		for (const item of this.items) seq.push(toJS(item, String(i++), ctx));
		return seq;
	}
	toString(ctx, onComment, onChompKeep) {
		if (!ctx) return JSON.stringify(this);
		return stringifyCollection(this, ctx, {
			blockItemPrefix: "- ",
			flowChars: {
				start: "[",
				end: "]"
			},
			itemIndent: (ctx.indent || "") + "  ",
			onChompKeep,
			onComment
		});
	}
	static from(schema, obj, ctx) {
		const { replacer } = ctx;
		const seq = new this(schema);
		if (obj && Symbol.iterator in Object(obj)) {
			let i = 0;
			for (let it of obj) {
				if (typeof replacer === "function") {
					const key = obj instanceof Set ? it : String(i++);
					it = replacer.call(obj, key, it);
				}
				seq.items.push(createNode(it, void 0, ctx));
			}
		}
		return seq;
	}
};
function asItemIndex(key) {
	let idx = isScalar(key) ? key.value : key;
	if (idx && typeof idx === "string") idx = Number(idx);
	return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
}
//#endregion
//#region node_modules/yaml/browser/dist/schema/common/seq.js
const seq = {
	collection: "seq",
	default: true,
	nodeClass: YAMLSeq,
	tag: "tag:yaml.org,2002:seq",
	resolve(seq, onError) {
		if (!isSeq(seq)) onError("Expected a sequence for this tag");
		return seq;
	},
	createNode: (schema, obj, ctx) => YAMLSeq.from(schema, obj, ctx)
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/common/string.js
const string = {
	identify: (value) => typeof value === "string",
	default: true,
	tag: "tag:yaml.org,2002:str",
	resolve: (str) => str,
	stringify(item, ctx, onComment, onChompKeep) {
		ctx = Object.assign({ actualString: true }, ctx);
		return stringifyString(item, ctx, onComment, onChompKeep);
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/common/null.js
const nullTag = {
	identify: (value) => value == null,
	createNode: () => new Scalar(null),
	default: true,
	tag: "tag:yaml.org,2002:null",
	test: /^(?:~|[Nn]ull|NULL)?$/,
	resolve: () => new Scalar(null),
	stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/core/bool.js
const boolTag = {
	identify: (value) => typeof value === "boolean",
	default: true,
	tag: "tag:yaml.org,2002:bool",
	test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
	resolve: (str) => new Scalar(str[0] === "t" || str[0] === "T"),
	stringify({ source, value }, ctx) {
		if (source && boolTag.test.test(source)) {
			if (value === (source[0] === "t" || source[0] === "T")) return source;
		}
		return value ? ctx.options.trueStr : ctx.options.falseStr;
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyNumber.js
function stringifyNumber({ format, minFractionDigits, tag, value }) {
	if (typeof value === "bigint") return String(value);
	const num = typeof value === "number" ? value : Number(value);
	if (!isFinite(num)) return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
	let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
	if (!format && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
		let i = n.indexOf(".");
		if (i < 0) {
			i = n.length;
			n += ".";
		}
		let d = minFractionDigits - (n.length - i - 1);
		while (d-- > 0) n += "0";
	}
	return n;
}
//#endregion
//#region node_modules/yaml/browser/dist/schema/core/float.js
const floatNaN$1 = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
	resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
	stringify: stringifyNumber
};
const floatExp$1 = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	format: "EXP",
	test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
	resolve: (str) => parseFloat(str),
	stringify(node) {
		const num = Number(node.value);
		return isFinite(num) ? num.toExponential() : stringifyNumber(node);
	}
};
const float$1 = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
	resolve(str) {
		const node = new Scalar(parseFloat(str));
		const dot = str.indexOf(".");
		if (dot !== -1 && str[str.length - 1] === "0") node.minFractionDigits = str.length - dot - 1;
		return node;
	},
	stringify: stringifyNumber
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/core/int.js
const intIdentify$2 = (value) => typeof value === "bigint" || Number.isInteger(value);
const intResolve$1 = (str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix);
function intStringify$1(node, radix, prefix) {
	const { value } = node;
	if (intIdentify$2(value) && value >= 0) return prefix + value.toString(radix);
	return stringifyNumber(node);
}
const intOct$1 = {
	identify: (value) => intIdentify$2(value) && value >= 0,
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "OCT",
	test: /^0o[0-7]+$/,
	resolve: (str, _onError, opt) => intResolve$1(str, 2, 8, opt),
	stringify: (node) => intStringify$1(node, 8, "0o")
};
const int$1 = {
	identify: intIdentify$2,
	default: true,
	tag: "tag:yaml.org,2002:int",
	test: /^[-+]?[0-9]+$/,
	resolve: (str, _onError, opt) => intResolve$1(str, 0, 10, opt),
	stringify: stringifyNumber
};
const intHex$1 = {
	identify: (value) => intIdentify$2(value) && value >= 0,
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "HEX",
	test: /^0x[0-9a-fA-F]+$/,
	resolve: (str, _onError, opt) => intResolve$1(str, 2, 16, opt),
	stringify: (node) => intStringify$1(node, 16, "0x")
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/core/schema.js
const schema$2 = [
	map,
	seq,
	string,
	nullTag,
	boolTag,
	intOct$1,
	int$1,
	intHex$1,
	floatNaN$1,
	floatExp$1,
	float$1
];
//#endregion
//#region node_modules/yaml/browser/dist/schema/json/schema.js
function intIdentify$1(value) {
	return typeof value === "bigint" || Number.isInteger(value);
}
const stringifyJSON = ({ value }) => JSON.stringify(value);
const jsonScalars = [
	{
		identify: (value) => typeof value === "string",
		default: true,
		tag: "tag:yaml.org,2002:str",
		resolve: (str) => str,
		stringify: stringifyJSON
	},
	{
		identify: (value) => value == null,
		createNode: () => new Scalar(null),
		default: true,
		tag: "tag:yaml.org,2002:null",
		test: /^null$/,
		resolve: () => null,
		stringify: stringifyJSON
	},
	{
		identify: (value) => typeof value === "boolean",
		default: true,
		tag: "tag:yaml.org,2002:bool",
		test: /^true$|^false$/,
		resolve: (str) => str === "true",
		stringify: stringifyJSON
	},
	{
		identify: intIdentify$1,
		default: true,
		tag: "tag:yaml.org,2002:int",
		test: /^-?(?:0|[1-9][0-9]*)$/,
		resolve: (str, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str, 10),
		stringify: ({ value }) => intIdentify$1(value) ? value.toString() : JSON.stringify(value)
	},
	{
		identify: (value) => typeof value === "number",
		default: true,
		tag: "tag:yaml.org,2002:float",
		test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
		resolve: (str) => parseFloat(str),
		stringify: stringifyJSON
	}
];
const schema$1 = [map, seq].concat(jsonScalars, {
	default: true,
	tag: "",
	test: /^/,
	resolve(str, onError) {
		onError(`Unresolved plain scalar ${JSON.stringify(str)}`);
		return str;
	}
});
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/binary.js
const binary = {
	identify: (value) => value instanceof Uint8Array,
	default: false,
	tag: "tag:yaml.org,2002:binary",
	/**
	* Returns a Buffer in node and an Uint8Array in browsers
	*
	* To use the resulting buffer as an image, you'll want to do something like:
	*
	*   const blob = new Blob([buffer], { type: 'image/jpeg' })
	*   document.querySelector('#photo').src = URL.createObjectURL(blob)
	*/
	resolve(src, onError) {
		if (typeof atob === "function") {
			const str = atob(src.replace(/[\n\r]/g, ""));
			const buffer = new Uint8Array(str.length);
			for (let i = 0; i < str.length; ++i) buffer[i] = str.charCodeAt(i);
			return buffer;
		} else {
			onError("This environment does not support reading binary tags; either Buffer or atob is required");
			return src;
		}
	},
	stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
		if (!value) return "";
		const buf = value;
		let str;
		if (typeof btoa === "function") {
			let s = "";
			for (let i = 0; i < buf.length; ++i) s += String.fromCharCode(buf[i]);
			str = btoa(s);
		} else throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
		type ?? (type = Scalar.BLOCK_LITERAL);
		if (type !== Scalar.QUOTE_DOUBLE) {
			const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
			const n = Math.ceil(str.length / lineWidth);
			const lines = new Array(n);
			for (let i = 0, o = 0; i < n; ++i, o += lineWidth) lines[i] = str.substr(o, lineWidth);
			str = lines.join(type === Scalar.BLOCK_LITERAL ? "\n" : " ");
		}
		return stringifyString({
			comment,
			type,
			value: str
		}, ctx, onComment, onChompKeep);
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/pairs.js
function resolvePairs(seq, onError) {
	if (isSeq(seq)) for (let i = 0; i < seq.items.length; ++i) {
		let item = seq.items[i];
		if (isPair(item)) continue;
		else if (isMap(item)) {
			if (item.items.length > 1) onError("Each pair must have its own sequence indicator");
			const pair = item.items[0] || new Pair(new Scalar(null));
			if (item.commentBefore) pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}\n${pair.key.commentBefore}` : item.commentBefore;
			if (item.comment) {
				const cn = pair.value ?? pair.key;
				cn.comment = cn.comment ? `${item.comment}\n${cn.comment}` : item.comment;
			}
			item = pair;
		}
		seq.items[i] = isPair(item) ? item : new Pair(item);
	}
	else onError("Expected a sequence for this tag");
	return seq;
}
function createPairs(schema, iterable, ctx) {
	const { replacer } = ctx;
	const pairs = new YAMLSeq(schema);
	pairs.tag = "tag:yaml.org,2002:pairs";
	let i = 0;
	if (iterable && Symbol.iterator in Object(iterable)) for (let it of iterable) {
		if (typeof replacer === "function") it = replacer.call(iterable, String(i++), it);
		let key, value;
		if (Array.isArray(it)) {
			if (it.length === 2) {
				key = it[0];
				value = it[1];
			} else throw new TypeError(`Expected [key, value] tuple: ${it}`);
		} else if (it && it instanceof Object) {
			const keys = Object.keys(it);
			if (keys.length === 1) {
				key = keys[0];
				value = it[key];
			} else throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
		} else key = it;
		pairs.items.push(createPair(key, value, ctx));
	}
	return pairs;
}
const pairs = {
	collection: "seq",
	default: false,
	tag: "tag:yaml.org,2002:pairs",
	resolve: resolvePairs,
	createNode: createPairs
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/omap.js
var YAMLOMap = class YAMLOMap extends YAMLSeq {
	constructor() {
		super();
		this.add = YAMLMap.prototype.add.bind(this);
		this.delete = YAMLMap.prototype.delete.bind(this);
		this.get = YAMLMap.prototype.get.bind(this);
		this.has = YAMLMap.prototype.has.bind(this);
		this.set = YAMLMap.prototype.set.bind(this);
		this.tag = YAMLOMap.tag;
	}
	/**
	* If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
	* but TypeScript won't allow widening the signature of a child method.
	*/
	toJSON(_, ctx) {
		if (!ctx) return super.toJSON(_);
		const map = /* @__PURE__ */ new Map();
		if (ctx?.onCreate) ctx.onCreate(map);
		for (const pair of this.items) {
			let key, value;
			if (isPair(pair)) {
				key = toJS(pair.key, "", ctx);
				value = toJS(pair.value, key, ctx);
			} else key = toJS(pair, "", ctx);
			if (map.has(key)) throw new Error("Ordered maps must not include duplicate keys");
			map.set(key, value);
		}
		return map;
	}
	static from(schema, iterable, ctx) {
		const pairs = createPairs(schema, iterable, ctx);
		const omap = new this();
		omap.items = pairs.items;
		return omap;
	}
};
YAMLOMap.tag = "tag:yaml.org,2002:omap";
const omap = {
	collection: "seq",
	identify: (value) => value instanceof Map,
	nodeClass: YAMLOMap,
	default: false,
	tag: "tag:yaml.org,2002:omap",
	resolve(seq, onError) {
		const pairs = resolvePairs(seq, onError);
		const seenKeys = [];
		for (const { key } of pairs.items) if (isScalar(key)) {
			if (seenKeys.includes(key.value)) onError(`Ordered maps must not include duplicate keys: ${key.value}`);
			else seenKeys.push(key.value);
		}
		return Object.assign(new YAMLOMap(), pairs);
	},
	createNode: (schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx)
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/bool.js
function boolStringify({ value, source }, ctx) {
	if (source && (value ? trueTag : falseTag).test.test(source)) return source;
	return value ? ctx.options.trueStr : ctx.options.falseStr;
}
const trueTag = {
	identify: (value) => value === true,
	default: true,
	tag: "tag:yaml.org,2002:bool",
	test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
	resolve: () => new Scalar(true),
	stringify: boolStringify
};
const falseTag = {
	identify: (value) => value === false,
	default: true,
	tag: "tag:yaml.org,2002:bool",
	test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
	resolve: () => new Scalar(false),
	stringify: boolStringify
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/float.js
const floatNaN = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
	resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
	stringify: stringifyNumber
};
const floatExp = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	format: "EXP",
	test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
	resolve: (str) => parseFloat(str.replace(/_/g, "")),
	stringify(node) {
		const num = Number(node.value);
		return isFinite(num) ? num.toExponential() : stringifyNumber(node);
	}
};
const float = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
	resolve(str) {
		const node = new Scalar(parseFloat(str.replace(/_/g, "")));
		const dot = str.indexOf(".");
		if (dot !== -1) {
			const f = str.substring(dot + 1).replace(/_/g, "");
			if (f[f.length - 1] === "0") node.minFractionDigits = f.length;
		}
		return node;
	},
	stringify: stringifyNumber
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/int.js
const intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
function intResolve(str, offset, radix, { intAsBigInt }) {
	const sign = str[0];
	if (sign === "-" || sign === "+") offset += 1;
	str = str.substring(offset).replace(/_/g, "");
	if (intAsBigInt) {
		switch (radix) {
			case 2:
				str = `0b${str}`;
				break;
			case 8:
				str = `0o${str}`;
				break;
			case 16: str = `0x${str}`;
		}
		const n = BigInt(str);
		return sign === "-" ? BigInt(-1) * n : n;
	}
	const n = parseInt(str, radix);
	return sign === "-" ? -1 * n : n;
}
function intStringify(node, radix, prefix) {
	const { value } = node;
	if (intIdentify(value)) {
		const str = value.toString(radix);
		return value < 0 ? "-" + prefix + str.substr(1) : prefix + str;
	}
	return stringifyNumber(node);
}
const intBin = {
	identify: intIdentify,
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "BIN",
	test: /^[-+]?0b[0-1_]+$/,
	resolve: (str, _onError, opt) => intResolve(str, 2, 2, opt),
	stringify: (node) => intStringify(node, 2, "0b")
};
const intOct = {
	identify: intIdentify,
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "OCT",
	test: /^[-+]?0[0-7_]+$/,
	resolve: (str, _onError, opt) => intResolve(str, 1, 8, opt),
	stringify: (node) => intStringify(node, 8, "0")
};
const int = {
	identify: intIdentify,
	default: true,
	tag: "tag:yaml.org,2002:int",
	test: /^[-+]?[0-9][0-9_]*$/,
	resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
	stringify: stringifyNumber
};
const intHex = {
	identify: intIdentify,
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "HEX",
	test: /^[-+]?0x[0-9a-fA-F_]+$/,
	resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
	stringify: (node) => intStringify(node, 16, "0x")
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/set.js
var YAMLSet = class YAMLSet extends YAMLMap {
	constructor(schema) {
		super(schema);
		this.tag = YAMLSet.tag;
	}
	add(key) {
		let pair;
		if (isPair(key)) pair = key;
		else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null) pair = new Pair(key.key, null);
		else pair = new Pair(key, null);
		if (!findPair(this.items, pair.key)) this.items.push(pair);
	}
	/**
	* If `keepPair` is `true`, returns the Pair matching `key`.
	* Otherwise, returns the value of that Pair's key.
	*/
	get(key, keepPair) {
		const pair = findPair(this.items, key);
		return !keepPair && isPair(pair) ? isScalar(pair.key) ? pair.key.value : pair.key : pair;
	}
	set(key, value) {
		if (typeof value !== "boolean") throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
		const prev = findPair(this.items, key);
		if (prev && !value) this.items.splice(this.items.indexOf(prev), 1);
		else if (!prev && value) this.items.push(new Pair(key));
	}
	toJSON(_, ctx) {
		return super.toJSON(_, ctx, Set);
	}
	toString(ctx, onComment, onChompKeep) {
		if (!ctx) return JSON.stringify(this);
		if (this.hasAllNullValues(true)) return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
		else throw new Error("Set items must all have null values");
	}
	static from(schema, iterable, ctx) {
		const { replacer } = ctx;
		const set = new this(schema);
		if (iterable && Symbol.iterator in Object(iterable)) for (let value of iterable) {
			if (typeof replacer === "function") value = replacer.call(iterable, value, value);
			set.items.push(createPair(value, null, ctx));
		}
		return set;
	}
};
YAMLSet.tag = "tag:yaml.org,2002:set";
const set = {
	collection: "map",
	identify: (value) => value instanceof Set,
	nodeClass: YAMLSet,
	default: false,
	tag: "tag:yaml.org,2002:set",
	createNode: (schema, iterable, ctx) => YAMLSet.from(schema, iterable, ctx),
	resolve(map, onError) {
		if (isMap(map)) {
			if (map.hasAllNullValues(true)) return Object.assign(new YAMLSet(), map);
			else onError("Set items must all have null values");
		} else onError("Expected a mapping for this tag");
		return map;
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/timestamp.js
/** Internal types handle bigint as number, because TS can't figure it out. */
function parseSexagesimal(str, asBigInt) {
	const sign = str[0];
	const parts = sign === "-" || sign === "+" ? str.substring(1) : str;
	const num = (n) => asBigInt ? BigInt(n) : Number(n);
	const res = parts.replace(/_/g, "").split(":").reduce((res, p) => res * num(60) + num(p), num(0));
	return sign === "-" ? num(-1) * res : res;
}
/**
* hhhh:mm:ss.sss
*
* Internal types handle bigint as number, because TS can't figure it out.
*/
function stringifySexagesimal(node) {
	let { value } = node;
	let num = (n) => n;
	if (typeof value === "bigint") num = (n) => BigInt(n);
	else if (isNaN(value) || !isFinite(value)) return stringifyNumber(node);
	let sign = "";
	if (value < 0) {
		sign = "-";
		value *= num(-1);
	}
	const _60 = num(60);
	const parts = [value % _60];
	if (value < 60) parts.unshift(0);
	else {
		value = (value - parts[0]) / _60;
		parts.unshift(value % _60);
		if (value >= 60) {
			value = (value - parts[0]) / _60;
			parts.unshift(value);
		}
	}
	return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
}
const intTime = {
	identify: (value) => typeof value === "bigint" || Number.isInteger(value),
	default: true,
	tag: "tag:yaml.org,2002:int",
	format: "TIME",
	test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
	resolve: (str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt),
	stringify: stringifySexagesimal
};
const floatTime = {
	identify: (value) => typeof value === "number",
	default: true,
	tag: "tag:yaml.org,2002:float",
	format: "TIME",
	test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
	resolve: (str) => parseSexagesimal(str, false),
	stringify: stringifySexagesimal
};
const timestamp = {
	identify: (value) => value instanceof Date,
	default: true,
	tag: "tag:yaml.org,2002:timestamp",
	test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
	resolve(str) {
		const match = str.match(timestamp.test);
		if (!match) throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
		const [, year, month, day, hour, minute, second] = match.map(Number);
		const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
		let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
		const tz = match[8];
		if (tz && tz !== "Z") {
			let d = parseSexagesimal(tz, false);
			if (Math.abs(d) < 30) d *= 60;
			date -= 6e4 * d;
		}
		return new Date(date);
	},
	stringify: ({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? ""
};
//#endregion
//#region node_modules/yaml/browser/dist/schema/yaml-1.1/schema.js
const schema = [
	map,
	seq,
	string,
	nullTag,
	trueTag,
	falseTag,
	intBin,
	intOct,
	int,
	intHex,
	floatNaN,
	floatExp,
	float,
	binary,
	merge,
	omap,
	pairs,
	set,
	intTime,
	floatTime,
	timestamp
];
//#endregion
//#region node_modules/yaml/browser/dist/schema/tags.js
const schemas = /* @__PURE__ */ new Map([
	["core", schema$2],
	["failsafe", [
		map,
		seq,
		string
	]],
	["json", schema$1],
	["yaml11", schema],
	["yaml-1.1", schema]
]);
const tagsByName = {
	binary,
	bool: boolTag,
	float: float$1,
	floatExp: floatExp$1,
	floatNaN: floatNaN$1,
	floatTime,
	int: int$1,
	intHex: intHex$1,
	intOct: intOct$1,
	intTime,
	map,
	merge,
	null: nullTag,
	omap,
	pairs,
	seq,
	set,
	timestamp
};
const coreKnownTags = {
	"tag:yaml.org,2002:binary": binary,
	"tag:yaml.org,2002:merge": merge,
	"tag:yaml.org,2002:omap": omap,
	"tag:yaml.org,2002:pairs": pairs,
	"tag:yaml.org,2002:set": set,
	"tag:yaml.org,2002:timestamp": timestamp
};
function getTags(customTags, schemaName, addMergeTag) {
	const schemaTags = schemas.get(schemaName);
	if (schemaTags && !customTags) return addMergeTag && !schemaTags.includes(merge) ? schemaTags.concat(merge) : schemaTags.slice();
	let tags = schemaTags;
	if (!tags) {
		if (Array.isArray(customTags)) tags = [];
		else {
			const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
			throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
		}
	}
	if (Array.isArray(customTags)) for (const tag of customTags) tags = tags.concat(tag);
	else if (typeof customTags === "function") tags = customTags(tags.slice());
	if (addMergeTag) tags = tags.concat(merge);
	return tags.reduce((tags, tag) => {
		const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
		if (!tagObj) {
			const tagName = JSON.stringify(tag);
			const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
			throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
		}
		if (!tags.includes(tagObj)) tags.push(tagObj);
		return tags;
	}, []);
}
//#endregion
//#region node_modules/yaml/browser/dist/schema/Schema.js
const sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
var Schema = class Schema {
	constructor({ compat, customTags, merge, resolveKnownTags, schema, sortMapEntries, toStringDefaults }) {
		this.compat = Array.isArray(compat) ? getTags(compat, "compat") : compat ? getTags(null, compat) : null;
		this.name = typeof schema === "string" && schema || "core";
		this.knownTags = resolveKnownTags ? coreKnownTags : {};
		this.tags = getTags(customTags, this.name, merge);
		this.toStringOptions = toStringDefaults ?? null;
		Object.defineProperty(this, MAP, { value: map });
		Object.defineProperty(this, SCALAR$1, { value: string });
		Object.defineProperty(this, SEQ, { value: seq });
		this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
	}
	clone() {
		const copy = Object.create(Schema.prototype, Object.getOwnPropertyDescriptors(this));
		copy.tags = this.tags.slice();
		return copy;
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/stringify/stringifyDocument.js
function stringifyDocument(doc, options) {
	const lines = [];
	let hasDirectives = options.directives === true;
	if (options.directives !== false && doc.directives) {
		const dir = doc.directives.toString(doc);
		if (dir) {
			lines.push(dir);
			hasDirectives = true;
		} else if (doc.directives.docStart) hasDirectives = true;
	}
	if (hasDirectives) lines.push("---");
	const ctx = createStringifyContext(doc, options);
	const { commentString } = ctx.options;
	if (doc.commentBefore) {
		if (lines.length !== 1) lines.unshift("");
		const cs = commentString(doc.commentBefore);
		lines.unshift(indentComment(cs, ""));
	}
	let chompKeep = false;
	let contentComment = null;
	if (doc.contents) {
		if (isNode(doc.contents)) {
			if (doc.contents.spaceBefore && hasDirectives) lines.push("");
			if (doc.contents.commentBefore) {
				const cs = commentString(doc.contents.commentBefore);
				lines.push(indentComment(cs, ""));
			}
			ctx.forceBlockIndent = !!doc.comment;
			contentComment = doc.contents.comment;
		}
		const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
		let body = stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
		if (contentComment) body += lineComment(body, "", commentString(contentComment));
		if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") lines[lines.length - 1] = `--- ${body}`;
		else lines.push(body);
	} else lines.push(stringify(doc.contents, ctx));
	if (doc.directives?.docEnd) {
		if (doc.comment) {
			const cs = commentString(doc.comment);
			if (cs.includes("\n")) {
				lines.push("...");
				lines.push(indentComment(cs, ""));
			} else lines.push(`... ${cs}`);
		} else lines.push("...");
	} else {
		let dc = doc.comment;
		if (dc && chompKeep) dc = dc.replace(/^\n+/, "");
		if (dc) {
			if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "") lines.push("");
			lines.push(indentComment(commentString(dc), ""));
		}
	}
	return lines.join("\n") + "\n";
}
//#endregion
//#region node_modules/yaml/browser/dist/doc/Document.js
var Document = class Document {
	constructor(value, replacer, options) {
		/** A comment before this Document */
		this.commentBefore = null;
		/** A comment immediately after this Document */
		this.comment = null;
		/** Errors encountered during parsing. */
		this.errors = [];
		/** Warnings encountered during parsing. */
		this.warnings = [];
		Object.defineProperty(this, NODE_TYPE, { value: DOC });
		let _replacer = null;
		if (typeof replacer === "function" || Array.isArray(replacer)) _replacer = replacer;
		else if (options === void 0 && replacer) {
			options = replacer;
			replacer = void 0;
		}
		const opt = Object.assign({
			intAsBigInt: false,
			keepSourceTokens: false,
			logLevel: "warn",
			prettyErrors: true,
			strict: true,
			stringKeys: false,
			uniqueKeys: true,
			version: "1.2"
		}, options);
		this.options = opt;
		let { version } = opt;
		if (options?._directives) {
			this.directives = options._directives.atDocument();
			if (this.directives.yaml.explicit) version = this.directives.yaml.version;
		} else this.directives = new Directives({ version });
		this.setSchema(version, options);
		this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
	}
	/**
	* Create a deep copy of this Document and its contents.
	*
	* Custom Node values that inherit from `Object` still refer to their original instances.
	*/
	clone() {
		const copy = Object.create(Document.prototype, { [NODE_TYPE]: { value: DOC } });
		copy.commentBefore = this.commentBefore;
		copy.comment = this.comment;
		copy.errors = this.errors.slice();
		copy.warnings = this.warnings.slice();
		copy.options = Object.assign({}, this.options);
		if (this.directives) copy.directives = this.directives.clone();
		copy.schema = this.schema.clone();
		copy.contents = isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
		if (this.range) copy.range = this.range.slice();
		return copy;
	}
	/** Adds a value to the document. */
	add(value) {
		if (assertCollection(this.contents)) this.contents.add(value);
	}
	/** Adds a value to the document. */
	addIn(path, value) {
		if (assertCollection(this.contents)) this.contents.addIn(path, value);
	}
	/**
	* Create a new `Alias` node, ensuring that the target `node` has the required anchor.
	*
	* If `node` already has an anchor, `name` is ignored.
	* Otherwise, the `node.anchor` value will be set to `name`,
	* or if an anchor with that name is already present in the document,
	* `name` will be used as a prefix for a new unique anchor.
	* If `name` is undefined, the generated anchor will use 'a' as a prefix.
	*/
	createAlias(node, name) {
		if (!node.anchor) {
			const prev = anchorNames(this);
			node.anchor = !name || prev.has(name) ? findNewAnchor(name || "a", prev) : name;
		}
		return new Alias(node.anchor);
	}
	createNode(value, replacer, options) {
		let _replacer = void 0;
		if (typeof replacer === "function") {
			value = replacer.call({ "": value }, "", value);
			_replacer = replacer;
		} else if (Array.isArray(replacer)) {
			const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
			const asStr = replacer.filter(keyToStr).map(String);
			if (asStr.length > 0) replacer = replacer.concat(asStr);
			_replacer = replacer;
		} else if (options === void 0 && replacer) {
			options = replacer;
			replacer = void 0;
		}
		const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
		const { onAnchor, setAnchors, sourceObjects } = createNodeAnchors(this, anchorPrefix || "a");
		const ctx = {
			aliasDuplicateObjects: aliasDuplicateObjects ?? true,
			keepUndefined: keepUndefined ?? false,
			onAnchor,
			onTagObj,
			replacer: _replacer,
			schema: this.schema,
			sourceObjects
		};
		const node = createNode(value, tag, ctx);
		if (flow && isCollection(node)) node.flow = true;
		setAnchors();
		return node;
	}
	/**
	* Convert a key and a value into a `Pair` using the current schema,
	* recursively wrapping all values as `Scalar` or `Collection` nodes.
	*/
	createPair(key, value, options = {}) {
		return new Pair(this.createNode(key, null, options), this.createNode(value, null, options));
	}
	/**
	* Removes a value from the document.
	* @returns `true` if the item was found and removed.
	*/
	delete(key) {
		return assertCollection(this.contents) ? this.contents.delete(key) : false;
	}
	/**
	* Removes a value from the document.
	* @returns `true` if the item was found and removed.
	*/
	deleteIn(path) {
		if (isEmptyPath(path)) {
			if (this.contents == null) return false;
			this.contents = null;
			return true;
		}
		return assertCollection(this.contents) ? this.contents.deleteIn(path) : false;
	}
	/**
	* Returns item at `key`, or `undefined` if not found. By default unwraps
	* scalar values from their surrounding node; to disable set `keepScalar` to
	* `true` (collections are always returned intact).
	*/
	get(key, keepScalar) {
		return isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
	}
	/**
	* Returns item at `path`, or `undefined` if not found. By default unwraps
	* scalar values from their surrounding node; to disable set `keepScalar` to
	* `true` (collections are always returned intact).
	*/
	getIn(path, keepScalar) {
		if (isEmptyPath(path)) return !keepScalar && isScalar(this.contents) ? this.contents.value : this.contents;
		return isCollection(this.contents) ? this.contents.getIn(path, keepScalar) : void 0;
	}
	/**
	* Checks if the document includes a value with the key `key`.
	*/
	has(key) {
		return isCollection(this.contents) ? this.contents.has(key) : false;
	}
	/**
	* Checks if the document includes a value at `path`.
	*/
	hasIn(path) {
		if (isEmptyPath(path)) return this.contents !== void 0;
		return isCollection(this.contents) ? this.contents.hasIn(path) : false;
	}
	/**
	* Sets a value in this document. For `!!set`, `value` needs to be a
	* boolean to add/remove the item from the set.
	*/
	set(key, value) {
		if (this.contents == null) this.contents = collectionFromPath(this.schema, [key], value);
		else if (assertCollection(this.contents)) this.contents.set(key, value);
	}
	/**
	* Sets a value in this document. For `!!set`, `value` needs to be a
	* boolean to add/remove the item from the set.
	*/
	setIn(path, value) {
		if (isEmptyPath(path)) this.contents = value;
		else if (this.contents == null) this.contents = collectionFromPath(this.schema, Array.from(path), value);
		else if (assertCollection(this.contents)) this.contents.setIn(path, value);
	}
	/**
	* Change the YAML version and schema used by the document.
	* A `null` version disables support for directives, explicit tags, anchors, and aliases.
	* It also requires the `schema` option to be given as a `Schema` instance value.
	*
	* Overrides all previously set schema options.
	*/
	setSchema(version, options = {}) {
		if (typeof version === "number") version = String(version);
		let opt;
		switch (version) {
			case "1.1":
				if (this.directives) this.directives.yaml.version = "1.1";
				else this.directives = new Directives({ version: "1.1" });
				opt = {
					resolveKnownTags: false,
					schema: "yaml-1.1"
				};
				break;
			case "1.2":
			case "next":
				if (this.directives) this.directives.yaml.version = version;
				else this.directives = new Directives({ version });
				opt = {
					resolveKnownTags: true,
					schema: "core"
				};
				break;
			case null:
				if (this.directives) delete this.directives;
				opt = null;
				break;
			default: {
				const sv = JSON.stringify(version);
				throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
			}
		}
		if (options.schema instanceof Object) this.schema = options.schema;
		else if (opt) this.schema = new Schema(Object.assign(opt, options));
		else throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
	}
	toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
		const ctx = {
			anchors: /* @__PURE__ */ new Map(),
			doc: this,
			keep: !json,
			mapAsMap: mapAsMap === true,
			mapKeyWarned: false,
			maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
		};
		const res = toJS(this.contents, jsonArg ?? "", ctx);
		if (typeof onAnchor === "function") for (const { count, res } of ctx.anchors.values()) onAnchor(res, count);
		return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
	}
	/**
	* A JSON representation of the document `contents`.
	*
	* @param jsonArg Used by `JSON.stringify` to indicate the array index or
	*   property name.
	*/
	toJSON(jsonArg, onAnchor) {
		return this.toJS({
			json: true,
			jsonArg,
			mapAsMap: false,
			onAnchor
		});
	}
	/** A YAML representation of the document. */
	toString(options = {}) {
		if (this.errors.length > 0) throw new Error("Document with errors cannot be stringified");
		if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
			const s = JSON.stringify(options.indent);
			throw new Error(`"indent" option must be a positive integer, not ${s}`);
		}
		return stringifyDocument(this, options);
	}
};
function assertCollection(contents) {
	if (isCollection(contents)) return true;
	throw new Error("Expected a YAML collection as document contents");
}
//#endregion
//#region node_modules/yaml/browser/dist/errors.js
var YAMLError = class extends Error {
	constructor(name, pos, code, message) {
		super();
		this.name = name;
		this.code = code;
		this.message = message;
		this.pos = pos;
	}
};
var YAMLParseError = class extends YAMLError {
	constructor(pos, code, message) {
		super("YAMLParseError", pos, code, message);
	}
};
var YAMLWarning = class extends YAMLError {
	constructor(pos, code, message) {
		super("YAMLWarning", pos, code, message);
	}
};
const prettifyError = (src, lc) => (error) => {
	if (error.pos[0] === -1) return;
	error.linePos = error.pos.map((pos) => lc.linePos(pos));
	const { line, col } = error.linePos[0];
	error.message += ` at line ${line}, column ${col}`;
	let ci = col - 1;
	let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
	if (ci >= 60 && lineStr.length > 80) {
		const trimStart = Math.min(ci - 39, lineStr.length - 79);
		lineStr = "…" + lineStr.substring(trimStart);
		ci -= trimStart - 1;
	}
	if (lineStr.length > 80) lineStr = lineStr.substring(0, 79) + "…";
	if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
		let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
		if (prev.length > 80) prev = prev.substring(0, 79) + "…\n";
		lineStr = prev + lineStr;
	}
	if (/[^ ]/.test(lineStr)) {
		let count = 1;
		const end = error.linePos[1];
		if (end?.line === line && end.col > col) count = Math.max(1, Math.min(end.col - col, 80 - ci));
		const pointer = " ".repeat(ci) + "^".repeat(count);
		error.message += `:\n\n${lineStr}\n${pointer}\n`;
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-props.js
function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
	let spaceBefore = false;
	let atNewline = startOnNewline;
	let hasSpace = startOnNewline;
	let comment = "";
	let commentSep = "";
	let hasNewline = false;
	let reqSpace = false;
	let tab = null;
	let anchor = null;
	let tag = null;
	let newlineAfterProp = null;
	let comma = null;
	let found = null;
	let start = null;
	for (const token of tokens) {
		if (reqSpace) {
			if (token.type !== "space" && token.type !== "newline" && token.type !== "comma") onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
			reqSpace = false;
		}
		if (tab) {
			if (atNewline && token.type !== "comment" && token.type !== "newline") onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
			tab = null;
		}
		switch (token.type) {
			case "space":
				if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) tab = token;
				hasSpace = true;
				break;
			case "comment": {
				if (!hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
				const cb = token.source.substring(1) || " ";
				if (!comment) comment = cb;
				else comment += commentSep + cb;
				commentSep = "";
				atNewline = false;
				break;
			}
			case "newline":
				if (atNewline) {
					if (comment) comment += token.source;
					else if (!found || indicator !== "seq-item-ind") spaceBefore = true;
				} else commentSep += token.source;
				atNewline = true;
				hasNewline = true;
				if (anchor || tag) newlineAfterProp = token;
				hasSpace = true;
				break;
			case "anchor":
				if (anchor) onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
				if (token.source.endsWith(":")) onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
				anchor = token;
				start ?? (start = token.offset);
				atNewline = false;
				hasSpace = false;
				reqSpace = true;
				break;
			case "tag":
				if (tag) onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
				tag = token;
				start ?? (start = token.offset);
				atNewline = false;
				hasSpace = false;
				reqSpace = true;
				break;
			case indicator:
				if (anchor || tag) onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
				if (found) onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
				found = token;
				atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
				hasSpace = false;
				break;
			case "comma": if (flow) {
				if (comma) onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
				comma = token;
				atNewline = false;
				hasSpace = false;
				break;
			}
			default:
				onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
				atNewline = false;
				hasSpace = false;
		}
	}
	const last = tokens[tokens.length - 1];
	const end = last ? last.offset + last.source.length : offset;
	if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
	if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq")) onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
	return {
		comma,
		found,
		spaceBefore,
		comment,
		hasNewline,
		anchor,
		tag,
		newlineAfterProp,
		end,
		start: start ?? end
	};
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/util-contains-newline.js
function containsNewline(key) {
	if (!key) return null;
	switch (key.type) {
		case "alias":
		case "scalar":
		case "double-quoted-scalar":
		case "single-quoted-scalar":
			if (key.source.includes("\n")) return true;
			if (key.end) {
				for (const st of key.end) if (st.type === "newline") return true;
			}
			return false;
		case "flow-collection":
			for (const it of key.items) {
				for (const st of it.start) if (st.type === "newline") return true;
				if (it.sep) {
					for (const st of it.sep) if (st.type === "newline") return true;
				}
				if (containsNewline(it.key) || containsNewline(it.value)) return true;
			}
			return false;
		default: return true;
	}
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/util-flow-indent-check.js
function flowIndentCheck(indent, fc, onError) {
	if (fc?.type === "flow-collection") {
		const end = fc.end[0];
		if (end.indent === indent && (end.source === "]" || end.source === "}") && containsNewline(fc)) onError(end, "BAD_INDENT", "Flow end indicator should be more indented than parent", true);
	}
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/util-map-includes.js
function mapIncludes(ctx, items, search) {
	const { uniqueKeys } = ctx.options;
	if (uniqueKeys === false) return false;
	const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || isScalar(a) && isScalar(b) && a.value === b.value;
	return items.some((pair) => isEqual(pair.key, search));
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-block-map.js
const startColMsg = "All mapping items must start at the same column";
function resolveBlockMap({ composeNode, composeEmptyNode }, ctx, bm, onError, tag) {
	const map = new ((tag?.nodeClass) ?? YAMLMap)(ctx.schema);
	if (ctx.atRoot) ctx.atRoot = false;
	let offset = bm.offset;
	let commentEnd = null;
	for (const collItem of bm.items) {
		const { start, key, sep, value } = collItem;
		const keyProps = resolveProps(start, {
			indicator: "explicit-key-ind",
			next: key ?? sep?.[0],
			offset,
			onError,
			parentIndent: bm.indent,
			startOnNewline: true
		});
		const implicitKey = !keyProps.found;
		if (implicitKey) {
			if (key) {
				if (key.type === "block-seq") onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
				else if ("indent" in key && key.indent !== bm.indent) onError(offset, "BAD_INDENT", startColMsg);
			}
			if (!keyProps.anchor && !keyProps.tag && !sep) {
				commentEnd = keyProps.end;
				if (keyProps.comment) {
					if (map.comment) map.comment += "\n" + keyProps.comment;
					else map.comment = keyProps.comment;
				}
				continue;
			}
			if (keyProps.newlineAfterProp || containsNewline(key)) onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
		} else if (keyProps.found?.indent !== bm.indent) onError(offset, "BAD_INDENT", startColMsg);
		ctx.atKey = true;
		const keyStart = keyProps.end;
		const keyNode = key ? composeNode(ctx, key, keyProps, onError) : composeEmptyNode(ctx, keyStart, start, null, keyProps, onError);
		if (ctx.schema.compat) flowIndentCheck(bm.indent, key, onError);
		ctx.atKey = false;
		if (mapIncludes(ctx, map.items, keyNode)) onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
		const valueProps = resolveProps(sep ?? [], {
			indicator: "map-value-ind",
			next: value,
			offset: keyNode.range[2],
			onError,
			parentIndent: bm.indent,
			startOnNewline: !key || key.type === "block-scalar"
		});
		offset = valueProps.end;
		if (valueProps.found) {
			if (implicitKey) {
				if (value?.type === "block-map" && !valueProps.hasNewline) onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
				if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024) onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
			}
			const valueNode = value ? composeNode(ctx, value, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
			if (ctx.schema.compat) flowIndentCheck(bm.indent, value, onError);
			offset = valueNode.range[2];
			const pair = new Pair(keyNode, valueNode);
			if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
			map.items.push(pair);
		} else {
			if (implicitKey) onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
			if (valueProps.comment) {
				if (keyNode.comment) keyNode.comment += "\n" + valueProps.comment;
				else keyNode.comment = valueProps.comment;
			}
			const pair = new Pair(keyNode);
			if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
			map.items.push(pair);
		}
	}
	if (commentEnd && commentEnd < offset) onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
	map.range = [
		bm.offset,
		offset,
		commentEnd ?? offset
	];
	return map;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-block-seq.js
function resolveBlockSeq({ composeNode, composeEmptyNode }, ctx, bs, onError, tag) {
	const seq = new ((tag?.nodeClass) ?? YAMLSeq)(ctx.schema);
	if (ctx.atRoot) ctx.atRoot = false;
	if (ctx.atKey) ctx.atKey = false;
	let offset = bs.offset;
	let commentEnd = null;
	for (const { start, value } of bs.items) {
		const props = resolveProps(start, {
			indicator: "seq-item-ind",
			next: value,
			offset,
			onError,
			parentIndent: bs.indent,
			startOnNewline: true
		});
		if (!props.found) {
			if (props.anchor || props.tag || value) {
				if (value?.type === "block-seq") onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
				else onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
			} else {
				commentEnd = props.end;
				if (props.comment) seq.comment = props.comment;
				continue;
			}
		}
		const node = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
		if (ctx.schema.compat) flowIndentCheck(bs.indent, value, onError);
		offset = node.range[2];
		seq.items.push(node);
	}
	seq.range = [
		bs.offset,
		offset,
		commentEnd ?? offset
	];
	return seq;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-end.js
function resolveEnd(end, offset, reqSpace, onError) {
	let comment = "";
	if (end) {
		let hasSpace = false;
		let sep = "";
		for (const token of end) {
			const { source, type } = token;
			switch (type) {
				case "space":
					hasSpace = true;
					break;
				case "comment": {
					if (reqSpace && !hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
					const cb = source.substring(1) || " ";
					if (!comment) comment = cb;
					else comment += sep + cb;
					sep = "";
					break;
				}
				case "newline":
					if (comment) sep += source;
					hasSpace = true;
					break;
				default: onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
			}
			offset += source.length;
		}
	}
	return {
		comment,
		offset
	};
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-flow-collection.js
const blockMsg = "Block collections are not allowed within flow collections";
const isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
	const isMap = fc.start.source === "{";
	const fcName = isMap ? "flow map" : "flow sequence";
	const coll = new ((tag?.nodeClass) ?? (isMap ? YAMLMap : YAMLSeq))(ctx.schema);
	coll.flow = true;
	const atRoot = ctx.atRoot;
	if (atRoot) ctx.atRoot = false;
	if (ctx.atKey) ctx.atKey = false;
	let offset = fc.offset + fc.start.source.length;
	for (let i = 0; i < fc.items.length; ++i) {
		const collItem = fc.items[i];
		const { start, key, sep, value } = collItem;
		const props = resolveProps(start, {
			flow: fcName,
			indicator: "explicit-key-ind",
			next: key ?? sep?.[0],
			offset,
			onError,
			parentIndent: fc.indent,
			startOnNewline: false
		});
		if (!props.found) {
			if (!props.anchor && !props.tag && !sep && !value) {
				if (i === 0 && props.comma) onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
				else if (i < fc.items.length - 1) onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
				if (props.comment) {
					if (coll.comment) coll.comment += "\n" + props.comment;
					else coll.comment = props.comment;
				}
				offset = props.end;
				continue;
			}
			if (!isMap && ctx.options.strict && containsNewline(key)) onError(key, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
		}
		if (i === 0) {
			if (props.comma) onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
		} else {
			if (!props.comma) onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
			if (props.comment) {
				let prevItemComment = "";
				loop: for (const st of start) switch (st.type) {
					case "comma":
					case "space": break;
					case "comment":
						prevItemComment = st.source.substring(1);
						break loop;
					default: break loop;
				}
				if (prevItemComment) {
					let prev = coll.items[coll.items.length - 1];
					if (isPair(prev)) prev = prev.value ?? prev.key;
					if (prev.comment) prev.comment += "\n" + prevItemComment;
					else prev.comment = prevItemComment;
					props.comment = props.comment.substring(prevItemComment.length + 1);
				}
			}
		}
		if (!isMap && !sep && !props.found) {
			const valueNode = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
			coll.items.push(valueNode);
			offset = valueNode.range[2];
			if (isBlock(value)) onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
		} else {
			ctx.atKey = true;
			const keyStart = props.end;
			const keyNode = key ? composeNode(ctx, key, props, onError) : composeEmptyNode(ctx, keyStart, start, null, props, onError);
			if (isBlock(key)) onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
			ctx.atKey = false;
			const valueProps = resolveProps(sep ?? [], {
				flow: fcName,
				indicator: "map-value-ind",
				next: value,
				offset: keyNode.range[2],
				onError,
				parentIndent: fc.indent,
				startOnNewline: false
			});
			if (valueProps.found) {
				if (!isMap && !props.found && ctx.options.strict) {
					if (sep) for (const st of sep) {
						if (st === valueProps.found) break;
						if (st.type === "newline") {
							onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
							break;
						}
					}
					if (props.start < valueProps.found.offset - 1024) onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
				}
			} else if (value) {
				if ("source" in value && value.source?.[0] === ":") onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
				else onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
			}
			const valueNode = value ? composeNode(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
			if (valueNode) {
				if (isBlock(value)) onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
			} else if (valueProps.comment) {
				if (keyNode.comment) keyNode.comment += "\n" + valueProps.comment;
				else keyNode.comment = valueProps.comment;
			}
			const pair = new Pair(keyNode, valueNode);
			if (ctx.options.keepSourceTokens) pair.srcToken = collItem;
			if (isMap) {
				const map = coll;
				if (mapIncludes(ctx, map.items, keyNode)) onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
				map.items.push(pair);
			} else {
				const map = new YAMLMap(ctx.schema);
				map.flow = true;
				map.items.push(pair);
				const endRange = (valueNode ?? keyNode).range;
				map.range = [
					keyNode.range[0],
					endRange[1],
					endRange[2]
				];
				coll.items.push(map);
			}
			offset = valueNode ? valueNode.range[2] : valueProps.end;
		}
	}
	const expectedEnd = isMap ? "}" : "]";
	const [ce, ...ee] = fc.end;
	let cePos = offset;
	if (ce?.source === expectedEnd) cePos = ce.offset + ce.source.length;
	else {
		const name = fcName[0].toUpperCase() + fcName.substring(1);
		const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
		onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
		if (ce && ce.source.length !== 1) ee.unshift(ce);
	}
	if (ee.length > 0) {
		const end = resolveEnd(ee, cePos, ctx.options.strict, onError);
		if (end.comment) {
			if (coll.comment) coll.comment += "\n" + end.comment;
			else coll.comment = end.comment;
		}
		coll.range = [
			fc.offset,
			cePos,
			end.offset
		];
	} else coll.range = [
		fc.offset,
		cePos,
		cePos
	];
	return coll;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/compose-collection.js
function resolveCollection(CN, ctx, token, onError, tagName, tag) {
	const coll = token.type === "block-map" ? resolveBlockMap(CN, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq(CN, ctx, token, onError, tag) : resolveFlowCollection(CN, ctx, token, onError, tag);
	const Coll = coll.constructor;
	if (tagName === "!" || tagName === Coll.tagName) {
		coll.tag = Coll.tagName;
		return coll;
	}
	if (tagName) coll.tag = tagName;
	return coll;
}
function composeCollection(CN, ctx, token, props, onError) {
	const tagToken = props.tag;
	const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
	if (token.type === "block-seq") {
		const { anchor, newlineAfterProp: nl } = props;
		const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
		if (lastProp && (!nl || nl.offset < lastProp.offset)) onError(lastProp, "MISSING_CHAR", "Missing newline after block sequence props");
	}
	const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
	if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.tagName && expType === "seq") return resolveCollection(CN, ctx, token, onError, tagName);
	let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
	if (!tag) {
		const kt = ctx.schema.knownTags[tagName];
		if (kt?.collection === expType) {
			ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
			tag = kt;
		} else {
			if (kt) onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
			else onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
			return resolveCollection(CN, ctx, token, onError, tagName);
		}
	}
	const coll = resolveCollection(CN, ctx, token, onError, tagName, tag);
	const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
	const node = isNode(res) ? res : new Scalar(res);
	node.range = coll.range;
	node.tag = tagName;
	if (tag?.format) node.format = tag.format;
	return node;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-block-scalar.js
function resolveBlockScalar(ctx, scalar, onError) {
	const start = scalar.offset;
	const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
	if (!header) return {
		value: "",
		type: null,
		comment: "",
		range: [
			start,
			start,
			start
		]
	};
	const type = header.mode === ">" ? Scalar.BLOCK_FOLDED : Scalar.BLOCK_LITERAL;
	const lines = scalar.source ? splitLines(scalar.source) : [];
	let chompStart = lines.length;
	for (let i = lines.length - 1; i >= 0; --i) {
		const content = lines[i][1];
		if (content === "" || content === "\r") chompStart = i;
		else break;
	}
	if (chompStart === 0) {
		const value = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
		let end = start + header.length;
		if (scalar.source) end += scalar.source.length;
		return {
			value,
			type,
			comment: header.comment,
			range: [
				start,
				end,
				end
			]
		};
	}
	let trimIndent = scalar.indent + header.indent;
	let offset = scalar.offset + header.length;
	let contentStart = 0;
	for (let i = 0; i < chompStart; ++i) {
		const [indent, content] = lines[i];
		if (content === "" || content === "\r") {
			if (header.indent === 0 && indent.length > trimIndent) trimIndent = indent.length;
		} else {
			if (indent.length < trimIndent) onError(offset + indent.length, "MISSING_CHAR", "Block scalars with more-indented leading empty lines must use an explicit indentation indicator");
			if (header.indent === 0) trimIndent = indent.length;
			contentStart = i;
			if (trimIndent === 0 && !ctx.atRoot) onError(offset, "BAD_INDENT", "Block scalar values in collections must be indented");
			break;
		}
		offset += indent.length + content.length + 1;
	}
	for (let i = lines.length - 1; i >= chompStart; --i) if (lines[i][0].length > trimIndent) chompStart = i + 1;
	let value = "";
	let sep = "";
	let prevMoreIndented = false;
	for (let i = 0; i < contentStart; ++i) value += lines[i][0].slice(trimIndent) + "\n";
	for (let i = contentStart; i < chompStart; ++i) {
		let [indent, content] = lines[i];
		offset += indent.length + content.length + 1;
		const crlf = content[content.length - 1] === "\r";
		if (crlf) content = content.slice(0, -1);
		/* istanbul ignore if already caught in lexer */
		if (content && indent.length < trimIndent) {
			const message = `Block scalar lines must not be less indented than their ${header.indent ? "explicit indentation indicator" : "first line"}`;
			onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
			indent = "";
		}
		if (type === Scalar.BLOCK_LITERAL) {
			value += sep + indent.slice(trimIndent) + content;
			sep = "\n";
		} else if (indent.length > trimIndent || content[0] === "	") {
			if (sep === " ") sep = "\n";
			else if (!prevMoreIndented && sep === "\n") sep = "\n\n";
			value += sep + indent.slice(trimIndent) + content;
			sep = "\n";
			prevMoreIndented = true;
		} else if (content === "") {
			if (sep === "\n") value += "\n";
			else sep = "\n";
		} else {
			value += sep + content;
			sep = " ";
			prevMoreIndented = false;
		}
	}
	switch (header.chomp) {
		case "-": break;
		case "+":
			for (let i = chompStart; i < lines.length; ++i) value += "\n" + lines[i][0].slice(trimIndent);
			if (value[value.length - 1] !== "\n") value += "\n";
			break;
		default: value += "\n";
	}
	const end = start + header.length + scalar.source.length;
	return {
		value,
		type,
		comment: header.comment,
		range: [
			start,
			end,
			end
		]
	};
}
function parseBlockScalarHeader({ offset, props }, strict, onError) {
	/* istanbul ignore if should not happen */
	if (props[0].type !== "block-scalar-header") {
		onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
		return null;
	}
	const { source } = props[0];
	const mode = source[0];
	let indent = 0;
	let chomp = "";
	let error = -1;
	for (let i = 1; i < source.length; ++i) {
		const ch = source[i];
		if (!chomp && (ch === "-" || ch === "+")) chomp = ch;
		else {
			const n = Number(ch);
			if (!indent && n) indent = n;
			else if (error === -1) error = offset + i;
		}
	}
	if (error !== -1) onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
	let hasSpace = false;
	let comment = "";
	let length = source.length;
	for (let i = 1; i < props.length; ++i) {
		const token = props[i];
		switch (token.type) {
			case "space": hasSpace = true;
			case "newline":
				length += token.source.length;
				break;
			case "comment":
				if (strict && !hasSpace) onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
				length += token.source.length;
				comment = token.source.substring(1);
				break;
			case "error":
				onError(token, "UNEXPECTED_TOKEN", token.message);
				length += token.source.length;
				break;
			/* istanbul ignore next should not happen */
			default: {
				onError(token, "UNEXPECTED_TOKEN", `Unexpected token in block scalar header: ${token.type}`);
				const ts = token.source;
				if (ts && typeof ts === "string") length += ts.length;
			}
		}
	}
	return {
		mode,
		indent,
		chomp,
		comment,
		length
	};
}
/** @returns Array of lines split up as `[indent, content]` */
function splitLines(source) {
	const split = source.split(/\n( *)/);
	const first = split[0];
	const m = first.match(/^( *)/);
	const lines = [m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first]];
	for (let i = 1; i < split.length; i += 2) lines.push([split[i], split[i + 1]]);
	return lines;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/resolve-flow-scalar.js
function resolveFlowScalar(scalar, strict, onError) {
	const { offset, type, source, end } = scalar;
	let _type;
	let value;
	const _onError = (rel, code, msg) => onError(offset + rel, code, msg);
	switch (type) {
		case "scalar":
			_type = Scalar.PLAIN;
			value = plainValue(source, _onError);
			break;
		case "single-quoted-scalar":
			_type = Scalar.QUOTE_SINGLE;
			value = singleQuotedValue(source, _onError);
			break;
		case "double-quoted-scalar":
			_type = Scalar.QUOTE_DOUBLE;
			value = doubleQuotedValue(source, _onError);
			break;
		/* istanbul ignore next should not happen */
		default:
			onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
			return {
				value: "",
				type: null,
				comment: "",
				range: [
					offset,
					offset + source.length,
					offset + source.length
				]
			};
	}
	const valueEnd = offset + source.length;
	const re = resolveEnd(end, valueEnd, strict, onError);
	return {
		value,
		type: _type,
		comment: re.comment,
		range: [
			offset,
			valueEnd,
			re.offset
		]
	};
}
function plainValue(source, onError) {
	let badChar = "";
	switch (source[0]) {
		/* istanbul ignore next should not happen */
		case "	":
			badChar = "a tab character";
			break;
		case ",":
			badChar = "flow indicator character ,";
			break;
		case "%":
			badChar = "directive indicator character %";
			break;
		case "|":
		case ">":
			badChar = `block scalar indicator ${source[0]}`;
			break;
		case "@":
		case "`": badChar = `reserved character ${source[0]}`;
	}
	if (badChar) onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
	return unfoldLines(source);
}
function singleQuotedValue(source, onError) {
	if (source[source.length - 1] !== "'" || source.length === 1) onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
	return unfoldLines(source.slice(1, -1)).replace(/''/g, "'");
}
function unfoldLines(source) {
	const line = /(.*?)\r?\n/sy;
	let match = line.exec(source);
	if (!match) return source;
	/**
	* The negative lookbehinds in these RegExps are to
	* prevent causing a polynomial search time in certain cases.
	*
	* The try-catch is for Safari < 16.4 and other old browsers:
	* https://caniuse.com/js-regexp-lookbehind
	*/
	let trimEnd, trimBoth;
	try {
		trimEnd = /* @__PURE__ */ new RegExp("(?<![ 	])[ 	]+$");
		trimBoth = /* @__PURE__ */ new RegExp("^[ 	]+|(?<![ 	])[ 	]+$", "g");
	} catch {
		trimEnd = /[ \t]+$/;
		trimBoth = /^[ \t]+|[ \t]+$/g;
	}
	let res = match[1].replace(trimEnd, "");
	let sep = " ";
	let pos = line.lastIndex;
	while (match = line.exec(source)) {
		const lm = match[1].replace(trimBoth, "");
		if (lm === "") {
			if (sep === "\n") res += sep;
			else sep = "\n";
		} else {
			res += sep + lm;
			sep = " ";
		}
		pos = line.lastIndex;
	}
	const last = /[ \t]*(.*)/sy;
	last.lastIndex = pos;
	match = last.exec(source);
	return res + sep + (match?.[1] ?? "");
}
function doubleQuotedValue(source, onError) {
	let res = "";
	for (let i = 1; i < source.length - 1; ++i) {
		const ch = source[i];
		if (ch === "\r" && source[i + 1] === "\n") continue;
		if (ch === "\n") {
			const { fold, offset } = foldNewline(source, i);
			res += fold;
			i = offset;
		} else if (ch === "\\") {
			let next = source[++i];
			const cc = escapeCodes[next];
			if (cc) res += cc;
			else if (next === "\n") {
				next = source[i + 1];
				while (next === " " || next === "	") next = source[++i + 1];
			} else if (next === "\r" && source[i + 1] === "\n") {
				next = source[++i + 1];
				while (next === " " || next === "	") next = source[++i + 1];
			} else if (next === "x" || next === "u" || next === "U") {
				const length = next === "x" ? 2 : next === "u" ? 4 : 8;
				res += parseCharCode(source, i + 1, length, onError);
				i += length;
			} else {
				const raw = source.substr(i - 1, 2);
				onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
				res += raw;
			}
		} else if (ch === " " || ch === "	") {
			const wsStart = i;
			let next = source[i + 1];
			while (next === " " || next === "	") next = source[++i + 1];
			if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n")) res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
		} else res += ch;
	}
	if (source[source.length - 1] !== "\"" || source.length === 1) onError(source.length, "MISSING_CHAR", "Missing closing \"quote");
	return res;
}
/**
* Fold a single newline into a space, multiple newlines to N - 1 newlines.
* Presumes `source[offset] === '\n'`
*/
function foldNewline(source, offset) {
	let fold = "";
	let ch = source[offset + 1];
	while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
		if (ch === "\r" && source[offset + 2] !== "\n") break;
		if (ch === "\n") fold += "\n";
		offset += 1;
		ch = source[offset + 1];
	}
	if (!fold) fold = " ";
	return {
		fold,
		offset
	};
}
const escapeCodes = {
	"0": "\0",
	a: "\x07",
	b: "\b",
	e: "\x1B",
	f: "\f",
	n: "\n",
	r: "\r",
	t: "	",
	v: "\v",
	N: "",
	_: "\xA0",
	L: "\u2028",
	P: "\u2029",
	" ": " ",
	"\"": "\"",
	"/": "/",
	"\\": "\\",
	"	": "	"
};
function parseCharCode(source, offset, length, onError) {
	const cc = source.substr(offset, length);
	const code = cc.length === length && /^[0-9a-fA-F]+$/.test(cc) ? parseInt(cc, 16) : NaN;
	try {
		return String.fromCodePoint(code);
	} catch {
		const raw = source.substr(offset - 2, length + 2);
		onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
		return raw;
	}
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/compose-scalar.js
function composeScalar(ctx, token, tagToken, onError) {
	const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar(ctx, token, onError) : resolveFlowScalar(token, ctx.options.strict, onError);
	const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
	let tag;
	if (ctx.options.stringKeys && ctx.atKey) tag = ctx.schema[SCALAR$1];
	else if (tagName) tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
	else if (token.type === "scalar") tag = findScalarTagByTest(ctx, value, token, onError);
	else tag = ctx.schema[SCALAR$1];
	let scalar;
	try {
		const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
		scalar = isScalar(res) ? res : new Scalar(res);
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
		scalar = new Scalar(value);
	}
	scalar.range = range;
	scalar.source = value;
	if (type) scalar.type = type;
	if (tagName) scalar.tag = tagName;
	if (tag.format) scalar.format = tag.format;
	if (comment) scalar.comment = comment;
	return scalar;
}
function findScalarTagByName(schema, value, tagName, tagToken, onError) {
	if (tagName === "!") return schema[SCALAR$1];
	const matchWithTest = [];
	for (const tag of schema.tags) if (!tag.collection && tag.tag === tagName) {
		if (tag.default && tag.test) matchWithTest.push(tag);
		else return tag;
	}
	for (const tag of matchWithTest) if (tag.test?.test(value)) return tag;
	const kt = schema.knownTags[tagName];
	if (kt && !kt.collection) {
		schema.tags.push(Object.assign({}, kt, {
			default: false,
			test: void 0
		}));
		return kt;
	}
	onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
	return schema[SCALAR$1];
}
function findScalarTagByTest({ atKey, directives, schema }, value, token, onError) {
	const tag = schema.tags.find((tag) => (tag.default === true || atKey && tag.default === "key") && tag.test?.test(value)) || schema[SCALAR$1];
	if (schema.compat) {
		const compat = schema.compat.find((tag) => tag.default && tag.test?.test(value)) ?? schema[SCALAR$1];
		if (tag.tag !== compat.tag) onError(token, "TAG_RESOLVE_FAILED", `Value may be parsed as either ${directives.tagString(tag.tag)} or ${directives.tagString(compat.tag)}`, true);
	}
	return tag;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/util-empty-scalar-position.js
function emptyScalarPosition(offset, before, pos) {
	if (before) {
		pos ?? (pos = before.length);
		for (let i = pos - 1; i >= 0; --i) {
			let st = before[i];
			switch (st.type) {
				case "space":
				case "comment":
				case "newline":
					offset -= st.source.length;
					continue;
			}
			st = before[++i];
			while (st?.type === "space") {
				offset += st.source.length;
				st = before[++i];
			}
			break;
		}
	}
	return offset;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/compose-node.js
const CN = {
	composeNode,
	composeEmptyNode
};
function composeNode(ctx, token, props, onError) {
	const atKey = ctx.atKey;
	const { spaceBefore, comment, anchor, tag } = props;
	let node;
	let isSrcToken = true;
	switch (token.type) {
		case "alias":
			node = composeAlias(ctx, token, onError);
			if (anchor || tag) onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
			break;
		case "scalar":
		case "single-quoted-scalar":
		case "double-quoted-scalar":
		case "block-scalar":
			node = composeScalar(ctx, token, tag, onError);
			if (anchor) node.anchor = anchor.source.substring(1);
			break;
		case "block-map":
		case "block-seq":
		case "flow-collection":
			try {
				node = composeCollection(CN, ctx, token, props, onError);
				if (anchor) node.anchor = anchor.source.substring(1);
			} catch (error) {
				onError(token, "RESOURCE_EXHAUSTION", error instanceof Error ? error.message : String(error));
			}
			break;
		default:
			onError(token, "UNEXPECTED_TOKEN", token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`);
			isSrcToken = false;
	}
	node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
	if (anchor && node.anchor === "") onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
	if (atKey && ctx.options.stringKeys && (!isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) onError(tag ?? token, "NON_STRING_KEY", "With stringKeys, all keys must be strings");
	if (spaceBefore) node.spaceBefore = true;
	if (comment) {
		if (token.type === "scalar" && token.source === "") node.comment = comment;
		else node.commentBefore = comment;
	}
	if (ctx.options.keepSourceTokens && isSrcToken) node.srcToken = token;
	return node;
}
function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
	const node = composeScalar(ctx, {
		type: "scalar",
		offset: emptyScalarPosition(offset, before, pos),
		indent: -1,
		source: ""
	}, tag, onError);
	if (anchor) {
		node.anchor = anchor.source.substring(1);
		if (node.anchor === "") onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
	}
	if (spaceBefore) node.spaceBefore = true;
	if (comment) {
		node.comment = comment;
		node.range[2] = end;
	}
	return node;
}
function composeAlias({ options }, { offset, source, end }, onError) {
	const alias = new Alias(source.substring(1));
	if (alias.source === "") onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
	if (alias.source.endsWith(":")) onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
	const valueEnd = offset + source.length;
	const re = resolveEnd(end, valueEnd, options.strict, onError);
	alias.range = [
		offset,
		valueEnd,
		re.offset
	];
	if (re.comment) alias.comment = re.comment;
	return alias;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/compose-doc.js
function composeDoc(options, directives, { offset, start, value, end }, onError) {
	const doc = new Document(void 0, Object.assign({ _directives: directives }, options));
	const ctx = {
		atKey: false,
		atRoot: true,
		directives: doc.directives,
		options: doc.options,
		schema: doc.schema
	};
	const props = resolveProps(start, {
		indicator: "doc-start",
		next: value ?? end?.[0],
		offset,
		onError,
		parentIndent: 0,
		startOnNewline: true
	});
	if (props.found) {
		doc.directives.docStart = true;
		if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline) onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
	}
	doc.contents = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
	const contentEnd = doc.contents.range[2];
	const re = resolveEnd(end, contentEnd, false, onError);
	if (re.comment) doc.comment = re.comment;
	doc.range = [
		offset,
		contentEnd,
		re.offset
	];
	return doc;
}
//#endregion
//#region node_modules/yaml/browser/dist/compose/composer.js
function getErrorPos(src) {
	if (typeof src === "number") return [src, src + 1];
	if (Array.isArray(src)) return src.length === 2 ? src : [src[0], src[1]];
	const { offset, source } = src;
	return [offset, offset + (typeof source === "string" ? source.length : 1)];
}
function parsePrelude(prelude) {
	let comment = "";
	let atComment = false;
	let afterEmptyLine = false;
	for (let i = 0; i < prelude.length; ++i) {
		const source = prelude[i];
		switch (source[0]) {
			case "#":
				comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
				atComment = true;
				afterEmptyLine = false;
				break;
			case "%":
				if (prelude[i + 1]?.[0] !== "#") i += 1;
				atComment = false;
				break;
			default:
				if (!atComment) afterEmptyLine = true;
				atComment = false;
		}
	}
	return {
		comment,
		afterEmptyLine
	};
}
/**
* Compose a stream of CST nodes into a stream of YAML Documents.
*
* ```ts
* import { Composer, Parser } from 'yaml'
*
* const src: string = ...
* const tokens = new Parser().parse(src)
* const docs = new Composer().compose(tokens)
* ```
*/
var Composer = class {
	constructor(options = {}) {
		this.doc = null;
		this.atDirectives = false;
		this.prelude = [];
		this.errors = [];
		this.warnings = [];
		this.onError = (source, code, message, warning) => {
			const pos = getErrorPos(source);
			if (warning) this.warnings.push(new YAMLWarning(pos, code, message));
			else this.errors.push(new YAMLParseError(pos, code, message));
		};
		this.directives = new Directives({ version: options.version || "1.2" });
		this.options = options;
	}
	decorate(doc, afterDoc) {
		const { comment, afterEmptyLine } = parsePrelude(this.prelude);
		if (comment) {
			const dc = doc.contents;
			if (afterDoc) doc.comment = doc.comment ? `${doc.comment}\n${comment}` : comment;
			else if (afterEmptyLine || doc.directives.docStart || !dc) doc.commentBefore = comment;
			else if (isCollection(dc) && !dc.flow && dc.items.length > 0) {
				let it = dc.items[0];
				if (isPair(it)) it = it.key;
				const cb = it.commentBefore;
				it.commentBefore = cb ? `${comment}\n${cb}` : comment;
			} else {
				const cb = dc.commentBefore;
				dc.commentBefore = cb ? `${comment}\n${cb}` : comment;
			}
		}
		if (afterDoc) {
			for (let i = 0; i < this.errors.length; ++i) doc.errors.push(this.errors[i]);
			for (let i = 0; i < this.warnings.length; ++i) doc.warnings.push(this.warnings[i]);
		} else {
			doc.errors = this.errors;
			doc.warnings = this.warnings;
		}
		this.prelude = [];
		this.errors = [];
		this.warnings = [];
	}
	/**
	* Current stream status information.
	*
	* Mostly useful at the end of input for an empty stream.
	*/
	streamInfo() {
		return {
			comment: parsePrelude(this.prelude).comment,
			directives: this.directives,
			errors: this.errors,
			warnings: this.warnings
		};
	}
	/**
	* Compose tokens into documents.
	*
	* @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
	* @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
	*/
	*compose(tokens, forceDoc = false, endOffset = -1) {
		for (const token of tokens) yield* this.next(token);
		yield* this.end(forceDoc, endOffset);
	}
	/** Advance the composer by one CST token. */
	*next(token) {
		switch (token.type) {
			case "directive":
				this.directives.add(token.source, (offset, message, warning) => {
					const pos = getErrorPos(token);
					pos[0] += offset;
					this.onError(pos, "BAD_DIRECTIVE", message, warning);
				});
				this.prelude.push(token.source);
				this.atDirectives = true;
				break;
			case "document": {
				const doc = composeDoc(this.options, this.directives, token, this.onError);
				if (this.atDirectives && !doc.directives.docStart) this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
				this.decorate(doc, false);
				if (this.doc) yield this.doc;
				this.doc = doc;
				this.atDirectives = false;
				break;
			}
			case "byte-order-mark":
			case "space": break;
			case "comment":
			case "newline":
				this.prelude.push(token.source);
				break;
			case "error": {
				const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
				const error = new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
				if (this.atDirectives || !this.doc) this.errors.push(error);
				else this.doc.errors.push(error);
				break;
			}
			case "doc-end": {
				if (!this.doc) {
					this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", "Unexpected doc-end without preceding document"));
					break;
				}
				this.doc.directives.docEnd = true;
				const end = resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
				this.decorate(this.doc, true);
				if (end.comment) {
					const dc = this.doc.comment;
					this.doc.comment = dc ? `${dc}\n${end.comment}` : end.comment;
				}
				this.doc.range[2] = end.offset;
				break;
			}
			default: this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
		}
	}
	/**
	* Call at end of input to yield any remaining document.
	*
	* @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
	* @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
	*/
	*end(forceDoc = false, endOffset = -1) {
		if (this.doc) {
			this.decorate(this.doc, true);
			yield this.doc;
			this.doc = null;
		} else if (forceDoc) {
			const doc = new Document(void 0, Object.assign({ _directives: this.directives }, this.options));
			if (this.atDirectives) this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
			doc.range = [
				0,
				endOffset,
				endOffset
			];
			this.decorate(doc, false);
			yield doc;
		}
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/parse/cst-visit.js
const BREAK = Symbol("break visit");
const SKIP = Symbol("skip children");
const REMOVE = Symbol("remove item");
/**
* Apply a visitor to a CST document or item.
*
* Walks through the tree (depth-first) starting from the root, calling a
* `visitor` function with two arguments when entering each item:
*   - `item`: The current item, which included the following members:
*     - `start: SourceToken[]` – Source tokens before the key or value,
*       possibly including its anchor or tag.
*     - `key?: Token | null` – Set for pair values. May then be `null`, if
*       the key before the `:` separator is empty.
*     - `sep?: SourceToken[]` – Source tokens between the key and the value,
*       which should include the `:` map value indicator if `value` is set.
*     - `value?: Token` – The value of a sequence item, or of a map pair.
*   - `path`: The steps from the root to the current node, as an array of
*     `['key' | 'value', number]` tuples.
*
* The return value of the visitor may be used to control the traversal:
*   - `undefined` (default): Do nothing and continue
*   - `visit.SKIP`: Do not visit the children of this token, continue with
*      next sibling
*   - `visit.BREAK`: Terminate traversal completely
*   - `visit.REMOVE`: Remove the current item, then continue with the next one
*   - `number`: Set the index of the next step. This is useful especially if
*     the index of the current token has changed.
*   - `function`: Define the next visitor for this item. After the original
*     visitor is called on item entry, next visitors are called after handling
*     a non-empty `key` and when exiting the item.
*/
function visit(cst, visitor) {
	if ("type" in cst && cst.type === "document") cst = {
		start: cst.start,
		value: cst.value
	};
	_visit(Object.freeze([]), cst, visitor);
}
/** Terminate visit traversal completely */
visit.BREAK = BREAK;
/** Do not visit the children of the current item */
visit.SKIP = SKIP;
/** Remove the current item */
visit.REMOVE = REMOVE;
/** Find the item at `path` from `cst` as the root */
visit.itemAtPath = (cst, path) => {
	let item = cst;
	for (const [field, index] of path) {
		const tok = item?.[field];
		if (tok && "items" in tok) item = tok.items[index];
		else return void 0;
	}
	return item;
};
/**
* Get the immediate parent collection of the item at `path` from `cst` as the root.
*
* Throws an error if the collection is not found, which should never happen if the item itself exists.
*/
visit.parentCollection = (cst, path) => {
	const parent = visit.itemAtPath(cst, path.slice(0, -1));
	const field = path[path.length - 1][0];
	const coll = parent?.[field];
	if (coll && "items" in coll) return coll;
	throw new Error("Parent collection not found");
};
function _visit(path, item, visitor) {
	let ctrl = visitor(item, path);
	if (typeof ctrl === "symbol") return ctrl;
	for (const field of ["key", "value"]) {
		const token = item[field];
		if (token && "items" in token) {
			for (let i = 0; i < token.items.length; ++i) {
				const ci = _visit(Object.freeze(path.concat([[field, i]])), token.items[i], visitor);
				if (typeof ci === "number") i = ci - 1;
				else if (ci === BREAK) return BREAK;
				else if (ci === REMOVE) {
					token.items.splice(i, 1);
					i -= 1;
				}
			}
			if (typeof ctrl === "function" && field === "key") ctrl = ctrl(item, path);
		}
	}
	return typeof ctrl === "function" ? ctrl(item, path) : ctrl;
}
/** Identify the type of a lexer token. May return `null` for unknown tokens. */
function tokenType(source) {
	switch (source) {
		case "﻿": return "byte-order-mark";
		case "": return "doc-mode";
		case "": return "flow-error-end";
		case "": return "scalar";
		case "---": return "doc-start";
		case "...": return "doc-end";
		case "":
		case "\n":
		case "\r\n": return "newline";
		case "-": return "seq-item-ind";
		case "?": return "explicit-key-ind";
		case ":": return "map-value-ind";
		case "{": return "flow-map-start";
		case "}": return "flow-map-end";
		case "[": return "flow-seq-start";
		case "]": return "flow-seq-end";
		case ",": return "comma";
	}
	switch (source[0]) {
		case " ":
		case "	": return "space";
		case "#": return "comment";
		case "%": return "directive-line";
		case "*": return "alias";
		case "&": return "anchor";
		case "!": return "tag";
		case "'": return "single-quoted-scalar";
		case "\"": return "double-quoted-scalar";
		case "|":
		case ">": return "block-scalar-header";
	}
	return null;
}
//#endregion
//#region node_modules/yaml/browser/dist/parse/lexer.js
function isEmpty(ch) {
	switch (ch) {
		case void 0:
		case " ":
		case "\n":
		case "\r":
		case "	": return true;
		default: return false;
	}
}
const hexDigits = /* @__PURE__ */ new Set("0123456789ABCDEFabcdef");
const tagChars = /* @__PURE__ */ new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
const flowIndicatorChars = /* @__PURE__ */ new Set(",[]{}");
const invalidAnchorChars = /* @__PURE__ */ new Set(" ,[]{}\n\r	");
const isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
/**
* Splits an input string into lexical tokens, i.e. smaller strings that are
* easily identifiable by `tokens.tokenType()`.
*
* Lexing starts always in a "stream" context. Incomplete input may be buffered
* until a complete token can be emitted.
*
* In addition to slices of the original input, the following control characters
* may also be emitted:
*
* - `\x02` (Start of Text): A document starts with the next token
* - `\x18` (Cancel): Unexpected end of flow-mode (indicates an error)
* - `\x1f` (Unit Separator): Next token is a scalar value
* - `\u{FEFF}` (Byte order mark): Emitted separately outside documents
*/
var Lexer = class {
	constructor() {
		/**
		* Flag indicating whether the end of the current buffer marks the end of
		* all input
		*/
		this.atEnd = false;
		/**
		* Explicit indent set in block scalar header, as an offset from the current
		* minimum indent, so e.g. set to 1 from a header `|2+`. Set to -1 if not
		* explicitly set.
		*/
		this.blockScalarIndent = -1;
		/**
		* Block scalars that include a + (keep) chomping indicator in their header
		* include trailing empty lines, which are otherwise excluded from the
		* scalar's contents.
		*/
		this.blockScalarKeep = false;
		/** Current input */
		this.buffer = "";
		/**
		* Flag noting whether the map value indicator : can immediately follow this
		* node within a flow context.
		*/
		this.flowKey = false;
		/** Count of surrounding flow collection levels. */
		this.flowLevel = 0;
		/**
		* Minimum level of indentation required for next lines to be parsed as a
		* part of the current scalar value.
		*/
		this.indentNext = 0;
		/** Indentation level of the current line. */
		this.indentValue = 0;
		/** Position of the next \n character. */
		this.lineEndPos = null;
		/** Stores the state of the lexer if reaching the end of incpomplete input */
		this.next = null;
		/** A pointer to `buffer`; the current position of the lexer. */
		this.pos = 0;
	}
	/**
	* Generate YAML tokens from the `source` string. If `incomplete`,
	* a part of the last line may be left as a buffer for the next call.
	*
	* @returns A generator of lexical tokens
	*/
	*lex(source, incomplete = false) {
		if (source) {
			if (typeof source !== "string") throw TypeError("source is not a string");
			this.buffer = this.buffer ? this.buffer + source : source;
			this.lineEndPos = null;
		}
		this.atEnd = !incomplete;
		let next = this.next ?? "stream";
		while (next && (incomplete || this.hasChars(1))) next = yield* this.parseNext(next);
	}
	atLineEnd() {
		let i = this.pos;
		let ch = this.buffer[i];
		while (ch === " " || ch === "	") ch = this.buffer[++i];
		if (!ch || ch === "#" || ch === "\n") return true;
		if (ch === "\r") return this.buffer[i + 1] === "\n";
		return false;
	}
	charAt(n) {
		return this.buffer[this.pos + n];
	}
	continueScalar(offset) {
		let ch = this.buffer[offset];
		if (this.indentNext > 0) {
			let indent = 0;
			while (ch === " ") ch = this.buffer[++indent + offset];
			if (ch === "\r") {
				const next = this.buffer[indent + offset + 1];
				if (next === "\n" || !next && !this.atEnd) return offset + indent + 1;
			}
			return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
		}
		if (ch === "-" || ch === ".") {
			const dt = this.buffer.substr(offset, 3);
			if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3])) return -1;
		}
		return offset;
	}
	getLine() {
		let end = this.lineEndPos;
		if (typeof end !== "number" || end !== -1 && end < this.pos) {
			end = this.buffer.indexOf("\n", this.pos);
			this.lineEndPos = end;
		}
		if (end === -1) return this.atEnd ? this.buffer.substring(this.pos) : null;
		if (this.buffer[end - 1] === "\r") end -= 1;
		return this.buffer.substring(this.pos, end);
	}
	hasChars(n) {
		return this.pos + n <= this.buffer.length;
	}
	setNext(state) {
		this.buffer = this.buffer.substring(this.pos);
		this.pos = 0;
		this.lineEndPos = null;
		this.next = state;
		return null;
	}
	peek(n) {
		return this.buffer.substr(this.pos, n);
	}
	*parseNext(next) {
		switch (next) {
			case "stream": return yield* this.parseStream();
			case "line-start": return yield* this.parseLineStart();
			case "block-start": return yield* this.parseBlockStart();
			case "doc": return yield* this.parseDocument();
			case "flow": return yield* this.parseFlowCollection();
			case "quoted-scalar": return yield* this.parseQuotedScalar();
			case "block-scalar": return yield* this.parseBlockScalar();
			case "plain-scalar": return yield* this.parsePlainScalar();
		}
	}
	*parseStream() {
		let line = this.getLine();
		if (line === null) return this.setNext("stream");
		if (line[0] === "﻿") {
			yield* this.pushCount(1);
			line = line.substring(1);
		}
		if (line[0] === "%") {
			let dirEnd = line.length;
			let cs = line.indexOf("#");
			while (cs !== -1) {
				const ch = line[cs - 1];
				if (ch === " " || ch === "	") {
					dirEnd = cs - 1;
					break;
				} else cs = line.indexOf("#", cs + 1);
			}
			while (true) {
				const ch = line[dirEnd - 1];
				if (ch === " " || ch === "	") dirEnd -= 1;
				else break;
			}
			const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
			yield* this.pushCount(line.length - n);
			this.pushNewline();
			return "stream";
		}
		if (this.atLineEnd()) {
			const sp = yield* this.pushSpaces(true);
			yield* this.pushCount(line.length - sp);
			yield* this.pushNewline();
			return "stream";
		}
		yield "";
		return yield* this.parseLineStart();
	}
	*parseLineStart() {
		const ch = this.charAt(0);
		if (!ch && !this.atEnd) return this.setNext("line-start");
		if (ch === "-" || ch === ".") {
			if (!this.atEnd && !this.hasChars(4)) return this.setNext("line-start");
			const s = this.peek(3);
			if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
				yield* this.pushCount(3);
				this.indentValue = 0;
				this.indentNext = 0;
				return s === "---" ? "doc" : "stream";
			}
		}
		this.indentValue = yield* this.pushSpaces(false);
		if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1))) this.indentNext = this.indentValue;
		return yield* this.parseBlockStart();
	}
	*parseBlockStart() {
		const [ch0, ch1] = this.peek(2);
		if (!ch1 && !this.atEnd) return this.setNext("block-start");
		if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
			const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
			this.indentNext = this.indentValue + 1;
			this.indentValue += n;
			return "block-start";
		}
		return "doc";
	}
	*parseDocument() {
		yield* this.pushSpaces(true);
		const line = this.getLine();
		if (line === null) return this.setNext("doc");
		let n = yield* this.pushIndicators();
		switch (line[n]) {
			case "#": yield* this.pushCount(line.length - n);
			case void 0:
				yield* this.pushNewline();
				return yield* this.parseLineStart();
			case "{":
			case "[":
				yield* this.pushCount(1);
				this.flowKey = false;
				this.flowLevel = 1;
				return "flow";
			case "}":
			case "]":
				yield* this.pushCount(1);
				return "doc";
			case "*":
				yield* this.pushUntil(isNotAnchorChar);
				return "doc";
			case "\"":
			case "'": return yield* this.parseQuotedScalar();
			case "|":
			case ">":
				n += yield* this.parseBlockScalarHeader();
				n += yield* this.pushSpaces(true);
				yield* this.pushCount(line.length - n);
				yield* this.pushNewline();
				return yield* this.parseBlockScalar();
			default: return yield* this.parsePlainScalar();
		}
	}
	*parseFlowCollection() {
		let nl, sp;
		let indent = -1;
		do {
			nl = yield* this.pushNewline();
			if (nl > 0) {
				sp = yield* this.pushSpaces(false);
				this.indentValue = indent = sp;
			} else sp = 0;
			sp += yield* this.pushSpaces(true);
		} while (nl + sp > 0);
		const line = this.getLine();
		if (line === null) return this.setNext("flow");
		if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
			if (!(indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}"))) {
				this.flowLevel = 0;
				yield "";
				return yield* this.parseLineStart();
			}
		}
		let n = 0;
		while (line[n] === ",") {
			n += yield* this.pushCount(1);
			n += yield* this.pushSpaces(true);
			this.flowKey = false;
		}
		n += yield* this.pushIndicators();
		switch (line[n]) {
			case void 0: return "flow";
			case "#":
				yield* this.pushCount(line.length - n);
				return "flow";
			case "{":
			case "[":
				yield* this.pushCount(1);
				this.flowKey = false;
				this.flowLevel += 1;
				return "flow";
			case "}":
			case "]":
				yield* this.pushCount(1);
				this.flowKey = true;
				this.flowLevel -= 1;
				return this.flowLevel ? "flow" : "doc";
			case "*":
				yield* this.pushUntil(isNotAnchorChar);
				return "flow";
			case "\"":
			case "'":
				this.flowKey = true;
				return yield* this.parseQuotedScalar();
			case ":": {
				const next = this.charAt(1);
				if (this.flowKey || isEmpty(next) || next === ",") {
					this.flowKey = false;
					yield* this.pushCount(1);
					yield* this.pushSpaces(true);
					return "flow";
				}
			}
			default:
				this.flowKey = false;
				return yield* this.parsePlainScalar();
		}
	}
	*parseQuotedScalar() {
		const quote = this.charAt(0);
		let end = this.buffer.indexOf(quote, this.pos + 1);
		if (quote === "'") while (end !== -1 && this.buffer[end + 1] === "'") end = this.buffer.indexOf("'", end + 2);
		else while (end !== -1) {
			let n = 0;
			while (this.buffer[end - 1 - n] === "\\") n += 1;
			if (n % 2 === 0) break;
			end = this.buffer.indexOf("\"", end + 1);
		}
		const qb = this.buffer.substring(0, end);
		let nl = qb.indexOf("\n", this.pos);
		if (nl !== -1) {
			while (nl !== -1) {
				const cs = this.continueScalar(nl + 1);
				if (cs === -1) break;
				nl = qb.indexOf("\n", cs);
			}
			if (nl !== -1) end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
		}
		if (end === -1) {
			if (!this.atEnd) return this.setNext("quoted-scalar");
			end = this.buffer.length;
		}
		yield* this.pushToIndex(end + 1, false);
		return this.flowLevel ? "flow" : "doc";
	}
	*parseBlockScalarHeader() {
		this.blockScalarIndent = -1;
		this.blockScalarKeep = false;
		let i = this.pos;
		while (true) {
			const ch = this.buffer[++i];
			if (ch === "+") this.blockScalarKeep = true;
			else if (ch > "0" && ch <= "9") this.blockScalarIndent = Number(ch) - 1;
			else if (ch !== "-") break;
		}
		return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
	}
	*parseBlockScalar() {
		let nl = this.pos - 1;
		let indent = 0;
		let ch;
		loop: for (let i = this.pos; ch = this.buffer[i]; ++i) switch (ch) {
			case " ":
				indent += 1;
				break;
			case "\n":
				nl = i;
				indent = 0;
				break;
			case "\r": {
				const next = this.buffer[i + 1];
				if (!next && !this.atEnd) return this.setNext("block-scalar");
				if (next === "\n") break;
			}
			default: break loop;
		}
		if (!ch && !this.atEnd) return this.setNext("block-scalar");
		if (indent >= this.indentNext) {
			if (this.blockScalarIndent === -1) this.indentNext = indent;
			else this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
			do {
				const cs = this.continueScalar(nl + 1);
				if (cs === -1) break;
				nl = this.buffer.indexOf("\n", cs);
			} while (nl !== -1);
			if (nl === -1) {
				if (!this.atEnd) return this.setNext("block-scalar");
				nl = this.buffer.length;
			}
		}
		let i = nl + 1;
		ch = this.buffer[i];
		while (ch === " ") ch = this.buffer[++i];
		if (ch === "	") {
			while (ch === "	" || ch === " " || ch === "\r" || ch === "\n") ch = this.buffer[++i];
			nl = i - 1;
		} else if (!this.blockScalarKeep) do {
			let i = nl - 1;
			let ch = this.buffer[i];
			if (ch === "\r") ch = this.buffer[--i];
			const lastChar = i;
			while (ch === " ") ch = this.buffer[--i];
			if (ch === "\n" && i >= this.pos && i + 1 + indent > lastChar) nl = i;
			else break;
		} while (true);
		yield "";
		yield* this.pushToIndex(nl + 1, true);
		return yield* this.parseLineStart();
	}
	*parsePlainScalar() {
		const inFlow = this.flowLevel > 0;
		let end = this.pos - 1;
		let i = this.pos - 1;
		let ch;
		while (ch = this.buffer[++i]) if (ch === ":") {
			const next = this.buffer[i + 1];
			if (isEmpty(next) || inFlow && flowIndicatorChars.has(next)) break;
			end = i;
		} else if (isEmpty(ch)) {
			let next = this.buffer[i + 1];
			if (ch === "\r") {
				if (next === "\n") {
					i += 1;
					ch = "\n";
					next = this.buffer[i + 1];
				} else end = i;
			}
			if (next === "#" || inFlow && flowIndicatorChars.has(next)) break;
			if (ch === "\n") {
				const cs = this.continueScalar(i + 1);
				if (cs === -1) break;
				i = Math.max(i, cs - 2);
			}
		} else {
			if (inFlow && flowIndicatorChars.has(ch)) break;
			end = i;
		}
		if (!ch && !this.atEnd) return this.setNext("plain-scalar");
		yield "";
		yield* this.pushToIndex(end + 1, true);
		return inFlow ? "flow" : "doc";
	}
	*pushCount(n) {
		if (n > 0) {
			yield this.buffer.substr(this.pos, n);
			this.pos += n;
			return n;
		}
		return 0;
	}
	*pushToIndex(i, allowEmpty) {
		const s = this.buffer.slice(this.pos, i);
		if (s) {
			yield s;
			this.pos += s.length;
			return s.length;
		} else if (allowEmpty) yield "";
		return 0;
	}
	*pushIndicators() {
		let n = 0;
		loop: while (true) {
			switch (this.charAt(0)) {
				case "!":
					n += yield* this.pushTag();
					n += yield* this.pushSpaces(true);
					continue loop;
				case "&":
					n += yield* this.pushUntil(isNotAnchorChar);
					n += yield* this.pushSpaces(true);
					continue loop;
				case "-":
				case "?":
				case ":": {
					const inFlow = this.flowLevel > 0;
					const ch1 = this.charAt(1);
					if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
						if (!inFlow) this.indentNext = this.indentValue + 1;
						else if (this.flowKey) this.flowKey = false;
						n += yield* this.pushCount(1);
						n += yield* this.pushSpaces(true);
						continue loop;
					}
				}
			}
			break loop;
		}
		return n;
	}
	*pushTag() {
		if (this.charAt(1) === "<") {
			let i = this.pos + 2;
			let ch = this.buffer[i];
			while (!isEmpty(ch) && ch !== ">") ch = this.buffer[++i];
			return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
		} else {
			let i = this.pos + 1;
			let ch = this.buffer[i];
			while (ch) if (tagChars.has(ch)) ch = this.buffer[++i];
			else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) ch = this.buffer[i += 3];
			else break;
			return yield* this.pushToIndex(i, false);
		}
	}
	*pushNewline() {
		const ch = this.buffer[this.pos];
		if (ch === "\n") return yield* this.pushCount(1);
		else if (ch === "\r" && this.charAt(1) === "\n") return yield* this.pushCount(2);
		else return 0;
	}
	*pushSpaces(allowTabs) {
		let i = this.pos - 1;
		let ch;
		do
			ch = this.buffer[++i];
		while (ch === " " || allowTabs && ch === "	");
		const n = i - this.pos;
		if (n > 0) {
			yield this.buffer.substr(this.pos, n);
			this.pos = i;
		}
		return n;
	}
	*pushUntil(test) {
		let i = this.pos;
		let ch = this.buffer[i];
		while (!test(ch)) ch = this.buffer[++i];
		return yield* this.pushToIndex(i, false);
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/parse/line-counter.js
/**
* Tracks newlines during parsing in order to provide an efficient API for
* determining the one-indexed `{ line, col }` position for any offset
* within the input.
*/
var LineCounter = class {
	constructor() {
		this.lineStarts = [];
		/**
		* Should be called in ascending order. Otherwise, call
		* `lineCounter.lineStarts.sort()` before calling `linePos()`.
		*/
		this.addNewLine = (offset) => this.lineStarts.push(offset);
		/**
		* Performs a binary search and returns the 1-indexed { line, col }
		* position of `offset`. If `line === 0`, `addNewLine` has never been
		* called or `offset` is before the first known newline.
		*/
		this.linePos = (offset) => {
			let low = 0;
			let high = this.lineStarts.length;
			while (low < high) {
				const mid = low + high >> 1;
				if (this.lineStarts[mid] < offset) low = mid + 1;
				else high = mid;
			}
			if (this.lineStarts[low] === offset) return {
				line: low + 1,
				col: 1
			};
			if (low === 0) return {
				line: 0,
				col: offset
			};
			const start = this.lineStarts[low - 1];
			return {
				line: low,
				col: offset - start + 1
			};
		};
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/parse/parser.js
function includesToken(list, type) {
	for (let i = 0; i < list.length; ++i) if (list[i].type === type) return true;
	return false;
}
function findNonEmptyIndex(list) {
	for (let i = 0; i < list.length; ++i) switch (list[i].type) {
		case "space":
		case "comment":
		case "newline": break;
		default: return i;
	}
	return -1;
}
function isFlowToken(token) {
	switch (token?.type) {
		case "alias":
		case "scalar":
		case "single-quoted-scalar":
		case "double-quoted-scalar":
		case "flow-collection": return true;
		default: return false;
	}
}
function getPrevProps(parent) {
	switch (parent.type) {
		case "document": return parent.start;
		case "block-map": {
			const it = parent.items[parent.items.length - 1];
			return it.sep ?? it.start;
		}
		case "block-seq": return parent.items[parent.items.length - 1].start;
		/* istanbul ignore next should not happen */
		default: return [];
	}
}
/** Note: May modify input array */
function getFirstKeyStartProps(prev) {
	if (prev.length === 0) return [];
	let i = prev.length;
	loop: while (--i >= 0) switch (prev[i].type) {
		case "doc-start":
		case "explicit-key-ind":
		case "map-value-ind":
		case "seq-item-ind":
		case "newline": break loop;
	}
	while (prev[++i]?.type === "space");
	return prev.splice(i, prev.length);
}
function arrayPushArray(target, source) {
	if (source.length < 1e5) Array.prototype.push.apply(target, source);
	else for (let i = 0; i < source.length; ++i) target.push(source[i]);
}
function fixFlowSeqItems(fc) {
	if (fc.start.type === "flow-seq-start") {
		for (const it of fc.items) if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
			if (it.key) it.value = it.key;
			delete it.key;
			if (isFlowToken(it.value)) {
				if (it.value.end) arrayPushArray(it.value.end, it.sep);
				else it.value.end = it.sep;
			} else arrayPushArray(it.start, it.sep);
			delete it.sep;
		}
	}
}
/**
* A YAML concrete syntax tree (CST) parser
*
* ```ts
* const src: string = ...
* for (const token of new Parser().parse(src)) {
*   // token: Token
* }
* ```
*
* To use the parser with a user-provided lexer:
*
* ```ts
* function* parse(source: string, lexer: Lexer) {
*   const parser = new Parser()
*   for (const lexeme of lexer.lex(source))
*     yield* parser.next(lexeme)
*   yield* parser.end()
* }
*
* const src: string = ...
* const lexer = new Lexer()
* for (const token of parse(src, lexer)) {
*   // token: Token
* }
* ```
*/
var Parser = class {
	/**
	* @param onNewLine - If defined, called separately with the start position of
	*   each new line (in `parse()`, including the start of input).
	*/
	constructor(onNewLine) {
		/** If true, space and sequence indicators count as indentation */
		this.atNewLine = true;
		/** If true, next token is a scalar value */
		this.atScalar = false;
		/** Current indentation level */
		this.indent = 0;
		/** Current offset since the start of parsing */
		this.offset = 0;
		/** On the same line with a block map key */
		this.onKeyLine = false;
		/** Top indicates the node that's currently being built */
		this.stack = [];
		/** The source of the current token, set in parse() */
		this.source = "";
		/** The type of the current token, set in parse() */
		this.type = "";
		this.lexer = new Lexer();
		this.onNewLine = onNewLine;
	}
	/**
	* Parse `source` as a YAML stream.
	* If `incomplete`, a part of the last line may be left as a buffer for the next call.
	*
	* Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
	*
	* @returns A generator of tokens representing each directive, document, and other structure.
	*/
	*parse(source, incomplete = false) {
		if (this.onNewLine && this.offset === 0) this.onNewLine(0);
		for (const lexeme of this.lexer.lex(source, incomplete)) yield* this.next(lexeme);
		if (!incomplete) yield* this.end();
	}
	/**
	* Advance the parser by the `source` of one lexical token.
	*/
	*next(source) {
		this.source = source;
		if (this.atScalar) {
			this.atScalar = false;
			yield* this.step();
			this.offset += source.length;
			return;
		}
		const type = tokenType(source);
		if (!type) {
			const message = `Not a YAML token: ${source}`;
			yield* this.pop({
				type: "error",
				offset: this.offset,
				message,
				source
			});
			this.offset += source.length;
		} else if (type === "scalar") {
			this.atNewLine = false;
			this.atScalar = true;
			this.type = "scalar";
		} else {
			this.type = type;
			yield* this.step();
			switch (type) {
				case "newline":
					this.atNewLine = true;
					this.indent = 0;
					if (this.onNewLine) this.onNewLine(this.offset + source.length);
					break;
				case "space":
					if (this.atNewLine && source[0] === " ") this.indent += source.length;
					break;
				case "explicit-key-ind":
				case "map-value-ind":
				case "seq-item-ind":
					if (this.atNewLine) this.indent += source.length;
					break;
				case "doc-mode":
				case "flow-error-end": return;
				default: this.atNewLine = false;
			}
			this.offset += source.length;
		}
	}
	/** Call at end of input to push out any remaining constructions */
	*end() {
		while (this.stack.length > 0) yield* this.pop();
	}
	get sourceToken() {
		return {
			type: this.type,
			offset: this.offset,
			indent: this.indent,
			source: this.source
		};
	}
	*step() {
		const top = this.peek(1);
		if (this.type === "doc-end" && top?.type !== "doc-end") {
			while (this.stack.length > 0) yield* this.pop();
			this.stack.push({
				type: "doc-end",
				offset: this.offset,
				source: this.source
			});
			return;
		}
		if (!top) return yield* this.stream();
		switch (top.type) {
			case "document": return yield* this.document(top);
			case "alias":
			case "scalar":
			case "single-quoted-scalar":
			case "double-quoted-scalar": return yield* this.scalar(top);
			case "block-scalar": return yield* this.blockScalar(top);
			case "block-map": return yield* this.blockMap(top);
			case "block-seq": return yield* this.blockSequence(top);
			case "flow-collection": return yield* this.flowCollection(top);
			case "doc-end": return yield* this.documentEnd(top);
		}
		/* istanbul ignore next should not happen */
		yield* this.pop();
	}
	peek(n) {
		return this.stack[this.stack.length - n];
	}
	*pop(error) {
		const token = error ?? this.stack.pop();
		/* istanbul ignore if should not happen */
		if (!token) yield {
			type: "error",
			offset: this.offset,
			source: "",
			message: "Tried to pop an empty stack"
		};
		else if (this.stack.length === 0) yield token;
		else {
			const top = this.peek(1);
			if (token.type === "block-scalar") token.indent = "indent" in top ? top.indent : 0;
			else if (token.type === "flow-collection" && top.type === "document") token.indent = 0;
			if (token.type === "flow-collection") fixFlowSeqItems(token);
			switch (top.type) {
				case "document":
					top.value = token;
					break;
				case "block-scalar":
					top.props.push(token);
					break;
				case "block-map": {
					const it = top.items[top.items.length - 1];
					if (it.value) {
						top.items.push({
							start: [],
							key: token,
							sep: []
						});
						this.onKeyLine = true;
						return;
					} else if (it.sep) it.value = token;
					else {
						Object.assign(it, {
							key: token,
							sep: []
						});
						this.onKeyLine = !it.explicitKey;
						return;
					}
					break;
				}
				case "block-seq": {
					const it = top.items[top.items.length - 1];
					if (it.value) top.items.push({
						start: [],
						value: token
					});
					else it.value = token;
					break;
				}
				case "flow-collection": {
					const it = top.items[top.items.length - 1];
					if (!it || it.value) top.items.push({
						start: [],
						key: token,
						sep: []
					});
					else if (it.sep) it.value = token;
					else Object.assign(it, {
						key: token,
						sep: []
					});
					return;
				}
				/* istanbul ignore next should not happen */
				default:
					yield* this.pop();
					yield* this.pop(token);
			}
			if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
				const last = token.items[token.items.length - 1];
				if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
					if (top.type === "document") top.end = last.start;
					else top.items.push({ start: last.start });
					token.items.splice(-1, 1);
				}
			}
		}
	}
	*stream() {
		switch (this.type) {
			case "directive-line":
				yield {
					type: "directive",
					offset: this.offset,
					source: this.source
				};
				return;
			case "byte-order-mark":
			case "space":
			case "comment":
			case "newline":
				yield this.sourceToken;
				return;
			case "doc-mode":
			case "doc-start": {
				const doc = {
					type: "document",
					offset: this.offset,
					start: []
				};
				if (this.type === "doc-start") doc.start.push(this.sourceToken);
				this.stack.push(doc);
				return;
			}
		}
		yield {
			type: "error",
			offset: this.offset,
			message: `Unexpected ${this.type} token in YAML stream`,
			source: this.source
		};
	}
	*document(doc) {
		if (doc.value) return yield* this.lineEnd(doc);
		switch (this.type) {
			case "doc-start":
				if (findNonEmptyIndex(doc.start) !== -1) {
					yield* this.pop();
					yield* this.step();
				} else doc.start.push(this.sourceToken);
				return;
			case "anchor":
			case "tag":
			case "space":
			case "comment":
			case "newline":
				doc.start.push(this.sourceToken);
				return;
		}
		const bv = this.startBlockValue(doc);
		if (bv) this.stack.push(bv);
		else yield {
			type: "error",
			offset: this.offset,
			message: `Unexpected ${this.type} token in YAML document`,
			source: this.source
		};
	}
	*scalar(scalar) {
		if (this.type === "map-value-ind") {
			const start = getFirstKeyStartProps(getPrevProps(this.peek(2)));
			let sep;
			if (scalar.end) {
				sep = scalar.end;
				sep.push(this.sourceToken);
				delete scalar.end;
			} else sep = [this.sourceToken];
			const map = {
				type: "block-map",
				offset: scalar.offset,
				indent: scalar.indent,
				items: [{
					start,
					key: scalar,
					sep
				}]
			};
			this.onKeyLine = true;
			this.stack[this.stack.length - 1] = map;
		} else yield* this.lineEnd(scalar);
	}
	*blockScalar(scalar) {
		switch (this.type) {
			case "space":
			case "comment":
			case "newline":
				scalar.props.push(this.sourceToken);
				return;
			case "scalar":
				scalar.source = this.source;
				this.atNewLine = true;
				this.indent = 0;
				if (this.onNewLine) {
					let nl = this.source.indexOf("\n") + 1;
					while (nl !== 0) {
						this.onNewLine(this.offset + nl);
						nl = this.source.indexOf("\n", nl) + 1;
					}
				}
				yield* this.pop();
				break;
			/* istanbul ignore next should not happen */
			default:
				yield* this.pop();
				yield* this.step();
		}
	}
	*blockMap(map) {
		const it = map.items[map.items.length - 1];
		switch (this.type) {
			case "newline":
				this.onKeyLine = false;
				if (it.value) {
					const end = "end" in it.value ? it.value.end : void 0;
					if ((Array.isArray(end) ? end[end.length - 1] : void 0)?.type === "comment") end?.push(this.sourceToken);
					else map.items.push({ start: [this.sourceToken] });
				} else if (it.sep) it.sep.push(this.sourceToken);
				else it.start.push(this.sourceToken);
				return;
			case "space":
			case "comment":
				if (it.value) map.items.push({ start: [this.sourceToken] });
				else if (it.sep) it.sep.push(this.sourceToken);
				else {
					if (this.atIndentedComment(it.start, map.indent)) {
						const end = map.items[map.items.length - 2]?.value?.end;
						if (Array.isArray(end)) {
							arrayPushArray(end, it.start);
							end.push(this.sourceToken);
							map.items.pop();
							return;
						}
					}
					it.start.push(this.sourceToken);
				}
				return;
		}
		if (this.indent >= map.indent) {
			const atMapIndent = !this.onKeyLine && this.indent === map.indent;
			const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
			let start = [];
			if (atNextItem && it.sep && !it.value) {
				const nl = [];
				for (let i = 0; i < it.sep.length; ++i) {
					const st = it.sep[i];
					switch (st.type) {
						case "newline":
							nl.push(i);
							break;
						case "space": break;
						case "comment":
							if (st.indent > map.indent) nl.length = 0;
							break;
						default: nl.length = 0;
					}
				}
				if (nl.length >= 2) start = it.sep.splice(nl[1]);
			}
			switch (this.type) {
				case "anchor":
				case "tag":
					if (atNextItem || it.value) {
						start.push(this.sourceToken);
						map.items.push({ start });
						this.onKeyLine = true;
					} else if (it.sep) it.sep.push(this.sourceToken);
					else it.start.push(this.sourceToken);
					return;
				case "explicit-key-ind":
					if (!it.sep && !it.explicitKey) {
						it.start.push(this.sourceToken);
						it.explicitKey = true;
					} else if (atNextItem || it.value) {
						start.push(this.sourceToken);
						map.items.push({
							start,
							explicitKey: true
						});
					} else this.stack.push({
						type: "block-map",
						offset: this.offset,
						indent: this.indent,
						items: [{
							start: [this.sourceToken],
							explicitKey: true
						}]
					});
					this.onKeyLine = true;
					return;
				case "map-value-ind":
					if (it.explicitKey) {
						if (!it.sep) {
							if (includesToken(it.start, "newline")) Object.assign(it, {
								key: null,
								sep: [this.sourceToken]
							});
							else {
								const start = getFirstKeyStartProps(it.start);
								this.stack.push({
									type: "block-map",
									offset: this.offset,
									indent: this.indent,
									items: [{
										start,
										key: null,
										sep: [this.sourceToken]
									}]
								});
							}
						} else if (it.value) map.items.push({
							start: [],
							key: null,
							sep: [this.sourceToken]
						});
						else if (includesToken(it.sep, "map-value-ind")) this.stack.push({
							type: "block-map",
							offset: this.offset,
							indent: this.indent,
							items: [{
								start,
								key: null,
								sep: [this.sourceToken]
							}]
						});
						else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
							const start = getFirstKeyStartProps(it.start);
							const key = it.key;
							const sep = it.sep;
							sep.push(this.sourceToken);
							delete it.key;
							delete it.sep;
							this.stack.push({
								type: "block-map",
								offset: this.offset,
								indent: this.indent,
								items: [{
									start,
									key,
									sep
								}]
							});
						} else if (start.length > 0) it.sep = it.sep.concat(start, this.sourceToken);
						else it.sep.push(this.sourceToken);
					} else if (!it.sep) Object.assign(it, {
						key: null,
						sep: [this.sourceToken]
					});
					else if (it.value || atNextItem) map.items.push({
						start,
						key: null,
						sep: [this.sourceToken]
					});
					else if (includesToken(it.sep, "map-value-ind")) this.stack.push({
						type: "block-map",
						offset: this.offset,
						indent: this.indent,
						items: [{
							start: [],
							key: null,
							sep: [this.sourceToken]
						}]
					});
					else it.sep.push(this.sourceToken);
					this.onKeyLine = true;
					return;
				case "alias":
				case "scalar":
				case "single-quoted-scalar":
				case "double-quoted-scalar": {
					const fs = this.flowScalar(this.type);
					if (atNextItem || it.value) {
						map.items.push({
							start,
							key: fs,
							sep: []
						});
						this.onKeyLine = true;
					} else if (it.sep) this.stack.push(fs);
					else {
						Object.assign(it, {
							key: fs,
							sep: []
						});
						this.onKeyLine = true;
					}
					return;
				}
				default: {
					const bv = this.startBlockValue(map);
					if (bv) {
						if (bv.type === "block-seq") {
							if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
								yield* this.pop({
									type: "error",
									offset: this.offset,
									message: "Unexpected block-seq-ind on same line with key",
									source: this.source
								});
								return;
							}
						} else if (atMapIndent) map.items.push({ start });
						this.stack.push(bv);
						return;
					}
				}
			}
		}
		yield* this.pop();
		yield* this.step();
	}
	*blockSequence(seq) {
		const it = seq.items[seq.items.length - 1];
		switch (this.type) {
			case "newline":
				if (it.value) {
					const end = "end" in it.value ? it.value.end : void 0;
					if ((Array.isArray(end) ? end[end.length - 1] : void 0)?.type === "comment") end?.push(this.sourceToken);
					else seq.items.push({ start: [this.sourceToken] });
				} else it.start.push(this.sourceToken);
				return;
			case "space":
			case "comment":
				if (it.value) seq.items.push({ start: [this.sourceToken] });
				else {
					if (this.atIndentedComment(it.start, seq.indent)) {
						const end = seq.items[seq.items.length - 2]?.value?.end;
						if (Array.isArray(end)) {
							arrayPushArray(end, it.start);
							end.push(this.sourceToken);
							seq.items.pop();
							return;
						}
					}
					it.start.push(this.sourceToken);
				}
				return;
			case "anchor":
			case "tag":
				if (it.value || this.indent <= seq.indent) break;
				it.start.push(this.sourceToken);
				return;
			case "seq-item-ind":
				if (this.indent !== seq.indent) break;
				if (it.value || includesToken(it.start, "seq-item-ind")) seq.items.push({ start: [this.sourceToken] });
				else it.start.push(this.sourceToken);
				return;
		}
		if (this.indent > seq.indent) {
			const bv = this.startBlockValue(seq);
			if (bv) {
				this.stack.push(bv);
				return;
			}
		}
		yield* this.pop();
		yield* this.step();
	}
	*flowCollection(fc) {
		const it = fc.items[fc.items.length - 1];
		if (this.type === "flow-error-end") {
			let top;
			do {
				yield* this.pop();
				top = this.peek(1);
			} while (top?.type === "flow-collection");
		} else if (fc.end.length === 0) {
			switch (this.type) {
				case "comma":
				case "explicit-key-ind":
					if (!it || it.sep) fc.items.push({ start: [this.sourceToken] });
					else it.start.push(this.sourceToken);
					return;
				case "map-value-ind":
					if (!it || it.value) fc.items.push({
						start: [],
						key: null,
						sep: [this.sourceToken]
					});
					else if (it.sep) it.sep.push(this.sourceToken);
					else Object.assign(it, {
						key: null,
						sep: [this.sourceToken]
					});
					return;
				case "space":
				case "comment":
				case "newline":
				case "anchor":
				case "tag":
					if (!it || it.value) fc.items.push({ start: [this.sourceToken] });
					else if (it.sep) it.sep.push(this.sourceToken);
					else it.start.push(this.sourceToken);
					return;
				case "alias":
				case "scalar":
				case "single-quoted-scalar":
				case "double-quoted-scalar": {
					const fs = this.flowScalar(this.type);
					if (!it || it.value) fc.items.push({
						start: [],
						key: fs,
						sep: []
					});
					else if (it.sep) this.stack.push(fs);
					else Object.assign(it, {
						key: fs,
						sep: []
					});
					return;
				}
				case "flow-map-end":
				case "flow-seq-end":
					fc.end.push(this.sourceToken);
					return;
			}
			const bv = this.startBlockValue(fc);
			/* istanbul ignore else should not happen */
			if (bv) this.stack.push(bv);
			else {
				yield* this.pop();
				yield* this.step();
			}
		} else {
			const parent = this.peek(2);
			if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
				yield* this.pop();
				yield* this.step();
			} else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
				const start = getFirstKeyStartProps(getPrevProps(parent));
				fixFlowSeqItems(fc);
				const sep = fc.end.splice(1, fc.end.length);
				sep.push(this.sourceToken);
				const map = {
					type: "block-map",
					offset: fc.offset,
					indent: fc.indent,
					items: [{
						start,
						key: fc,
						sep
					}]
				};
				this.onKeyLine = true;
				this.stack[this.stack.length - 1] = map;
			} else yield* this.lineEnd(fc);
		}
	}
	flowScalar(type) {
		if (this.onNewLine) {
			let nl = this.source.indexOf("\n") + 1;
			while (nl !== 0) {
				this.onNewLine(this.offset + nl);
				nl = this.source.indexOf("\n", nl) + 1;
			}
		}
		return {
			type,
			offset: this.offset,
			indent: this.indent,
			source: this.source
		};
	}
	startBlockValue(parent) {
		switch (this.type) {
			case "alias":
			case "scalar":
			case "single-quoted-scalar":
			case "double-quoted-scalar": return this.flowScalar(this.type);
			case "block-scalar-header": return {
				type: "block-scalar",
				offset: this.offset,
				indent: this.indent,
				props: [this.sourceToken],
				source: ""
			};
			case "flow-map-start":
			case "flow-seq-start": return {
				type: "flow-collection",
				offset: this.offset,
				indent: this.indent,
				start: this.sourceToken,
				items: [],
				end: []
			};
			case "seq-item-ind": return {
				type: "block-seq",
				offset: this.offset,
				indent: this.indent,
				items: [{ start: [this.sourceToken] }]
			};
			case "explicit-key-ind": {
				this.onKeyLine = true;
				const start = getFirstKeyStartProps(getPrevProps(parent));
				start.push(this.sourceToken);
				return {
					type: "block-map",
					offset: this.offset,
					indent: this.indent,
					items: [{
						start,
						explicitKey: true
					}]
				};
			}
			case "map-value-ind": {
				this.onKeyLine = true;
				const start = getFirstKeyStartProps(getPrevProps(parent));
				return {
					type: "block-map",
					offset: this.offset,
					indent: this.indent,
					items: [{
						start,
						key: null,
						sep: [this.sourceToken]
					}]
				};
			}
		}
		return null;
	}
	atIndentedComment(start, indent) {
		if (this.type !== "comment") return false;
		if (this.indent <= indent) return false;
		return start.every((st) => st.type === "newline" || st.type === "space");
	}
	*documentEnd(docEnd) {
		if (this.type !== "doc-mode") {
			if (docEnd.end) docEnd.end.push(this.sourceToken);
			else docEnd.end = [this.sourceToken];
			if (this.type === "newline") yield* this.pop();
		}
	}
	*lineEnd(token) {
		switch (this.type) {
			case "comma":
			case "doc-start":
			case "doc-end":
			case "flow-seq-end":
			case "flow-map-end":
			case "map-value-ind":
				yield* this.pop();
				yield* this.step();
				break;
			case "newline": this.onKeyLine = false;
			default:
				if (token.end) token.end.push(this.sourceToken);
				else token.end = [this.sourceToken];
				if (this.type === "newline") yield* this.pop();
		}
	}
};
//#endregion
//#region node_modules/yaml/browser/dist/public-api.js
function parseOptions(options) {
	const prettyErrors = options.prettyErrors !== false;
	return {
		lineCounter: options.lineCounter || prettyErrors && new LineCounter() || null,
		prettyErrors
	};
}
/** Parse an input string into a single YAML.Document */
function parseDocument(source, options = {}) {
	const { lineCounter, prettyErrors } = parseOptions(options);
	const parser = new Parser(lineCounter?.addNewLine);
	const composer = new Composer(options);
	let doc = null;
	for (const _doc of composer.compose(parser.parse(source), true, source.length)) if (!doc) doc = _doc;
	else if (doc.options.logLevel !== "silent") {
		doc.errors.push(new YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
		break;
	}
	if (prettyErrors && lineCounter) {
		doc.errors.forEach(prettifyError(source, lineCounter));
		doc.warnings.forEach(prettifyError(source, lineCounter));
	}
	return doc;
}
//#endregion
//#region src/okf/conformance.ts
/**
* What the OKF v0.3 spec says about a page's frontmatter, checked with a real
* YAML parser: the part of `okf.js lint` that is not particular to a team wiki.
*
* Ported to TypeScript, and changed, from `validate.py` of the official
* okf-generate skill (Copyright 2026 Google LLC, Apache License 2.0, see
* skills/LICENSE.md), so lint needs no Python. The rules lint already had
* (status values, reserved files, footnotes, links, duplicate source ids) stay
* in toolchain.ts. `scripts/conformance-smoke.mjs` compares the two on the
* same pages, and fails when a newer validate.py knows a check this one lacks.
*
* @module
*/
const ACTOR_RE = /^([^\s/:]+\/\S+|[A-Za-z][A-Za-z0-9+.-]*:\S+)$/;
const SPDX_RE = /^[A-Za-z0-9.+-]+( (AND|OR|WITH) [A-Za-z0-9.+-]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SCHEME_RE$1 = /^[a-z][a-z0-9+.-]*:/i;
/**
* Whether a file opens with a frontmatter line, exactly `---` (SPEC §4).
* @param source - the file's text.
* @returns true when it does.
*/
function opensFrontmatter(source) {
	return /^\uFEFF?---(\r?\n|$)/.test(source);
}
/**
* Parse a file's frontmatter (SPEC §4: a YAML 1.2 mapping, core schema, no
* repeated key, no custom tag).
* @param source - the file's text.
* @returns the mapping, or why it cannot be read.
*/
function readFrontmatter(source) {
	if (!opensFrontmatter(source)) return { state: "absent" };
	const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
	const end = lines.indexOf("---", 1);
	if (end < 0) return {
		state: "broken",
		line: 1,
		why: "the closing --- line is missing"
	};
	const doc = parseDocument(lines.slice(1, end).join("\n"), {
		strict: false,
		uniqueKeys: true,
		logLevel: "silent"
	});
	const problem = doc.errors[0] ?? doc.warnings.find((warning) => warning.code === "TAG_RESOLVE_FAILED");
	if (problem !== void 0) {
		const at = problem.linePos?.[0].line ?? 0;
		const key = /^\s*(?:-\s+)?([^:]+?)\s*:/.exec(lines[at] ?? "")?.[1];
		const why = problem.code === "DUPLICATE_KEY" ? `it repeats the key '${key ?? ""}'; each key appears once` : `it is not valid YAML (${(problem.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/, "")}); quote a value that holds ': ' or starts with a special character`;
		return {
			state: "broken",
			line: at + 1,
			why
		};
	}
	let meta;
	try {
		meta = doc.toJS();
	} catch (error) {
		return {
			state: "broken",
			line: 1,
			why: `it is not valid YAML (${error.message})`
		};
	}
	if (meta === null || meta === void 0) return {
		state: "ok",
		meta: {}
	};
	if (!isMapping(meta)) return {
		state: "broken",
		line: 1,
		why: "it is not a list of key: value lines"
	};
	return {
		state: "ok",
		meta
	};
}
/**
* Whether a link or path field names something inside the bundle that is not
* there (SPEC §6). URLs and paths that leave the bundle are not checked.
* @param value - the link target or field value.
* @param file - the file that holds it.
* @param root - the bundle root.
* @returns true when it is missing.
*/
function missingTarget(value, file, root) {
	if (SCHEME_RE$1.test(value) || value.startsWith("//")) return false;
	let path = value.split(/[#?]/)[0] ?? "";
	if (path === "") return false;
	try {
		path = decodeURIComponent(path);
	} catch {}
	const target = path.startsWith("/") ? join(root, path) : resolve(dirname(file), path);
	const inside = relative(resolve(root), target);
	if (inside === ".." || inside.startsWith(`..${sep}`) || resolve(inside) === inside) return false;
	return !existsSync(target);
}
/**
* Check a page's frontmatter fields (SPEC §4 to §7 and §10).
* @param meta - the parsed frontmatter.
* @param body - the page's Markdown.
* @param missing - whether a path field's value names a missing file of the bundle.
* @returns the findings.
*/
function checkFields(meta, body, missing) {
	const out = [];
	const warn = (message) => {
		out.push({
			level: "warning",
			message
		});
	};
	const actor = (field, value) => {
		if (typeof value !== "string" || !ACTOR_RE.test(value)) warn(`${field} ${show(value)} is not an actor: write <tool>/<model>, or <scheme>:<id> such as human:<id>`);
	};
	const time = (field, value) => {
		const at = instant(value);
		if (at === void 0) warn(`${field} ${show(value)} is not a date-time with an offset ("2026-06-30T14:00:00Z") or a date ("2026-06-30")`);
		return at;
	};
	/** Times that are compared with each other need more than a day. */
	const exact = (field, value) => {
		const at = time(field, value);
		if (at !== void 0 && DATE_RE.test(String(value))) warn(`${field} is only a date; write a date-time, because readers compare generated.at with verified[].at`);
		return at;
	};
	const path = (field, value) => {
		if (typeof value === "string" && value !== "" && missing(value)) warn(`${field} ${value} does not exist in the bundle`);
	};
	const window = (field, value) => {
		if (!isMapping(value) || blank(value.from) || blank(value.to)) {
			warn(`${field} is a { from, to } pair of dates`);
			return;
		}
		time(`${field}.from`, value.from);
		time(`${field}.to`, value.to);
	};
	for (const key of [
		"type",
		"title",
		"description",
		"status"
	]) {
		const value = meta[key];
		if (value !== null && value !== void 0 && typeof value !== "string") warn(`quote ${key}: YAML reads ${show(value)} as ${Array.isArray(value) ? "a list" : `a ${typeof value === "object" ? "mapping" : typeof value}`}, not text`);
	}
	const tags = meta.tags;
	if (!blank(tags) && !Array.isArray(tags)) warn(`tags ${show(tags)} is not a list; write tags: [a, b]`);
	path("superseded_by", meta.superseded_by);
	path("resource", meta.resource);
	let written;
	const generated = meta.generated;
	if (!blank(generated)) {
		if (!isMapping(generated) || blank(generated.by)) warn("generated needs a by field: { by: \"<tool>/<model>\", at: \"<date-time>\" }");
		else {
			actor("generated.by", generated.by);
			if (!blank(generated.at)) written = exact("generated.at", generated.at);
		}
	}
	const checked = [];
	for (const [index, event] of asList(meta.verified).entries()) {
		const field = `verified[${String(index)}]`;
		if (!isMapping(event) || blank(event.by) || blank(event.at)) {
			warn(`${field} needs both by and at, so readers ignore it`);
			continue;
		}
		actor(`${field}.by`, event.by);
		const at = exact(`${field}.at`, event.at);
		if (at !== void 0) checked.push(at);
	}
	if (written !== void 0 && checked.length > 0 && checked.every((at) => at < (written ?? 0))) out.push({
		level: "info",
		message: "verified only before its last change, so it counts as unverified"
	});
	if (!blank(meta.stale_after) && instant(meta.stale_after) === void 0) warn(`stale_after ${show(meta.stale_after)} does not parse, so readers treat the page as stale`);
	if (!blank(meta.usage_window)) window("usage_window", meta.usage_window);
	for (const [index, entry] of asList(meta.sources).entries()) {
		const field = `sources[${String(index)}]`;
		if (!isMapping(entry)) {
			warn(`${field} is not a mapping, so readers ignore it; write - { id: …, resource: … }`);
			continue;
		}
		if (blank(entry.resource)) {
			out.push({
				level: "error",
				message: `${field} has no 'resource'`
			});
			continue;
		}
		if (!blank(entry.author)) actor(`${field}.author`, entry.author);
		if (!blank(entry.last_modified)) time(`${field}.last_modified`, entry.last_modified);
		if (!blank(entry.usage_window)) window(`${field}.usage_window`, entry.usage_window);
		if (!blank(entry.usage_count) && blank(entry.usage_window) && blank(meta.usage_window)) warn(`${field}.usage_count needs a usage_window that says over which period`);
	}
	if (meta.type === "Attested Computation") {
		if (blank(meta.runtime)) warn("an Attested Computation needs runtime");
		const blocks = computationBlocks(body);
		path("computation", meta.computation);
		if (!blank(meta.computation)) {
			if (blocks > 0) warn("it has a computation field, so its Computation section holds no code block too");
		} else if (blocks !== 1) warn(blocks === 0 ? "no computation: neither a computation field nor a code block in a Computation section" : `put one code block in the Computation section; readers use the first of ${String(blocks)}`);
		for (const [index, entry] of asList(meta.parameters).entries()) if (!isMapping(entry) || blank(entry.name) || blank(entry.type)) warn(`parameters[${String(index)}] needs name and type`);
		for (const key of ["executor", "attester"]) {
			const value = meta[key];
			if (blank(value)) continue;
			if (!isMapping(value) || blank(value.resource)) {
				warn(`${key} is a mapping with a resource field`);
				continue;
			}
			if (key === "executor" && !Array.isArray(value.receipt)) warn("executor.receipt lists the fields a run returns");
			path(`${key}.resource`, value.resource);
		}
		if (blank(meta.attester)) out.push({
			level: "info",
			message: "without an attester, readers cannot show its values as attested"
		});
	}
	return out;
}
/**
* Check the root index.md's frontmatter (SPEC §8.1), beyond its version.
* @param meta - the parsed frontmatter.
* @param missing - whether a path names a missing file of the bundle.
* @returns the findings.
*/
function checkRootIndex(meta, missing) {
	const out = [];
	if (!blank(meta.okf_version) && typeof meta.okf_version !== "string") out.push({
		level: "warning",
		message: `quote okf_version: "${String(meta.okf_version)}"`
	});
	const license = meta.license;
	if (typeof license === "string" && license !== "" && !SPDX_RE.test(license) && missing(license)) out.push({
		level: "warning",
		message: `license ${show(license)} is neither an SPDX expression (CC-BY-4.0) nor a file in the bundle`
	});
	return out;
}
/**
* The code blocks in a page's Computation section, up to the next heading of
* the same or a higher level (SPEC §10.3).
* @param body - the page's Markdown.
* @returns how many.
*/
function computationBlocks(body) {
	let level;
	let fence;
	let count = 0;
	for (const line of body.split(/\r?\n/)) {
		const stripped = line.trimStart();
		if (fence !== void 0) {
			if (stripped.startsWith(fence)) fence = void 0;
			continue;
		}
		if (/^(```|~~~)/.test(stripped)) {
			fence = stripped.slice(0, 3);
			if (level !== void 0) count += 1;
			continue;
		}
		const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
		if (heading === null) continue;
		const depth = heading[1]?.length ?? 1;
		if (level !== void 0 && depth <= level) break;
		if (level === void 0 && heading[2]?.trim().toLowerCase() === "computation") level = depth;
	}
	return count;
}
/** The spec's two timestamp forms, `T` between date and time included. */
function instant(value) {
	return typeof value === "string" && !/\s/.test(value) ? parseInstant(value) : void 0;
}
/** Null, an empty string and an empty list mean an absent key (SPEC §11.2). */
function blank(value) {
	return value === void 0 || value === null || value === "" || Array.isArray(value) && value.length === 0;
}
/** One item stands for a list with one item (SPEC §11.2). */
function asList(value) {
	return blank(value) ? [] : Array.isArray(value) ? value : [value];
}
function isMapping(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** A value as a message quotes it. */
function show(value) {
	return typeof value === "string" ? `'${value}'` : JSON.stringify(value) ?? String(value);
}
//#endregion
//#region src/okf/rules.ts
/**
* The rules every wiki shares: the `# Team rules` section of a bundle's
* SCHEMA.md, between two comment lines. SCHEMA.md belongs to the project, so
* nothing changes it on its own: `okf.js lint` says when the section is behind
* this text, and `okf.js rules`, run when a person asks, brings it up to date
* and leaves the rest of the file alone.
*
* @module
*/
/** The date of the text below. Change it with every change to the text: an older toolchain then leaves a newer section alone. */
const RULES_VERSION = "2026.12.31";
const START_RE = /^<!-- okf\.js rules ([\d.]+) start\b.*-->[ \t]*$/m;
const END = "<!-- okf.js rules end -->";
const TEXT = `# Team rules

The same in every project wiki. \`okf.js lint\` checks the rules marked **[lint]**; the
others need your judgement. Do not edit this section: \`okf.js rules\` brings it up to date,
and rules for this wiki alone go under *Project rules*. \`AGENTS.md\` or the session context
gives the command that runs \`okf.js\` here.

## Writing a page

- **Look before you write.** Run \`okf.js similar "<planned title>"\` before every new page, and
  read the pages it marks \`SAME NAME\` or \`SIMILAR\`. Update one that covers the subject.
- **Types, properties, folders and tags come from this file**, spelled as listed **[lint]**.
  Never make one up. When none fits, ask the person, and add it to its table or list only
  after they agree, before a page uses it. Change nothing else in this file unless a person asks.
- **Facts go in the body**, not in properties: versions, sizes, endpoints, states. Use a table
  when there are several, each cited.
- **Folders group pages by topic** (for a code project, by main module), never by type. Past
  about 20 pages at the root **[lint]**, propose topic folders, then move pages with
  \`okf.js move <page> <folder>/\`, which repoints every link. \`queries/\`, \`archive/\` and
  \`sources/\` are fixed and need no listing.
- **Every page you write or change is an unreviewed draft:** \`status: draft\` and
  \`generated: { by: "<tool>/<model>", at: "<now, RFC 3339 date-time>" }\`, both on every page
  **[lint]**. Keep its \`verified\` entries: they are history. Do not touch a page that needs no change.
- **\`generated.at\` is the page's date.** Write no \`created\`, \`updated\` or \`lifecycle\`, and
  remove them from a page you change **[lint, on drafts]**.
- **Link** related pages with relative links where that helps the reader. A page no other page
  links to is reported **[lint]**.
- **Never write a password, token or key.** Say where it is kept. Lint knows common token
  formats only **[lint]**.

## Sources

- **Cite every claim** with a footnote whose label is the \`id\` of an entry in the page's
  \`sources\` (\`…excludes tax.[^refund-policy]\`). A page without sources
  is an error, a label without an entry a warning **[lint]**; whether the source says so, lint
  cannot tell. Leave out what no source supports, or ask. When only a person knows it, cite where
  it is written down (a ticket, the minutes), or keep their note as a \`.txt\` under \`sources/\`.
  Never invent a source.
- **Cite a source by its URL; keep no copy.** A Markdown copy, or a \`type: Source\` page, is an
  error **[lint]**. \`sources/\` only keeps files a person hands over (a workbook, PDF, image),
  named \`YYYY-MM-DD-<slug>.<ext>\` **[lint]** and never edited. Over 50 MB, cite the URL instead **[lint]**.
- **Pin what can change**, so \`okf.js drift\` and lint notice **[lint]**:
  - a file in a git repository: its URL at a commit (\`…/blob/<commit>/<path>\`), never at a
    branch; for a path in this repository, \`blob:\` (\`okf.js drift --hash <file>\`);
  - a file under \`sources/\` or on this machine: \`sha256:\` (\`okf.js drift --sha256 <file>\`);
  - a web page: \`last_modified\` or the date you read it. If losing it would hurt, keep a PDF
    under \`sources/\` and cite both.
- **No \`file:///\` source in a team wiki [lint]:** others cannot open it.
- Re-pin a source only after you read it again.

## Review

A page is *reviewed* when its newest \`verified\` entry is by \`human:<id>\` and is not older than
its \`generated.at\`. Anything else is unreviewed, however good it looks.

- **Reviewing is a person's decision.** Never mark a page reviewed, or set \`status: stable\`, on
  your own initiative. A \`stable\` page without a current review is an error **[lint]**: make it
  a draft, never add a review to pass lint. Lint cannot tell whether the person really agreed.
- **Record a review only when that person**, in the conversation, says which pages, confirms they
  read them and agree, and gives you their id. Never take an id from git, the login or a commit.
  \`okf.js mark-reviewed <page>... --by <id>\` then adds the \`verified\` entry, sets \`status: stable\`
  and \`stale_after\` (182 days from today, or the date they give) and drops \`needs-review\`.
  Do not edit the page afterwards: an edit makes it a draft again.
- **A reviewed page carries \`stale_after\`**, and is due again once that has passed **[lint]**.
- **Checking a page again**, against its sources:
  - still true: change nothing, and tell the person it is ready to be marked reviewed;
  - out of date: rewrite it as a draft, and re-pin the sources you read;
  - sources disagree: say so in the body, tag it \`contested\` and ask a person. When that takes
    more than a sentence, write a \`Conflict\` page linking both sides, if that type is listed;
  - wrong or obsolete: retire it, as below;
  - no time to fix it now: tag it \`needs-review\` and say why in the log entry.

## Retiring and moving pages

- **Deprecate, don't delete.** Set \`status: deprecated\`, with \`superseded_by: <relative link>\` or
  a \`## Deprecation\` section saying why **[lint]**. The body links to the replacement too, for
  readers that skip frontmatter **[lint]**. Delete a file only when nothing links to it and a
  person asked.
- **Merge** duplicates into the better page and deprecate the other. **Split** a page on several
  subjects into one page each. **Rename** a page by deprecating the old path. Each time the old
  path keeps a short page with links, and you repoint the links to it.
- **Archive** a deprecated page (move it under \`archive/\`) only once no page links to it **[lint]**,
  and never edit it afterwards.

## Saved answers

Answering a question writes nothing. When an answer took real work and the person asks to keep
it, write a \`type: Query\` page in \`queries/\` **[lint]**: the question as the title, the conclusion
first, then the reasoning, with links to the pages it drew on and the \`sources\` it relies on. When
it becomes a stable fact, fold it into another page and deprecate the Query.

## Finishing a change

Add a log entry for each change (\`okf.js log "**Update**: [Page](page.md) - why"\`), then run
\`okf.js links\`, \`index\` and \`lint\`. Fix every error; fix each warning or tell the person why it stays.`;
/**
* The shared rules as they stand in SCHEMA.md, with the lines that mark them.
* @returns the block, without a line end.
*/
function sharedRules() {
	return `<!-- okf.js rules ${RULES_VERSION} start: 'okf.js rules' replaces this part; keep the project's own rules below it -->\n${TEXT}\n${END}`;
}
/** The marked block's place, or undefined. */
function marked(schema) {
	const start = START_RE.exec(schema);
	if (start === null) return void 0;
	const end = schema.indexOf(END, start.index);
	return end < 0 ? void 0 : {
		start: start.index,
		end: end + 25,
		version: start[1] ?? ""
	};
}
/** The unmarked `# Team rules` section's place, or undefined. */
function earlier(schema) {
	const heading = /^# Team rules[ \t]*$/m.exec(schema);
	if (heading === null) return void 0;
	const body = heading.index + heading[0].length;
	const next = /^# /m.exec(schema.slice(body));
	return {
		start: heading.index,
		body,
		end: next === null ? schema.length : body + next.index
	};
}
/**
* Whether a SCHEMA.md carries the shared rules as this toolchain has them.
* @param source - the SCHEMA.md text.
* @returns the state.
*/
function rulesState(source) {
	const schema = source.replace(/\r\n/g, "\n");
	const block = marked(schema);
	if (block === void 0) return earlier(schema) === void 0 ? "absent" : "earlier";
	if (block.version.localeCompare("2026.12.31", "en", { numeric: true }) > 0) return "newer";
	return schema.slice(block.start, block.end) === sharedRules() ? "current" : "behind";
}
/** OKF `status` values (SPEC §5.4). */
const OKF_STATUSES = /* @__PURE__ */ new Set([
	"draft",
	"stable",
	"deprecated"
]);
/** The persistent "re-check this" flag on a stable page. */
const REVIEW_TAG = "needs-review";
/** Files OKF reserves at every level (SPEC §3.1). */
const RESERVED$1 = /* @__PURE__ */ new Set(["index.md", "log.md"]);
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
/** The top-level properties OKF v0.3 defines (`KNOWN_KEYS` in OKF's own validate.py): always allowed. */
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
const LINK_RE$1 = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const WIKILINK_RE$1 = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
const FOOTNOTE_RE = /\[\^([^\]\s]+)\]/g;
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
	return markdownFiles(root).filter((path) => !RESERVED$1.has(path.split(sep).at(-1) ?? ""));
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
		if (RESERVED$1.has(path.split(sep).at(-1) ?? "")) return false;
		if (path.startsWith(`${base}${sep}`)) return true;
		return (text$1(parsePage(read$1(path) ?? "").meta, "type") ?? "").trim().toLowerCase() === "source";
	});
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
function stripCode$1(body) {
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
		const title = text$1(page.meta, "title")?.trim().toLowerCase();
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
/** Every page of a bundle, read. */
function pagesOf(root) {
	return conceptFiles(root).map((path) => load(root, path));
}
/** Whether a bundle sits in a team wiki hub: an AGENTS.md with a project registry in its folder or above it. */
function teamHub(root) {
	for (let dir = resolve(root);; dir = dirname(dir)) {
		if (/^## Project registry\s*$/m.test(read$1(join(dir, "AGENTS.md")) ?? "")) return true;
		if (dirname(dir) === dir) return false;
	}
}
/** Whether a page's `sources`, in any YAML form, holds an entry with a resource. */
function hasSources(meta) {
	return [meta.sources].flat().some((entry) => typeof entry === "object" && entry !== null && typeof entry.resource === "string");
}
/** Secrets that are recognisable by their form: private keys, and GitHub, GitLab, AWS, Google, Slack and Anthropic or OpenAI keys. */
const SECRET_RE = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{35}|xox[abprs]-[A-Za-z0-9-]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,})/;
/**
* Whether a source URL names a repository file at a branch or tag, which
* moves, instead of at a commit: `…/blob/<ref>/<path>` (GitHub, GitLab), or an
* Azure DevOps file URL without `version=GC<commit>`.
* @param resource - the source's URL.
* @returns true when nothing pins it.
*/
function unpinned(resource) {
	if (!/^https?:/i.test(resource)) return false;
	const ref = /\/blob\/([^/?#]+)\/[^?#]/.exec(resource)?.[1];
	if (ref !== void 0) return !/^[0-9a-f]{7,64}$/i.test(ref);
	return /\/_git\/[^/?#]+\?(?:[^#]*&)?path=/i.test(resource) && !/[?&]version=GC[0-9a-f]{7,64}/i.test(resource);
}
/**
* Check a page against the shared rules (rules.ts) that are not already part
* of the general checks. A stable page nobody reviewed, a page
* without sources and an exposed secret are errors; the rest are warnings.
* Deprecated pages need neither a review nor sources of their own.
* @param page - the page; not an archived one.
* @param status - its `status`.
* @param hasSources - whether its `sources` name anything.
* @param inHub - whether it belongs to a team wiki.
* @param pageOf - the page a link leads to.
* @param root - the bundle root.
* @returns the findings, without the page's name.
*/
function checkRules(page, status, hasSources, inHub, pageOf, root) {
	const errors = [];
	const warnings = [];
	const infos = [];
	if (SECRET_RE.test(page.source)) errors.push("it holds what looks like a password, token or key; remove it, say where it is kept instead, and have it replaced, because git keeps the old text");
	const links = [...stripCode$1(page.body).matchAll(LINK_RE$1)].map((match) => match[1] ?? "");
	if (status === "deprecated") {
		const superseded = text$1(page.meta, "superseded_by");
		const target = superseded === void 0 ? void 0 : resolveTarget(superseded, page.path, root);
		if (target !== void 0 && !links.some((href) => resolveTarget(href, page.path, root) === target)) warnings.push(`the body does not link to ${superseded ?? ""}, which replaces it; readers that skip frontmatter miss that`);
		return {
			errors,
			warnings,
			infos
		};
	}
	if (status === "") warnings.push("no 'status', which readers take as stable; write draft until a person reviews the page");
	if (!("generated" in page.meta) && keyLines(splitPage(page.source)?.block ?? [], "generated") === void 0) warnings.push("no 'generated'; write { by: \"<tool>/<model>\", at: \"<date-time>\" }, so readers know who wrote it and when");
	const retired = RETIRED_KEYS.filter((key) => key !== "lifecycle" && key in page.meta);
	if (status === "draft" && retired.length > 0) warnings.push(`retired ${retired.map((key) => `'${key}'`).join(" and ")}; the page's date is generated.at`);
	if (status === "stable") {
		if (reviewState(page.source).tier !== "human-reviewed") errors.push("stable, but no person has reviewed it since its last change; make it a draft until one does");
		else if (text$1(page.meta, "stale_after") === void 0) warnings.push("reviewed, but it has no 'stale_after', so it never comes up for review again");
	}
	const entries = sourceEntries(page.source);
	if (!hasSources) errors.push("no sources; list what it rests on and cite it, or ask a person where it comes from (never invent one)");
	for (const entry of entries) {
		if (entry.blob === void 0 && entry.sha256 === void 0 && unpinned(entry.resource)) warnings.push(`source ${entry.resource} is at a branch, not at a commit, so nobody notices when it changes`);
		if (inHub && /^file:/i.test(entry.resource.trim())) warnings.push(`source ${entry.resource} is on one machine; cite a URL the team can open, or hand the file over under sources/`);
	}
	const uncited = entries.filter((entry) => entry.id !== void 0 && !page.body.includes(`[^${entry.id}]`)).map((entry) => entry.id);
	if (uncited.length > 0) infos.push(`lists ${uncited.map((id) => `'${id ?? ""}'`).join(", ")} in sources, but no footnote cites ${uncited.length === 1 ? "it" : "them"}`);
	for (const href of new Set(links)) {
		const target = pageOf(href);
		if (target === void 0 || target === page || text$1(target.meta, "status") !== "deprecated") continue;
		if (relative(root, target.path).split(sep)[0] === "archive") warnings.push(`links to the archived page ${target.rel}; link what replaced it`);
		else infos.push(`links to the deprecated page ${target.rel}; link what replaced it`);
	}
	return {
		errors,
		warnings,
		infos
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
	const rules = rulesState(read$1(join(root, "SCHEMA.md")) ?? "");
	const ruled = rules !== "absent" && rules !== "earlier";
	if (rules === "behind" || rules === "earlier") warnings.push("/SCHEMA.md: its Team rules are behind this toolchain's; when a person agrees, 'okf.js rules' brings them up to date and keeps the rest of the file");
	const inHub = teamHub(root);
	const pageAt = new Map(pagesOf(root).map((page) => [page.path, page]));
	let rootPages = 0;
	const pages = [...pageAt.values()];
	const files = pages.map((page) => page.path);
	const concepts = pages.filter((page) => page.hasFrontmatter && (text$1(page.meta, "type") ?? "").trim() !== "");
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
		if (RESERVED$1.has(path.split(sep).at(-1) ?? "")) continue;
		const body = stripCode$1(parsePage(read$1(path) ?? "").body);
		for (const match of body.matchAll(LINK_RE$1)) {
			const target = resolveTarget(match[1] ?? "", path, root);
			if (target === void 0) continue;
			linkPages(path, target);
			cited.add(target);
		}
		for (const match of body.matchAll(WIKILINK_RE$1)) {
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
		const superseded = text$1(page.meta, "superseded_by");
		const replacement = superseded === void 0 ? void 0 : resolveTarget(superseded, page.path, root);
		if (replacement !== void 0) linkPages(page.path, replacement);
	}
	for (const page of pages) {
		const r = page.rel;
		const front = readFrontmatter(page.source);
		if (front.state === "broken") {
			errors.push(`${r}:${String(front.line)}: the frontmatter cannot be read: ${front.why} (OKF §4)`);
			continue;
		}
		const top = relative(root, page.path).split(sep);
		const archived = top[0] === "archive";
		const isSource = top[0] === "sources";
		if (isSource && front.state === "absent") {
			errors.push(`${r}: Markdown under sources/; only files handed over as-is (a workbook, PDF, image) live there, and no capture is kept in git`);
			continue;
		}
		if (front.state === "absent") {
			warnings.push(`${r}: not a concept (no frontmatter), so OKF readers skip it`);
			continue;
		}
		const type = (text$1(page.meta, "type") ?? "").trim();
		if (type === "") {
			warnings.push(`${r}: not a concept (no 'type' in the frontmatter), so OKF readers skip it`);
			continue;
		}
		for (const finding of checkFields(front.meta, page.body, (value) => missingTarget(value, page.path, root))) ({
			error: errors,
			warning: warnings,
			info: infos
		})[finding.level].push(`${r}: ${finding.message}`);
		if (typesKnown !== void 0 && !typesKnown.has(type)) errors.push(`${r}: type '${type}' is not in SCHEMA.md's type registry; use a listed type, or have a person add it to the registry first`);
		const folder = top.slice(0, -1).join("/");
		if (folder === "") {
			if (relative(root, page.path) !== "SCHEMA.md") rootPages += 1;
		} else if (foldersKnown !== void 0 && !FIXED_DIRS.has(top[0] ?? "") && !foldersKnown.has(folder)) warnings.push(`${r}: folder '${folder}/' is not in SCHEMA.md's Folders; add it there (a SCHEMA change a person reviews) or move the page with 'okf.js move'`);
		const status = (text$1(page.meta, "status") ?? "").trim();
		if (status !== "" && !OKF_STATUSES.has(status)) errors.push(`${r}: status '${status}' is not an OKF value (draft | stable | deprecated); flag a page for review with the '${REVIEW_TAG}' tag instead`);
		if ("lifecycle" in page.meta) {
			const life = (text$1(page.meta, "lifecycle") ?? "").trim();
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
		for (const field of ["title", "description"]) if (text$1(page.meta, field) === void 0) warnings.push(`${r}: missing '${field}'`);
		if (text$1(page.meta, "review_after") !== void 0) warnings.push(`${r}: legacy 'review_after'; OKF names this field 'stale_after'`);
		const superseded = text$1(page.meta, "superseded_by");
		if (status === "deprecated" && !archived && superseded === void 0 && !/^##\s*Deprecation\s*$/m.test(page.body)) errors.push(`${r}: deprecated without superseded_by or a '## Deprecation' section`);
		if (superseded !== void 0 && status !== "deprecated") warnings.push(`${r}: superseded_by means something only with status: deprecated`);
		if (archived && status !== "" && status !== "deprecated") warnings.push(`${r}: under /archive/ but status is '${status}'; archived pages are 'deprecated'`);
		if (ruled && !archived) {
			const found = checkRules(page, status, hasSources(front.meta), inHub, (href) => {
				const target = resolveTarget(href, page.path, root);
				return target === void 0 ? void 0 : pageAt.get(target);
			}, root);
			errors.push(...found.errors.map((message) => `${r}: ${message}`));
			warnings.push(...found.warnings.map((message) => `${r}: ${message}`));
			infos.push(...found.infos.map((message) => `${r}: ${message}`));
		}
		const tags = list(page.meta, "tags");
		if (freshness(text$1(page.meta, "stale_after"), now) === "stale" && (status === "" || status === "stable") && !tags.includes("needs-review")) warnings.push(`${r}: review overdue since ${text$1(page.meta, "stale_after") ?? ""}; re-verify it, or tag it ${REVIEW_TAG} if that cannot be done now`);
		const entries = sourceEntries(page.source);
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
		const prose = stripCode$1(page.body);
		for (const label of new Set([...prose.matchAll(FOOTNOTE_RE)].map((match) => match[1] ?? ""))) if (!ids.has(label)) warnings.push(`${r}: footnote [^${label}] has no sources entry with that id`);
		const bare = [...ids].filter((id) => new RegExp(`(?<![!^\\]])\\[${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\](?![(:[])`).test(prose));
		if (bare.length > 0) infos.push(`${r}: cites ${bare.map((id) => `[${id}]`).join(", ")} inline; OKF v0.3 cites with footnotes ([^id]), which 'okf.js migrate' converts`);
		if (/^#+\s*Citations\s*$/m.test(page.body)) warnings.push(`${r}: '# Citations' section; cite with [^source-id] footnotes and the 'sources' frontmatter instead`);
		if (tagsKnown !== void 0) {
			for (const tag of tags) if (!tagsKnown.has(tag)) warnings.push(`${r}: tag '${tag}' is not in SCHEMA.md's tag taxonomy`);
		}
		for (const href of new Set([...prose.matchAll(LINK_RE$1)].map((match) => match[1] ?? ""))) if (missingTarget(href, page.path, root)) warnings.push(`${r}: link to ${href}, which does not exist in the bundle`);
		for (const match of prose.matchAll(WIKILINK_RE$1)) {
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
		if (name === "index.md" && dirname(path) !== resolve(root) && opensFrontmatter(read$1(path) ?? "")) errors.push(`${rel(root, path)}: an index.md below the bundle root has no frontmatter (OKF §8)`);
		if (name === "log.md") {
			const source = read$1(path) ?? "";
			if (opensFrontmatter(source)) errors.push(`${rel(root, path)}: log.md has no frontmatter (OKF §9)`);
			const dates = [...source.matchAll(/^##\s+(.+?)\s*$/gm)].map((match) => match[1] ?? "");
			for (const heading of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(heading)) errors.push(`${rel(root, path)}: log heading '## ${heading}' is not YYYY-MM-DD (OKF §9)`);
			const sorted = [...dates].sort().reverse();
			if (dates.join() !== sorted.join()) warnings.push(`${rel(root, path)}: log.md puts the newest date first`);
		}
	}
	if (rootPages > 20) infos.push(`${String(rootPages)} pages at the bundle root; propose topic folders (for a code project, one per main module) in SCHEMA.md's Folders, or use the ones listed there, and move pages with 'okf.js move'`);
	const index = read$1(join(root, "index.md"));
	if (index === void 0) warnings.push("/index.md: missing; run 'okf.js index'");
	else {
		const front = readFrontmatter(index);
		if (front.state === "broken") errors.push(`/index.md:${String(front.line)}: the frontmatter cannot be read: ${front.why} (OKF §4)`);
		else if (text$1(parsePage(index).meta, "okf_version") !== "0.3") warnings.push(`/index.md: okf_version is not "0.3"; run 'okf.js migrate'`);
		if (front.state === "ok") for (const finding of checkRootIndex(front.meta, (value) => missingTarget(value, join(root, "index.md"), root))) warnings.push(`/index.md: ${finding.message}`);
	}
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
	const pages = conceptFiles(root).map((path) => load(root, path)).filter((page) => page.hasFrontmatter && (text$1(page.meta, "type") ?? "") !== "");
	const described = folderRegistry(root) ?? /* @__PURE__ */ new Map();
	const relOf = (path) => relative(root, path).split(sep).join("/");
	const entry = (page, fromDir) => {
		const path = relOf(page.path);
		const title = (text$1(page.meta, "title") ?? path.split("/").at(-1)?.replace(/\.md$/, "") ?? "").replace(/[[\]]/g, "");
		const description = (text$1(page.meta, "description") ?? "").trim();
		const status = (text$1(page.meta, "status") ?? "").trim();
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
	const block = splitPage(read$1(indexPath) ?? "")?.block ?? [];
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
		if (read$1(path) !== next) write(path, next);
	}
	return total;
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
	const titleOf = new Map(pages.map((page) => [page.path, (text$1(page.meta, "title") ?? (page.path.split(sep).at(-1) ?? "").replace(/\.md$/, "")).trim()]));
	let expanded = 0;
	let files = 0;
	let ambiguous = 0;
	let missing = 0;
	for (const page of pages) {
		const spans = codeSpans(page.source);
		let count = 0;
		const next = page.source.replace(WIKILINK_RE$1, (whole, target, label, offset) => {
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
	const source = read$1(path) ?? "# Bundle Update Log\n";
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
		const source = read$1(path);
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
		const page = splitPage(read$1(path) ?? "");
		if (page === void 0) continue;
		changed.push({
			path: rel(root, path),
			notes: ["frontmatter removed (OKF §9)"]
		});
		if (options.dryRun !== true) write(path, page.body.replace(/^\s+/, ""));
	}
	const index = read$1(join(root, "index.md"));
	const outdated = index === void 0 || text$1(parsePage(index).meta, "okf_version") !== "0.3";
	if (outdated) changed.push({
		path: "/index.md",
		notes: [`okf_version "0.3"`]
	});
	if ((outdated || changed.length > 0) && options.dryRun !== true) writeIndex(root);
	return changed;
}
/**
* The starter SCHEMA.md: the bundle's own conventions, layered on the OKF
* v0.3 spec and the okf-generate skill.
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
as the \`okf-generate\` skill writes them. **Read this whole file before you write or
change a page:** what the wiki covers, the page types, properties, folders and tags it
allows, and the rules for writing, citing, reviewing and retiring pages.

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

# Folders

The topic folders that may hold pages, besides the bundle root and the fixed
\`queries/\`, \`archive/\` and \`sources/\`.

*(none yet: every page is at the bundle root)*

<!-- one line per folder, e.g.
- \`payments/\` — taking and refunding payments
-->

# Tag taxonomy

- \`unverified\` — claims not yet checked against a second source
- \`contested\` — sources actively disagree
- \`needs-review\` — a stable page to re-check (contradiction found, source changed)

${sharedRules()}

# Project rules

*(none yet)*

<!-- rules for this wiki only; they add to the Team rules above -->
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
		const meta = parsePage(read$1(path) ?? "").meta;
		const url = text$1(meta, "source_url") ?? text$1(meta, "resource");
		urls.set(path, url === void 0 || url.trim() === "" ? void 0 : url.trim());
	}
	if (urls.size === 0) return changed;
	const cited = /* @__PURE__ */ new Set();
	const PATH_FIELD_RE = /^(\s*(?:-\s+)?(?:resource|superseded_by|supersedes):\s*)(["']?)([^"'\s#][^"'\s]*)\2\s*$/;
	for (const file of markdownFiles(root)) {
		if (urls.has(file)) continue;
		const before = read$1(file) ?? "";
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
		const relinked = body.replace(LINK_RE$1, (whole, href, offset) => {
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
//#endregion
//#region src/host/agentkit.ts
/**
* The agent kit: what a local knowledge base needs so that any coding agent,
* not only DSH, can work in it. Copied into the folder that holds AGENTS.md
* (the project root for a wiki subfolder, the wiki folder itself when it
* stands alone):
*
*     .agents/skills/
*       okf-generate/      the OKF skills, as the plugin ships them
*       okf-consume/
*       okf-toolchain/     SKILL.md + okf.js, the toolchain (Node.js only)
*       .dsh-okf.json      what the plugin wrote, with each file's hash
*
* `.agents/skills/` is the cross-agent skill folder (GitHub Copilot, Codex and
* others look there); AGENTS.md names the files by relative path too, so an
* agent that does not scan skill folders still finds them.
*
* Writing it again is safe: a file that is missing is written, an unchanged
* copy of an older version is replaced, and a file the person (or another
* installer) changed is kept as it is. A file an older kit wrote that the new
* one no longer has is removed if it is still unchanged.
*/
/** The kit's folder, relative to the folder holding AGENTS.md. */
const KIT_DIR = ".agents/skills";
/** The toolchain command, relative to the folder holding AGENTS.md. */
const KIT_OKF = `${KIT_DIR}/okf-toolchain/okf.js`;
/** The OKF skills the kit carries. */
const KIT_SKILLS = ["okf-generate", "okf-consume"];
const MANIFEST = ".dsh-okf.json";
/**
* A file's hash for comparing copies: text is compared with LF line endings,
* so a checkout that git turned into CRLF still counts as unchanged.
* @param data - the file's bytes.
* @returns hex sha256.
*/
function fingerprint(data) {
	const text = data.includes(0) ? data : Buffer.from(data.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
	return createHash("sha256").update(text).digest("hex");
}
/**
* The files under a folder, skipping hidden entries and caches.
* @param dir - the folder.
* @param rel - its path in the result.
* @param out - path → source file.
*/
async function walk(dir, rel, out) {
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.name === "__pycache__") continue;
		const path = `${rel}/${entry.name}`;
		if (entry.isDirectory()) await walk(join(dir, entry.name), path, out);
		else if (entry.isFile()) out.set(path, join(dir, entry.name));
	}
}
/**
* The toolchain skill's instructions.
* @param version - okf.js's TOOLCHAIN_VERSION, when known.
* @returns SKILL.md text.
*/
function toolchainSkill(version) {
	return [
		"---",
		"name: okf-toolchain",
		"description: Run okf.js, the OKF toolchain for the knowledge base(s) in this folder (see AGENTS.md) - search pages, check for an existing page before writing a new one, expand [[wiki-links]], rebuild index.md, add a log.md entry, lint, move a page and repoint its links, check pinned sources for drift. Use it before writing a new page, and after writing or changing pages with okf-generate.",
		"---",
		"",
		"# OKF toolchain",
		"",
		"`okf.js` (in this folder) is a single file that needs only Node.js 18 or later. Run it from the folder that holds AGENTS.md:",
		"",
		"```",
		`node ${KIT_OKF} <command> [--bundle DIR]`,
		"```",
		"",
		"`--bundle` names the bundle folder (for example `--bundle wiki`). Without it, the current folder is the bundle when it holds SCHEMA.md, otherwise its one subfolder that does. AGENTS.md gives the exact command for each knowledge base.",
		"",
		"| Command | What it does |",
		"|---------|--------------|",
		"| `similar \"TITLE\"` | Before writing a new page: list the pages that may already cover it. |",
		"| `search \"QUERY\"` | Find pages by keyword, best first (`--type T`, `--limit N`; `--deprecated` also lists retired ones). |",
		"| `links` | Expand `[[slug]]` / `[[slug\\|text]]` shorthand into canonical links. |",
		"| `index` | Regenerate index.md (one per folder). |",
		"| `log \"**Update**: …\"` | Add a dated entry to log.md. |",
		"| `lint` | Check the bundle against the OKF spec and its own conventions; exit 1 on errors. |",
		"| `move FROM TO` | Move a page (TO ending in `/` keeps its name) and repoint every link to it. |",
		"| `drift` | Check pinned sources; `drift --hash FILE` prints a git `blob:` pin, `drift --sha256 FILE` a `sha256:` pin. |",
		"| `migrate [--dry-run]` | Move an older bundle to OKF v0.3. |",
		"| `version` | Print the toolchain and OKF versions. |",
		"",
		"After editing pages, run `links`, `index`, `log \"…\"` and `lint`, and fix what lint reports.",
		"",
		`Copied here by the dsh-okf plugin${version === void 0 ? "" : ` (toolchain ${version})`}. Creating a knowledge base here again replaces this copy with the plugin's current one, unless you changed it.`,
		""
	].join("\n");
}
/**
* Everything the kit holds: kit path → contents.
* @param source - the plugin's files.
* @returns the files, and the versions for the manifest.
*/
async function kitFiles(source) {
	const files = /* @__PURE__ */ new Map();
	const license = await readFile(join(source.skillsDir, "LICENSE.md")).catch(() => void 0);
	for (const skill of KIT_SKILLS) {
		const found = /* @__PURE__ */ new Map();
		await walk(join(source.skillsDir, skill), skill, found);
		if (found.size === 0) continue;
		for (const [path, file] of found) files.set(path, await readFile(file));
		if (license !== void 0 && !found.has(`${skill}/LICENSE.md`)) files.set(`${skill}/LICENSE.md`, license);
	}
	const okf = await readFile(source.okfScript);
	const toolchain = /TOOLCHAIN_VERSION = "([\w.-]+)"/.exec(okf.subarray(0, 400).toString("utf8"))?.[1];
	files.set("okf-toolchain/okf.js", okf);
	files.set("okf-toolchain/SKILL.md", Buffer.from(toolchainSkill(toolchain)));
	const skills = (await readFile(join(source.skillsDir, "VERSION"), "utf8").catch(() => "")).trim();
	return {
		files,
		...toolchain === void 0 ? {} : { toolchain },
		...skills === "" ? {} : { skills }
	};
}
/**
* Write or refresh the agent kit under `<home>/.agents/skills/`.
* @param home - the folder holding AGENTS.md.
* @param source - the plugin's files.
* @returns what changed.
*/
async function writeAgentKit(home, source) {
	const dir = join(home, ...KIT_DIR.split("/"));
	const result = {
		dir,
		written: [],
		updated: [],
		kept: [],
		removed: []
	};
	const kit = await kitFiles(source);
	const previous = await readFile(join(dir, MANIFEST), "utf8").then((text) => JSON.parse(text), () => void 0);
	const recorded = previous?.files !== null && typeof previous?.files === "object" ? previous.files : {};
	const files = {};
	for (const [path, data] of kit.files) {
		const target = join(dir, ...path.split("/"));
		const wanted = fingerprint(data);
		const current = await readFile(target).then(fingerprint, () => void 0);
		if (current === wanted) {
			files[path] = wanted;
			continue;
		}
		if (current !== void 0 && current !== recorded[path]) {
			result.kept.push(path);
			if (recorded[path] !== void 0) files[path] = recorded[path];
			continue;
		}
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, data);
		if (path.endsWith(".js") || path.endsWith(".py")) await chmod(target, 493).catch(() => void 0);
		(current === void 0 ? result.written : result.updated).push(path);
		files[path] = wanted;
	}
	for (const [path, hash] of Object.entries(recorded)) {
		if (kit.files.has(path) || typeof hash !== "string" || path.includes("..")) continue;
		const target = join(dir, ...path.split("/"));
		const current = await readFile(target).then(fingerprint, () => void 0);
		if (current === void 0) continue;
		if (current !== hash) {
			result.kept.push(path);
			continue;
		}
		await rm(target, { force: true });
		result.removed.push(path);
		for (let folder = dirname(target); folder.startsWith(dir) && folder !== dir; folder = dirname(folder)) if (!await rmdir(folder).then(() => true, () => false)) break;
	}
	const manifest = {
		by: "@local/dsh-okf",
		...kit.toolchain === void 0 ? {} : { toolchain: kit.toolchain },
		...kit.skills === void 0 ? {} : { skills: kit.skills },
		files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)))
	};
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
	return result;
}
/**
* Whether the plugin has written a kit under a folder before.
* @param home - the folder holding AGENTS.md.
* @returns true when its manifest is there.
*/
async function hasAgentKit(home) {
	return readFile(join(home, ...KIT_DIR.split("/"), MANIFEST)).then(() => true, () => false);
}
//#endregion
//#region src/host/starter.ts
/**
* Turn an empty folder, or a subfolder of a project, into a new knowledge base:
* one OKF v0.3 bundle.
*
*     <folder>/            the folder IS the bundle:
*       SCHEMA.md index.md log.md
*       AGENTS.md          how an agent works in this knowledge base
*       .agents/skills/    the agent kit: okf-generate, okf-consume, okf-toolchain (okf.js)
*
*     <project>/           a subfolder of a project:
*       AGENTS.md          the project's own, with a marked knowledge-base section appended
*       .agents/skills/    the agent kit, shared by every knowledge base of the project
*       wiki/SCHEMA.md index.md log.md
*
* The agent kit (see `agentkit.ts`) puts the OKF skills and `okf.js`
* where any coding agent finds them, beside AGENTS.md, which names them by
* relative path; DSH sessions are also given the plugin's own `okf.js`. No
* `scripts/`, `.gitignore` or `git init`: the person makes
* the folder a repository when they want history (inside a project's
* repository it is versioned with the project). The toolchain treats project
* files (AGENTS.md, README.md …) at the top of a bundle as tools, never pages.
*
* When DSH can see the setup skill (`okf-generate`, by default),
* in one of its user skill folders or as one this plugin ships (see
* `skills.ts`), the new session's composer is prefilled with `/okf-generate …`
* so the agent fills in the schema with the person.
*/
/** Entries an empty folder may still hold: OS litter and an empty git repository. */
const IGNORABLE = /* @__PURE__ */ new Set([
	".git",
	".ds_store",
	"thumbs.db",
	"desktop.ini"
]);
/**
* Whether a folder is empty enough to become a new knowledge base: nothing in
* it but OS litter and, at most, a `.git` with no commits checked out.
* @param folder - an existing folder.
* @returns true when it holds nothing of the person's.
*/
async function isEmptyFolder(folder) {
	return (await readdir(folder)).every((name) => IGNORABLE.has(name.toLowerCase()));
}
/**
* Find a user-invocable skill the way DSH's filesystem skill provider does:
* `<root>/<name>/SKILL.md` or `<root>/<name>.md`, first root wins. A skill
* that sets `user-invocable: false` cannot be typed as `/name`, so it is skipped.
* @param name - the skill name.
* @param roots - skill folders, highest priority first.
* @returns the skill's instruction file, or undefined.
*/
async function findSkill(name, roots) {
	for (const root of roots) for (const file of [join(root, name, "SKILL.md"), join(root, `${name}.md`)]) {
		let text;
		try {
			text = await readFile(file, "utf8");
		} catch {
			continue;
		}
		const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
		if (front === void 0) continue;
		if (/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(front)?.[1] !== name) continue;
		if (/^user-invocable:\s*["']?(false|no|off|0)["']?\s*$/im.test(front)) continue;
		return file;
	}
}
/**
* The composer text that runs the setup skill in the new workspace.
* @param skill - the skill name.
* @returns the prompt.
*/
function setupPrompt(skill, place) {
	if (place !== void 0) return `/${skill} The folder \`${place.path}/\` of this project is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at its top level. Work in that folder, following the *Knowledge base (\`${place.path}/\`)* section of this project's AGENTS.md. Ask me what this knowledge base covers and which sources to read (this project's code and docs are the likely ones), then fill in SCHEMA.md's Domain and tag taxonomy (keep its Type and Property registries as they are; ask me before adding a type or a property) and write the first pages from those sources.`;
	return `/${skill} This folder is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at the top level. Ask me what this knowledge base covers and which sources to read, then fill in SCHEMA.md's Domain and tag taxonomy following AGENTS.md (keep its Type and Property registries as they are; ask me before adding a type or a property), and write the first pages from those sources.`;
}
/**
* Whether a path is a file.
* @param path - the path.
* @returns true for a file.
*/
async function isFile$1(path) {
	return stat(path).then((info) => info.isFile(), () => false);
}
/** Marks the knowledge base's section in a project's AGENTS.md, so a re-run replaces it instead of adding another. */
const SECTION_START = (path) => `<!-- dsh-okf:knowledge-base ${path} -->`;
const SECTION_END = (path) => `<!-- /dsh-okf:knowledge-base ${path} -->`;
/**
* The rules an agent follows in a new knowledge base.
* @param name - its display name.
* @param nested - where it sits in a project, or undefined when the folder is the bundle.
* @returns the Markdown lines, without a title.
*/
function agentRules(name, nested, kit = false) {
	const at = nested === void 0 ? "" : `${nested.path}/`;
	const bundle = nested === void 0 ? "" : ` --bundle ${nested.path}`;
	const okf = (command) => kit ? `\`node ${KIT_OKF} ${command}${bundle}\`` : `\`okf.js ${command}${bundle}\``;
	const skill = (id) => kit ? `\`${id}\` skill (\`${KIT_DIR}/${id}/SKILL.md\`)` : `\`${id}\` skill`;
	const pin = nested?.inRepo === true ? `- Pin what can change, so ${okf("drift")} notices. The knowledge base is committed with this project, so cite a project file by its path relative to the page (e.g. \`../src/app.ts\`) and pin it with \`blob:\` (${okf("drift --hash <file>")}); a file under \`${at}sources/\` or outside the project (\`file:///…\`) gets \`sha256:\` (\`--sha256 <file>\`); an ordinary web page gets no hash, only \`last_modified\` or the date read, and \`stale_after\` brings it back for review.` : `- Pin what can change, so ${okf("drift")} notices: a local file (\`file:///…\`; this folder is not committed to git, so git cannot tell) or a file under \`${at}sources/\` gets \`sha256:\` (${okf("drift --sha256 <file>")}); a file in a git repository gets \`blob:\` (\`--hash <file>\`), or is cited at a commit; an ordinary web page gets no hash, only \`last_modified\` or the date read, and \`stale_after\` brings it back for review. Before a page moves to the team wiki, cite each \`file:///\` source by its copy in a repository or under \`sources/\`.`;
	return [
		nested === void 0 ? `${name} is a knowledge base kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle: this folder is the bundle.` : `\`${at}\` is this project's knowledge base (${name}), kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle. These rules apply to the files under \`${at}\`; the rest of the project keeps its own.`,
		"",
		"Before writing:",
		"",
		`1. **Read \`${at}SCHEMA.md\` first, all of it.** Its registries and rules decide the page types, properties, folders and tags, and how pages are written, cited, reviewed and retired. On how pages are written, SCHEMA.md decides.`,
		`2. Read \`${at}index.md\`, and before every new page run ${okf("similar \"<planned title>\"")}: read the pages it marks SAME NAME or SIMILAR, update one that covers the subject, and write a new page only when none does. ${okf("search \"<words>\"")} finds pages by keyword.`,
		`3. Read the newest entries of \`${at}log.md\`.`,
		"",
		"Rules:",
		"",
		`- Write and change pages with the ${skill("okf-generate")}; answer questions from the bundle with the ${skill("okf-consume")}${kit ? " (read each skill's SKILL.md first if your agent has not loaded it)" : ""}. To keep an answer the user asks to save, follow *Saved answers* in SCHEMA.md (a draft \`type: Query\` page in \`queries/\`).`,
		`- When lint says the Team rules in SCHEMA.md are behind, follow the current ones (${okf("rules --print")}) and offer the user to update the file with ${okf("rules")}.`,
		pin,
		...nested === void 0 ? ["- This file and hidden or tool folders (such as `.agents/`) are not pages."] : [],
		kit ? `- The OKF toolchain is \`${KIT_OKF}\` (Node.js 18+, no install; the ${skill("okf-toolchain")} lists its commands). After editing, run ${okf("links")}, ${okf("index")}, ${okf("log \"**Update**: …\"")} and ${okf("lint")} from ${nested === void 0 ? "this folder" : "the project root"}, and fix what lint reports.` : `- \`okf.js\` is the OKF toolchain shipped with the dsh-okf plugin; in DSH the session context gives the command that runs it (\`node <path>/okf.js …\`). After editing, run ${okf("links")}, ${okf("index")}, ${okf("log \"**Update**: …\"")} and ${okf("lint")}${nested === void 0 ? "" : " from the project root"}, and fix what lint reports.`,
		...kit ? [`- \`${KIT_DIR}/\` is copied from the dsh-okf plugin and refreshed when a knowledge base is created or added here again; a file you change there is kept as it is.`] : []
	].filter((line, index, all) => line !== "" || all[index - 1] !== "");
}
/**
* AGENTS.md for a knowledge base that is its own folder.
* @param name - its display name.
* @returns the text.
*/
function agentsText(name, kit) {
	return [
		`# ${name}`,
		"",
		...agentRules(name, void 0, kit),
		""
	].join("\n");
}
/**
* Put the knowledge base's section into a project's AGENTS.md: a new file when
* there is none, otherwise at its end (or in place of an earlier copy of the
* section), keeping the file's own line endings.
* @param file - the project's AGENTS.md.
* @param name - the knowledge base's display name.
* @param nested - where the knowledge base sits.
*/
async function writeProjectAgents(file, name, nested, kit) {
	const existing = await readFile(file, "utf8").catch(() => void 0);
	const eol = existing?.includes("\r\n") === true ? "\r\n" : "\n";
	const section = [
		SECTION_START(nested.path),
		`## Knowledge base (\`${nested.path}/\`)`,
		"",
		...agentRules(name, nested, kit),
		SECTION_END(nested.path)
	].join(eol);
	if (existing === void 0 || existing.trim() === "") {
		await writeFile(file, `# AGENTS.md${eol}${eol}${section}${eol}`);
		return;
	}
	const start = existing.indexOf(SECTION_START(nested.path));
	const stop = start < 0 ? -1 : existing.indexOf(SECTION_END(nested.path), start);
	if (start >= 0 && stop >= 0) {
		await writeFile(file, existing.slice(0, start) + section + existing.slice(stop + SECTION_END(nested.path).length));
		return;
	}
	await writeFile(file, `${existing.replace(/\s*$/, "")}${eol}${eol}${section}${eol}`);
}
/**
* Lay out a new knowledge base in an empty folder.
* @param folder - the folder (must exist and be empty, see {@link isEmptyFolder}).
* @param name - its display name, for AGENTS.md, SCHEMA.md and index.md.
* @param options - toolchain settings.
* @returns where the bundle is and what happens next.
*/
async function initKnowledgeBase(folder, name, options) {
	const root = folder;
	const nested = options.nested;
	initBundle(root, { name: name.trim() || basename(folder) });
	const home = nested === void 0 ? folder : nested.workspace;
	const agentKit = options.agentKit === void 0 ? void 0 : await writeAgentKit(home, options.agentKit);
	const kit = agentKit !== void 0;
	if (nested === void 0) {
		if (!await isFile$1(join(folder, "AGENTS.md"))) await writeFile(join(folder, "AGENTS.md"), agentsText(name, kit));
	} else await writeProjectAgents(join(nested.workspace, "AGENTS.md"), name, nested, kit);
	const gitInit = false;
	const skill = options.setupSkill === void 0 || options.setupSkill === "" ? void 0 : options.setupSkill;
	const skillFile = skill === void 0 ? void 0 : await findSkill(skill, options.skillRoots ?? []) ?? await options.bundledSkill?.(skill);
	const extra = agentKit === void 0 ? {} : { agentKit };
	if (skill !== void 0 && skillFile !== void 0) return {
		root,
		setup: "skill",
		prompt: setupPrompt(skill, nested),
		skillFile,
		gitInit,
		...extra
	};
	return {
		root,
		setup: "toolchain",
		gitInit,
		...extra
	};
}
/**
* Bring an existing knowledge base's agent kit up to the plugin's version,
* when the plugin wrote one there before (a folder the person set up some
* other way is left alone). Changed files are kept.
* @param home - the folder holding AGENTS.md: the project root, or the knowledge base itself.
* @param source - the plugin's files.
* @returns what changed, or undefined when there is no kit to refresh.
*/
async function refreshAgentKit(home, source) {
	return await hasAgentKit(home) ? writeAgentKit(home, source) : void 0;
}
//#endregion
//#region src/host/library.ts
/**
* The local bundle library: one folder on disk, one JSON file describing it.
*
*     <libraryDir>/
*       library.json        entries + per-session selections
*       repos/<id>/         one shallow, sparse git checkout per fetched bundle
*
* Bundles added from a local path stay where they are; the library only
* records the path.
*
* A bundle made editable (`editWorkspace`) is edited where it is: a git
* entry's own checkout becomes a normal clone and a DSH Workspace. From then on
* Update only fast-forwards it, and Remove deletes it only when nothing would
* be lost. Every change to `library.json` goes through one queue and
* is written whole (temp file, then rename), so two requests never interleave
* and a reader never sees half a file.
*/
/** A failure the routes turn into a 4xx with a code. */
var LibraryError = class extends Error {
	code;
	status;
	/** Extra data for the browser, e.g. candidate bundle paths. */
	detail;
	/**
	* @param code - short machine code.
	* @param message - what to show.
	* @param status - HTTP status.
	* @param detail - extra data.
	*/
	constructor(code, message, status = 400, detail) {
		super(message);
		this.name = "LibraryError";
		this.code = code;
		this.status = status;
		if (detail !== void 0) this.detail = detail;
	}
};
/**
* Whether a path is a folder.
* @param path - the path.
* @returns true for an existing folder.
*/
async function isDirectory(path) {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}
/** Environment variables a token is read from, most specific first. */
const TOKEN_ENV = {
	"azure-devops": ["DSH_OKF_AZURE_TOKEN", "DSH_OKF_GIT_TOKEN"],
	github: ["DSH_OKF_GITHUB_TOKEN", "DSH_OKF_GIT_TOKEN"],
	git: ["DSH_OKF_GIT_TOKEN"]
};
/**
* Turn any text into a library id.
* @param value - a name, repository or path.
* @returns lowercase letters, digits and dashes, at most 64 characters.
*/
function slug(value) {
	return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "bundle";
}
/**
* Normalize a repository subfolder.
* @param path - as typed.
* @returns forward slashes, no leading or trailing slash.
* @throws {LibraryError} when it climbs out of the repository.
*/
function cleanRepoPath(path) {
	if (path === void 0) return void 0;
	const clean = path.trim().replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, "");
	if (clean.split("/").some((part) => part === ".." || part === ".git")) throw new LibraryError("bad-path", "The bundle path must stay inside the repository.");
	return clean === "." ? "" : clean;
}
/**
* Whether `child` is `parent` or lies inside it. Windows paths compare
* case-insensitively, as the file system does.
* @param parent - a folder.
* @param child - a path.
* @returns true when inside or equal.
*/
function contains(parent, child) {
	const fold = (path) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
	const rel = relative(fold(parent), fold(child));
	return rel === "" || rel.split(sep)[0] !== ".." && !isAbsolute(rel);
}
/**
* Check a subfolder name for a knowledge base made inside a project folder:
* one or more plain folder names, never absolute and never climbing out.
* @param value - as typed, e.g. `wiki` or `docs/wiki`.
* @returns the path with forward slashes.
* @throws LibraryError when it is empty or not a plain relative path.
*/
function subfolderPath(value) {
	const parts = value.trim().split(/[\\/]+/).filter((part) => part !== "");
	if (parts.length === 0 || isAbsolute(value.trim()) || /^[a-z]:/i.test(value.trim()) || parts.some((part) => part === "." || part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) throw new LibraryError("bad-path", `"${value}" is not a subfolder name. Use a plain name such as wiki.`, 422);
	return parts.join("/");
}
/**
* The path the file system itself reports: symlinks resolved and, on Windows,
* 8.3 short names expanded, so it compares equal to what git and DSH report.
* @param path - an existing path.
* @returns the canonical path, or the resolved spelling when it cannot be read.
*/
function canonical(path) {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}
/**
* Open (and lazily create) the library.
* @param options - folder and git settings.
* @returns the library.
*/
function openLibrary(options) {
	const dir = resolve(options.dir);
	const file = join(dir, "library.json");
	const repos = join(dir, "repos");
	const env = options.env ?? process.env;
	let queue = Promise.resolve();
	let cache = {
		v: 1,
		entries: [],
		sessions: {}
	};
	const listeners = /* @__PURE__ */ new Set();
	/** Run one change after every change before it. */
	const serial = (work) => {
		const next = queue.then(work, work);
		queue = next.catch(() => void 0);
		return next;
	};
	const load = async () => {
		try {
			const parsed = JSON.parse(await readFile(file, "utf8"));
			if (parsed.v === 1 && Array.isArray(parsed.entries)) {
				cache = {
					v: 1,
					entries: parsed.entries,
					sessions: parsed.sessions ?? {}
				};
				return structuredClone(cache);
			}
		} catch (error) {
			if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
		}
		cache = {
			v: 1,
			entries: [],
			sessions: {}
		};
		return structuredClone(cache);
	};
	const save = async (data) => {
		await mkdir(dir, { recursive: true });
		const temp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
		await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`);
		for (let attempt = 0;; attempt += 1) try {
			await rename(temp, file);
			cache = structuredClone(data);
			for (const listener of [...listeners]) try {
				listener();
			} catch {}
			return;
		} catch (error) {
			if (attempt >= 4 || ![
				"EPERM",
				"EBUSY",
				"EACCES"
			].includes(String(error.code))) throw error;
			await new Promise((done) => {
				setTimeout(done, 40);
			});
		}
	};
	const find = (data, id) => {
		const entry = data.entries.find((candidate) => candidate.id === id);
		if (entry === void 0) throw new LibraryError("unknown-bundle", `No bundle with id "${id}" in the library.`, 404);
		return entry;
	};
	const gitOptions = (provider) => {
		const token = TOKEN_ENV[provider].map((name) => env[name]).find((value) => value !== void 0 && value !== "");
		return {
			provider,
			...token === void 0 ? {} : { token },
			...options.gitPath === void 0 ? {} : { gitPath: options.gitPath },
			...options.gitTimeoutMs === void 0 ? {} : { timeoutMs: options.gitTimeoutMs }
		};
	};
	const uniqueId = (data, wanted, fallback) => {
		const id = slug(wanted ?? fallback);
		if (data.entries.some((entry) => entry.id === id)) throw new LibraryError("exists", `The library already has a bundle "${id}". Update it, remove it, or choose another id.`, 409, { id });
		return id;
	};
	return {
		dir,
		list: async () => (await load()).entries,
		get: async (id) => find(await load(), id),
		fetch: (request) => serial(async () => {
			let remote;
			try {
				remote = parseRemote(request.url);
			} catch (error) {
				throw new LibraryError("bad-url", error.message);
			}
			const wantedPath = cleanRepoPath(request.path);
			const ref = request.ref?.trim() || void 0;
			if (ref !== void 0 && (ref.startsWith("-") || /\s|\.\./.test(ref))) throw new LibraryError("bad-ref", "Not a valid branch or tag name.");
			const data = await load();
			const fallbackId = wantedPath === void 0 || wantedPath === "" ? remote.repo : `${remote.repo}-${wantedPath.split("/").pop() ?? ""}`;
			const id = uniqueId(data, request.id, fallbackId);
			const git = gitOptions(remote.provider);
			await mkdir(repos, { recursive: true });
			const target = join(repos, id);
			const temp = join(repos, `.tmp-${id}-${randomBytes(4).toString("hex")}`);
			try {
				const commit = await cloneNoCheckout(request.url.trim(), ref, temp, git);
				const files = await listFiles(temp, git);
				let path = wantedPath;
				if (path === void 0) {
					const roots = await findBundleRoots(files, (file) => showFile(temp, file, git));
					if (roots.length === 0) throw new LibraryError("no-bundle", "No OKF bundle in this repository: no folder holds a SCHEMA.md or an index.md with okf_version. Give the bundle path.", 422);
					if (roots.length > 1) throw new LibraryError("many-bundles", `This repository holds ${String(roots.length)} bundles. Choose one path.`, 422, { candidates: roots });
					path = roots[0] ?? "";
				} else if (!files.some((file) => path === "" || file.startsWith(`${path}/`))) throw new LibraryError("bad-path", `The repository has no folder "${path}".`, 422);
				await checkoutPath(temp, path, git);
				const lost = await stat(join(target, ".git")).then(() => true, () => false) ? await unsavedWork(target, git).catch(() => void 0) : void 0;
				if (lost !== void 0) throw new LibraryError("unsaved-work", `${target} is left over from a removed bundle and has ${lost}. Move or discard that work, or choose another id.`, 409, { path: target });
				await rm(target, {
					recursive: true,
					force: true
				});
				await rename(temp, target);
				const root = path === "" ? target : join(target, ...path.split("/"));
				const now = (/* @__PURE__ */ new Date()).toISOString();
				const entry = {
					id,
					name: request.name?.trim() || (path === "" ? remote.repo : `${remote.repo}/${path}`),
					root,
					origin: {
						kind: "git",
						url: request.url.trim(),
						provider: remote.provider,
						...ref === void 0 ? {} : { ref },
						path,
						commit
					},
					addedAt: now,
					fetchedAt: now
				};
				const fresh = await load();
				fresh.entries.push(entry);
				await save(fresh);
				return entry;
			} catch (error) {
				await rm(temp, {
					recursive: true,
					force: true
				}).catch(() => void 0);
				throw error;
			}
		}),
		update: (id, force = false) => serial(async () => {
			const data = await load();
			const entry = find(data, id);
			if (entry.team !== void 0) throw new LibraryError("team-workspace", "This is a Team Wiki maintenance workspace. Its pull request carries the changes; Edit wiki on the Wiki Workbench page starts a fresh one after it merges.");
			if (entry.origin.kind !== "git") throw new LibraryError("not-git", "This bundle was added from a local folder; there is nothing to update from.");
			const checkout = join(repos, id);
			if (entry.workspace !== void 0 && force) throw new LibraryError("editing", "This bundle is being edited, so Update never discards changes. Discard them with git in its workspace if that is what you want.", 409);
			const git = gitOptions(entry.origin.provider);
			const { before, after } = entry.workspace === void 0 ? await pull(checkout, git, force) : await fastForward(checkout, git);
			const updated = {
				...entry,
				origin: {
					...entry.origin,
					commit: after
				},
				fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
			};
			data.entries = data.entries.map((candidate) => candidate.id === id ? updated : candidate);
			await save(data);
			return {
				entry: updated,
				changed: before !== after
			};
		}),
		addLocal: (request) => serial(async () => {
			const starterOptions = () => ({
				...options.setupSkill === void 0 ? {} : { setupSkill: options.setupSkill },
				...options.skillRoots === void 0 ? {} : { skillRoots: options.skillRoots },
				...options.bundledSkill === void 0 ? {} : { bundledSkill: options.bundledSkill },
				...options.agentKit === void 0 ? {} : { agentKit: options.agentKit }
			});
			const wanted = resolve(request.path.trim());
			let info;
			try {
				info = await stat(wanted);
			} catch {
				throw new LibraryError("bad-path", `No folder at ${wanted}.`, 422);
			}
			if (!info.isDirectory()) throw new LibraryError("bad-path", `${wanted} is not a folder.`, 422);
			let root = wanted;
			let created;
			let defaultId;
			const sub = request.subfolder === void 0 ? void 0 : subfolderPath(request.subfolder);
			if (request.initialize === true && sub !== void 0) {
				const target = resolve(wanted, ...sub.split("/"));
				defaultId = `${basename(wanted)}-${basename(target)}`;
				const there = await stat(target).then((found) => found, () => void 0);
				if (there !== void 0 && !there.isDirectory()) throw new LibraryError("bad-path", `${target} exists and is not a folder.`, 422);
				if (there !== void 0 && await isBundleRoot(target)) root = target;
				else {
					if (there !== void 0 && !await isEmptyFolder(target)) throw new LibraryError("not-empty", `${target} already holds files but no OKF bundle. Choose another subfolder name.`, 409);
					const already = (await load()).entries.find((entry) => entry.workspace !== void 0 && contains(entry.workspace, target));
					if (already !== void 0) throw new LibraryError("exists", `That folder is inside the workspace of "${already.id}".`, 409, { id: already.id });
					const top = await topLevel(wanted, gitOptions("git"));
					const project = canonical(wanted);
					const workspace = top !== void 0 && contains(canonical(top), project) ? canonical(top) : project;
					await mkdir(target, { recursive: true });
					const made = await initKnowledgeBase(target, request.name?.trim() || basename(wanted), {
						...starterOptions(),
						nested: {
							path: relative(workspace, canonical(target)).split(sep).join("/"),
							inRepo: top !== void 0,
							workspace
						}
					});
					root = made.root;
					created = {
						workspace,
						setup: made.setup,
						gitInit: made.gitInit,
						nested: true,
						...made.prompt === void 0 ? {} : { prompt: made.prompt }
					};
				}
			} else if (request.initialize === true && await isEmptyFolder(wanted)) {
				const already = (await load()).entries.find((entry) => entry.workspace !== void 0 && contains(entry.workspace, wanted));
				if (already !== void 0) throw new LibraryError("exists", `That folder is inside the workspace of "${already.id}".`, 409, { id: already.id });
				const made = await initKnowledgeBase(wanted, request.name?.trim() || basename(wanted), starterOptions());
				root = made.root;
				created = {
					workspace: canonical(wanted),
					setup: made.setup,
					gitInit: made.gitInit,
					...made.prompt === void 0 ? {} : { prompt: made.prompt }
				};
			} else if (!await isBundleRoot(wanted)) {
				const roots = await findLocalBundleRoots(wanted);
				if (roots.length === 0) throw new LibraryError("no-bundle", request.initialize === true ? "No OKF bundle in this folder, and it is not empty. Choose a folder holding a bundle or an empty folder, or create the knowledge base in a subfolder of it." : "No OKF bundle in this folder: nothing holds a SCHEMA.md or an index.md with okf_version.", 422);
				if (roots.length > 1) throw new LibraryError("many-bundles", `This folder holds ${String(roots.length)} bundles. Choose one.`, 422, { candidates: roots });
				root = roots[0] ?? wanted;
			}
			const data = await load();
			const existing = data.entries.find((entry) => resolve(entry.root) === root);
			if (existing !== void 0) throw new LibraryError("exists", `That folder is already in the library as "${existing.id}".`, 409, { id: existing.id });
			const entry = {
				id: uniqueId(data, request.id, defaultId ?? (basename(root) === "okf" ? `${basename(resolve(root, ".."))}-okf` : basename(root))),
				name: request.name?.trim() || (sub === void 0 ? `${basename(resolve(root, ".."))}/${basename(root)}` : `${basename(wanted)}/${sub}`),
				root,
				origin: { kind: "local" },
				addedAt: (/* @__PURE__ */ new Date()).toISOString(),
				...created === void 0 ? {} : { workspace: created.workspace }
			};
			data.entries.push(entry);
			await save(data);
			if (created === void 0 && options.agentKit !== void 0) {
				const top = await topLevel(wanted, gitOptions("git")).catch(() => void 0);
				const homes = [.../* @__PURE__ */ new Set([
					root,
					wanted,
					...top === void 0 ? [] : [canonical(top)]
				])];
				for (const home of homes) await refreshAgentKit(home, options.agentKit).catch(() => void 0);
			}
			return created === void 0 ? { entry } : {
				entry,
				created
			};
		}),
		remove: (id, deleteFiles = false) => serial(async () => {
			const data = await load();
			const entry = find(data, id);
			if (deleteFiles && entry.origin.kind === "git") {
				const lost = await unsavedWork(join(repos, id), gitOptions(entry.origin.provider)).catch(() => void 0);
				if (lost !== void 0) throw new LibraryError("unsaved-work", `This bundle has ${lost}. Push or discard them first, or remove it without deleting its files.`, 409);
			}
			data.entries = data.entries.filter((candidate) => candidate.id !== id);
			for (const [session, selection] of Object.entries(data.sessions)) if (selection.bundleId === id) delete data.sessions[session];
			await save(data);
			if (deleteFiles && entry.origin.kind === "git") {
				const checkout = join(repos, id);
				if (checkout.startsWith(repos + sep)) await rm(checkout, {
					recursive: true,
					force: true
				});
			}
		}),
		editWorkspace: (id) => serial(async () => {
			const data = await load();
			const source = find(data, id);
			if (source.workspace !== void 0) return {
				entry: source,
				workspace: source.workspace,
				created: false
			};
			let workspace;
			if (source.origin.kind === "git") {
				const checkout = join(repos, source.id);
				await unshallow(checkout, gitOptions(source.origin.provider));
				workspace = canonical(checkout);
			} else {
				const top = await topLevel(source.root, gitOptions("git"));
				const root = canonical(source.root);
				workspace = top !== void 0 && contains(canonical(top), root) ? canonical(top) : root;
			}
			const fresh = await load();
			const updated = {
				...find(fresh, id),
				workspace
			};
			fresh.entries = fresh.entries.map((entry) => entry.id === id ? updated : entry);
			await save(fresh);
			return {
				entry: updated,
				workspace,
				created: true
			};
		}),
		put: (entry) => serial(async () => {
			if (!await isDirectory(entry.root)) throw new LibraryError("missing-folder", `${entry.root} is not a folder.`);
			const data = await load();
			data.entries = [...data.entries.filter((candidate) => candidate.id !== entry.id), entry];
			await save(data);
			return entry;
		}),
		getSession: async (sessionId) => {
			const selection = (await load()).sessions[sessionId];
			return selection === void 0 ? null : {
				sessionId,
				...selection
			};
		},
		refresh: async () => {
			await load();
		},
		snapshot: () => cache,
		onChange(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		setSession: (sessionId, bundleId) => serial(async () => {
			if (sessionId.trim() === "" || sessionId.length > 200) throw new LibraryError("bad-session", "A session id is required.");
			const data = await load();
			if (bundleId === null) {
				delete data.sessions[sessionId];
				await save(data);
				return null;
			}
			find(data, bundleId);
			const selection = {
				bundleId,
				selectedAt: (/* @__PURE__ */ new Date()).toISOString()
			};
			data.sessions[sessionId] = selection;
			await save(data);
			return {
				sessionId,
				...selection
			};
		})
	};
}
/**
* Find the bundle for an agent: its own selection, else its parent session's
* (a subagent inherits the bundle of the session that spawned it).
* @param library - the library.
* @param agent - the running agent, if any.
* @returns the entry, or undefined.
*/
function bundleFor(library, agent) {
	if (agent === void 0) return void 0;
	const { entries, sessions } = library.snapshot();
	const header = agent.session?.header;
	for (const id of [agent.id, header?.parentSession]) {
		if (id === void 0) continue;
		const selection = sessions[id];
		if (selection === void 0) continue;
		const entry = entries.find((candidate) => candidate.id === selection.bundleId);
		if (entry !== void 0) return entry;
	}
}
/**
* Keeps each bundle's index.md in memory for the synchronous context, and
* re-reads it when the file changes. An editable bundle's index.md changes
* under the agent's own hands, so a catalog cached at library-change time
* would go stale by the next turn.
*/
var IndexCache = class {
	texts = /* @__PURE__ */ new Map();
	library;
	/** @param library - the library whose bundles to cache. */
	constructor(library) {
		this.library = library;
	}
	/**
	* Read every bundle's index.md ahead of time, so a newly selected bundle has
	* its catalog ready on the very next turn.
	* @returns when done.
	*/
	async refresh() {
		const { entries } = this.library.snapshot();
		const next = /* @__PURE__ */ new Map();
		for (const entry of entries) {
			const path = join(entry.root, "index.md");
			try {
				const [info, text] = await Promise.all([stat(path), readFile(path, "utf8")]);
				next.set(entry.id, {
					path,
					mtimeMs: info.mtimeMs,
					text
				});
			} catch {
				next.set(entry.id, {
					path,
					mtimeMs: -1,
					text: ""
				});
			}
		}
		this.texts.clear();
		for (const [id, cached] of next) this.texts.set(id, cached);
	}
	/**
	* The current index.md of a bundle. One stat per call; the file is read again
	* only when its modification time moved. Synchronous because the context
	* callback is.
	* @param entry - the bundle.
	* @returns the text, `''` when there is none.
	*/
	get(entry) {
		const path = join(entry.root, "index.md");
		const cached = this.texts.get(entry.id);
		let mtimeMs = -1;
		try {
			mtimeMs = statSync(path).mtimeMs;
		} catch {}
		if (cached !== void 0 && cached.path === path && cached.mtimeMs === mtimeMs) return cached.text;
		let text = "";
		if (mtimeMs >= 0) try {
			text = readFileSync(path, "utf8");
		} catch {}
		this.texts.set(entry.id, {
			path,
			mtimeMs,
			text
		});
		return text;
	}
};
/**
* Drop the frontmatter of an index.md for the prompt.
* @param source - the file.
* @returns the body.
*/
function stripFrontmatter(source) {
	return source.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, "").trim();
}
/**
* The rules for editing a bundle from its own workspace.
* @param root - the bundle root.
* @param okfScript - the plugin's own okf.js, for a bundle that carries no scripts/okf.js.
* @returns the lines.
*/
function editRules(root, okfScript) {
	const own = existsSync(join(root, "scripts", "okf.js"));
	const okf = (command) => own || okfScript === void 0 ? `\`node scripts/okf.js ${command}\`` : `\`node "${okfScript}" ${command} --bundle "${root}"\``;
	return [
		"- You may edit this bundle: it is a git working copy inside this session's workspace. Keep it a valid OKF bundle:",
		"  - Read SCHEMA.md first, all of it, when there is one: its registries and rules decide the page types, properties, folders and tags, and how pages are written, cited, reviewed and retired. Then load the okf-generate skill (OKF v0.3) before your first edit.",
		"  - Where SCHEMA.md does not say: a page you create or change is status: draft, types and properties are the ones the pages already use, and you never mark a page reviewed on your own initiative.",
		...own || okfScript !== void 0 ? [`  - Before every new page, run ${okf("similar \"<planned title>\"")} and read the pages it marks SAME NAME or SIMILAR: update one that covers the subject, and write a new page only when none does. ${okf("search \"<words>\"")} finds pages by keyword.`] : [],
		`  - A new page gets a line in index.md under the right section (${okf("index")} writes it, and one index.md per folder). When you rename or remove a page, update index.md and the links that point at it.`,
		own || okfScript !== void 0 ? `  - Add one dated line per change to log.md, following its existing format (${okf("log \"…\"")}).` : "  - Add one dated line per change to log.md, following its existing format.",
		...own || okfScript === void 0 ? [] : [`  - The OKF toolchain (\`okf.js\`, shipped with the dsh-okf plugin) is not copied into this bundle: run it as ${okf("<command>")}. After editing, run its links, index and lint commands and fix what lint reports.`],
		"  - Do not commit or push unless the user asks. Leave the changes for the user to review with git diff."
	];
}
/**
* Rules for a Team Wiki maintenance workspace. The review rule is the team's:
* a page is reviewed only when a person stamped it, and any agent edit makes
* it an unreviewed draft again.
* @param actor - the `generated.by` value to write.
* @returns the lines.
*/
function teamEditRules(actor, team, agentDraft = false) {
	const at = `${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}T…Z`;
	const published = `${publishedDir(team.project ?? team.wiki)}/`;
	return [
		"- You may edit this project wiki: it is a team wiki maintenance workspace (its own git clone on a wiki branch) inside this session's workspace. Edit only files under the bundle root. Keep it a valid OKF bundle:",
		"  - Read SCHEMA.md first, all of it: its registries and rules decide the page types, properties, folders and tags, and how pages are written, cited, reviewed and retired. Then load the okf-generate skill (OKF v0.3) before your first edit. The hub's AGENTS.md says how to work in the repository.",
		`  - When lint says the Team rules in SCHEMA.md are behind, follow the current ones (\`node scripts/okf.js rules --print\`) and offer the user to update the file: \`node scripts/okf.js rules --bundle ${team.wiki}\`. Otherwise change SCHEMA.md only when the user asks.`,
		`  - Before every new page, run \`node scripts/okf.js similar "<planned title>" --bundle ${team.wiki}\` at the repository root and read the pages it marks SAME NAME or SIMILAR: update one that covers the subject, and write a new page only when none does. \`node scripts/okf.js search "<words>" --bundle ${team.wiki}\` finds pages by keyword.`,
		`  - Every page you create or change is an unreviewed draft: set status: draft and generated: { by: "${actor}", at: "${at}" } with the current UTC date-time. Keep existing verified entries: they are history.`,
		"  - Never mark a page reviewed on your own initiative. When a person asks, follow *Review* in SCHEMA.md, or they use Mark reviewed on the Wiki Workbench page. A pull request that records a human review always waits for a person.",
		`  - The hub's AGENTS.md is the project registry; do not edit it. Pages for people live in ${published} at the repository root; they are generated by the Publish button on the Wiki Workbench page, so never edit them by hand, and edit nothing else outside the bundle. Published pages are synced to the team's Azure DevOps wiki after merge, so a change there always waits for a person.`,
		"  - `.code/` at the repository root, when present, holds a read-only checkout of each of the project's code repositories for you to read. Never edit it; cite files from it in `sources` instead of copying them.",
		"  - Do not run git commit or git push. When the user is happy with the changes, tell them to press Open pull request in the session header: it runs the OKF toolchain (links, index, lint, log), commits, pushes and opens the pull request. To check your work before that, run `node scripts/okf.js lint --bundle <bundle folder>` at the repository root. A change that only touches unreviewed pages may merge on its own; editing a reviewed page needs a person.",
		...agentDraft ? ["  - When you finish a set of wiki edits, before telling the user to press Open pull request, call wiki_pr_draft with a pull request title and a summary of what changed in the content (read the diff first; describe what the pages now say and why, not just which files changed). The Open pull request dialog prefills it. Call it again after later edits."] : []
	];
}
/**
* Whether the session may edit the bundle: it is editable, and the session's
* workspace holds its root (DSH confines writes to the session workspace).
* @param entry - the bundle.
* @param cwd - the session's workspace, if known.
* @returns true when edits from this session can land.
*/
function editableHere(entry, cwd) {
	return entry.workspace !== void 0 && cwd !== void 0 && contains(cwd, entry.root);
}
/**
* How a reply links a bundle file: the bundle root's path from the session's
* workspace, with a trailing slash ('' when the workspace is the bundle
* root), or the absolute root when the workspace does not hold it.
* @param root - the bundle root.
* @param cwd - the session's workspace, if known.
* @returns the prefix to put before a bundle-relative path.
*/
function replyPrefix(root, cwd) {
	if (cwd === void 0 || !contains(cwd, root)) return `${root.split(sep).join("/").replace(/\/$/, "")}/`;
	const rel = relative(cwd, root).split(sep).join("/");
	return rel === "" ? "" : `${rel}/`;
}
/**
* The context text for one entry.
* @param entry - the selected bundle.
* @param index - its index.md text.
* @param options - size knobs.
* @param cwd - the session's workspace, which decides whether it may edit.
* @returns the text.
*/
function contextText(entry, index, options, cwd) {
	const editable = editableHere(entry, cwd);
	const origin = entry.origin.kind === "git" ? entry.workspace === void 0 ? `a local mirror of ${entry.origin.url}${entry.origin.path === "" ? "" : ` (folder ${entry.origin.path})`}${entry.origin.commit === void 0 ? "" : ` at commit ${entry.origin.commit.slice(0, 12)}`}; edits to it are overwritten by the next update` : `a git clone of ${entry.origin.url}${entry.origin.path === "" ? "" : ` (folder ${entry.origin.path})`}, being edited; its workspace is ${entry.workspace}` : entry.team !== void 0 ? `the project wiki ${entry.team.wiki} in a team wiki maintenance workspace${editable ? " (this session's workspace)" : `, ${entry.workspace ?? ""}`}` : editable ? "a git working copy in this session's workspace" : "a folder on this machine";
	const editing = editable ? entry.team !== void 0 ? teamEditRules(options.agentActor ?? "dsh/agent", entry.team, options.agentDraft === true) : editRules(entry.root, options.okfScript) : entry.workspace === void 0 ? ["- Do not edit files in the bundle."] : [`- Do not edit the bundle from this session. It is edited from its own workspace, ${entry.workspace}; if the user wants changes, tell them to open that workspace (OKF dialog → Open editing workspace).`];
	const where = replyPrefix(entry.root, cwd);
	const lines = [
		`<okf_bundle id="${entry.id}" name="${entry.name.replace(/"/g, "'")}">`,
		`The user attached an OKF (Open Knowledge Format) knowledge bundle to this session. Treat it as curated knowledge for this work: consult it before answering anything it may cover, and cite the pages you use (for example ${where}concepts/foo.md).`,
		`Bundle root: ${entry.root} (${origin}).`,
		"- Every page is markdown with YAML frontmatter: type, title, description, and usually status (draft | stable | deprecated). index.md is the catalog (the root one lists the root pages and the folders; each folder has its own index.md listing what is in it); SCHEMA.md, when present, defines the conventions; log.md is the change history.",
		"- Use it like a wiki: start from the catalog, open the index.md of the folders that look relevant, decide which pages bear on the question, and read them with your file tools (paths are under the bundle root). Follow the links between pages as far as the question needs. To find exact terms, grep or glob under the bundle root with patterns you choose.",
		...editing,
		"- When you rely on a page, say how far to trust it: a page tagged needs-review, on or past its stale_after, draft or deprecated (follow superseded_by), or not verified since its last change (a verified entry older than generated.at does not count).",
		"- Inside bundle pages, links starting with / are relative to the bundle root; other links are relative to the page's own folder.",
		`- In your replies to the user, link a bundle file by ${where === "" ? "its path from the bundle root" : `its path from the session's workspace, ${where}<path> (e.g. [SCHEMA.md](${where}SCHEMA.md))`}, never with a leading /: the chat resolves links against the workspace${where === "" ? "" : ", not the bundle root"}, so /SCHEMA.md would not be found.`
	];
	const body = index === void 0 ? "" : stripFrontmatter(index);
	if (options.indexChars > 0 && body !== "") {
		const cut = body.length > options.indexChars;
		lines.push("", "Catalog (index.md):", cut ? `${body.slice(0, options.indexChars)}\n… (truncated; read index.md under the bundle root for the rest)` : body);
	}
	lines.push("</okf_bundle>");
	return lines.join("\n");
}
/**
* The prompt context.
* @param library - the library.
* @param cache - the index cache.
* @param options - size knobs.
* @returns the context to register.
*/
function sessionContext(library, cache, options) {
	return {
		name: "okf:session-bundle",
		order: 130,
		text: (context) => {
			const entry = bundleFor(library, context.agent);
			return entry === void 0 ? "" : contextText(entry, cache.get(entry), options, context.agent?.session?.header?.cwd);
		}
	};
}
//#endregion
//#region src/host/github.ts
/**
* Recognize a GitHub remote.
* @param url - the `origin` URL.
* @param host - the GitHub host name (github.com, or a GitHub Enterprise host).
* @returns owner and repo, or undefined when the remote is not on that host.
*/
function parseGitHubRemote(url, host) {
	const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = new RegExp(`^(?:https?://(?:[^@/]+@)?${escaped}/|git@${escaped}:|ssh://git@${escaped}/)([^/]+)/([^/]+?)(?:\\.git)?/?$`, "i").exec(url.trim());
	if (match === null) return void 0;
	return {
		owner: match[1] ?? "",
		repo: match[2] ?? ""
	};
}
/** A failed GitHub call. */
var GitHubError = class extends Error {
	status;
	/**
	* @param status - HTTP status.
	* @param message - GitHub's message.
	*/
	constructor(status, message) {
		super(message);
		this.name = "GitHubError";
		this.status = status;
	}
};
/** A minimal GitHub client bound to one repository and token. */
var GitHub = class {
	api;
	token;
	target;
	/**
	* @param api - the REST base URL, e.g. https://api.github.com.
	* @param token - a token that may push and open pull requests; undefined reads a public repository anonymously.
	* @param target - the repository.
	*/
	constructor(api, token, target) {
		this.api = api.replace(/\/$/, "");
		this.token = token;
		this.target = target;
	}
	/**
	* One call.
	* @param method - HTTP method.
	* @param path - path under /repos/{owner}/{repo}.
	* @param body - JSON body.
	* @param signal - cancellation.
	* @returns the parsed answer.
	*/
	async call(method, path, body, signal, outsideRepo = false) {
		const url = outsideRepo ? `${this.api}${path}` : `${this.api}/repos/${encodeURIComponent(this.target.owner)}/${encodeURIComponent(this.target.repo)}${path}`;
		const response = await fetch(url, {
			method,
			headers: {
				accept: "application/vnd.github+json",
				...this.token === void 0 ? {} : { authorization: `Bearer ${this.token}` },
				"x-github-api-version": "2022-11-28",
				"user-agent": "dsh-okf",
				...body === void 0 ? {} : { "content-type": "application/json" }
			},
			...body === void 0 ? {} : { body: JSON.stringify(body) },
			...signal === void 0 ? {} : { signal }
		});
		const text = await response.text();
		const value = text === "" ? null : JSON.parse(text);
		if (!response.ok) {
			const message = typeof value === "object" && value !== null && "message" in value ? String(value.message) : response.statusText;
			const errors = typeof value === "object" && value !== null && "errors" in value ? ` ${JSON.stringify(value.errors)}` : "";
			throw new GitHubError(response.status, `${message}${errors}`);
		}
		return value;
	}
	/**
	* The login of the token's user.
	* @param signal - cancellation.
	* @returns the login.
	*/
	async login(signal) {
		const row = await this.call("GET", "/user", void 0, signal, true);
		if (typeof row.login !== "string" || row.login === "") throw new GitHubError(500, "GitHub did not say who the token belongs to.");
		return row.login;
	}
	/**
	* Open a pull request, or return the open one for the same branch.
	* @param input - title, body, head branch and base branch.
	* @param signal - cancellation.
	* @returns the pull request.
	*/
	async openOrUpdate(input, signal) {
		const open = (await this.call("GET", `/pulls?state=open&head=${encodeURIComponent(`${this.target.owner}:${input.head}`)}`, void 0, signal))[0];
		if (open !== void 0) {
			await this.call("PATCH", `/pulls/${String(open.number)}`, {
				...input.title === "" ? {} : { title: input.title },
				body: input.body
			}, signal);
			return {
				number: open.number,
				url: open.html_url,
				reused: true
			};
		}
		const created = await this.call("POST", "/pulls", {
			...input,
			title: input.title || input.head
		}, signal);
		return {
			number: created.number,
			url: created.html_url,
			reused: false
		};
	}
	/**
	* Add or remove a label.
	* @param number - the pull request.
	* @param label - the label.
	* @param present - add when true, remove when false.
	* @param signal - cancellation.
	*/
	async setLabel(number, label, present, signal) {
		if (present) {
			await this.call("POST", `/issues/${String(number)}/labels`, { labels: [label] }, signal);
			return;
		}
		try {
			await this.call("DELETE", `/issues/${String(number)}/labels/${encodeURIComponent(label)}`, void 0, signal);
		} catch (error) {
			if (!(error instanceof GitHubError && error.status === 404)) throw error;
		}
	}
	/**
	* Open pull requests, newest first (one page of up to 100).
	* @param signal - cancellation.
	* @returns the pull requests.
	*/
	async openPulls(signal) {
		return (await this.call("GET", "/pulls?state=open&per_page=100&sort=updated&direction=desc", void 0, signal)).map((row) => ({
			number: row.number,
			title: row.title,
			url: row.html_url,
			author: row.user?.login ?? "",
			draft: row.draft === true,
			headRef: row.head.ref,
			headSha: row.head.sha,
			baseRef: row.base.ref,
			updatedAt: row.updated_at,
			labels: (row.labels ?? []).map((label) => label.name ?? "").filter((name) => name !== "")
		}));
	}
	/**
	* Whether a pull request is still open, merged or closed.
	* @param number - the pull request.
	* @param signal - cancellation.
	* @returns the state.
	*/
	async closePull(number, signal) {
		await this.call("PATCH", `/pulls/${String(number)}`, { state: "closed" }, signal);
	}
	/**
	* Whether a pull request is still open, merged or closed.
	* @param number - the pull request.
	* @param signal - cancellation.
	* @returns the state.
	*/
	async pullState(number, signal) {
		const row = await this.call("GET", `/pulls/${String(number)}`, void 0, signal);
		if (row.state === "open") return "open";
		return row.merged === true ? "merged" : "closed";
	}
	/**
	* The combined state of a commit's check runs.
	* @param sha - the commit.
	* @param signal - cancellation.
	* @returns success when every run passed or was skipped, failure when one failed, pending while any runs.
	*/
	async checks(sha, signal) {
		const runs = (await this.call("GET", `/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`, void 0, signal)).check_runs ?? [];
		if (runs.length === 0) return "none";
		if (runs.some((run) => run.status === "completed" && [
			"failure",
			"timed_out",
			"cancelled",
			"action_required",
			"startup_failure"
		].includes(run.conclusion ?? ""))) return "failure";
		if (runs.some((run) => run.status !== "completed")) return "pending";
		return "success";
	}
};
//#endregion
//#region src/host/picker.ts
/**
* Open the operating system's own folder picker on the machine the Host runs on.
*
* DSH serves its page from the local Host, so the browser page cannot open a
* native folder dialog that answers with an absolute path. The Host can: it
* runs the platform's own picker as a child process and answers with the
* chosen path.
*
* - Windows: Windows PowerShell's `FolderBrowserDialog`, owned by a hidden
*   top-most form so it opens in front of the browser. The script travels as
*   `-EncodedCommand` and the start folder as an environment variable, so no
*   path is ever quoted into a command line. Output is UTF-8, for non-ASCII paths.
* - macOS: `osascript` with `choose folder`.
* - Linux and the rest: `zenity`, else `kdialog`, when there is a display.
*
* Cancelling answers `null`, never an error.
*/
/** How long a person may take to choose. */
const PICK_TIMEOUT_MS = 9e5;
/** The Windows script: the start folder comes in through `DSH_OKF_PICK_START`. */
const WINDOWS_SCRIPT = [
	"$ErrorActionPreference = \"Stop\"",
	"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
	"Add-Type -AssemblyName System.Windows.Forms",
	"Add-Type -AssemblyName System.Drawing",
	"[System.Windows.Forms.Application]::EnableVisualStyles()",
	"$owner = New-Object System.Windows.Forms.Form",
	"$owner.TopMost = $true",
	"$owner.ShowInTaskbar = $false",
	"$owner.StartPosition = \"CenterScreen\"",
	"$owner.Size = New-Object System.Drawing.Size(1, 1)",
	"$owner.Opacity = 0",
	"$owner.Show()",
	"$owner.Activate()",
	"$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
	"$dialog.Description = $env:DSH_OKF_PICK_TITLE",
	"$dialog.ShowNewFolderButton = $true",
	"if ($env:DSH_OKF_PICK_START -and (Test-Path -LiteralPath $env:DSH_OKF_PICK_START -PathType Container)) { $dialog.SelectedPath = $env:DSH_OKF_PICK_START }",
	"$answer = $dialog.ShowDialog($owner)",
	"$owner.Close()",
	"if ($answer -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath); exit 0 }",
	"exit 3"
].join("\n");
/**
* AppleScript text literal.
* @param value - any text.
* @returns it quoted for AppleScript.
*/
function appleText(value) {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}
/**
* The picker commands to try, in order, for a platform.
* @param platform - `process.platform`.
* @param title - the dialog's prompt.
* @param start - a folder to open at, if any.
* @returns the candidates.
*/
function pickerCommands(platform, title, start) {
	if (platform === "win32") {
		const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
		const env = {
			...process.env,
			DSH_OKF_PICK_TITLE: title,
			DSH_OKF_PICK_START: start ?? ""
		};
		const args = [
			"-NoProfile",
			"-NonInteractive",
			"-STA",
			"-ExecutionPolicy",
			"Bypass",
			"-EncodedCommand",
			encoded
		];
		return [{
			file: "powershell.exe",
			args,
			env,
			cancel: [3]
		}, {
			file: "pwsh.exe",
			args,
			env,
			cancel: [3]
		}];
	}
	if (platform === "darwin") {
		const where = start === void 0 ? "" : ` default location (POSIX file ${appleText(start)})`;
		return [{
			file: "osascript",
			args: ["-e", `POSIX path of (choose folder with prompt ${appleText(title)}${where})`],
			cancel: [1]
		}];
	}
	return [{
		file: "zenity",
		args: [
			"--file-selection",
			"--directory",
			`--title=${title}`,
			...start === void 0 ? [] : [`--filename=${start.endsWith("/") ? start : `${start}/`}`]
		],
		cancel: [1]
	}, {
		file: "kdialog",
		args: [
			"--title",
			title,
			"--getexistingdirectory",
			start ?? "."
		],
		cancel: [1]
	}];
}
/**
* Whether programs this process starts have a screen to draw on.
* @param platform - `process.platform`.
* @param env - the environment.
* @returns false on a Linux (or other Unix) server with no display session.
*/
function hasDisplay(platform, env = process.env) {
	if (platform === "win32" || platform === "darwin") return true;
	return Boolean(env.DISPLAY) || Boolean(env.WAYLAND_DISPLAY);
}
/**
* Run one picker command.
* @param command - the command.
* @returns what happened.
*/
function attempt(command) {
	return new Promise((resolve) => {
		execFile(command.file, [...command.args], {
			timeout: PICK_TIMEOUT_MS,
			windowsHide: true,
			encoding: "utf8",
			...command.env === void 0 ? {} : { env: command.env }
		}, (error, stdout, stderr) => {
			if (error === null) {
				const path = String(stdout).replace(/\r?\n$/, "").trim();
				resolve(path === "" ? { kind: "cancelled" } : {
					kind: "picked",
					path
				});
				return;
			}
			const err = error;
			if (err.code === "ENOENT") resolve({ kind: "missing" });
			else if (typeof err.code === "number" && command.cancel.includes(err.code)) resolve({ kind: "cancelled" });
			else if (err.killed === true) resolve({ kind: "cancelled" });
			else resolve({
				kind: "failed",
				message: String(stderr || err.message).trim().split(/\r?\n/).slice(-4).join("\n")
			});
		});
	});
}
/**
* Let the person choose a folder with the system's own dialog.
* @param options - prompt, start folder.
* @returns the absolute path, or null when they cancelled.
* @throws {LibraryError} `no-picker` when this machine has no folder dialog to open.
*/
async function pickFolder(options = {}) {
	const start = options.start === void 0 || options.start.trim() === "" ? void 0 : options.start.trim();
	const usable = start !== void 0 && await stat(start).then((info) => info.isDirectory(), () => false) ? start : void 0;
	const commands = options.commands ?? pickerCommands(options.platform ?? process.platform, options.title ?? "Choose a folder", usable);
	if (options.commands === void 0 && !hasDisplay(options.platform ?? process.platform)) throw new LibraryError("no-picker", "The computer running dsh has no display to open a folder dialog on. Type the folder's path instead.", 501);
	let failure;
	for (const command of commands) {
		const result = await attempt(command);
		if (result.kind === "picked") return result.path;
		if (result.kind === "cancelled") return null;
		if (result.kind === "failed") failure ??= result.message;
	}
	throw new LibraryError("no-picker", failure === void 0 ? "This machine has no folder dialog the plugin can open (on Linux, install zenity or kdialog). Type the folder's path instead." : `The folder dialog could not open: ${failure}. Type the folder's path instead.`, 501);
}
//#endregion
//#region src/host/opener.ts
/**
* Open a file with its default app on the machine the Host runs on.
*
* Bundles keep handed-over files as they are (a workbook, a PDF, a diagram
* under `sources/`), and the preview, served by the local Host, cannot show
* those itself. The Host opens them the way a double-click would: Excel for
* a workbook, the PDF reader for a PDF.
*
* - Windows: `explorer.exe <file>` (no shell, so no path is ever quoted
*   into a command line).
* - macOS: `open <file>`.
* - Linux and the rest: `xdg-open <file>`.
*
* The opener is started detached and not waited for.
*/
/**
* The command that opens a file with its default app.
* @param platform - `process.platform`.
* @param file - the absolute path.
* @returns the executable and its arguments.
*/
function openerCommand(platform, file) {
	if (platform === "win32") return {
		file: "explorer.exe",
		args: [file]
	};
	if (platform === "darwin") return {
		file: "open",
		args: [file]
	};
	return {
		file: "xdg-open",
		args: [file]
	};
}
/**
* Open a file with its default app.
* @param file - the absolute path of an existing file.
* @param options - seams for tests.
* @throws {LibraryError} `not-found` when there is no such file, `no-opener` when this machine cannot open files.
*/
async function openFile(file, options = {}) {
	if (!await stat(file).then((info) => info.isFile(), () => false)) throw new LibraryError("not-found", "There is no such file in the bundle.", 404);
	if (options.command === void 0 && !hasDisplay(options.platform ?? process.platform)) throw new LibraryError("no-opener", `The computer running dsh has no display to open files on. The file is ${file}.`, 501);
	const command = options.command ?? openerCommand(options.platform ?? process.platform, file);
	await new Promise((resolve, reject) => {
		const child = spawn(command.file, [...command.args], {
			detached: true,
			stdio: "ignore",
			windowsHide: false
		});
		child.once("error", (error) => {
			reject(new LibraryError("no-opener", error.code === "ENOENT" ? `This machine has no ${command.file} to open files with. Open ${file} yourself.` : `The file could not be opened: ${error.message}`, 501));
		});
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}
//#endregion
//#region src/host/download.ts
/**
* Send a bundle file to the browser as a download, for when the person is not
* at the Host's machine and DSH's own preview is not at hand.
*
* Always an attachment of opaque bytes: a fetched bundle is someone else's
* content, so an HTML or SVG source must not run on DSH's origin.
*/
/**
* Answer a file as a download.
* @param root - the bundle root; a link that leads out of it is refused.
* @param file - the absolute path, already checked to lie under the root by name.
* @param head - answer the headers only.
* @returns the response.
* @throws {LibraryError} `not-found` when there is no such file, `bad-path` when a link leaves the bundle.
*/
async function downloadFile(root, file, head) {
	const real = await realpath(file).catch(() => void 0);
	const info = real === void 0 ? void 0 : await stat(real);
	if (real === void 0 || info?.isFile() !== true) throw new LibraryError("not-found", "There is no such file in the bundle.", 404);
	const base = await realpath(root);
	if (!real.startsWith(base.endsWith(sep) ? base : base + sep)) throw new LibraryError("bad-path", "Not a file inside the bundle.");
	const headers = {
		"content-type": "application/octet-stream",
		"content-length": String(info.size),
		"content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(file)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`,
		"x-content-type-options": "nosniff",
		"cache-control": "no-store"
	};
	return new Response(head ? null : Readable.toWeb(createReadStream(real)), { headers });
}
/** The provider's name in DSH's skill registry. */
const PROVIDER_NAME = "dsh-okf";
/**
* Read a frontmatter boolean the way DSH's filesystem provider does.
* @param meta - the frontmatter.
* @param key - the key.
* @returns the value, or undefined when absent or not a boolean spelling.
*/
function flag(meta, key) {
	const value = meta[key];
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value === 1 ? true : value === 0 ? false : void 0;
	if (typeof value !== "string") return void 0;
	const lower = value.toLowerCase();
	if ([
		"true",
		"yes",
		"on",
		"1"
	].includes(lower)) return true;
	if ([
		"false",
		"no",
		"off",
		"0"
	].includes(lower)) return false;
}
/**
* Read one bundled skill.
* @param dir - its folder (holding SKILL.md).
* @returns the skill, or undefined when the file is missing or malformed.
*/
async function readSkill(dir) {
	const file = join(dir, "SKILL.md");
	let source;
	try {
		source = await readFile(file, "utf8");
	} catch {
		return;
	}
	const page = parsePage(source);
	const name = text$1(page.meta, "name");
	const description = text$1(page.meta, "description");
	if (!page.hasFrontmatter || name === void 0 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || description === void 0 || description === "") return void 0;
	const whenToUse = text$1(page.meta, "whenToUse");
	return {
		name,
		description,
		...whenToUse === void 0 ? {} : { whenToUse },
		invocation: {
			modelInvocable: flag(page.meta, "disable-model-invocation") !== true,
			userInvocable: flag(page.meta, "user-invocable") !== false
		},
		file,
		dir,
		content: page.body.trim()
	};
}
/**
* Every skill in a folder of skill folders.
* @param root - the folder (`skills/`).
* @returns the readable skills, by name.
*/
async function bundledSkills(root) {
	let names;
	try {
		names = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
	} catch {
		return [];
	}
	const skills = [];
	for (const name of names) {
		const skill = await readSkill(join(root, name));
		if (skill !== void 0 && skill.name === name) skills.push(skill);
	}
	return skills;
}
/**
* The provider for a folder of bundled skills.
* @param root - the folder.
* @returns a factory for `ctx.skills.registerProvider`.
*/
function skillProvider(root) {
	const summary = (skill) => ({
		name: skill.name,
		description: skill.description,
		...skill.whenToUse === void 0 ? {} : { whenToUse: skill.whenToUse },
		invocation: skill.invocation,
		source: "bundled",
		provider: PROVIDER_NAME,
		path: skill.file,
		resourceBase: {
			kind: "directory",
			path: skill.dir.split(sep).join("/")
		}
	});
	return (control) => ({
		name: PROVIDER_NAME,
		list: async () => (await bundledSkills(root)).map((skill) => ({
			...summary(skill),
			rank: 600,
			locator: skill.dir
		})),
		get: async (candidate) => {
			const skill = typeof candidate.locator === "string" ? await readSkill(candidate.locator) : void 0;
			if (skill === void 0 || skill.name !== candidate.name) {
				control.invalidate();
				return;
			}
			return {
				...summary(skill),
				content: skill.content
			};
		}
	});
}
//#endregion
//#region src/host/run.ts
/**
* Run `git` (and other tools) as child processes.
*
* Git never prompts: `GIT_TERMINAL_PROMPT=0` and a null askpass turn a missing
* credential into an error the model can report, instead of a hung process.
* A push token travels as an `http.extraHeader` through `GIT_CONFIG_*`
* variables, so it never appears in argv, the remote URL, or `.git/config`
* (the same scheme as dsh-okf-plugin).
*/
/** A failed command, with the part of its output worth showing. */
var RunError = class extends Error {
	/** The exit code, when the process exited. */
	exitCode;
	/** stdout, credential-free. */
	stdout;
	/**
	* @param message - what went wrong, credential-free.
	* @param exitCode - the exit code.
	* @param stdout - what the process printed to stdout.
	*/
	constructor(message, exitCode, stdout = "") {
		super(message);
		this.name = "RunError";
		this.exitCode = exitCode;
		this.stdout = stdout;
	}
};
/**
* Remove anything that looks like a credential.
* @param text - command output.
* @param token - the token in use, if any.
* @returns the text, safe to show.
*/
function redact$1(text, token) {
	let out = text.replace(/(https?:\/\/)[^@\s/]+@/g, "$1***@").replace(/(Authorization:\s*\w+\s+)\S+/gi, "$1***");
	if (token !== void 0 && token !== "") out = out.split(token).join("***");
	return out;
}
/**
* The environment a child runs with.
* @param token - a git HTTP token, if any.
* @returns the environment.
*/
function childEnv(token) {
	const env = {
		...process.env,
		GIT_TERMINAL_PROMPT: "0",
		GIT_ASKPASS: "",
		SSH_ASKPASS: "",
		GCM_INTERACTIVE: "never",
		GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
		PYTHONIOENCODING: "utf-8",
		PYTHONUTF8: "1"
	};
	if (token !== void 0 && token !== "") {
		const index = Number(env.GIT_CONFIG_COUNT ?? "0") || 0;
		env.GIT_CONFIG_COUNT = String(index + 1);
		env[`GIT_CONFIG_KEY_${String(index)}`] = "http.extraHeader";
		env[`GIT_CONFIG_VALUE_${String(index)}`] = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
	}
	return env;
}
/**
* Run one command.
* @param file - the executable.
* @param args - its arguments.
* @param options - cwd, deadline, token.
* @returns stdout, with trailing whitespace trimmed.
* @throws {RunError} on a non-zero exit, a timeout, or a missing executable.
*/
function run(file, args, options) {
	return new Promise((resolve, reject) => {
		execFile(file, [...args], {
			cwd: options.cwd,
			env: childEnv(options.token),
			timeout: options.timeoutMs ?? 12e4,
			maxBuffer: 16777216,
			windowsHide: true,
			...options.signal === void 0 ? {} : { signal: options.signal }
		}, (error, stdout, stderr) => {
			const out = redact$1(String(stdout), options.token).trimEnd();
			if (error === null) {
				resolve(out);
				return;
			}
			const err = error;
			if (err.code === "ENOENT") {
				reject(new RunError(`${file} was not found. Install it, or set its path in the plugin config.`, void 0));
				return;
			}
			if (err.killed === true) {
				reject(new RunError(`${file} ${args[0] ?? ""} took too long and was stopped.`, void 0, out));
				return;
			}
			reject(new RunError(redact$1(String(stderr || err.message), options.token).trim().split(/\r?\n/).slice(-12).join("\n") || `${file} failed`, typeof err.code === "number" ? err.code : void 0, out));
		});
	});
}
//#endregion
//#region src/host/eligibility.ts
/**
* Whether an agent's wiki change may merge without a person.
*
* The rule from the team-wiki design: an agent pull request may auto-merge to
* the main branch when lint passes and it only touches **unreviewed** wiki
* pages. Concretely, every changed file must be one of:
*
* - a page under the bundle that was unreviewed (or new) before the change and
*   is still unreviewed after it;
* - `index.md` / `log.md` (maintained by the toolchain);
* - a new file under `sources/` that is not Markdown (files handed over as-is are append-only; captures are not kept).
*
* In a team wiki hub, `published/` (pages rendered for people and synced to
* the Azure DevOps wiki) and `AGENTS.md` (the project registry) always need a
* person too.
*
* Anything else needs a person: editing a reviewed page (it resets to
* unreviewed, which a person should see), deleting a page, touching
* `SCHEMA.md`, `archive/`, an existing capture, or anything outside the bundle,
* or a page that newly records a human review (an agent may write one when
* the person confirmed it, but a person checks that before it merges).
*
* The same function backs the Team Wiki page's Open pull request and `lib/check-pr.js`, which
* the wiki repository's CI runs before it enables auto-merge, so the label the
* agent sets is never trusted on its own.
*/
/**
* Judge a change.
* @param bundleDir - the bundle folder in the repository, e.g. `okf`.
* @param files - the changed files.
* @returns the verdict.
*/
function judge(bundleDir, files) {
	const prefix = `${bundleDir.replace(/\\/g, "/").replace(/^\.\/|\/$/g, "")}/`;
	const reasons = [];
	const pages = [];
	if (files.length === 0) reasons.push("the change is empty");
	const published = files.filter((file) => file.path.startsWith("published/")).map((file) => file.path);
	if (published.length > 0) {
		const shown = published.slice(0, 3).join(", ");
		reasons.push(`changes ${published.length === 1 ? "the published page" : `${String(published.length)} published pages`} (${shown}${published.length > 3 ? ", …" : ""}); pages published for people are reviewed by a person`);
	}
	for (const file of files) {
		if (file.path.startsWith("published/")) continue;
		if (file.path === "AGENTS.md") {
			reasons.push("changes AGENTS.md, the project registry");
			continue;
		}
		if (!file.path.startsWith(prefix)) {
			reasons.push(`changes ${file.path}, which is outside the wiki`);
			continue;
		}
		const rel = file.path.slice(prefix.length);
		if (rel === "index.md" || rel.endsWith("/index.md") || rel === "log.md") continue;
		if (rel.startsWith("sources/")) {
			if (file.status === "added" && rel.endsWith(".md")) reasons.push(`adds ${rel}, a Markdown capture; sources are cited by URL, not copied into the wiki`);
			else if (file.status !== "added") reasons.push(`${file.status === "deleted" ? "deletes" : "modifies"} the capture ${rel}; captures are immutable`);
			continue;
		}
		if (rel === "SCHEMA.md") {
			reasons.push("changes SCHEMA.md, the bundle conventions");
			continue;
		}
		if (rel.startsWith("archive/")) {
			reasons.push(`changes the archived page ${rel}`);
			continue;
		}
		if (!rel.endsWith(".md")) {
			reasons.push(`changes ${rel}, which is not a wiki page`);
			continue;
		}
		const before = file.before === void 0 ? void 0 : reviewState(file.before);
		const after = file.after === void 0 ? void 0 : reviewState(file.after);
		pages.push({
			path: rel,
			status: file.status,
			...before === void 0 ? {} : { before },
			...after === void 0 ? {} : { after }
		});
		if (file.status === "deleted") reasons.push(`deletes the page ${rel}`);
		if (before?.state === "reviewed") reasons.push(`edits ${rel}, which ${before.reviewer ?? "a person"} reviewed on ${before.reviewedAt ?? "?"}`);
		if (after?.tier === "human-reviewed" && before?.tier !== "human-reviewed") reasons.push(`${rel} records a human review; a person confirms it before it merges`);
	}
	return {
		eligible: reasons.length === 0,
		reasons,
		pages
	};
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
/**
* A folder name for a project wiki.
* @param value - a name or folder.
* @returns lowercase ASCII letters, digits and dashes.
*/
function wikiSlug(value) {
	return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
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
function plain$1(cell, preferUrl = false) {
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
		const text = plain$1(piece);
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
		const names = cells(header).map((name) => plain$1(name).toLowerCase());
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
			const project = plain$1(row[at.project] ?? "");
			const bundle = cleanBundle(plain$1(row[at.bundle] ?? ""));
			if (project === "" || bundle === "") continue;
			const optional = (key) => {
				const value = at[key] < 0 ? "" : plain$1(row[at[key]] ?? "");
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
/**
* Escape a value for a table cell.
* @param value - the text.
* @returns the cell text.
*/
function cell(value) {
	return value === void 0 || value.trim() === "" ? "—" : value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}
/**
* The Repo cell for a project's repositories.
* @param repos - the repositories.
* @returns the cell text, one repository per line where the table is rendered.
*/
function repoCell(repos) {
	return cell(repos?.join("<br>"));
}
/**
* Set a registered project's code repositories. Its other cells, and every
* other row, stay as they are; a table without a Repo column gets one.
* @param source - the AGENTS.md text.
* @param bundle - the project's bundle folder.
* @param repos - its repositories from now on.
* @returns the new file, or undefined when the registry has no such project.
*/
function setRegistryRepos(source, bundle, repos) {
	const registry = parseRegistry(source);
	const row = registry?.rows[registry.entries.findIndex((entry) => entry.bundle === bundle)];
	if (registry === void 0 || row === void 0) return void 0;
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	const lines = source.split(/\r?\n/);
	const names = cells(lines[registry.startLine] ?? "").map((name) => plain$1(name).toLowerCase());
	let column = names.findIndex((name) => COLUMNS.repos.test(name));
	if (column < 0) {
		column = names.length;
		for (let index = registry.startLine; index < registry.endLine; index += 1) {
			const line = (lines[index] ?? "").trimEnd().replace(/(?<!\\)\|$/, "").trimEnd();
			const missing = index === registry.startLine + 1 ? "" : " | —".repeat(Math.max(0, names.length - cells(line).length));
			lines[index] = index === registry.startLine ? `${line} | Repo |` : index === registry.startLine + 1 ? `${line}|---|` : `${line}${missing} | — |`;
		}
	}
	const parts = (lines[row] ?? "").trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/);
	while (parts.length <= column) parts.push(" — ");
	parts[column] = ` ${repoCell(repos)} `;
	lines[row] = `|${parts.join("|")}|`;
	return lines.join(eol);
}
/**
* Add a project to AGENTS.md: a row at the end of the registry table, or a new
* `## Project registry` section when the file has none.
* @param source - the file ('' when it does not exist).
* @param entry - the project.
* @returns the new file.
*/
function addRegistryRow(source, entry) {
	const row = `| ${cell(entry.project)} | ${repoCell(entry.repos)} | ${cell(entry.summary)} | ${cell(entry.owner)} | \`${entry.bundle}/\` |`;
	const registry = parseRegistry(source);
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	if (registry === void 0) {
		const section = [
			"## Project registry",
			"",
			"One row per project. Agents read this table to find a project's OKF bundle in this repository. A project with several code repositories lists them in its Repo cell, separated by `<br>`.",
			"",
			"| Project | Repo | Summary | Owner | Bundle |",
			"|---|---|---|---|---|",
			row,
			""
		].join(eol);
		return source.trim() === "" ? `# Agent instructions${eol}${eol}${section}` : `${source.replace(/\s*$/, "")}${eol}${eol}${section}`;
	}
	const lines = source.split(/\r?\n/);
	const names = cells(lines[registry.startLine] ?? "").map((name) => plain$1(name).toLowerCase());
	const ordered = names.some((name) => !/^(project|repo|summary|owner|bundle)$/.test(name)) ? `| ${names.map((name) => {
		if (COLUMNS.project.test(name)) return cell(entry.project);
		if (COLUMNS.bundle.test(name)) return `\`${entry.bundle}/\``;
		if (COLUMNS.repos.test(name)) return repoCell(entry.repos);
		if (COLUMNS.summary.test(name)) return cell(entry.summary);
		if (COLUMNS.owner.test(name)) return cell(entry.owner);
		return "—";
	}).join(" | ")} |` : `| ${names.map((name) => ({
		project: cell(entry.project),
		repo: repoCell(entry.repos),
		summary: cell(entry.summary),
		owner: cell(entry.owner),
		bundle: `\`${entry.bundle}/\``
	})[name] ?? "—").join(" | ")} |`;
	lines.splice(registry.endLine, 0, names.length > 0 ? ordered : row);
	return lines.join(eol);
}
//#endregion
//#region src/host/summary.ts
const LIST_MAX = 25;
/** `n thing(s)`. */
function count$1(n, one, many = `${one}s`) {
	return `${String(n)} ${n === 1 ? one : many}`;
}
/**
* Suggest a pull request title and summary.
* @param wiki - the project name.
* @param files - changed files of its bundle (bundle-relative paths).
* @param options - isNew: the pull request sets the project up; published: published pages it changes.
* @returns the suggestion.
*/
function suggestPr(wiki, files, options = {}) {
	const isPage = (file) => file.path.endsWith(".md") && ![
		"index.md",
		"log.md",
		"SCHEMA.md"
	].includes(file.path) && !file.path.endsWith("/index.md") && !file.path.startsWith("sources/") && !file.path.startsWith("archive/");
	const pages = files.filter(isPage);
	const added = pages.filter((file) => file.status === "added");
	const modified = pages.filter((file) => file.status === "modified");
	const deleted = pages.filter((file) => file.status === "deleted");
	const captures = files.filter((file) => file.path.startsWith("sources/") && !file.path.endsWith("/index.md") && file.status === "added");
	const schema = files.some((file) => file.path === "SCHEMA.md");
	const published = options.published ?? 0;
	const parts = [
		added.length > 0 ? `adds ${count$1(added.length, "page")}` : "",
		modified.length > 0 ? `updates ${count$1(modified.length, "page")}` : "",
		deleted.length > 0 ? `removes ${count$1(deleted.length, "page")}` : "",
		captures.length > 0 ? `captures ${count$1(captures.length, "source")}` : "",
		published > 0 ? `republishes ${count$1(published, "wiki page")}` : ""
	].filter(Boolean);
	const lead = parts.length === 0 ? `Bookkeeping changes to the ${wiki} wiki.` : `${options.isNew === true ? `Sets up the ${wiki} project wiki and ` : `In the ${wiki} wiki, `}${parts.length === 1 ? parts[0] ?? "" : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`}.`;
	const name = (file) => file.title ?? file.path;
	const line = (file) => `- ${name(file)}${file.description === void 0 ? "" : ` — ${file.description}`} (\`${file.path}\`)`;
	const section = (heading, list, render = line) => {
		if (list.length === 0) return [];
		const shown = list.slice(0, LIST_MAX).map(render);
		return [
			"",
			`**${heading}**`,
			...shown,
			...list.length > LIST_MAX ? [`- …and ${String(list.length - LIST_MAX)} more`] : []
		];
	};
	const summary = [
		lead[0]?.toUpperCase() === lead[0] ? lead : `${lead.charAt(0).toUpperCase()}${lead.slice(1)}`,
		...section("New pages", added),
		...section("Updated pages", modified),
		...section("Removed pages", deleted, (file) => `- ${name(file)} (\`${file.path}\`)`),
		...section("New source captures", captures, (file) => `- ${file.title === void 0 ? `\`${file.path}\`` : `${file.title} (\`${file.path}\`)`}`),
		...schema ? ["", `${options.isNew === true ? "Adds" : "Changes"} \`SCHEMA.md\`, the bundle conventions.`] : []
	].join("\n");
	let title;
	if (options.isNew === true) title = `Add the ${wiki} project wiki`;
	else if (pages.length === 1 && captures.length === 0) title = `${added.length === 1 ? "Add" : deleted.length === 1 ? "Remove" : "Update"} ${name(pages[0])}`;
	else if (parts.length === 0) title = `Tidy the ${wiki} wiki`;
	else if (pages.length === 0 && captures.length === 0 && published > 0) title = `Publish ${wiki} to the wiki`;
	else title = `${wiki}: ${parts.join(", ")}`;
	return {
		title: title.slice(0, 120),
		summary
	};
}
//#endregion
//#region src/host/azure.ts
/**
* The Azure DevOps REST calls the Team Wiki page needs when the hub lives in
* Azure Repos, mirroring {@link GitHub}: open or update a pull request, label
* it, list active ones with their statuses, read whether one completed, and
* turn auto-complete on for a change that only touches unreviewed pages.
*
* Auth is a personal access token (Code: Read & Write) sent as Basic with an
* empty user, the same as git uses it.
*/
/** Azure DevOps keeps a pull request description under this many characters. */
const DESCRIPTION_MAX = 4e3;
/** The id that clears `autoCompleteSetBy`. */
const NOBODY = "00000000-0000-0000-0000-000000000000";
/**
* Drop `refs/heads/`.
* @param ref - a full ref name.
* @returns the branch.
*/
function branchOf(ref) {
	return ref.replace(/^refs\/heads\//, "");
}
/** A minimal Azure DevOps client bound to one repository and token. */
var AzureDevOps = class {
	api;
	token;
	target;
	web;
	me;
	/**
	* @param api - the organization-less REST root, e.g. https://dev.azure.com.
	* @param token - a PAT that may push and open pull requests.
	* @param target - the repository.
	* @param web - the repository's web address, for pull request links.
	*/
	constructor(api, token, target, web) {
		this.api = api.replace(/\/$/, "");
		this.token = token;
		this.target = target;
		this.web = web.replace(/\/$/, "");
	}
	/**
	* One call.
	* @param method - HTTP method.
	* @param path - path under the repository's `_apis/git/repositories/{repo}`, or an absolute API path when `outsideRepo`.
	* @param body - JSON body.
	* @param signal - cancellation.
	* @param outsideRepo - `path` starts at the organization (`/_apis/connectionData`).
	* @returns the parsed answer.
	*/
	async call(method, path, body, signal, outsideRepo = false) {
		const org = encodeURIComponent(this.target.org);
		const base = outsideRepo ? `${this.api}/${org}${path}` : `${this.api}/${org}/${encodeURIComponent(this.target.project)}/_apis/git/repositories/${encodeURIComponent(this.target.repo)}${path}`;
		const url = `${base}${base.includes("?") ? "&" : "?"}api-version=7.1`;
		const response = await fetch(url, {
			method,
			headers: {
				accept: "application/json",
				...this.token === void 0 ? {} : { authorization: `Basic ${Buffer.from(`:${this.token}`).toString("base64")}` },
				"user-agent": "dsh-okf",
				...body === void 0 ? {} : { "content-type": "application/json" }
			},
			...body === void 0 ? {} : { body: JSON.stringify(body) },
			...signal === void 0 ? {} : { signal },
			redirect: "manual"
		});
		const text = await response.text();
		if (response.status >= 300 && response.status < 400) throw new GitHubError(401, "Azure DevOps asked to sign in: check DSH_OKF_AZURE_TOKEN (a PAT with Code: Read & Write).");
		let value = null;
		try {
			value = text === "" ? null : JSON.parse(text);
		} catch {
			if (!response.ok) throw new GitHubError(response.status, `${response.status} ${response.statusText}`);
			throw new GitHubError(502, "Azure DevOps did not answer with JSON.");
		}
		if (!response.ok) {
			const message = typeof value === "object" && value !== null && "message" in value ? String(value.message) : response.statusText;
			throw new GitHubError(response.status, message);
		}
		return value;
	}
	/** The token's user: its id (for auto-complete) and account name. */
	async self(signal) {
		if (this.me !== void 0) return this.me;
		const user = (await this.call("GET", "/_apis/connectionData", void 0, signal, true)).authenticatedUser;
		const account = user?.properties?.Account?.$value ?? user?.providerDisplayName ?? "";
		if (user?.id === void 0 || account === "") throw new GitHubError(500, "Azure DevOps did not say who the token belongs to.");
		this.me = {
			id: user.id,
			account
		};
		return this.me;
	}
	/**
	* The token's user, as a reviewer id (its account, usually the email).
	* @param signal - cancellation.
	* @returns the account.
	*/
	async login(signal) {
		return (await this.self(signal)).account;
	}
	/**
	* The web link of a pull request.
	* @param id - the pull request.
	* @returns the URL.
	*/
	link(id) {
		return `${this.web}/pullrequest/${String(id)}`;
	}
	/**
	* Open a pull request, or update the active one for the same branch.
	* @param input - title, body, head branch and base branch.
	* @param signal - cancellation.
	* @returns the pull request.
	*/
	async openOrUpdate(input, signal) {
		const description = input.body.length <= DESCRIPTION_MAX ? input.body : `${input.body.slice(0, 3940)}\n\n… (cut to Azure DevOps' 4000-character limit)`;
		const query = `?searchCriteria.status=active&searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${input.head}`)}&searchCriteria.targetRefName=${encodeURIComponent(`refs/heads/${input.base}`)}`;
		const open = ((await this.call("GET", `/pullrequests${query}`, void 0, signal)).value ?? [])[0];
		if (open !== void 0) {
			await this.call("PATCH", `/pullrequests/${String(open.pullRequestId)}`, {
				...input.title === "" ? {} : { title: input.title },
				description
			}, signal);
			return {
				number: open.pullRequestId,
				url: this.link(open.pullRequestId),
				reused: true
			};
		}
		const created = await this.call("POST", "/pullrequests", {
			sourceRefName: `refs/heads/${input.head}`,
			targetRefName: `refs/heads/${input.base}`,
			title: input.title || input.head,
			description
		}, signal);
		return {
			number: created.pullRequestId,
			url: this.link(created.pullRequestId),
			reused: false
		};
	}
	/**
	* Add or remove a label (Azure DevOps calls them tags in the UI).
	* @param number - the pull request.
	* @param label - the label.
	* @param present - add when true, remove when false.
	* @param signal - cancellation.
	*/
	async setLabel(number, label, present, signal) {
		if (present) {
			await this.call("POST", `/pullrequests/${String(number)}/labels`, { name: label }, signal);
			return;
		}
		try {
			await this.call("DELETE", `/pullrequests/${String(number)}/labels/${encodeURIComponent(label)}`, void 0, signal);
		} catch (error) {
			if (!(error instanceof GitHubError && error.status === 404)) throw error;
		}
	}
	/**
	* Turn auto-complete on (squash, delete the branch) or off. It completes the
	* pull request once the branch policies (required reviewers, a build
	* validation running the checker) pass.
	* @param number - the pull request.
	* @param on - on or off.
	* @param signal - cancellation.
	*/
	async setAutoMerge(number, on, signal) {
		const me = on ? await this.self(signal) : void 0;
		await this.call("PATCH", `/pullrequests/${String(number)}`, on ? {
			autoCompleteSetBy: { id: me?.id },
			completionOptions: {
				mergeStrategy: "squash",
				deleteSourceBranch: true,
				transitionWorkItems: false
			}
		} : { autoCompleteSetBy: { id: NOBODY } }, signal);
	}
	/**
	* Active pull requests, newest first (one page of up to 100).
	* @param signal - cancellation.
	* @returns the pull requests.
	*/
	async openPulls(signal) {
		return ((await this.call("GET", "/pullrequests?searchCriteria.status=active&$top=100", void 0, signal)).value ?? []).map((row) => ({
			number: row.pullRequestId,
			title: row.title,
			url: this.link(row.pullRequestId),
			author: row.createdBy?.uniqueName ?? row.createdBy?.displayName ?? "",
			draft: row.isDraft === true,
			headRef: branchOf(row.sourceRefName),
			headSha: row.lastMergeSourceCommit?.commitId ?? "",
			baseRef: branchOf(row.targetRefName),
			updatedAt: row.creationDate ?? "",
			labels: (row.labels ?? []).filter((label) => label.active !== false).map((label) => label.name ?? "").filter((name) => name !== "")
		}));
	}
	/**
	* Whether a pull request is still active, completed (merged) or abandoned.
	* @param number - the pull request.
	* @param signal - cancellation.
	* @returns the state.
	*/
	async closePull(number, signal) {
		await this.call("PATCH", `/pullrequests/${String(number)}`, { status: "abandoned" }, signal);
	}
	/**
	* Whether a pull request is still active, completed (merged) or abandoned.
	* @param number - the pull request.
	* @param signal - cancellation.
	* @returns the state.
	*/
	async pullState(number, signal) {
		const row = await this.call("GET", `/pullrequests/${String(number)}`, void 0, signal);
		if (row.status === "completed") return "merged";
		if (row.status === "abandoned") return "closed";
		return "open";
	}
	/**
	* The combined state of a pull request's statuses (what build validations
	* and other services post).
	* @param pull - the pull request.
	* @param pull.number - its id.
	* @param signal - cancellation.
	* @returns success when all succeeded, failure when one failed, pending while any runs.
	*/
	async checks(pull, signal) {
		const rows = (await this.call("GET", `/pullrequests/${String(pull.number)}/statuses`, void 0, signal)).value ?? [];
		const latest = /* @__PURE__ */ new Map();
		for (const row of rows) latest.set(`${row.context?.genre ?? ""}/${row.context?.name ?? ""}`, row.state ?? "");
		const states = [...latest.values()].filter((state) => state !== "notApplicable");
		if (states.length === 0) return "none";
		if (states.some((state) => state === "failed" || state === "error")) return "failure";
		if (states.some((state) => state !== "succeeded")) return "pending";
		return "success";
	}
};
//#endregion
//#region src/host/codesync.ts
/**
* Sync from code: which code commit a project wiki reflects, which of its
* pages cite files that changed since, and the task a session gets to bring
* those pages up to date.
*
* The commit is recorded in the bundle's log.md: each sync adds a dated
* entry carrying `` `code_commit: <sha>` ``, and the newest one wins (log.md
* is newest first; rotated `archive/log-YYYY.md` files are read too). That
* keeps SCHEMA.md, the bundle conventions, out of every sync's diff. Wikis
* synced before that kept `code_commit` in SCHEMA.md's frontmatter, which is
* still read and is dropped the next time a sync records a commit; wikis
* with neither fall back to the commit their pages' `sources` cite most
* often (`…/blob/<sha>/…`, or Azure DevOps' `…&version=GC<sha>`).
*
* A project may have several code repositories. Each has its own sync entries
* (the entry names the repository), so each is compared from its own commit.
*/
/**
* The `code_commit` a SCHEMA.md records.
* @param schema - the SCHEMA.md text.
* @returns the commit, or undefined.
*/
function schemaCommit(schema) {
	const page = splitPage(schema);
	if (page === void 0) return void 0;
	for (const line of page.block) {
		const match = /^code_commit:\s*["']?([0-9a-f]{7,40})["']?\s*(#.*)?$/.exec(line);
		if (match !== null) return match[1];
	}
}
/**
* The commit pages cite most often in source links (`…/blob/<sha>/…`, or
* `…?path=…&version=GC<sha>` on Azure DevOps).
* @param frontmatters - the pages' frontmatter text.
* @returns the commit, or undefined when none cites one.
*/
function citedCommit(frontmatters) {
	const counts = /* @__PURE__ */ new Map();
	for (const text of frontmatters) for (const sha of linkedCommits(text)) counts.set(sha, (counts.get(sha) ?? 0) + 1);
	let best;
	let most = 0;
	for (const [sha, count] of counts) if (count > most) {
		best = sha;
		most = count;
	}
	return best;
}
/**
* The frontmatter of a page, as text.
* @param source - the page.
* @returns the frontmatter lines joined, or '' without frontmatter.
*/
function frontmatterOf(source) {
	return splitPage(source)?.block.join("\n") ?? "";
}
/**
* The commit a wiki's logs record for one of its code repositories: the
* newest sync entry naming it. For the project's first repository, an entry
* naming none, or one the project no longer lists (its URL changed), counts
* when nothing names it.
* @param logs - log.md, then the rotated archive logs, each newest first.
* @param repos - the project's repositories.
* @param repo - the one asked about.
* @returns the commit, and whether an entry names this repository; undefined when none is recorded.
*/
function logCommit(logs, repos, repo) {
	const key = repoKey(repo);
	const known = new Set(repos.map(repoKey));
	let fallback;
	for (const line of logs.flatMap((log) => log.split(/\r?\n/))) {
		const commit = /`code_commit:\s*([0-9a-f]{7,40})`/.exec(line)?.[1];
		if (commit === void 0) continue;
		const name = /\breflects (\S+) at `code_commit:/.exec(line)?.[1];
		if (name !== void 0 && repoKey(name) === key) return {
			commit,
			named: true
		};
		if (name === void 0 || !known.has(repoKey(name))) fallback ??= commit;
	}
	return fallback === void 0 || repoKey(repos[0] ?? "") !== key ? void 0 : {
		commit: fallback,
		named: false
	};
}
/**
* The frontmatter lines that can be about one of a project's repositories, so
* that the same path or a commit in another one is not mistaken for it.
* @param frontmatter - a page's frontmatter text.
* @param repos - the project's repositories.
* @param repo - the one asked about.
* @returns the text without the lines that link to the project's other repositories.
*/
function linesAbout(frontmatter, repos, repo) {
	const others = repos.filter((other) => repoKey(other) !== repoKey(repo));
	if (others.length === 0) return frontmatter;
	return frontmatter.split("\n").filter((line) => mentionsRepo(line, repo) || !others.some((other) => mentionsRepo(line, other))).join("\n");
}
/**
* Add the sync entry to a log.md, as `okf.js log` adds entries: under
* today's `## YYYY-MM-DD` heading, newest first.
* @param log - the log.md text, or undefined when there is none yet.
* @param entry - what the sync did: the commit, the one before, and the repository.
* @param entry.commit - the code commit the wiki now reflects.
* @param entry.from - the commit it reflected before, if any.
* @param entry.repo - the code repository, for people reading the log.
* @param date - today, `YYYY-MM-DD`.
* @returns the new text.
*/
function addLogCommit(log, entry, date) {
	return addLogLine(log, `* **Sync**: the wiki reflects ${entry.repo} at \`code_commit: ${entry.commit}\`${entry.from === void 0 ? " (first read-through)" : ` (was ${entry.from.slice(0, 10)})`}.`, date);
}
/**
* Add one entry to a log.md, as `okf.js log` adds entries: under today's
* `## YYYY-MM-DD` heading, newest first.
* @param log - the log.md text, or undefined when there is none yet.
* @param line - the entry, e.g. `* **Fix**: …`.
* @param date - today, `YYYY-MM-DD`.
* @returns the new text.
*/
function addLogLine(log, line, date) {
	const eol = log?.includes("\r\n") === true ? "\r\n" : "\n";
	const lines = (log ?? `# Bundle Update Log${eol}`).split(/\r?\n/);
	const heading = `## ${date}`;
	const at = lines.indexOf(heading);
	if (at >= 0) lines.splice(at + 1, 0, line);
	else {
		const h1 = lines.findIndex((item) => item.startsWith("# "));
		lines.splice(h1 < 0 ? 0 : h1 + 1, 0, "", heading, line);
	}
	const out = lines.join(eol);
	return out.endsWith(eol) ? out : out + eol;
}
/**
* Drop the `code_commit` / `code_synced` keys earlier syncs wrote into a SCHEMA.md.
* @param schema - the SCHEMA.md text.
* @returns the text without them (the same string when it had none).
*/
function dropSchemaCommit(schema) {
	const page = splitPage(schema);
	if (page === void 0 || !page.block.some((line) => /^code_(commit|synced):/.test(line))) return schema;
	return [
		"---",
		...page.block.filter((line) => !/^code_(commit|synced):/.test(line)),
		"---",
		""
	].join(page.eol) + page.body;
}
/**
* Same commit, when either may be abbreviated.
* @param a - one commit.
* @param b - the other.
* @returns whether they name the same commit.
*/
function sameCommit(a, b) {
	return a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
}
/**
* Read `git diff --name-status -z` output.
* @param raw - the output.
* @returns the changes.
*/
function parseNameStatus$1(raw) {
	const parts = raw.split("\0").filter((part) => part !== "");
	const out = [];
	for (let index = 0; index < parts.length;) {
		const status = parts[index] ?? "";
		if (/^[RC]/.test(status)) {
			out.push({
				status: status[0] ?? "R",
				from: parts[index + 1] ?? "",
				path: parts[index + 2] ?? ""
			});
			index += 3;
		} else {
			out.push({
				status: status[0] ?? "M",
				path: parts[index + 1] ?? ""
			});
			index += 2;
		}
	}
	return out;
}
/**
* The pages whose frontmatter cites a changed file (by its repository path).
* @param pages - bundle-relative path and frontmatter text of each page.
* @param changes - the changed files.
* @returns the affected pages, with what each cites.
*/
function affectedPages(pages, changes) {
	const paths = [...new Set(changes.flatMap((change) => change.from === void 0 ? [change.path] : [change.path, change.from]))];
	const named = (text, path) => {
		for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) if (/[\s/'"(:,[=]/.test(text[at - 1] ?? " ") && /[\s'"),#\]&?}:]/.test(text[at + path.length] ?? " ")) return true;
		return false;
	};
	const out = [];
	for (const page of pages) {
		const cites = paths.filter((path) => named(page.frontmatter, path) || named(page.frontmatter, path.split("/").map(encodeURIComponent).join("/")));
		if (cites.length > 0) out.push({
			path: page.path,
			cites
		});
	}
	return out;
}
/**
* The opening line of every task the plugin writes for a wiki session: which
* skill to work with and which rules apply, so the session does not have to guess.
* @param folder - the wiki folder (the OKF bundle).
* @returns the line.
*/
function skillPreamble(folder) {
	return `First read \`${folder}/SCHEMA.md\`, all of it: its registries and rules decide the page types, properties, folders and tags, and how pages are written, cited, reviewed and retired. Then use the \`okf-generate\` skill (load it) to write and change the pages of \`${folder}/\`. The hub's AGENTS.md says how to work in the repository.`;
}
const LIST_CAP = 150;
/**
* The task a session gets to update a project wiki for code changes.
* @param task - the changes and where things are.
* @returns the prompt.
*/
function syncPrompt(task) {
	const short = (sha) => sha.slice(0, 10);
	const list = (items, line) => [...items.slice(0, LIST_CAP).map(line), ...items.length > LIST_CAP ? [`- … and ${String(items.length - LIST_CAP)} more`] : []];
	const label = {
		A: "added",
		M: "modified",
		D: "deleted",
		R: "renamed",
		C: "copied",
		T: "type changed"
	};
	const several = task.repos.length > 1;
	const fresh = (repo) => repo.from === void 0;
	const moved = (repo) => repo.from !== void 0 && repo.from !== repo.to;
	const touched = task.repos.filter((repo) => fresh(repo) || moved(repo));
	/** What changed in one repository. */
	const changesIn = (repo, from) => [
		`The code is checked out read-only at \`${repo.code}/\`, at ${short(repo.to)}. See a change with \`git -C ${repo.code} diff ${short(from)} ${short(repo.to)} -- <path>\`, and the history with \`git -C ${repo.code} log ${short(from)}..${short(repo.to)}\`.`,
		"",
		`Commits (${String(repo.commits.length)}):`,
		...list(repo.commits, (commit) => `- ${commit}`),
		"",
		`Changed files (${String(repo.changes.length)}):`,
		...list(repo.changes, (change) => `- ${label[change.status] ?? change.status}: ${change.path}${change.from === void 0 ? "" : ` (from ${change.from})`}`),
		"",
		repo.affected.length === 0 ? "No page cites these files in its `sources`, so find the pages they affect by reading the wiki (start from index.md)." : `Pages that cite changed files (start here, but other pages may be affected too):`,
		...list(repo.affected, (page) => `- ${page.path}: ${page.cites.join(", ")}`),
		""
	];
	const only = task.repos[0];
	const lead = !several && only?.from !== void 0 ? [
		`Update the ${task.wikiName} project wiki (the OKF bundle \`${task.folder}/\`) for the code changes in ${only.url} from ${short(only.from)} to ${short(only.to)}.`,
		"",
		...changesIn(only, only.from)
	] : [
		`Update the ${task.wikiName} project wiki (the OKF bundle \`${task.folder}/\`) for its code. The project's code is in ${String(task.repos.length)} repositories, each checked out read-only:`,
		...task.repos.map((repo) => `- ${repo.url} at \`${repo.code}/\`: ${repo.from === void 0 ? `not read into this wiki yet, now at ${short(repo.to)}` : moved(repo) ? `changed from ${short(repo.from)} to ${short(repo.to)}` : `no changes since ${short(repo.to)}`}`),
		"",
		...touched.flatMap((repo) => repo.from === void 0 ? [
			`## ${repoLabel(repo.url)} (read through)`,
			"",
			`The wiki records no commit of this repository to compare with, so read \`${repo.code}/\` through (at ${short(repo.to)}): the directory tree, README, build files, configuration and entry points first, then the main modules in full. Write the pages it needs and the wiki does not have yet (its job, main modules, data, how to build, run and test it), and update the existing overview and architecture pages to say how it works with the project's other repositories.`,
			""
		] : [
			`## ${repoLabel(repo.url)}`,
			"",
			...changesIn(repo, repo.from)
		])
	];
	return [
		skillPreamble(task.folder),
		"",
		...lead,
		"Then:",
		`- Update every page whose content no longer matches the code. Write as an unreviewed draft (status: draft, generated: { by: "${task.agent}", at: "<now as an RFC 3339 date-time>" }); never mark your own changes reviewed.`,
		...several ? ["- Cite each file by its URL in its own repository, and re-point the `sources` you re-read at the new commit:", ...touched.map((repo) => `  - ${repoLabel(repo.url)}: resource: ${repo.resource}`)] : [`- Re-point the \`sources\` you re-read at the new commit (resource: ${only?.resource ?? ""}).`],
		"- Add a page for a new module or concept no page covers, at the root or in the folder SCHEMA.md lists for that area (propose a new folder in SCHEMA.md rather than making one up). For something removed, mark its page deprecated with a `## Deprecation` section (or `superseded_by` when another page replaces it); do not delete it.",
		"- Skip changes that do not change what the wiki says (tests, formatting, refactors with the same behaviour).",
		`- Never copy a source into the wiki (no capture pages, nothing new under \`${task.folder}/sources/\`): cite it by its URL at the new commit.`,
		`- Add a log entry, run \`node scripts/okf.js links --bundle ${task.folder}\`, \`index\` and \`lint\`, and fix what lint reports.`,
		several ? `- log.md already has a **Sync** entry for each of these repositories (${touched.map((repo) => `${repoLabel(repo.url)} at \`code_commit: ${repo.to}\``).join(", ")}); keep them, and add your own entry for the pages you changed.` : `- log.md already has a **Sync** entry recording \`code_commit: ${only?.to ?? ""}\`; keep it, and add your own entry for the pages you changed.`,
		"",
		"Never edit anything under `.code/`. When you are done, give me a short summary of what you changed and what you were unsure about; I will press Open pull request."
	].join("\n");
}
//#endregion
//#region src/okf/sync.ts
/**
* Which code commit a project wiki reflects, read from and written to the
* bundle on disk. Shared by the plugin's Sync from code (host/team.ts) and
* `okf.js sync-status` / `sync-record`, so every agent compares from the same
* commit and records it the same way. The text rules are in host/codesync.ts.
*
* @module
*/
/** Pages read per wiki, at most. */
const PAGE_CAP$1 = 5e3;
/**
* A file's text.
* @param path - the file.
* @returns the text, or undefined when it cannot be read.
*/
function read(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return;
	}
}
/**
* Every page of a bundle folder (captures and archive left out) with its frontmatter text.
* @param dir - the bundle root.
* @returns bundle-relative path and frontmatter of each.
*/
function bundleFrontmatters(dir) {
	const out = [];
	const walk = (folder, rel) => {
		let entries;
		try {
			entries = readdirSync(folder, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= PAGE_CAP$1 || entry.name.startsWith(".")) continue;
			const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
			if (entry.isDirectory()) {
				if (rel === "" && (entry.name === "sources" || entry.name === "archive")) continue;
				walk(join(folder, entry.name), path);
			} else if (entry.name.endsWith(".md")) out.push({
				path,
				frontmatter: frontmatterOf(read(join(folder, entry.name)) ?? "")
			});
		}
	};
	walk(dir, "");
	return out;
}
/**
* The commit a bundle folder reflects of each code repository: the newest
* log.md sync entry (then rotated archive logs, newest year first), else
* SCHEMA.md's `code_commit` from earlier syncs (when a project had one
* repository, now its first), else the commit its pages cite most.
* @param dir - the bundle root.
* @param repos - the project's repositories.
* @returns one item per repository, undefined where nothing is recorded.
*/
function recordedCommits(dir, repos) {
	let rotated = [];
	try {
		rotated = readdirSync(join(dir, "archive")).filter((name) => /^log-\d{4}\.md$/.test(name)).sort().reverse();
	} catch {}
	const logs = [join(dir, "log.md"), ...rotated.map((name) => join(dir, "archive", name))].map((path) => read(path) ?? "");
	const out = repos.map((repo) => logCommit(logs, repos, repo));
	if (out.every((item) => item !== void 0)) return out;
	const fromSchema = schemaCommit(read(join(dir, "SCHEMA.md")) ?? "");
	if (out.length > 0 && out[0] === void 0 && fromSchema !== void 0) out[0] = {
		commit: fromSchema,
		named: false
	};
	if (out.every((item) => item !== void 0)) return out;
	const pages = bundleFrontmatters(dir);
	return out.map((item, index) => {
		if (item !== void 0) return item;
		const repo = repos[index] ?? "";
		const commit = citedCommit(pages.map((page) => repos.length === 1 ? page.frontmatter : page.frontmatter.split("\n").filter((line) => mentionsRepo(line, repo)).join("\n")));
		return commit === void 0 ? void 0 : {
			commit,
			named: false
		};
	});
}
/**
* Record in a bundle's log.md which commit of each repository the wiki now
* reflects, and drop the `code_commit` an earlier sync left in SCHEMA.md (once).
* @param bundle - the bundle root.
* @param entries - the repositories, the project's first one first.
*/
function recordSync(bundle, entries) {
	const log = join(bundle, "log.md");
	let text = read(log);
	for (const entry of [...entries].reverse()) text = addLogCommit(text, entry, today());
	if (text !== void 0) writeFileSync(log, text);
	let fixed = 0;
	for (const page of bundleFrontmatters(bundle)) {
		const file = join(bundle, ...page.path.split("/"));
		const before = read(file);
		if (before === void 0) continue;
		const out = fixSourceLinks(before);
		if (out.count === 0) continue;
		writeFileSync(file, out.text);
		fixed += out.count;
	}
	if (fixed > 0) writeFileSync(log, addLogLine(read(log), `* **Fix**: rewrote ${String(fixed)} Azure DevOps source link${fixed === 1 ? "" : "s"} from \`/blob/<sha>/<path>\` to \`?path=/<path>&version=GC<sha>\`, the form Azure DevOps serves.`, today()));
	const schema = join(bundle, "SCHEMA.md");
	const before = read(schema);
	if (before === void 0) return;
	const after = dropSchemaCommit(before);
	if (after !== before) writeFileSync(schema, after);
}
/**
* Name a project wiki in its SCHEMA.md (`wiki_name`), without the retired keys a copied one may carry.
* @param bundle - the bundle root.
* @param name - the project's name.
*/
function setWikiName(bundle, name) {
	const path = join(bundle, "SCHEMA.md");
	const schema = splitPage(readFileSync(path, "utf8"));
	if (schema !== void 0) writeFileSync(path, joinPage({
		...schema,
		block: setKeys(dropKeys(schema.block, RETIRED_KEYS), { wiki_name: [`wiki_name: ${JSON.stringify(name)}`] })
	}));
}
//#endregion
//#region src/host/team.ts
/**
* The Team Wiki: one hub repository holding every project's OKF bundle, with
* the projects listed in its AGENTS.md registry (see registry.ts), the shared
* toolchain `scripts/okf.js` and the skills under `skills/`
* (okf-generate and the hub's own wiki-*), and `published/Projects/<project>/`
* (pages kb-publish renders for people, synced to the Azure DevOps wiki after
* merge). Without a registry, every folder holding a SCHEMA.md under the wiki
* root (default: the repository root) is a project.
*
*     <libraryDir>/team/
*       team.json          the connected repository + maintenance workspaces
*       main/              a clone of the base branch, read for the page (never edited)
*       work/<folder>/     one clone per project wiki, reused for each round on a new wiki/… branch
*
* The page lists the project wikis with their review counts (read from
* `main/`), the open pull requests that touch each one (GitHub REST for the
* list and checks; git itself for the files and the auto-merge verdict, the
* same {@link judge} CI runs), and starts two kinds of work:
*
* - **Maintain** clones the repository into `work/<folder>` (or, after the
*   last round's pull request finished, resets that clone to the latest base)
*   on a new branch and
*   registers the project wiki there as a library entry with `workspace` set,
*   so the session the browser opens in that DSH Workspace may edit it.
* - **New project wiki** does the same, then lays the bundle out (SCHEMA.md,
*   index.md, log.md) and, when the okf-generate skill is available, opens the
*   session with it prefilled to fill in the schema.
*
* **Open pull request** runs the OKF toolchain (`links`, `index`, `lint` with
* `log`; see okf/toolchain.ts) over the project's
* bundle in the workspace, resets any reviewed page that was edited
* without resetting its stamp, commits only the project wiki's folder, pushes
* the branch and opens or updates the pull request, labelled for auto-merge
* when the change only touches unreviewed pages.
*
* Tokens come from the same variables as the library (`DSH_OKF_GITHUB_TOKEN`,
* `DSH_OKF_AZURE_TOKEN`, `DSH_OKF_GIT_TOKEN`) and travel as a git
* `http.extraHeader` through `GIT_CONFIG_*`, never argv, URL or config.
*/
/** How many code repositories a project may have. */
const REPO_CAP = 20;
/** Folders inside a bundle that are never project wikis of their own. */
const BUNDLE_PARTS = /* @__PURE__ */ new Set([
	"concepts",
	"entities",
	"comparisons",
	"queries",
	"archive",
	"sources"
]);
/** Top-level folders the OKF toolchain never treats as bundles. */
const NON_BUNDLE_DIRS = /* @__PURE__ */ new Set([
	".git",
	".github",
	".claude",
	".agents",
	".cursor",
	"node_modules",
	"scripts",
	"skills",
	"dist",
	"__pycache__"
]);
/** How long a pull request list is served from memory. */
const PULLS_TTL_MS = 6e4;
/** Pages read per wiki, at most. */
const PAGE_CAP = 5e3;
/**
* Whether a path is a file.
* @param path - the path.
* @returns true for an existing file.
*/
async function isFile(path) {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}
/**
* Whether a path exists.
* @param path - the path.
* @returns true when something is there.
*/
async function exists(path) {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}
/**
* `payments-ops` → `Payments Ops`.
* @param value - a folder or repository name.
* @returns a display name.
*/
function humanize(value) {
	return value.split(/[-_\s]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
/**
* A short display name for a remote.
* @param url - the remote.
* @returns e.g. `github.com/acme/team-wiki`.
*/
function remoteName(url) {
	const text = url.trim().replace(/\.git$/, "");
	const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(text);
	if (scp !== null && !text.includes("://")) return `${scp[1] ?? ""}/${scp[2] ?? ""}`;
	try {
		const parsed = new URL(text);
		return parsed.protocol === "file:" ? parsed.pathname : `${parsed.hostname}${parsed.pathname}`;
	} catch {
		return text;
	}
}
/** A compact local timestamp for ids and branches: `20261119-0932`. */
function stamp() {
	const now = /* @__PURE__ */ new Date();
	const pad = (value) => String(value).padStart(2, "0");
	return `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}
/**
* Parse `git diff --name-status -z` output.
* @param output - the raw output.
* @returns paths with their change.
*/
function parseNameStatus(output) {
	const parts = output.split("\0");
	const out = [];
	for (let index = 0; index + 1 < parts.length; index += 2) {
		const code = parts[index] ?? "";
		const path = parts[index + 1] ?? "";
		if (path === "") continue;
		out.push({
			path,
			status: code.startsWith("A") ? "added" : code.startsWith("D") ? "deleted" : "modified"
		});
	}
	return out;
}
/**
* Parse `git status --porcelain=v1 -z` output.
* @param output - the raw output.
* @returns paths with their two status letters.
*/
function parseStatus(output) {
	const out = [];
	const parts = output.split("\0");
	for (let index = 0; index < parts.length; index += 1) {
		const entry = parts[index] ?? "";
		if (entry.length < 4) continue;
		const code = entry.slice(0, 2);
		out.push({
			path: entry.slice(3),
			code
		});
		if (code.includes("R") || code.includes("C")) index += 1;
	}
	return out;
}
/**
* Whether a bundle-relative page path is a wiki page the counts include.
* @param rel - the path.
* @returns false for index.md, log.md, files under sources/ and archived pages.
*/
function countsAsPage(rel) {
	if (!rel.endsWith(".md")) return false;
	if (rel === "index.md" || rel.endsWith("/index.md") || rel === "log.md") return false;
	return !rel.startsWith("sources/") && !rel.startsWith("archive/");
}
/**
* Read every page of a project wiki with its review state.
* @param dir - the wiki folder on disk.
* @returns the pages, sorted by path.
*/
async function readWikiPages(dir) {
	const pages = [];
	const now = Date.now();
	const walk = async (folder, rel) => {
		let entries;
		try {
			entries = await readdir(folder, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (pages.length >= PAGE_CAP) return;
			if (entry.name.startsWith(".")) continue;
			const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
			const full = join(folder, entry.name);
			if (entry.isDirectory()) {
				if (rel === "" && (entry.name === "sources" || entry.name === "archive")) continue;
				if (rel === "" && !BUNDLE_PARTS.has(entry.name) && await isFile(join(full, "SCHEMA.md"))) continue;
				await walk(full, path);
				continue;
			}
			if (!countsAsPage(path)) continue;
			let source;
			try {
				source = await readFile(full, "utf8");
			} catch {
				continue;
			}
			const meta = parsePage(source).meta;
			const review = reviewState(source);
			const staleAfter = text$1(meta, "stale_after");
			const overdue = review.stage === "needs_review" || freshness(staleAfter, now) !== "fresh";
			const type = text$1(meta, "type");
			pages.push({
				path,
				title: text$1(meta, "title") ?? path,
				...type === void 0 ? {} : { type },
				...review.stage === void 0 ? {} : { stage: review.stage },
				review: review.state,
				...review.reviewer === void 0 ? {} : { reviewer: review.reviewer },
				...review.reviewedAt === void 0 ? {} : { reviewedAt: review.reviewedAt },
				...review.generatedBy === void 0 ? {} : { generatedBy: review.generatedBy },
				...review.generatedAt === void 0 ? {} : { generatedAt: review.generatedAt },
				tier: review.tier,
				...review.verifiedBeforeChange === true ? { verifiedBeforeChange: true } : {},
				...staleAfter === void 0 ? {} : { staleAfter },
				overdue
			});
		}
	};
	await walk(dir, "");
	return pages.sort((a, b) => a.path.localeCompare(b.path));
}
/**
* Count a wiki's pages by review state.
* @param pages - its pages.
* @returns the counts.
*/
function statsOf(pages) {
	return {
		pages: pages.length,
		reviewed: pages.filter((page) => page.review === "reviewed").length,
		unreviewed: pages.filter((page) => page.review === "unreviewed").length,
		overdue: pages.filter((page) => page.overdue).length
	};
}
/**
* Find the project wikis in a checkout: the wiki folder itself when it holds a
* SCHEMA.md, and each folder directly under it that does. With an empty root,
* every top-level folder holding a SCHEMA.md (the OKF toolchain's own detection rule).
* @param repo - the checkout.
* @param root - the wiki folder, repository-relative.
* @returns repository-relative folders, sorted.
*/
async function discoverWikis(repo, root) {
	const base = root === "" ? repo : join(repo, root);
	const found = [];
	if (root !== "" && await isFile(join(base, "SCHEMA.md"))) found.push(root);
	let entries;
	try {
		entries = await readdir(base, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		if (BUNDLE_PARTS.has(entry.name) || root === "" && NON_BUNDLE_DIRS.has(entry.name)) continue;
		if (await isFile(join(base, entry.name, "SCHEMA.md"))) found.push(root === "" ? entry.name : `${root}/${entry.name}`);
	}
	return found.sort();
}
/**
* The display name of a project wiki: SCHEMA.md's `wiki_name` extension key,
* else its folder name, else (for a wiki at the repository's wiki root) the
* repository name.
* @param repo - the checkout.
* @param folder - the wiki folder.
* @param repoName - the repository name.
* @returns the name.
*/
async function wikiName(repo, folder, repoName) {
	try {
		const named = text$1(parsePage(await readFile(join(repo, folder, "SCHEMA.md"), "utf8")).meta, "wiki_name");
		if (named !== void 0 && named.trim() !== "") return named.trim();
	} catch {}
	const last = folder.split("/").at(-1) ?? folder;
	return humanize(last === "okf" || last === "" ? repoName : last);
}
/**
* Open the Team Wiki service.
* @param options - folders, toolchain and GitHub settings.
* @returns the service.
*/
function openTeam(options) {
	const file = join(options.dir, "team.json");
	const mainDir = join(options.dir, "main");
	const workDir = join(options.dir, "work");
	const env = options.env ?? process.env;
	let queue = Promise.resolve();
	let pullsCache;
	const statsCache = /* @__PURE__ */ new Map();
	/** Run one change after every change before it. */
	const serial = (work) => {
		const next = queue.then(work, work);
		queue = next.catch(() => void 0);
		return next;
	};
	/** The connected hub's token, as of the last load: git in the hub's clones uses it. */
	let hubToken;
	const load = async () => {
		try {
			const parsed = JSON.parse(await readFile(file, "utf8"));
			hubToken = parsed.team === void 0 ? void 0 : tokenFor(parsed.team.provider);
			if (parsed.v === 1) return {
				...parsed,
				v: 1,
				maintains: Array.isArray(parsed.maintains) ? parsed.maintains : []
			};
		} catch (error) {
			if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
		}
		return {
			v: 1,
			maintains: []
		};
	};
	const save = async (data) => {
		await mkdir(options.dir, { recursive: true });
		const temp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
		await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`);
		for (let attempt = 0;; attempt += 1) try {
			await rename(temp, file);
			return;
		} catch (error) {
			if (attempt >= 4 || ![
				"EPERM",
				"EBUSY",
				"EACCES"
			].includes(String(error.code))) throw error;
			await new Promise((done) => {
				setTimeout(done, 40);
			});
		}
	};
	const tokenFor = (provider) => TOKEN_ENV[provider].map((name) => env[name]?.trim()).find((value) => value !== void 0 && value !== "");
	/**
	* The pull request API of the hub's host.
	* @param team - the connected hub.
	* @returns GitHub or Azure DevOps, or undefined for another git host.
	*/
	const pullHost = (team) => {
		const token = tokenFor(team.provider);
		const hub = team.provider === "github" ? parseGitHubRemote(team.url, options.githubHost) : void 0;
		if (hub !== void 0) {
			const github = new GitHub(options.githubApi, token, hub);
			return {
				name: "GitHub",
				tokenEnv: TOKEN_ENV.github[0] ?? "DSH_OKF_GITHUB_TOKEN",
				login: (signal) => github.login(signal),
				openOrUpdate: (input) => github.openOrUpdate(input),
				setLabel: (number, label, present) => github.setLabel(number, label, present),
				openPulls: () => github.openPulls(),
				pullState: (number) => github.pullState(number),
				closePull: (number) => github.closePull(number),
				checks: (pull) => github.checks(pull.headSha),
				headRef: (pull) => `refs/pull/${String(pull.number)}/head`
			};
		}
		if (team.provider !== "azure-devops") return void 0;
		let remote;
		try {
			remote = parseRemote(team.url);
		} catch {
			return;
		}
		if (remote.owner === void 0 || remote.project === void 0) return void 0;
		const api = (options.azureApi ?? "https://dev.azure.com").replace(/\/$/, "");
		const target = {
			org: remote.owner,
			project: remote.project,
			repo: remote.repo
		};
		const azure = new AzureDevOps(api, token, target, `${api}/${[
			target.org,
			target.project,
			"_git",
			target.repo
		].map((part) => part === "_git" ? part : encodeURIComponent(part)).join("/")}`);
		return {
			name: "Azure DevOps",
			tokenEnv: TOKEN_ENV["azure-devops"][0] ?? "DSH_OKF_AZURE_TOKEN",
			login: (signal) => azure.login(signal),
			openOrUpdate: (input) => azure.openOrUpdate(input),
			setLabel: (number, label, present) => azure.setLabel(number, label, present),
			openPulls: () => azure.openPulls(),
			pullState: (number) => azure.pullState(number),
			closePull: (number) => azure.closePull(number),
			checks: (pull) => azure.checks(pull),
			headRef: (pull) => `refs/heads/${pull.headRef}`,
			setAutoMerge: (number, on) => azure.setAutoMerge(number, on)
		};
	};
	/**
	* Whether a folder is one of the hub's own clones (main/ or a maintenance
	* workspace), not a project's code checkout in `.code/`.
	*/
	const hubClone = (cwd) => {
		const at = canonical(cwd);
		return at === canonical(mainDir) || dirname(at) === canonical(workDir);
	};
	/**
	* Run git. The hub's clones are partial (`--filter=blob:none`): checkout,
	* switch, stash and merge fetch missing file contents on demand, so git in
	* them always carries the hub's token, even where a call names none.
	*/
	const git = (cwd, args, token) => {
		const use = token ?? (hubToken !== void 0 && hubClone(cwd) ? hubToken : void 0);
		return run(options.git, args, {
			cwd,
			timeoutMs: options.timeoutMs,
			...use === void 0 ? {} : { token: use }
		});
	};
	const needTeam = (data) => {
		if (data.team === void 0) throw new LibraryError("no-team", "Connect the team wiki repository first.", 409);
		return data.team;
	};
	const baseOf = (data) => data.team?.ref ?? data.base ?? "main";
	const repoName = (team) => remoteName(team.url).split("/").at(-1) ?? "wiki";
	/**
	* The projects in a checkout: the hub's AGENTS.md registry when it has one,
	* else every folder holding a SCHEMA.md under the wiki root.
	*/
	const projectsIn = async (repo, team) => {
		const registry = parseRegistry(await readFile(join(repo, "AGENTS.md"), "utf8").catch(() => ""));
		if (registry !== void 0 && registry.entries.length > 0) return registry.entries.map((entry) => ({
			folder: entry.bundle,
			name: entry.project,
			registered: true,
			...entry.repos === void 0 ? {} : { repos: entry.repos },
			...entry.summary === void 0 ? {} : { summary: entry.summary },
			...entry.owner === void 0 ? {} : { owner: entry.owner }
		}));
		const folders = await discoverWikis(repo, team.root);
		return Promise.all(folders.map(async (folder) => ({
			folder,
			name: await wikiName(repo, folder, repoName(team)),
			registered: false
		})));
	};
	/** When a project's published pages last changed on the base branch. */
	const publishedOf = async (name) => {
		const path = publishedDir(name);
		if (!await exists(join(mainDir, ...path.split("/"))) && !await isFile(join(mainDir, ...`${path}.md`.split("/")))) return void 0;
		const updated = await git(mainDir, [
			"log",
			"-1",
			"--format=%cs",
			"--",
			path,
			`${path}.md`
		]).catch(() => "");
		return {
			path,
			...updated === "" ? {} : { updated }
		};
	};
	/** Every project wiki on the base branch, with counts (cached per commit). */
	/** A wiki with what Refresh last saw of its code repositories. */
	const withCode = (data, wiki) => {
		if (wiki.code === void 0) return wiki;
		const read = wiki.code.some((item) => item.recorded !== void 0);
		return {
			...wiki,
			code: wiki.code.map((item) => {
				const seen = data.code?.[repoKey(item.repo)];
				if (seen === void 0) return item;
				const behind = seen.head !== void 0 && (item.recorded === void 0 ? read : !sameCommit(item.recorded, seen.head));
				return {
					...item,
					...seen.head === void 0 ? {} : { head: seen.head },
					checkedAt: seen.checkedAt,
					...seen.error === void 0 ? {} : { error: seen.error },
					...behind ? { behind: true } : {}
				};
			})
		};
	};
	/** The repositories AGENTS.md text registers for a project. */
	const reposFor = (source, folder) => parseRegistry(source)?.entries.find((entry) => entry.bundle === folder)?.repos ?? [];
	/**
	* A project's code repositories as its open round has them: the base
	* branch's, plus what the round added to its own AGENTS.md, less what it
	* removed there. (A round started before someone else's change merged has an
	* older AGENTS.md; that is not a removal.)
	*/
	const roundRepos = async (data, record) => {
		const here = reposFor(await readFile(join(record.workspace, "AGENTS.md"), "utf8").catch(() => ""), record.wiki);
		const main = reposFor(await readFile(join(mainDir, "AGENTS.md"), "utf8").catch(() => ""), record.wiki);
		if (data.team === void 0 || record.isNew === true || here.join("\n") === main.join("\n")) return uniqueRepos([...here]);
		const start = record.baseCommit === void 0 ? void 0 : await git(record.workspace, ["show", `${record.baseCommit}:AGENTS.md`]).catch(() => void 0);
		const base = start === void 0 ? main : reposFor(start, record.wiki);
		const has = (list, repo) => list.some((item) => repoKey(item) === repoKey(repo));
		return uniqueRepos([...main.filter((repo) => has(here, repo) || !has(base, repo)), ...here.filter((repo) => !has(base, repo))]);
	};
	/** The repositories a person typed: trimmed, each once; one field may hold several URLs. */
	const cleanRepos = (repos) => {
		const out = uniqueRepos(repos.flatMap((repo) => splitRepos(repo.trim().slice(0, 2e3))));
		if (out.length > REPO_CAP) throw new LibraryError("too-many", `A project wiki takes at most ${String(REPO_CAP)} code repositories.`);
		return out;
	};
	/** AGENTS.md with a registry: the first one lists the bundles the repository already has, or they would drop out of the list. */
	const seedRegistry = (source, projects) => parseRegistry(source) === void 0 ? projects.reduce((text, project) => addRegistryRow(text, {
		project: project.name,
		bundle: project.folder
	}), source) : source;
	/** Where a code repository is, and with which token it is read. */
	const codeRemote = (url, name) => {
		if (!/^(https?:\/\/|[\w.-]+@[\w.-]+:|ssh:\/\/)\S+$/.test(url)) throw new LibraryError("no-repo", `"${url}", listed as a code repository of ${name}, is not a git URL (https or ssh).`, 409);
		let remote;
		try {
			remote = parseRemote(url);
		} catch (error) {
			throw new LibraryError("bad-url", error.message);
		}
		return {
			url,
			provider: parseGitHubRemote(url, options.githubHost) !== void 0 ? "github" : remote.provider
		};
	};
	/** The code repositories of a project, which needs at least one. */
	const codeRemotes = (repos, name) => {
		if (repos.length === 0) throw new LibraryError("no-repo", `${name} has no code repository URL in the AGENTS.md registry. Add one on the project's page first.`, 409);
		return repos.map((repo) => codeRemote(repo, name));
	};
	/** A repository's latest commit (`git ls-remote`, no clone). */
	const headOf = async (remote) => /^([0-9a-f]{40})\s/.exec(await git(options.dir, [
		"ls-remote",
		"--",
		remote.url,
		"HEAD"
	], tokenFor(remote.provider)))?.[1];
	/** Ask each registered code repository for its latest commit (`git ls-remote`, no clone). */
	const checkCode = async (data) => {
		const repos = new Map((await listWikis(data)).flatMap(({ wiki }) => (wiki.missing === true ? [] : wiki.repos ?? []).map((repo) => [repoKey(repo), {
			repo,
			name: wiki.name
		}])));
		const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
		const code = {};
		await Promise.all([...repos].map(async ([key, { repo, name }]) => {
			try {
				const head = await headOf(codeRemote(repo, name));
				code[key] = head === void 0 ? {
					checkedAt,
					error: "no HEAD"
				} : {
					head,
					checkedAt
				};
			} catch (error) {
				code[key] = {
					checkedAt,
					error: error.message.split("\n")[0]?.slice(0, 200) ?? "failed"
				};
			}
		}));
		data.code = code;
	};
	const listWikis = async (data) => {
		if (data.team === void 0 || !await exists(mainDir)) return [];
		const team = data.team;
		const commit = data.commit ?? "";
		const projects = await projectsIn(mainDir, team);
		const out = [];
		for (const project of projects) {
			const folder = project.folder;
			const open = data.maintains.find((record) => record.wiki === folder && record.closed === void 0);
			const cached = statsCache.get(folder);
			if (cached !== void 0 && cached.commit === commit && commit !== "") {
				out.push({
					wiki: {
						...cached.wiki,
						...open === void 0 ? {} : { maintainId: open.id }
					},
					pages: cached.pages
				});
				continue;
			}
			const missing = !await exists(join(mainDir, ...folder.split("/")));
			const pages = missing ? [] : await readWikiPages(join(mainDir, ...folder.split("/")));
			const published = await publishedOf(project.name);
			const repos = project.repos ?? [];
			const recorded = missing || repos.length === 0 ? void 0 : recordedCommits(join(mainDir, ...folder.split("/")), repos);
			const code = recorded === void 0 ? void 0 : repos.map((repo, index) => ({
				repo,
				...recorded[index] === void 0 ? {} : { recorded: recorded[index].commit }
			}));
			const base = {
				...project,
				stats: statsOf(pages),
				...missing ? { missing: true } : {},
				...published === void 0 ? {} : { published },
				...code === void 0 ? {} : { code }
			};
			statsCache.set(folder, {
				commit,
				wiki: base,
				pages
			});
			out.push({
				wiki: {
					...base,
					...open === void 0 ? {} : { maintainId: open.id }
				},
				pages
			});
		}
		return out;
	};
	const status = async () => {
		let data = await load();
		if (data.team === void 0 && options.preset !== void 0) try {
			return await connect(options.preset);
		} catch (error) {
			console.warn("[okf] team wiki preset could not be connected:", error);
			data = await load();
		}
		const wikis = await Promise.all((await listWikis(data)).map(async ({ wiki }) => {
			const known = withCode(data, wiki);
			const open = data.maintains.find((record) => record.id === wiki.maintainId);
			if (open === void 0 || !await isFile(join(open.workspace, "AGENTS.md"))) return known;
			const repos = await roundRepos(data, open);
			return repos.join("\n") === (wiki.repos ?? []).join("\n") ? known : {
				...known,
				roundRepos: repos
			};
		}));
		const maintains = data.maintains.filter((record) => record.closed === void 0);
		return {
			...data.team === void 0 ? {} : {
				team: data.team,
				baseBranch: baseOf(data)
			},
			...data.commit === void 0 ? {} : { commit: data.commit },
			...data.empty === true ? { empty: true } : {},
			...data.refreshedAt === void 0 ? {} : { refreshedAt: data.refreshedAt },
			wikis,
			maintains,
			finished: data.maintains.filter((record) => record.closed !== void 0),
			hasToken: data.team === void 0 ? false : tokenFor(data.team.provider) !== void 0,
			...options.allowDiscard === true ? { allowDiscard: true } : {},
			...options.agentDraft === true ? { agentDraft: true } : {}
		};
	};
	/** Bring `main/` to the remote's base branch. */
	const syncMain = async (data) => {
		const team = needTeam(data);
		const token = tokenFor(team.provider);
		const base = baseOf(data);
		try {
			await git(mainDir, [
				"fetch",
				"--quiet",
				"--prune",
				"origin",
				`+refs/heads/${base}:refs/remotes/origin/${base}`
			], token);
		} catch (error) {
			if (await git(mainDir, [
				"ls-remote",
				"--heads",
				"origin"
			], token).catch(() => void 0) !== "") throw error;
			Object.assign(data, {
				empty: true,
				commit: void 0,
				refreshedAt: (/* @__PURE__ */ new Date()).toISOString()
			});
			return;
		}
		await git(mainDir, [
			"checkout",
			"--quiet",
			"--force",
			"--detach",
			`origin/${base}`
		]);
		data.commit = await git(mainDir, ["rev-parse", "HEAD"]);
		data.refreshedAt = (/* @__PURE__ */ new Date()).toISOString();
		delete data.empty;
	};
	/**
	* After a round's pull request merged, move its workspace's `origin/<base>`
	* to the merged base branch, so a diff of the branch against it (the
	* session's Local changes view) no longer lists what already merged.
	*/
	const fetchBaseInto = async (data, record) => {
		const team = needTeam(data);
		const base = baseOf(data);
		await git(record.workspace, [
			"fetch",
			"--quiet",
			"origin",
			`+refs/heads/${base}:refs/remotes/origin/${base}`
		], tokenFor(team.provider)).catch((error) => {
			console.warn(`[okf] could not fetch origin/${base} into ${record.workspace}:`, error);
		});
	};
	const connect = (request) => serial(async () => {
		const remote = (() => {
			try {
				return parseRemote(request.url);
			} catch (error) {
				throw new LibraryError("bad-url", error.message);
			}
		})();
		const ref = request.ref?.trim() || void 0;
		if (ref !== void 0 && (ref.startsWith("-") || /\s|\.\./.test(ref))) throw new LibraryError("bad-ref", "That is not a branch name.");
		const root = cleanRepoPath(request.root ?? "") ?? "";
		const provider = parseGitHubRemote(request.url, options.githubHost) !== void 0 ? "github" : remote.provider;
		const token = tokenFor(provider);
		hubToken = token;
		await mkdir(options.dir, { recursive: true });
		const temp = join(options.dir, `main.${randomBytes(3).toString("hex")}.tmp`);
		const clone = (branch) => git(options.dir, [
			"clone",
			"--quiet",
			"--filter=blob:none",
			...branch === void 0 ? [] : ["--branch", branch],
			"--",
			request.url.trim(),
			temp
		], token);
		try {
			await clone(ref);
		} catch (error) {
			await rm(temp, {
				recursive: true,
				force: true
			});
			if (ref === void 0) throw error;
			if (!await clone(void 0).then(async () => git(temp, [
				"rev-parse",
				"--verify",
				"--quiet",
				"HEAD"
			]).then(() => false, () => true), () => false)) {
				await rm(temp, {
					recursive: true,
					force: true
				});
				throw error;
			}
		}
		await rm(mainDir, {
			recursive: true,
			force: true
		});
		await rename(temp, mainDir);
		const data = await load();
		const empty = await git(mainDir, [
			"rev-parse",
			"--verify",
			"--quiet",
			"HEAD"
		]).then(() => false, () => true);
		const base = ref ?? (empty ? "main" : await git(mainDir, [
			"symbolic-ref",
			"--short",
			"refs/remotes/origin/HEAD"
		]).then((value) => value.replace(/^origin\//, ""), () => void 0) ?? await git(mainDir, [
			"rev-parse",
			"--abbrev-ref",
			"HEAD"
		]));
		if (data.team !== void 0 && data.team.url !== request.url.trim()) {
			for (const record of data.maintains) if (record.closed === void 0) Object.assign(record, { closed: "closed" });
		}
		data.team = {
			url: request.url.trim(),
			provider,
			...ref === void 0 ? {} : { ref },
			root,
			name: remoteName(request.url),
			connectedAt: (/* @__PURE__ */ new Date()).toISOString()
		};
		data.base = base;
		if (empty) {
			data.empty = true;
			delete data.commit;
		} else {
			delete data.empty;
			await git(mainDir, [
				"checkout",
				"--quiet",
				"--detach"
			]);
			data.commit = await git(mainDir, ["rev-parse", "HEAD"]);
		}
		data.refreshedAt = (/* @__PURE__ */ new Date()).toISOString();
		statsCache.clear();
		pullsCache = void 0;
		await save(data);
		return status();
	});
	/**
	* Reconcile an open round against the host PR state and the current `main/`
	* checkout: closes rounds whose PR merged/closed, whose `isNew` wiki now
	* exists on the base branch, or whose branch commits are ancestors of base.
	*/
	const reconcileRecord = async (data, record, opts) => {
		if (record.closed !== void 0) return {
			changed: false,
			merged: false
		};
		if (!await exists(join(record.workspace, ".git"))) {
			Object.assign(record, { closed: "closed" });
			return {
				changed: true,
				merged: false
			};
		}
		const team = needTeam(data);
		const host = pullHost(team);
		if (opts?.checkPr !== false && record.pr !== void 0 && host !== void 0) {
			if (!(opts?.openPulls?.some((pull) => pull.number === record.pr?.number) ?? false)) {
				const state = await host.pullState(record.pr.number).catch(() => "open");
				if (state !== "open") {
					Object.assign(record, { closed: state });
					if (state === "merged") await fetchBaseInto(data, record);
					return {
						changed: true,
						merged: state === "merged"
					};
				}
			}
		}
		if (record.isNew === true && await exists(join(mainDir, ...record.wiki.split("/"), "SCHEMA.md"))) {
			Object.assign(record, { closed: "merged" });
			await fetchBaseInto(data, record);
			return {
				changed: true,
				merged: true
			};
		}
		if (record.baseCommit !== void 0) {
			const head = await git(record.workspace, ["rev-parse", "HEAD"]).catch(() => void 0);
			if (head !== void 0 && head !== record.baseCommit) {
				const base = baseOf(data);
				if (data.commit !== void 0) {
					if (await git(record.workspace, [
						"rev-parse",
						"--verify",
						"--quiet",
						`origin/${base}`
					]).catch(() => "") !== data.commit) await fetchBaseInto(data, record);
				}
				if (await git(record.workspace, [
					"merge-base",
					"--is-ancestor",
					head,
					`origin/${base}`
				]).then(() => true, () => false)) {
					Object.assign(record, { closed: "merged" });
					return {
						changed: true,
						merged: true
					};
				}
			}
		}
		return {
			changed: false,
			merged: false
		};
	};
	const refresh = () => serial(async () => {
		const data = await load();
		await syncMain(data);
		for (const record of data.maintains) await reconcileRecord(data, record, { checkPr: true });
		await checkCode(data);
		for (const folder of new Set(data.maintains.filter((record) => record.closed !== void 0).map((record) => record.wiki))) await sweepOld(data, folder, canonical(workspaceDirOf(folder)));
		pullsCache = void 0;
		await save(data);
		return status();
	});
	const wiki = async (folder) => {
		const data = await load();
		const found = (await listWikis(data)).find((item) => item.wiki.folder === folder);
		if (found === void 0) throw new LibraryError("unknown-wiki", `There is no project wiki at ${folder} on the base branch.`, 404);
		return {
			wiki: found.wiki,
			pages: found.pages
		};
	};
	/** Which project wiki a repository path belongs to, if any. */
	const wikiOfPath = (path, projects, added) => {
		const published = publishedProject(path);
		if (published !== void 0) return projects.find((project) => adoName(project.name) === published || wikiSlug(project.name) === wikiSlug(published))?.folder;
		return [...projects.map((project) => project.folder), ...added].sort((a, b) => b.length - a.length).find((folder) => folder === "" || path.startsWith(`${folder}/`));
	};
	/** Files of a commit range, with the text before and after. */
	const changedFiles = async (repo, from, to, token) => {
		const listing = parseNameStatus(await git(repo, [
			"diff",
			"--name-status",
			"--no-renames",
			"-z",
			from,
			...to === void 0 ? [] : [to]
		], token));
		const files = [];
		for (const change of listing) {
			const before = change.status === "added" ? void 0 : await git(repo, ["show", `${from}:${change.path}`], token).catch(() => void 0);
			const after = change.status === "deleted" ? void 0 : to === void 0 ? await readFile(join(repo, change.path), "utf8").catch(() => void 0) : await git(repo, ["show", `${to}:${change.path}`], token).catch(() => void 0);
			files.push({
				path: change.path,
				status: change.status,
				...before === void 0 ? {} : { before },
				...after === void 0 ? {} : { after }
			});
		}
		return files;
	};
	const pulls = (force = false) => {
		if (!force && pullsCache !== void 0 && Date.now() - pullsCache.at < PULLS_TTL_MS) return Promise.resolve(pullsCache.answer);
		return serial(async () => {
			const data = await load();
			const team = needTeam(data);
			const at = (/* @__PURE__ */ new Date()).toISOString();
			const host = pullHost(team);
			if (host === void 0) return {
				pulls: [],
				at,
				note: "not-github"
			};
			const token = tokenFor(team.provider);
			const base = baseOf(data);
			const open = (await host.openPulls()).filter((pull) => pull.baseRef === base);
			const projects = await projectsIn(mainDir, team);
			let note;
			try {
				await git(mainDir, [
					"fetch",
					"--quiet",
					"origin",
					`+refs/heads/${base}:refs/remotes/origin/${base}`,
					...open.map((pull) => `+${host.headRef(pull)}:refs/okf-pr/${String(pull.number)}`)
				], token);
			} catch (error) {
				note = `fetch-failed: ${error.message}`;
			}
			let changed = false;
			const views = [];
			for (const pull of open) {
				const ref = `refs/okf-pr/${String(pull.number)}`;
				let files = [];
				let judged = false;
				try {
					const mergeBase = await git(mainDir, [
						"merge-base",
						`origin/${base}`,
						ref
					]);
					files = await changedFiles(mainDir, mergeBase, ref, token);
					judged = true;
				} catch {}
				const added = files.filter((file) => file.status === "added" && file.path.endsWith("/SCHEMA.md")).map((file) => file.path.slice(0, -10));
				const wikis = [...new Set(files.map((file) => wikiOfPath(file.path, projects, added)).filter((folder) => folder !== void 0))];
				const record = data.maintains.find((candidate) => candidate.closed === void 0 && candidate.branch === pull.headRef);
				if (record !== void 0 && record.pr === void 0) {
					Object.assign(record, { pr: {
						number: pull.number,
						url: pull.url
					} });
					changed = true;
				}
				if (judged && wikis.length === 0 && record === void 0) continue;
				let eligible = false;
				let reasons;
				if (!judged) reasons = ["its changes could not be read"];
				else if (wikis.length > 1) reasons = [`touches ${String(wikis.length)} project wikis: ${wikis.join(", ")}`];
				else {
					const verdict = judge(wikis[0] ?? team.root, files);
					eligible = verdict.eligible;
					reasons = verdict.reasons;
				}
				const checks = await host.checks(pull).catch(() => "unknown");
				views.push({
					number: pull.number,
					title: pull.title,
					url: pull.url,
					author: pull.author,
					draft: pull.draft,
					branch: pull.headRef,
					updatedAt: pull.updatedAt,
					labels: pull.labels,
					wikis,
					checks,
					eligible,
					reasons,
					files: files.length,
					...record === void 0 ? {} : { maintainId: record.id }
				});
			}
			let merged = false;
			for (const record of data.maintains) {
				if (record.pr === void 0 || record.closed !== void 0 || open.some((pull) => pull.number === record.pr?.number)) continue;
				const res = await reconcileRecord(data, record, {
					checkPr: true,
					openPulls: open
				});
				if (res.changed) changed = true;
				if (res.merged) merged = true;
			}
			let mainMoved = false;
			const hasUntracked = data.maintains.some((record) => record.closed === void 0 && record.pr === void 0);
			if (merged || hasUntracked) {
				const before = data.commit;
				try {
					await syncMain(data);
					mainMoved = data.commit !== before;
				} catch (error) {
					console.warn("[okf] could not update the base branch after a merge:", error);
				}
				for (const record of data.maintains) {
					if (record.closed !== void 0) continue;
					if ((await reconcileRecord(data, record, { checkPr: false })).changed) changed = true;
				}
			}
			if (changed || mainMoved) await save(data);
			const answer = {
				pulls: views,
				at,
				...note === void 0 ? {} : { note },
				...changed || mainMoved ? { statusChanged: true } : {}
			};
			pullsCache = {
				at: Date.now(),
				answer: {
					pulls: views,
					at,
					...note === void 0 ? {} : { note }
				}
			};
			return answer;
		});
	};
	/** The library entry that lets a session in the workspace edit the wiki. */
	const entryFor = (record) => ({
		id: record.entryId,
		name: `${record.wikiName} · maintain`,
		root: join(record.workspace, ...record.wiki.split("/")),
		origin: { kind: "local" },
		addedAt: record.createdAt,
		workspace: record.workspace,
		team: {
			maintainId: record.id,
			wiki: record.wiki,
			project: record.wikiName
		}
	});
	/**
	* Each of the project's code repositories at its latest commit, read-only
	* in its own folder under `.code/` in the maintenance workspace
	* (git-ignored there). Kept between rounds with its history (but no file
	* contents until read), so a sync can diff.
	*/
	const prepareCode = async (record) => {
		const remotes = codeRemotes(await roundRepos(await load(), record), record.wikiName);
		const exclude = join(record.workspace, ".git", "info", "exclude");
		const excluded = await readFile(exclude, "utf8").catch(() => "");
		if (!/^\/?\.code\/?$/m.test(excluded)) {
			await mkdir(join(exclude, ".."), { recursive: true });
			await writeFile(exclude, `${excluded.replace(/\s*$/, "")}${excluded.trim() === "" ? "" : "\n"}/.code/\n`);
		}
		const base = join(record.workspace, ".code");
		await mkdir(base, { recursive: true });
		const place = /* @__PURE__ */ new Map();
		for (const entry of await readdir(base, { withFileTypes: true })) {
			const dir = join(base, entry.name);
			if (!entry.isDirectory() || !await exists(join(dir, ".git"))) continue;
			const url = await git(dir, [
				"config",
				"--get",
				"remote.origin.url"
			]).catch(() => "");
			if (remotes.some((remote) => remote.url === url) && !place.has(url) && !await exists(join(dir, ".git", "shallow"))) place.set(url, entry.name);
			else await rm(dir, {
				recursive: true,
				force: true
			}).catch((error) => {
				console.warn(`[okf] could not remove the old checkout ${dir}:`, error);
			});
		}
		const reused = new Set(place.keys());
		const own = wikiSlug(record.wiki.split("/").at(-1) ?? record.wiki) || "code";
		for (const { url } of remotes) {
			if (place.has(url)) continue;
			const name = remotes.length === 1 ? own : wikiSlug(repoLabel(url)) || own;
			const taken = new Set(place.values());
			let seg = name;
			for (let count = 2; taken.has(seg); count += 1) seg = `${name}-${String(count)}`;
			place.set(url, seg);
		}
		const results = await Promise.allSettled(remotes.map(async ({ url, provider }) => {
			const token = tokenFor(provider);
			const seg = place.get(url) ?? own;
			const target = join(base, seg);
			if (reused.has(url)) {
				await git(target, [
					"fetch",
					"--quiet",
					"origin",
					"HEAD"
				], token);
				await git(target, [
					"checkout",
					"--quiet",
					"--force",
					"--detach",
					"FETCH_HEAD"
				], token);
			} else {
				await rm(target, {
					recursive: true,
					force: true
				});
				await git(base, [
					"clone",
					"--quiet",
					"--filter=blob:none",
					"--single-branch",
					"--",
					url,
					seg
				], token);
			}
			return {
				url,
				rel: `.code/${seg}`,
				target,
				commit: await git(target, ["rev-parse", "HEAD"]),
				token
			};
		}));
		const failures = results.flatMap((result, index) => result.status === "rejected" ? [`${remotes.length === 1 ? "" : `${remotes[index]?.url ?? ""}: `}${result.reason.message}`] : []);
		if (failures.length > 0) throw new LibraryError("code-failed", failures.join("\n"), 502);
		return results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
	};
	/**
	* Check out a project's code and write the session's read-through task.
	* @param record - the round.
	* @param ready - the checkouts, when they are already up to date.
	*/
	const checkoutCode = async (record, ready) => {
		const codes = ready ?? await prepareCode(record);
		recordSync(join(record.workspace, ...record.wiki.split("/")), codes.map((code) => ({
			commit: code.commit,
			repo: code.url
		})));
		const folder = record.wiki;
		const several = codes.length > 1;
		const [first] = codes;
		const prompt = [
			skillPreamble(folder),
			"",
			`Initialize the ${record.wikiName} project wiki (the OKF bundle \`${folder}/\`) from the project's code.`,
			"",
			...several ? [
				`The project's code is in ${String(codes.length)} repositories, each checked out read-only. Read all of them through before writing:`,
				...codes.map((code) => `- \`${code.rel}/\`: ${code.url} at ${code.commit.slice(0, 10)}`),
				"",
				"In each repository:"
			] : [`The code is checked out read-only at \`${first?.rel ?? ""}/\` (${first?.url ?? ""} at ${first?.commit.slice(0, 10) ?? ""}). Read it through before writing:`],
			"1. Survey: the directory tree, README and docs, build and dependency files, entry points, configuration, CI, and tests.",
			"2. Then read the main modules in full, following the code from the entry points.",
			"",
			`Write these pages in \`${folder}/\`, following its SCHEMA.md: at the bundle root, or in the folders SCHEMA.md lists under Folders (never one folder per type). If the wiki will hold more than about 20 pages, propose topic folders, one per main module, in SCHEMA.md's Folders first. All pages are unreviewed drafts (status: draft, generated: { by: "${options.agentActor}", at: "<now as an RFC 3339 date-time>" }):`,
			"- an overview: what the project is for, who uses it, its main flows;",
			...several ? ["- which repository does what, and how they depend on and call each other;"] : [],
			"- the architecture: the components, how they talk to each other, where data lives;",
			"- one page per main module or service: its job, key files, interfaces and dependencies;",
			"- the data model and the important entities;",
			"- how to build, run, test and deploy it, with the exact commands;",
			"- conventions, pitfalls and open questions you noticed.",
			"If no listed page type or property fits, stop and ask me.",
			"",
			`Back every claim with the code: list the files a page relies on in its \`sources\`, ${several ? "each by its URL in its own repository at the commit given below" : `each by its URL at this commit (resource: ${sourceTemplate(first?.url ?? "", first?.commit ?? "")})`}, and cite each claim with a footnote whose label is the source id. Never copy a source into the wiki: no capture pages, nothing under \`${folder}/sources/\` (lint fails on a Markdown copy). Summarize; do not copy code wholesale.`,
			...several ? codes.map((code) => `- ${repoLabel(code.url)}: resource: ${sourceTemplate(code.url, code.commit)}`) : [],
			`Link the pages to each other with relative links, then run \`node ${options.okfScript} links --bundle ${folder}\`, \`index\` and \`lint\`, and fix what lint reports.`,
			`Never edit anything under \`.code/\`. When you are done, give me a short summary of what you wrote and what you were unsure about; I will press Open pull request.`
		].join("\n");
		return {
			checkouts: codes.map((code) => ({
				code: code.rel,
				repo: code.url,
				commit: code.commit
			})),
			prompt
		};
	};
	/** Maintain, or, for a project still in its setup pull request (not on the base branch yet), its open workspace. */
	const openRound = (folder) => maintain(folder).catch(async (error) => {
		const record = (await load()).maintains.find((item) => item.wiki === folder && item.closed === void 0);
		if (record === void 0) throw error;
		return {
			record,
			entry: await options.library.put(entryFor(record)),
			workspace: record.workspace,
			created: false
		};
	});
	const initialize = async (folder) => {
		const opened = await openRound(folder);
		const init = await serial(() => checkoutCode(opened.record));
		return {
			...opened,
			initialize: init
		};
	};
	/**
	* Sync from code: bring the project's code up to date in its workspace,
	* diff each repository against the commit the wiki records for it, and
	* write the task that updates the pages the changes affect. A repository
	* without a usable recorded commit (one just added) is read through in the
	* same task; when that is all of them it falls back to Initialize's read-through.
	*/
	const sync = async (folder) => {
		const early = await serial(async () => {
			const data = await load();
			const project = (await projectsIn(mainDir, needTeam(data))).find((candidate) => candidate.folder === folder);
			if (project === void 0) return void 0;
			const open = data.maintains.find((record) => record.wiki === folder && record.closed === void 0);
			const here = open !== void 0 && await exists(join(open.workspace, ".git")) ? open : void 0;
			const remotes = codeRemotes(here === void 0 ? project.repos ?? [] : await roundRepos(data, here), project.name);
			const recorded = recordedCommits(here === void 0 ? join(mainDir, ...folder.split("/")) : join(here.workspace, ...folder.split("/")), remotes.map((remote) => remote.url));
			if (recorded.some((item) => item === void 0)) return void 0;
			const heads = await Promise.all(remotes.map((remote) => headOf(remote).catch(() => void 0)));
			const same = remotes.flatMap(({ url }, index) => {
				const head = heads[index];
				const from = recorded[index]?.commit;
				return head !== void 0 && from !== void 0 && sameCommit(from, head) ? [{
					repo: url,
					state: "same",
					from,
					to: head,
					files: 0
				}] : [];
			});
			return same.length === remotes.length ? same : void 0;
		});
		if (early !== void 0) return {
			upToDate: true,
			repos: early
		};
		const opened = await openRound(folder);
		const { init, ...info } = await serial(async () => {
			const record = opened.record;
			const bundle = join(record.workspace, ...record.wiki.split("/"));
			const codes = await prepareCode(record);
			const urls = codes.map((code) => code.url);
			const recorded = recordedCommits(bundle, urls);
			const pages = bundleFrontmatters(bundle);
			const plan = [];
			for (const [index, code] of codes.entries()) {
				const from = recorded[index]?.commit;
				const task = {
					url: code.url,
					code: code.rel,
					to: code.commit,
					commits: [],
					changes: [],
					affected: [],
					resource: sourceTemplate(code.url, code.commit)
				};
				if (!(from !== void 0 && await git(code.target, [
					"cat-file",
					"-e",
					`${from}^{commit}`
				]).then(() => true, () => false))) plan.push({
					code,
					state: "new",
					task
				});
				else if (sameCommit(from, code.commit)) plan.push({
					code,
					state: "same",
					task: {
						...task,
						from: code.commit
					}
				});
				else {
					const changes = parseNameStatus$1(await git(code.target, [
						"diff",
						"--name-status",
						"-z",
						"-M",
						from,
						code.commit
					], code.token));
					const commits = (await git(code.target, [
						"log",
						"--no-decorate",
						"--format=%h %s",
						`${from}..${code.commit}`
					])).split("\n").filter((line) => line !== "");
					const affected = affectedPages(pages.map((page) => ({
						path: page.path,
						frontmatter: linesAbout(page.frontmatter, urls, code.url)
					})), changes);
					plan.push({
						code,
						state: "changed",
						task: {
							...task,
							from,
							commits,
							changes,
							affected
						}
					});
				}
			}
			const info = {
				repos: plan.map(({ code, state, task }) => ({
					repo: code.url,
					state,
					...task.from === void 0 ? {} : { from: task.from },
					to: code.commit,
					files: task.changes.length
				})),
				files: plan.reduce((sum, { task }) => sum + task.changes.length, 0),
				pages: new Set(plan.flatMap(({ task }) => task.affected.map((page) => page.path))).size
			};
			if (plan.every((item) => item.state === "new")) return {
				...info,
				fallback: true,
				init: await checkoutCode(record, codes)
			};
			if (plan.every((item) => item.state === "same")) return {
				...info,
				upToDate: true
			};
			recordSync(join(record.workspace, ...record.wiki.split("/")), plan.flatMap(({ code, state, task }, index) => state === "same" && recorded[index]?.named === true ? [] : [{
				commit: code.commit,
				repo: code.url,
				...state !== "changed" || task.from === void 0 ? {} : { from: task.from }
			}]));
			const prompt = syncPrompt({
				wikiName: record.wikiName,
				folder: record.wiki,
				repos: plan.map((item) => item.task),
				agent: options.agentActor
			});
			return {
				...info,
				init: {
					checkouts: codes.map((code) => ({
						code: code.rel,
						repo: code.url,
						commit: code.commit
					})),
					prompt
				}
			};
		});
		return {
			...opened,
			sync: info,
			...init === void 0 ? {} : { initialize: init }
		};
	};
	/**
	* Change a project's code repositories: its registry row, in the project's
	* maintenance round (the pull request then carries AGENTS.md, for a person).
	*/
	const setRepos = async (folder, wanted) => {
		const repos = cleanRepos(wanted);
		const before = await serial(async () => {
			const data = await load();
			const open = data.maintains.find((record) => record.wiki === folder && record.closed === void 0);
			if (open !== void 0 && await exists(join(open.workspace, ".git"))) return roundRepos(data, open);
			return (await projectsIn(mainDir, needTeam(data))).find((project) => project.folder === folder)?.repos ?? [];
		});
		const difference = (from, other) => from.filter((repo) => !other.some((item) => repoKey(item) === repoKey(repo)));
		const added = difference(repos, before);
		const removed = difference(before, repos);
		for (const repo of added) codeRemote(repo, folder);
		if (repos.join("\n") === before.join("\n")) throw new LibraryError("nothing-changed", `${folder} already has exactly these code repositories.`, 409);
		const { record } = await openRound(folder);
		await serial(async () => {
			const agents = join(record.workspace, "AGENTS.md");
			const source = await readFile(agents, "utf8").catch(() => "");
			const next = setRegistryRepos(source, folder, repos) ?? addRegistryRow(seedRegistry(source, (await projectsIn(record.workspace, needTeam(await load()))).filter((project) => project.folder !== folder)), {
				project: record.wikiName,
				bundle: folder,
				repos
			});
			await writeFile(agents, next);
		});
		return {
			record,
			repos,
			added,
			removed
		};
	};
	let reviewerCache;
	/** Who is reviewing: the GitHub login (or Azure DevOps account) behind the token, else git's user.name. */
	const reviewerId = async (data) => {
		const team = needTeam(data);
		const token = tokenFor(team.provider);
		const host = pullHost(team);
		const key = `${team.url}|${token ?? ""}`;
		if (reviewerCache?.key === key) return reviewerCache.id;
		let id;
		if (host !== void 0 && token !== void 0) id = await host.login().catch(() => void 0);
		id ??= (await git(mainDir, ["config", "user.name"]).catch(() => "")).trim().replace(/\s+/g, "-") || void 0;
		if (id === void 0) throw new LibraryError("no-reviewer", "Could not tell who is reviewing: set a GitHub or Azure DevOps token (or git user.name).", 409);
		reviewerCache = {
			key,
			id
		};
		return id;
	};
	const review = async (folder, paths) => {
		const wanted = [...new Set(paths.map((path) => path.trim()).filter((path) => path !== ""))];
		if (wanted.length === 0) throw new LibraryError("no-pages", "Pick at least one page to mark reviewed.");
		if (wanted.length > 500) throw new LibraryError("too-many", "Mark at most 500 pages at once.");
		for (const path of wanted) if (path.startsWith("/") || path.split("/").includes("..") || !path.endsWith(".md") || !countsAsPage(path)) throw new LibraryError("bad-path", `${path} is not a page of the project wiki.`);
		const opened = await openRound(folder);
		const reviewer = await reviewerId(await load());
		const staleAfter = today(new Date(Date.now() + 157248e5));
		const marked = [];
		const skipped = [];
		await serial(async () => {
			const bundle = join(opened.record.workspace, ...folder.split("/"));
			for (const path of wanted) {
				const file = join(bundle, ...path.split("/"));
				const before = await readFile(file, "utf8").catch(() => void 0);
				if (before === void 0) {
					skipped.push(`${path} (not in the workspace)`);
					continue;
				}
				try {
					await writeFile(file, markReviewed(before, reviewer, staleAfter));
					marked.push(path);
				} catch (error) {
					skipped.push(`${path} (${error.message})`);
				}
			}
		});
		const base = {
			record: opened.record,
			entry: opened.entry,
			workspace: opened.workspace,
			reviewer,
			marked,
			skipped
		};
		if (marked.length === 0) return base;
		const request = opened.record.pr === void 0 ? {
			title: `Review ${String(marked.length)} ${marked.length === 1 ? "page" : "pages"} of the ${opened.record.wikiName} wiki`,
			summary: [
				`${reviewer} read and marked these pages reviewed (stale after ${staleAfter}):`,
				"",
				...marked.map((path) => `- \`${path}\``)
			].join("\n")
		} : {};
		try {
			const pr = await openPr(opened.record.id, request);
			const record = (await load()).maintains.find((item) => item.id === opened.record.id) ?? opened.record;
			return {
				...base,
				record,
				pr
			};
		} catch (error) {
			return {
				...base,
				prError: error.message
			};
		}
	};
	/**
	* Discard a project wiki's open round, for testing: close its pull request
	* and delete its branch on the remote, drop its library entry, and delete
	* its local maintenance folder. The hub's base branch is never touched; a
	* new wiki that only lived in this round disappears from the list.
	* Refused unless `team.allowDelete` is set, and, without `force`, while the
	* folder holds uncommitted or unpushed work (409 `unsaved`).
	*/
	const discard = (folder, force) => serial(async () => {
		if (options.allowDiscard !== true) throw new LibraryError("not-allowed", "Discard is turned off. Set team.allowDelete: true in the plugin config to use it (meant for testing).", 403);
		const data = await load();
		const team = needTeam(data);
		const record = data.maintains.find((item) => item.wiki === folder && item.closed === void 0);
		if (record === void 0) throw new LibraryError("no-round", `${folder} has no open maintenance round to discard.`, 404);
		const here = await exists(join(record.workspace, ".git"));
		if (here && !force) {
			const dirty = (await git(record.workspace, ["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean).length;
			const unpushed = (await git(record.workspace, [
				"log",
				"--oneline",
				"--branches",
				"--not",
				"--remotes"
			]).catch(() => "")).split("\n").filter(Boolean).length;
			if (dirty > 0 || unpushed > 0) throw new LibraryError("unsaved", `${record.workspace} has ${String(dirty)} uncommitted change(s) and ${String(unpushed)} unpushed commit(s). Discarding deletes them.`, 409, {
				dirty,
				unpushed
			});
		}
		const notes = [];
		const { prClosed, branchDeleted } = await closeRemote(team, record, here, notes);
		await options.library.remove(record.entryId, false).catch(() => void 0);
		let folderRemoved = !await exists(record.workspace);
		if (!folderRemoved) {
			const aside = `${record.workspace}-discarded-${stamp()}`;
			if (await renameUnlessLocked(record.workspace, aside).catch(() => false)) {
				await rm(aside, {
					recursive: true,
					force: true
				}).catch(() => void 0);
				folderRemoved = !await exists(aside);
				if (!folderRemoved) notes.push(`${aside} could not be deleted; delete it by hand`);
			} else notes.push(`${record.workspace} is in use (a DSH session, editor or terminal); close it and delete the folder by hand`);
		}
		Object.assign(record, {
			closed: "closed",
			discarded: true
		});
		await save(data);
		pullsCache = void 0;
		return {
			folder,
			...record.pr === void 0 ? {} : { pr: record.pr.number },
			prClosed,
			branchDeleted,
			folderRemoved,
			notes
		};
	});
	/**
	* Close a round's pull request (if still open) and delete its branch on the
	* remote. What fails goes into `notes`; nothing throws.
	*/
	const closeRemote = async (team, record, here, notes) => {
		let prClosed = false;
		const host = pullHost(team);
		if (record.pr !== void 0) {
			if (host === void 0) notes.push(`pull request #${String(record.pr.number)} was left open: no ${team.provider} API for this hub`);
			else try {
				if (await host.pullState(record.pr.number) === "open") await host.closePull(record.pr.number);
				prClosed = true;
			} catch (error) {
				notes.push(`pull request #${String(record.pr.number)} could not be closed: ${error.message}`);
			}
		}
		let branchDeleted = false;
		const cwd = here ? record.workspace : await exists(join(mainDir, ".git")) ? mainDir : options.dir;
		try {
			await mkdir(cwd, { recursive: true });
			if ((await git(cwd, [
				"ls-remote",
				"--heads",
				team.url,
				record.branch
			], tokenFor(team.provider))).trim() !== "") {
				await git(cwd, [
					"push",
					"--quiet",
					team.url,
					"--delete",
					record.branch
				], tokenFor(team.provider));
				branchDeleted = true;
			}
		} catch (error) {
			notes.push(`branch ${record.branch} could not be deleted on the remote: ${error.message}`);
		}
		return {
			prClosed,
			branchDeleted
		};
	};
	/** Uncommitted changes and unpushed commits in a round's folder (0, 0 when it is gone). */
	const unsavedIn = async (workspace) => {
		if (!await exists(join(workspace, ".git"))) return {
			dirty: 0,
			unpushed: 0
		};
		return {
			dirty: (await git(workspace, ["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean).length,
			unpushed: (await git(workspace, [
				"log",
				"--oneline",
				"--branches",
				"--not",
				"--remotes"
			]).catch(() => "")).split("\n").filter(Boolean).length
		};
	};
	/**
	* Delete the whole local Team Wiki, for testing: every round's folder, the
	* `main/` checkout, the library entries they back and team.json, so the page
	* is back to Connect a repository. The hub repository is never touched,
	* except that with `closePulls` each open round's pull request is closed
	* and its branch deleted (as Discard local round does). Refused unless
	* `team.allowDelete` is set, and, without `force`, while any round holds
	* uncommitted or unpushed work (409 `unsaved`).
	*/
	const resetAll = (request) => serial(async () => {
		if (options.allowDiscard !== true) throw new LibraryError("not-allowed", "Delete local team wiki is turned off. Set team.allowDelete: true in the plugin config to use it (meant for testing).", 403);
		const data = await load();
		const open = data.maintains.filter((record) => record.closed === void 0);
		if (!request.force) {
			const unsaved = [];
			for (const record of open) {
				const found = await unsavedIn(record.workspace);
				if (found.dirty > 0 || found.unpushed > 0) unsaved.push({
					folder: record.wiki,
					...found
				});
			}
			if (unsaved.length > 0) throw new LibraryError("unsaved", `Unsaved work in ${unsaved.map((item) => `${item.folder} (${String(item.dirty)} uncommitted, ${String(item.unpushed)} unpushed)`).join(", ")}. Deleting the local team wiki deletes it.`, 409, { unsaved });
		}
		const notes = [];
		let pullsClosed = 0;
		let branchesDeleted = 0;
		if (request.closePulls && data.team !== void 0) for (const record of open) {
			const done = await closeRemote(data.team, record, await exists(join(record.workspace, ".git")), notes);
			if (done.prClosed) pullsClosed += 1;
			if (done.branchDeleted) branchesDeleted += 1;
		}
		const inside = fold(canonical(options.dir)) + sep;
		for (const entry of await options.library.list().catch(() => [])) if (data.maintains.some((record) => record.entryId === entry.id) || entry.teamWiki !== void 0 && fold(canonical(entry.root)).startsWith(inside)) await options.library.remove(entry.id, false).catch(() => void 0);
		const left = [];
		const targets = [...(await readdir(options.dir).catch(() => [])).filter((name) => name !== "team.json" && name !== "work").map((name) => join(options.dir, name)), ...(await readdir(workDir).catch(() => [])).map((name) => join(workDir, name))];
		for (const target of targets) {
			if (!await exists(target)) continue;
			const aside = `${target}-deleted-${stamp()}`;
			if (!await renameUnlessLocked(target, aside).catch(() => false)) {
				left.push(target);
				continue;
			}
			await rm(aside, {
				recursive: true,
				force: true
			}).catch(() => void 0);
			if (await exists(aside)) left.push(aside);
		}
		await rm(workDir, {
			recursive: true,
			force: true
		}).catch(() => void 0);
		await rm(file, { force: true });
		statsCache.clear();
		pullsCache = void 0;
		if (left.length > 0) notes.push(`Still in use (a DSH session, editor or terminal), so not deleted: ${left.join(", ")}. Close it and delete it by hand.`);
		return {
			rounds: open.length,
			pullsClosed,
			branchesDeleted,
			removed: left.length === 0,
			left,
			notes
		};
	});
	/** A project wiki's one maintenance folder, reused round after round: `work/<folder>`. */
	const workspaceDirOf = (folder) => join(workDir, wikiSlug(folder.replaceAll("/", "-")) || "wiki");
	/**
	* The project wiki's open workspace, if it still is one: a workspace whose
	* folder is gone, or whose pull request merged or closed, is marked done.
	*/
	const openRecordOf = async (data, folder) => {
		const record = data.maintains.find((item) => item.wiki === folder && item.closed === void 0);
		if (record === void 0) return void 0;
		if (!(await reconcileRecord(data, record, { checkPr: true })).changed) return record;
		pullsCache = void 0;
	};
	/**
	* Remove the folders and library entries the older one-folder-per-round
	* layout left for a project wiki. A folder with uncommitted changes stays.
	*/
	const sweepOld = async (data, folder, keep) => {
		for (const record of data.maintains) {
			if (record.wiki !== folder || record.closed === void 0 || record.workspace === keep) continue;
			if (record.entryId !== `team-${record.id}`) continue;
			await options.library.remove(record.entryId, false).catch(() => void 0);
			if (!await exists(record.workspace)) continue;
			const dirty = await git(record.workspace, ["status", "--porcelain"]).catch(() => "unknown");
			const unpushed = await git(record.workspace, [
				"log",
				"--oneline",
				"--branches",
				"--not",
				"--remotes"
			]).catch(() => "unknown");
			if (dirty === "" && unpushed === "") await rm(record.workspace, {
				recursive: true,
				force: true
			}).catch(() => void 0);
		}
	};
	/** The round that last used a folder: only its session's edits are still that folder's. */
	const lastIn = (data, workspace) => data.maintains.filter((record) => record.workspace === workspace).at(-1);
	/**
	* Where a finished round's later edits start: the commit its pull request
	* last pushed, while the folder's HEAD still descends from it; else HEAD.
	* Commits a session made after that push are new work, like uncommitted edits.
	*/
	const leftoverBase = async (record) => {
		const head = await git(record.workspace, ["rev-parse", "HEAD"]).catch(() => void 0);
		if (head === void 0) return void 0;
		const pushed = record.pushed ?? await git(record.workspace, [
			"rev-parse",
			"--verify",
			"--quiet",
			`refs/remotes/origin/${record.branch}`
		]).catch(() => "");
		if (pushed === "" || pushed === head) return head;
		return git(record.workspace, [
			"merge-base",
			"--is-ancestor",
			pushed,
			head
		]).then(() => pushed, () => head);
	};
	/**
	* What the next round's pull request would carry: the bundle, its published
	* pages and AGENTS.md (an AGENTS.md change always waits for a person).
	*/
	const roundPaths = (record) => [
		record.wiki,
		publishedDir(record.wikiName),
		`${publishedDir(record.wikiName)}.md`,
		"AGENTS.md"
	];
	/**
	* A finished round whose folder holds edits made after its pull request
	* (a session kept working after the merge): the commit they start from.
	*/
	const leftoverOf = async (data, record) => {
		if (record.closed === void 0 || record.discarded === true) return void 0;
		if (record.isNew === true && record.closed !== "merged") return void 0;
		if (lastIn(data, record.workspace)?.id !== record.id || !await exists(join(record.workspace, ".git"))) return void 0;
		const from = await leftoverBase(record);
		if (from === void 0) return void 0;
		const paths = roundPaths(record);
		const committed = await git(record.workspace, [
			"diff",
			"--name-only",
			from,
			"HEAD",
			"--",
			...paths
		]).catch(() => "");
		const pending = await git(record.workspace, [
			"status",
			"--porcelain",
			"--untracked-files=all",
			"--",
			...paths
		]).catch(() => "");
		return committed === "" && pending === "" ? void 0 : from;
	};
	/**
	* Start a maintenance round for a project wiki on a new branch from the base
	* branch, in its one folder: cloned the first time, reset to the latest base
	* afterwards. Edits left in the folder since the last round's pull request
	* (uncommitted, or committed after its push) come along onto the new branch;
	* if they clash with the base they are stashed, never thrown away.
	*/
	const newWorkspace = async (data, folder, name, isNew, out) => {
		const team = needTeam(data);
		const token = tokenFor(team.provider);
		const base = baseOf(data);
		const seg = wikiSlug(folder.split("/").at(-1) ?? folder) || "wiki";
		const suffix = randomBytes(2).toString("hex");
		const id = `${seg}-${stamp()}-${suffix}`;
		const branch = isNew ? `wiki/new-${seg}-${suffix}` : `wiki/${seg}-${stamp().replace("-", "")}-${suffix}`;
		await mkdir(workDir, { recursive: true });
		let target = workspaceDirOf(folder);
		const busy = data.maintains.find((record) => record.closed === void 0 && record.workspace === canonical(target));
		if (busy !== void 0) throw new LibraryError("busy", `${busy.wiki} is still being maintained in ${target}.`, 409);
		let reused = false;
		if (await exists(join(target, ".git"))) {
			if (sameRemote(await git(target, [
				"config",
				"--get",
				"remote.origin.url"
			]).catch(() => ""), team.url)) try {
				await git(target, [
					"fetch",
					"--quiet",
					"--prune",
					"origin",
					`+refs/heads/${base}:refs/remotes/origin/${base}`
				], token);
				const was = await git(target, [
					"rev-parse",
					"--abbrev-ref",
					"HEAD"
				]).catch(() => "HEAD");
				const previous = lastIn(data, canonical(target));
				const head = await git(target, ["rev-parse", "HEAD"]).catch(() => void 0);
				const from = previous === void 0 ? head : await leftoverBase(previous);
				const unwrap = head !== void 0 && from !== void 0 && from !== head;
				let stashed = false;
				try {
					if (unwrap) await git(target, [
						"reset",
						"--quiet",
						"--soft",
						from
					], token);
					if (await git(target, ["status", "--porcelain"]) !== "") {
						await git(target, [
							"stash",
							"push",
							"--quiet",
							"--include-untracked",
							"-m",
							`dsh-okf: left over on ${was}, ${(/* @__PURE__ */ new Date()).toISOString()}`
						], token);
						stashed = true;
					}
					await git(target, [
						"switch",
						"--quiet",
						"--force",
						"-C",
						branch,
						`origin/${base}`
					], token);
					await git(target, ["clean", "-fdq"]);
				} catch (error) {
					const where = await (async () => {
						const at = from ?? head;
						if (at !== void 0) {
							if (was === "HEAD") await git(target, [
								"update-ref",
								"--no-deref",
								"HEAD",
								at
							]);
							else {
								await git(target, [
									"update-ref",
									`refs/heads/${was}`,
									at
								]);
								await git(target, [
									"symbolic-ref",
									"HEAD",
									`refs/heads/${was}`
								]);
							}
							await git(target, [
								"reset",
								"--quiet",
								"--hard",
								at
							], token);
						}
						await git(target, ["clean", "-fdq"]);
						if (stashed) await git(target, [
							"stash",
							"pop",
							"--quiet"
						], token);
						if (unwrap) await git(target, [
							"reset",
							"--quiet",
							"--soft",
							head
						], token);
					})().then(() => true, (failure) => {
						console.warn(`[okf] could not restore ${target}:`, failure);
						return false;
					}) ? "Your edits are still in the folder, as they were." : stashed ? `Your edits are kept in git stash in ${target} (\`git stash list\`); \`git stash pop\` brings them back.` : "";
					throw new Error(`${error.message.trim()} ${where}`.trim());
				}
				if (stashed) {
					const popped = await git(target, [
						"stash",
						"pop",
						"--quiet"
					], token).then(() => true, () => false);
					if (!popped) {
						await git(target, [
							"reset",
							"--quiet",
							"--hard"
						], token);
						await git(target, ["clean", "-fdq"]);
					}
					if (out !== void 0) Object.assign(out, popped ? { carried: true } : { stashed: true });
				}
				reused = true;
			} catch (error) {
				throw new LibraryError("reset-failed", `Could not bring ${target} up to ${base}: ${error.message}`);
			}
			else if (!await renameUnlessLocked(target, `${target}-old-${stamp()}-${suffix}`)) target = `${target}-${stamp()}-${suffix}`;
		}
		if (!reused) try {
			await git(workDir, [
				"clone",
				"--quiet",
				"--filter=blob:none",
				"--branch",
				base,
				"--",
				team.url,
				target
			], token);
			await git(target, [
				"switch",
				"--quiet",
				"-c",
				branch
			]);
		} catch (error) {
			await rm(target, {
				recursive: true,
				force: true
			});
			throw error;
		}
		const baseCommit = await git(target, ["rev-parse", "HEAD"]).catch(() => void 0);
		const record = {
			id,
			wiki: folder,
			wikiName: name,
			branch,
			workspace: canonical(target),
			entryId: `team-${wikiSlug(folder.replaceAll("/", "-")) || "wiki"}`,
			createdAt: (/* @__PURE__ */ new Date()).toISOString(),
			...baseCommit === void 0 ? {} : { baseCommit },
			...isNew ? { isNew: true } : {}
		};
		await sweepOld(data, folder, record.workspace);
		data.maintains.push(record);
		return record;
	};
	const maintain = (folder) => serial(async () => {
		const data = await load();
		const team = needTeam(data);
		const open = await openRecordOf(data, folder);
		if (open !== void 0) {
			await ensureToolchain(open.workspace);
			return {
				record: open,
				entry: await options.library.put(entryFor(open)),
				workspace: open.workspace,
				created: false
			};
		}
		const project = (await projectsIn(mainDir, team)).find((candidate) => candidate.folder === folder);
		if (project === void 0 || !await exists(join(mainDir, ...folder.split("/")))) throw new LibraryError("unknown-wiki", `There is no project wiki at ${folder} on the base branch. Refresh, or create it.`, 404);
		const record = await newWorkspace(data, folder, project.name, false);
		await save(data);
		await ensureToolchain(record.workspace);
		return {
			record,
			entry: await options.library.put(entryFor(record)),
			workspace: record.workspace,
			created: true
		};
	});
	const create = async (request) => {
		const answer = await serial(async () => {
			const data = await load();
			const team = needTeam(data);
			const name = request.name.trim();
			if (name === "" || name.length > 80) throw new LibraryError("bad-name", "Give the project wiki a name (at most 80 characters).");
			const seg = wikiSlug(request.folder?.trim() || name);
			if (seg === "") throw new LibraryError("bad-folder", "The folder name needs at least one letter or digit.");
			const folder = team.root === "" ? seg : `${team.root}/${seg}`;
			const projects = await projectsIn(mainDir, team);
			if (await exists(join(mainDir, folder)) || projects.some((project) => project.folder === folder)) throw new LibraryError("exists", `${folder} already exists in the team repository.`, 409);
			if (projects.some((project) => project.name.toLowerCase() === name.toLowerCase())) throw new LibraryError("exists", `The registry already has a project named ${name}.`, 409);
			if (await openRecordOf(data, folder) !== void 0) throw new LibraryError("exists", `A workspace for ${folder} is already open. Use Continue editing on it.`, 409);
			const template = request.template ?? "default";
			let schemaFrom;
			let importFrom;
			if (template.startsWith("import:")) importFrom = await importable(template.slice(7));
			else if (template.startsWith("copy:")) {
				schemaFrom = template.slice(5);
				if (!projects.some((project) => project.folder === schemaFrom) || !await isFile(join(mainDir, schemaFrom, "SCHEMA.md"))) throw new LibraryError("unknown-wiki", `There is no project wiki at ${schemaFrom} to copy SCHEMA.md from.`, 404);
			}
			const record = await newWorkspace(data, folder, name, true);
			await save(data);
			await ensureToolchain(record.workspace);
			const skill = await options.setupSkill?.().catch(() => void 0);
			const imported = importFrom === void 0 ? void 0 : await importBundle(importFrom, record.workspace, folder, name, request.summary?.trim() || void 0);
			if (imported === void 0) await scaffold(record.workspace, folder, name, schemaFrom === void 0 ? void 0 : join(mainDir, schemaFrom, "SCHEMA.md"), request.summary?.trim() || void 0);
			const agents = join(record.workspace, "AGENTS.md");
			const before = await readFile(agents, "utf8").catch(() => "");
			const clean = (value) => value === void 0 || value.trim() === "" ? void 0 : value.trim().slice(0, 300);
			const repos = cleanRepos(request.repos ?? []);
			const owner = clean(request.owner);
			const summary = clean(request.summary);
			await writeFile(agents, addRegistryRow(seedRegistry(before, projects), {
				project: name,
				bundle: folder,
				...repos.length === 0 ? {} : { repos },
				...owner === void 0 ? {} : { owner },
				...summary === void 0 ? {} : { summary }
			}));
			return {
				record,
				entry: await options.library.put(entryFor(record)),
				workspace: record.workspace,
				created: true,
				skill,
				copied: schemaFrom,
				imported
			};
		});
		let init = {};
		if (request.initialize === true) init = await serial(() => checkoutCode(answer.record)).then((value) => ({ initialize: value }), (error) => ({ initializeError: error.message }));
		const { skill, copied, imported, ...opened } = answer;
		const prompt = imported === void 0 ? wikiSetupPrompt(skill, opened.record, copied, init.initialize?.prompt) : importPrompt(skill, opened.record, imported, init.initialize?.prompt);
		return {
			...opened,
			...init,
			...imported === void 0 ? {} : { imported },
			setup: {
				skill: skill ?? "okf-generate",
				prompt
			}
		};
	};
	/**
	* A Library entry New project wiki may move into the hub: a local
	* knowledge base (not a Team Wiki workspace or base-branch copy) whose root
	* holds SCHEMA.md and is not inside this page's own state.
	* @param id - the entry's id.
	* @returns the entry.
	*/
	const importable = async (id) => {
		const entry = await options.library.get(id).catch(() => void 0);
		if (entry === void 0) throw new LibraryError("unknown-bundle", `There is no knowledge base "${id}" in the Library.`, 404);
		if (entry.origin.kind !== "local" || entry.team !== void 0 || entry.teamWiki !== void 0) throw new LibraryError("not-local", `${entry.name} is not a local knowledge base; only one added from a local folder can be moved into the team wiki.`, 409);
		const inside = (child, parent) => {
			const path = relative(resolve(parent), resolve(child));
			return path === "" || !path.startsWith("..") && !path.startsWith(sep) && !/^[a-z]:/i.test(path);
		};
		if (inside(entry.root, options.dir)) throw new LibraryError("not-local", `${entry.name} lives in the Team Wiki's own folder; it is already part of the team wiki.`, 409);
		if (!await isFile(join(entry.root, "SCHEMA.md"))) throw new LibraryError("not-bundle", `${entry.name} has no SCHEMA.md at ${entry.root}; it is not an OKF bundle that can be moved.`, 409);
		return entry;
	};
	/**
	* Move a local knowledge base into a new project wiki's folder: copy the
	* bundle's files (never its tools, project files or hidden folders), bring
	* them to the current OKF rules (`migrate`), name the wiki in SCHEMA.md,
	* rewrite index.md and log the import. The local folder is left as it is.
	* @param from - the Library entry.
	* @param repo - the workspace.
	* @param folder - the bundle folder in the hub.
	* @param name - the project's name.
	* @param summary - the project's one-line summary, for index.md's description.
	* @returns what was copied and what lint says now.
	*/
	const importBundle = async (from, repo, folder, name, summary) => {
		const target = join(repo, ...folder.split("/"));
		await mkdir(target, { recursive: true });
		const files = bundleFiles(from.root);
		for (const file of files) {
			const to = join(target, relative(from.root, file));
			await mkdir(dirname(to), { recursive: true });
			await copyFile(file, to);
		}
		const migrated = migrateBundle(target).map((item) => item.path);
		setWikiName(target, name);
		writeIndex(target, summary === void 0 ? { title: name } : {
			title: name,
			description: summary
		});
		appendLog(target, `**Import**: Moved in from the local knowledge base ${from.name} (${String(files.length)} files${migrated.length > 0 ? `, ${String(migrated.length)} brought to OKF v0.3 by migrate` : ""}).`);
		const report = lint(target);
		return {
			from: from.root,
			name: from.name,
			files: files.length,
			migrated: migrated.length,
			errors: report.errors.length,
			warnings: report.warnings.length
		};
	};
	/**
	* The composer text for a project wiki moved in from a local knowledge base.
	* @param skill - the skill, e.g. `okf-generate`.
	* @param record - the new wiki's workspace record.
	* @param imported - what the import did.
	* @param code - the Initialize-from-code task to continue with, if any.
	* @returns the prompt.
	*/
	const importPrompt = (skill, record, imported, code) => [
		`${skill === void 0 ? `${skillPreamble(record.wiki)}\n\n` : `/${skill} `}The ${record.wikiName} project wiki \`${record.wiki}/\` of this team wiki repository was moved in from the local knowledge base "${imported.name}": the plugin copied its ${String(imported.files)} files, ran \`okf.js migrate\`, set \`wiki_name\` in SCHEMA.md, rewrote index.md and logged the import. Lint now reports ${String(imported.errors)} error(s) and ${String(imported.warnings)} warning(s).`,
		`Bring it in line with its SCHEMA.md, changing only \`${record.wiki}/\`:`,
		`- Run \`node ${options.okfScript} lint --bundle ${record.wiki}\` and fix every error; tell me the warnings you leave.`,
		"- Sources must be URLs the team can open: a page citing a file path on this machine, or a repository only I can reach, needs a shared URL (pinned to a commit for a repository file) or a note in the page that the source is not shared.",
		"- Keep the pages' content, status and `verified` entries as they are: do not rewrite pages or mark anything reviewed. Two exceptions: a stable page that lint says no person reviewed becomes a draft, and a page without sources gets them (ask me where it comes from; never invent one). Update SCHEMA.md's Domain for the team, and its Folders if the pages are already grouped by topic.",
		...code === void 0 ? ["When it is ready, tell me; I will press Open pull request."] : [
			"Then continue with this task:",
			"",
			code.replace(`${skillPreamble(record.wiki)}\n\n`, "")
		]
	].join("\n");
	/**
	* The composer text that runs the setup skill for a new project wiki.
	* @param skill - the skill, e.g. `okf-generate`.
	* @param record - the new wiki's workspace record.
	* @param copied - the wiki whose SCHEMA.md was copied in, if any.
	* @param code - the Initialize-from-code task to continue with, if any.
	* @returns the prompt.
	*/
	const wikiSetupPrompt = (skill, record, copied, code) => [
		`${skill === void 0 ? `${skillPreamble(record.wiki)}\n\n` : `/${skill} `}The ${record.wikiName} project wiki is the new OKF v0.3 bundle \`${record.wiki}/\` of this team wiki repository; the plugin laid it out with \`node ${options.okfScript} init\` (SCHEMA.md, index.md and log.md), so do not run init again. Read the whole SCHEMA.md first and follow it, and leave the other project wikis and files outside \`${record.wiki}/\` alone.`,
		copied === void 0 ? "Fill in SCHEMA.md for this project: the Domain, and the type registry and tag taxonomy it needs. Leave the Property registry as it is unless I agree to a property. Leave Folders empty while the wiki is small: pages start at the bundle root. Ask me what the project covers if you cannot tell." : `Its SCHEMA.md was copied from \`${copied}/\`: keep its types, properties and tags, rewrite the Domain for this project, empty its Folders list (this wiki's folders come from its own modules), and ask me which of its Project rules apply here. If lint says its Team rules are behind, run \`node ${options.okfScript} rules --bundle ${record.wiki}\`.`,
		...code === void 0 ? ["When the schema is ready, tell me; I will press Open pull request."] : [
			"Fill in the Domain, types and tags from the project's code instead of asking me, then continue with this task:",
			"",
			code.replace(`${skillPreamble(record.wiki)}\n\n`, "")
		]
	].join("\n");
	/** The hub's tooling: the single files Set up the hub writes (toolchain, skills, checker, workflows). */
	const tooling = () => Object.entries(options.hubTemplate?.files ?? {});
	/** Files of the retired Python toolchain a hub may still carry. */
	const LEGACY_TOOLING = ["scripts/okf.py"];
	/** Files an older plugin put in the hub that its template no longer has. */
	const RETIRED_SKILL_FILES = [
		"skills/okf-consume/SKILL.md",
		"skills/okf-consume/references/trust.md",
		"skills/okf-consume/scripts/scan.py",
		"skills/okf-generate/references/attested-computations.md",
		"skills/okf-generate/references/migration.md"
	];
	/** Retired too, but workflows copied to `.github/workflows/` before then read it from the repository. */
	const RETIRED_VALIDATOR = "skills/okf-generate/scripts/validate.py";
	/**
	* The workflows a hub has turned on that still read the retired validator.
	* Removing it first would fail every pull request's check.
	* @param repo - the workspace.
	* @returns their paths.
	*/
	const validatorUsers = async (repo) => {
		const names = await readdir(join(repo, ".github", "workflows")).catch(() => []);
		const users = [];
		for (const name of names.filter((name) => /\.ya?ml$/i.test(name)).sort()) if ((await readFile(join(repo, ".github", "workflows", name), "utf8").catch(() => "")).includes("validate.py")) users.push(`.github/workflows/${name}`);
		return users;
	};
	/**
	* Keep a workspace's tooling current. The plugin's toolchain (`okfScript`)
	* is copied in when the hub has none or an older one (a lower
	* `TOOLCHAIN_VERSION`); the rest of the tooling (skills, checker,
	* workflows) travels with it then. A hub whose toolchain is the same version
	* or newer is left alone, except that files the template no longer has go
	* (the old validator only once no workflow reads it). A hub
	* still on the retired `scripts/okf.py` loses it, and its AGENTS.md rules
	* (above the project registry) are rewritten for the new toolchain.
	* @param repo - the workspace.
	* @returns what changed (the round's pull request then carries it).
	*/
	const ensureToolchain = async (repo) => {
		const files = tooling();
		const own = files.find(([path]) => path === options.okfScript);
		if (own === void 0 || !await isFile(own[1])) return {
			changed: false,
			migrated: false
		};
		const script = join(repo, ...options.okfScript.split("/"));
		const present = await isFile(script);
		let refresh = !present;
		if (present) {
			const ours = toolchainVersion(await readFile(own[1], "utf8"));
			const theirs = toolchainVersion(await readFile(script, "utf8"));
			refresh = ours !== void 0 && compareVersions(theirs ?? "0", ours) < 0;
		}
		let changed = false;
		for (const [path, source] of refresh ? files : []) {
			const target = join(repo, ...path.split("/"));
			const next = await readFile(source);
			const current = await readFile(target).catch(() => void 0);
			if (current !== void 0 && current.equals(next)) continue;
			await mkdir(join(target, ".."), { recursive: true });
			await writeFile(target, next);
			changed = true;
		}
		const retired = (await validatorUsers(repo)).length === 0 ? [...RETIRED_SKILL_FILES, RETIRED_VALIDATOR] : RETIRED_SKILL_FILES;
		for (const path of retired) {
			const target = join(repo, ...path.split("/"));
			if (!await isFile(target)) continue;
			await rm(target, { force: true });
			changed = true;
		}
		let migrated = false;
		for (const path of LEGACY_TOOLING) {
			const target = join(repo, ...path.split("/"));
			if (!await isFile(target)) continue;
			await rm(target, { force: true });
			migrated = true;
		}
		if ((refresh || migrated) && options.hubTemplate !== void 0) {
			const agents = join(repo, "AGENTS.md");
			const current = await readFile(agents, "utf8").catch(() => void 0);
			const template = await readFile(join(options.hubTemplate.dir, "AGENTS.md"), "utf8").catch(() => void 0);
			const next = current === void 0 || template === void 0 ? void 0 : withAgentRules(current, template);
			if (next !== void 0 && next !== current) {
				await writeFile(agents, next);
				changed = true;
			}
		}
		return {
			changed: changed || migrated,
			migrated
		};
	};
	/**
	* Lay out a new project wiki in a workspace: the bundle folders, SCHEMA.md
	* (copied from another project, or the starter), log.md, and index.md with
	* the bundle's title and description (OKF §8.1).
	* @param repo - the workspace.
	* @param folder - the bundle folder in the hub.
	* @param name - the project's name.
	* @param schemaFrom - a SCHEMA.md to copy, if any.
	* @param summary - the project's one-line summary, for index.md's description.
	*/
	const scaffold = async (repo, folder, name, schemaFrom, summary) => {
		const target = join(repo, ...folder.split("/"));
		await mkdir(target, { recursive: true });
		if (schemaFrom !== void 0) await copyFile(schemaFrom, join(target, "SCHEMA.md"));
		initBundle(target, {
			name,
			description: summary ?? `The ${name} project wiki: what the project is, how it works, and how the team works on it.`
		});
		setWikiName(target, name);
	};
	/**
	* A hash of a round's page changes since `mergeBase`: the wiki folder's diff
	* and untracked files, without index.md and log.md, which Open pull request
	* regenerates. An agent-written summary describes the changes it was written for.
	*/
	const pagesFingerprint = async (record, mergeBase) => {
		const spec = [
			"--",
			record.wiki,
			":(exclude,glob)**/index.md",
			":(exclude,glob)**/log.md"
		];
		const hash = createHash("sha256");
		hash.update(await git(record.workspace, [
			"diff",
			"--no-renames",
			"--no-ext-diff",
			"--no-color",
			mergeBase,
			...spec
		]));
		const untracked = (await git(record.workspace, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z",
			...spec
		])).split("\0").filter(Boolean).sort();
		for (const path of untracked) {
			hash.update(`\0${path}\0`);
			hash.update(await readFile(join(record.workspace, path)).catch(() => Buffer.alloc(0)));
		}
		return hash.digest("hex");
	};
	/** The record's agent-written summary, if it still describes the changes since `mergeBase`. */
	const freshDraft = async (record, mergeBase) => {
		if (record.draft === void 0 || mergeBase === void 0) return void 0;
		return await pagesFingerprint(record, mergeBase).catch(() => void 0) === record.draft.fingerprint ? record.draft : void 0;
	};
	const findRecord = (data, id) => {
		const record = data.maintains.find((candidate) => candidate.id === id);
		if (record === void 0) throw new LibraryError("unknown-workspace", `No maintenance workspace "${id}".`, 404);
		return record;
	};
	const changes = async (id) => {
		const record = await serial(async () => {
			const current = await load();
			const found = findRecord(current, id);
			if (found.closed === void 0 && found.pr !== void 0 && current.team !== void 0) {
				const host = pullHost(current.team);
				const state = host === void 0 ? "open" : await host.pullState(found.pr.number).catch(() => "open");
				if (state !== "open") {
					Object.assign(found, { closed: state });
					pullsCache = void 0;
					if (state === "merged") {
						await syncMain(current).catch((error) => {
							console.warn("[okf] could not update the base branch after a merge:", error);
						});
						await fetchBaseInto(current, found);
					}
					await save(current);
				}
			}
			return found;
		});
		const data = await load();
		let mergeBase;
		let leftover = false;
		if (record.closed !== void 0) {
			const from = await leftoverOf(data, record);
			if (from === void 0) return {
				record,
				files: [],
				uncommitted: 0
			};
			mergeBase = from;
			leftover = true;
		} else mergeBase = await git(record.workspace, [
			"merge-base",
			"HEAD",
			`origin/${baseOf(data)}`
		]);
		const tracked = parseNameStatus(await git(record.workspace, [
			"diff",
			"--name-status",
			"--no-renames",
			"-z",
			mergeBase
		]));
		const untracked = (await git(record.workspace, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z"
		])).split("\0").filter(Boolean);
		const files = [];
		for (const change of [...tracked, ...untracked.map((path) => ({
			path,
			status: "added"
		}))]) {
			let review;
			if (change.status !== "deleted" && change.path.endsWith(".md")) review = await readFile(join(record.workspace, change.path), "utf8").then((source) => reviewState(source).state, () => void 0);
			files.push({
				path: change.path,
				status: change.status,
				...review === void 0 ? {} : { review }
			});
		}
		const uncommitted = parseStatus(await git(record.workspace, [
			"status",
			"--porcelain=v1",
			"-z",
			"--untracked-files=all"
		])).length;
		const suggested = await suggestFor(leftover ? {
			...record,
			isNew: false
		} : record, files, mergeBase);
		const draft = record.draft;
		const drafted = draft === void 0 ? void 0 : {
			title: draft.title,
			summary: draft.summary,
			at: draft.at,
			...await freshDraft(record, mergeBase) === void 0 ? { stale: true } : {}
		};
		return {
			record,
			files: files.sort((a, b) => a.path.localeCompare(b.path)),
			uncommitted,
			suggested,
			...drafted === void 0 ? {} : { drafted },
			...leftover ? { leftover: true } : {}
		};
	};
	/** The dialog's prefilled title and summary: pages by title and description, captures, published pages. */
	const suggestFor = async (record, files, mergeBase) => {
		const prefix = `${record.wiki}/`;
		const own = [];
		for (const file of files) {
			if (!file.path.startsWith(prefix)) continue;
			const rel = file.path.slice(prefix.length);
			let meta = {};
			if (rel.endsWith(".md")) {
				const source = file.status === "deleted" ? mergeBase === void 0 ? void 0 : await git(record.workspace, ["show", `${mergeBase}:${file.path}`]).catch(() => void 0) : await readFile(join(record.workspace, file.path), "utf8").catch(() => void 0);
				if (source !== void 0) meta = parsePage(source).meta;
			}
			const title = text$1(meta, "title");
			const description = text$1(meta, "description");
			own.push({
				path: rel,
				status: file.status,
				...title === void 0 ? {} : { title },
				...description === void 0 ? {} : { description }
			});
		}
		const pub = publishedDir(record.wikiName);
		const published = files.filter((file) => file.path === `${pub}.md` || file.path.startsWith(`${pub}/`)).length;
		return suggestPr(record.wikiName, own, {
			...record.isNew === true ? { isNew: true } : {},
			published
		});
	};
	/**
	* A finished round's session kept editing: start the next round in the same
	* folder, carrying those edits onto a new branch from the latest base, and
	* point the session's library entry at it.
	*/
	const rollOver = async (data, finished) => {
		const was = finished.pr === void 0 ? "This round" : `Pull request #${String(finished.pr.number)}`;
		const how = finished.closed === "merged" ? "merged" : "closed";
		const open = data.maintains.find((item) => item.closed === void 0 && item.wiki === finished.wiki && item.workspace === finished.workspace);
		if (open !== void 0) {
			await options.library.put(entryFor(open));
			return {
				record: open,
				note: `${was} already ${how}; this goes to the round on ${open.branch}.`
			};
		}
		if (await leftoverOf(data, finished) === void 0) throw new LibraryError("closed", `${was} already ${how} and nothing in ${finished.wiki} changed since. Edit pages first, or press Edit wiki to start the next round in the same folder.`, 409);
		const out = {};
		const record = await newWorkspace(data, finished.wiki, finished.wikiName, false, out);
		await save(data);
		await ensureToolchain(record.workspace);
		await options.library.put(entryFor(record));
		pullsCache = void 0;
		if (out.stashed === true) throw new LibraryError("conflict", `${was} already ${how}. A new round started on ${record.branch} from the latest ${baseOf(data)}, but the edits made since clash with it, so they are kept in git stash in ${record.workspace}. Ask the session to run \`git stash pop\`, resolve the conflicts, then press Open pull request again.`, 409);
		return {
			record,
			note: `${was} already ${how}, so the edits made since went onto a new branch, ${record.branch}, from the latest ${baseOf(data)}, in a new pull request.`
		};
	};
	const openPr = (id, request) => serial(async () => {
		const data = await load();
		const team = needTeam(data);
		let record = findRecord(data, id);
		const notes = [];
		let round;
		if (record.closed !== void 0) {
			const carried = record.draft;
			const next = await rollOver(data, record);
			record = next.record;
			round = record.id;
			notes.push(next.note);
			if (carried !== void 0 && record.draft === void 0) Object.assign(record, { draft: carried });
		}
		const repo = record.workspace;
		const token = tokenFor(team.provider);
		const base = baseOf(data);
		const prefix = `${record.wiki}/`;
		await ensureToolchain(repo);
		const toolingPaths = [
			...tooling().map(([path]) => path),
			...LEGACY_TOOLING,
			...RETIRED_SKILL_FILES,
			RETIRED_VALIDATOR
		];
		const toolingChanged = parseStatus(await git(repo, [
			"status",
			"--porcelain=v1",
			"-z",
			"--untracked-files=all",
			"--",
			...toolingPaths
		]).catch(() => "")).map((change) => change.path);
		const scope = [...roundPaths(record), ...toolingChanged];
		const inScope = (path) => scope.some((item) => path === item || path.startsWith(`${item}/`));
		if (toolingChanged.length > 0) {
			notes.push(`This pull request also brings the hub's tooling up to the plugin's (${toolingChanged.length > 6 ? `${toolingChanged.slice(0, 6).join(", ")} and ${String(toolingChanged.length - 6)} more` : toolingChanged.join(", ")}). It needs a person once.`);
			if (toolingChanged.some((path) => path.startsWith(".github/wiki/workflows/"))) notes.push("The workflows under .github/wiki/workflows/ changed: copy them to .github/workflows/ again after merging, so CI runs the new toolchain.");
			const users = await isFile(join(repo, ...RETIRED_VALIDATOR.split("/"))) ? await validatorUsers(repo) : [];
			if (users.length > 0) notes.push(`${RETIRED_VALIDATOR} is retired (okf.js lint does its checks), but ${users.join(" and ")} still read${users.length === 1 ? "s" : ""} it, so it stays for now. Once the new copies from .github/wiki/workflows/ are in place, the next round removes it.`);
		}
		if (toolingChanged.some((path) => LEGACY_TOOLING.includes(path))) notes.push("scripts/okf.py is retired: the hub now uses scripts/okf.js and the skills under skills/, and AGENTS.md says so.");
		let title = request.title?.trim() ?? "";
		let summary = request.summary?.trim() ?? "";
		await git(repo, [
			"fetch",
			"--quiet",
			"origin",
			`+refs/heads/${base}:refs/remotes/origin/${base}`
		], token).catch(() => {
			notes.push(`Could not fetch origin/${base}; compared against the local copy.`);
		});
		const mergeBase = await git(repo, [
			"merge-base",
			"HEAD",
			`origin/${base}`
		]).catch(() => void 0);
		const draft = await freshDraft(record, mergeBase);
		const stamped = [];
		if (mergeBase !== void 0) {
			const pending = await changedFiles(repo, mergeBase, void 0, token);
			for (const file of pending) {
				if (!file.path.startsWith(prefix) || file.status !== "modified" || file.before === void 0 || file.after === void 0) continue;
				if (!countsAsPage(file.path.slice(prefix.length)) || file.before === file.after) continue;
				const before = reviewState(file.before);
				const after = reviewState(file.after);
				if (before.state !== "reviewed" || after.state !== "reviewed") continue;
				if (after.reviewer !== before.reviewer || after.reviewedAt !== before.reviewedAt) continue;
				await writeFile(join(repo, file.path), stampAgentEdit(file.after, options.agentActor));
				stamped.push(file.path.slice(prefix.length));
			}
		}
		const changed = parseStatus(await git(repo, [
			"status",
			"--porcelain=v1",
			"-z",
			"--untracked-files=all"
		]));
		const inside = changed.filter((change) => change.path.startsWith(prefix));
		const outside = changed.filter((change) => !inScope(change.path));
		if (outside.length > 0) notes.push(`Left out (outside ${scope.join(", ")}): ${outside.map((change) => change.path).slice(0, 20).join(", ")}`);
		const bundle = join(repo, ...record.wiki.split("/"));
		let lint$1 = "";
		let linted = false;
		if (inside.length > 0 && await exists(bundle)) {
			expandLinks(bundle);
			writeIndex(bundle);
			const report = lint(bundle);
			lint$1 = formatLint(report);
			if (report.errors.length > 0) throw new LibraryError("lint-failed", `lint failed, so nothing was committed or pushed. Ask the session to fix these, then try again:\n${lint$1.slice(0, 6e3)}`, 422);
			linted = true;
			for (const change of inside) {
				const rel = change.path.slice(prefix.length);
				if (rel === "index.md" || rel.endsWith("/index.md") || rel === "log.md" || !rel.endsWith(".md")) continue;
				const deleted = change.code.includes("D");
				const added = change.code.includes("?") || change.code.includes("A");
				const verb = rel.startsWith("sources/") ? "Ingestion" : deleted ? "Removal" : added ? "Creation" : "Update";
				let pageTitle = rel;
				if (!deleted) pageTitle = await readFile(join(repo, change.path), "utf8").then((source) => text$1(parsePage(source).meta, "title") ?? rel, () => rel);
				appendLog(bundle, `**${verb}**: [${pageTitle.replace(/[[\]]/g, "")}](${encodeURI(rel)}) — ${title || record.wikiName}`);
			}
		}
		const present = [];
		for (const item of scope) if (await git(repo, [
			"ls-files",
			"--",
			item
		]).catch(() => "") !== "" || await exists(join(repo, ...item.split("/")))) present.push(item);
		await git(repo, [
			"add",
			"-A",
			"--",
			...present
		]);
		if (draft !== void 0) {
			if (summary === "") summary = draft.summary;
			if (title === "" && record.pr === void 0) title = draft.title;
		}
		if (summary === "" || title === "" && record.pr === void 0) {
			const listing = mergeBase === void 0 ? [] : parseNameStatus(await git(repo, [
				"diff",
				"--cached",
				"--name-status",
				"--no-renames",
				"-z",
				mergeBase
			]));
			const suggested = await suggestFor(record, listing, mergeBase);
			if (summary === "") summary = suggested.summary;
			if (title === "" && record.pr === void 0) title = suggested.title;
		}
		if (await git(repo, [
			"diff",
			"--cached",
			"--name-only"
		]) !== "") {
			const identity = await git(repo, ["config", "user.email"]).catch(() => "") === "" ? /^(.*?)\s*<([^>]+)>$/.exec(options.commitAuthor) ?? [] : [];
			const who = identity.length === 3 ? [
				"-c",
				`user.name=${identity[1] ?? ""}`,
				"-c",
				`user.email=${identity[2] ?? ""}`
			] : [];
			await git(repo, [
				...who,
				"commit",
				"--quiet",
				"-m",
				`${title || `Update the ${record.wikiName} wiki`}\n\n${summary}\n\nWiki-Workspace: ${record.id}`
			]);
		}
		if ((mergeBase === void 0 ? "1" : await git(repo, [
			"rev-list",
			"--count",
			`${mergeBase}..HEAD`
		]).catch(() => "0")) === "0") throw new LibraryError("nothing-changed", `Nothing in ${record.wiki} (or its published pages) has changed yet. Ask the session to write or edit pages first.`, 409);
		const commit = await git(repo, ["rev-parse", "HEAD"]);
		const files = mergeBase === void 0 ? [] : await changedFiles(repo, mergeBase, "HEAD", token);
		const verdict = judge(record.wiki, files);
		const reasons = [...verdict.reasons];
		if (!linted && files.some((file) => file.path.startsWith(prefix))) reasons.push("lint did not run");
		if (mergeBase === void 0) reasons.push(`no common history with origin/${base}`);
		const eligible = reasons.length === 0;
		let pr;
		await git(repo, [
			"push",
			"--quiet",
			"-u",
			"origin",
			`HEAD:refs/heads/${record.branch}`
		], token);
		const host = pullHost(team);
		if (host === void 0) notes.push(`The branch ${record.branch} is pushed. Pull requests are opened automatically on GitHub and Azure DevOps only; open this one in your Git host.`);
		else if (token === void 0) notes.push(`The branch ${record.branch} is pushed, but ${host.tokenEnv} is not set, so the pull request was not opened. Set it and press Open pull request again.`);
		else {
			const body = prBody(summary, verdict.pages.map((page) => ({
				path: page.path,
				status: page.status,
				before: page.before === void 0 ? "new" : describeReview(page.before),
				after: page.after === void 0 ? "deleted" : describeReview(page.after)
			})), eligible, reasons, lint$1, [...stamped.map((path) => `Reset to an unreviewed draft because it was edited: ${path}`), ...notes], record.id);
			const opened = await host.openOrUpdate({
				title,
				body,
				head: record.branch,
				base
			});
			pr = opened;
			if (options.autoMergeLabel !== "") await host.setLabel(opened.number, options.autoMergeLabel, eligible).catch((error) => {
				notes.push(`Could not ${eligible ? "add" : "remove"} the ${options.autoMergeLabel} label: ${error.message}`);
			});
			if (host.setAutoMerge !== void 0) await host.setAutoMerge(opened.number, eligible).catch((error) => {
				notes.push(`Could not turn auto-complete ${eligible ? "on" : "off"}: ${error.message}`);
			});
			Object.assign(record, { pr: {
				number: opened.number,
				url: opened.url
			} });
		}
		Object.assign(record, { pushed: commit });
		if (draft !== void 0 && mergeBase !== void 0) {
			const fingerprint = await pagesFingerprint(record, mergeBase).catch(() => void 0);
			if (fingerprint !== void 0) Object.assign(record, { draft: {
				...draft,
				fingerprint
			} });
		}
		await save(data);
		pullsCache = void 0;
		return {
			branch: record.branch,
			commit,
			files: files.map((file) => file.path),
			eligible,
			reasons,
			pushed: true,
			...pr === void 0 ? {} : { pr },
			stamped,
			notes,
			...round === void 0 ? {} : { round }
		};
	});
	const draftPr = (folder, request) => serial(async () => {
		const title = request.title.trim().replace(/\s+/g, " ").slice(0, 200);
		const summary = request.summary.trim();
		if (title === "" || summary === "") throw new LibraryError("bad-request", "Give both a title and a summary.", 400);
		const data = await load();
		needTeam(data);
		const ofWiki = data.maintains.filter((candidate) => candidate.wiki === folder);
		const open = ofWiki.find((candidate) => candidate.closed === void 0);
		let record;
		let mergeBase;
		if (open !== void 0) {
			record = open;
			mergeBase = await git(open.workspace, [
				"merge-base",
				"HEAD",
				`origin/${baseOf(data)}`
			]).catch(() => void 0);
		} else {
			const last = ofWiki.at(-1);
			const from = last === void 0 ? void 0 : await leftoverOf(data, last);
			if (last !== void 0 && from !== void 0) {
				record = last;
				mergeBase = from;
			}
		}
		if (record === void 0 || mergeBase === void 0) throw new LibraryError("no-round", `The ${folder} wiki has no changes waiting for a pull request, so there is nothing to summarize.`, 409);
		const fingerprint = await pagesFingerprint(record, mergeBase);
		const tracked = parseNameStatus(await git(record.workspace, [
			"diff",
			"--name-status",
			"--no-renames",
			"-z",
			mergeBase,
			"--",
			record.wiki
		]));
		const untracked = (await git(record.workspace, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z",
			"--",
			record.wiki
		])).split("\0").filter(Boolean);
		const at = (/* @__PURE__ */ new Date()).toISOString();
		Object.assign(record, { draft: {
			title,
			summary,
			at,
			fingerprint
		} });
		await save(data);
		return {
			id: record.id,
			folder,
			at,
			files: tracked.length + untracked.length,
			...record.pr === void 0 || record.closed !== void 0 ? {} : { pr: record.pr }
		};
	});
	const attach = async (folder) => {
		const detail = await wiki(folder);
		const data = await load();
		needTeam(data);
		return options.library.put({
			id: `team-main-${wikiSlug(folder.replaceAll("/", "-")) || "wiki"}`,
			name: detail.wiki.name,
			teamWiki: folder,
			root: join(canonical(mainDir), ...folder.split("/")),
			origin: { kind: "local" },
			addedAt: data.team?.connectedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
			fetchedAt: data.refreshedAt ?? (/* @__PURE__ */ new Date()).toISOString()
		});
	};
	const setupHub = () => serial(async () => {
		const data = await load();
		const team = needTeam(data);
		const token = tokenFor(team.provider);
		const base = baseOf(data);
		if (options.hubTemplate === void 0) throw new LibraryError("no-template", "This build has no hub template.", 500);
		if (await git(mainDir, [
			"ls-remote",
			"--heads",
			"origin"
		], token) !== "") {
			await syncMain(data);
			await save(data);
			throw new LibraryError("not-empty", "The repository is not empty any more, so it was not set up. Refresh to see what it holds.", 409);
		}
		const temp = join(options.dir, `setup.${randomBytes(3).toString("hex")}.tmp`);
		try {
			await mkdir(temp, { recursive: true });
			await git(temp, ["init", "--quiet"]);
			await git(temp, [
				"checkout",
				"--quiet",
				"-b",
				base
			]);
			await cp(options.hubTemplate.dir, temp, { recursive: true });
			for (const [path, source] of Object.entries(options.hubTemplate.files)) {
				const target = join(temp, ...path.split("/"));
				await mkdir(join(target, ".."), { recursive: true });
				await copyFile(source, target);
			}
			await git(temp, ["add", "-A"]);
			const identity = await git(temp, ["config", "user.email"]).catch(() => "") === "" ? /^(.*?)\s*<([^>]+)>$/.exec(options.commitAuthor) ?? [] : [];
			const who = identity.length === 3 ? [
				"-c",
				`user.name=${identity[1] ?? ""}`,
				"-c",
				`user.email=${identity[2] ?? ""}`
			] : [];
			await git(temp, [
				...who,
				"commit",
				"--quiet",
				"-m",
				`Set up the team wiki hub\n\nAGENTS.md with an empty project registry, ${options.okfScript} (the OKF toolchain),\nthe skills under skills/, published/Projects/,\nand the auto-merge checker and workflows under .github/wiki/.`
			]);
			await git(temp, [
				"push",
				"--quiet",
				team.url,
				`HEAD:refs/heads/${base}`
			], token);
		} finally {
			await rm(temp, {
				recursive: true,
				force: true
			});
		}
		await syncMain(data);
		statsCache.clear();
		pullsCache = void 0;
		await save(data);
		return status();
	});
	/**
	* kb-publish: render the project's bundle (as it is in its maintenance
	* workspace, made when there is none) into published/Projects/, then open or
	* update the workspace's pull request. A published change always needs a person.
	*/
	const publish = async (folder) => {
		const prepared = await serial(async () => {
			const data = await load();
			const team = needTeam(data);
			const project = (await projectsIn(mainDir, team)).find((candidate) => candidate.folder === folder);
			if (project === void 0) throw new LibraryError("unknown-wiki", `There is no project wiki at ${folder}. Refresh, or create it.`, 404);
			let record = await openRecordOf(data, folder);
			let created = false;
			if (record === void 0) {
				if (!await exists(join(mainDir, ...folder.split("/")))) throw new LibraryError("unknown-wiki", `${folder} is registered but not in the repository yet.`, 404);
				record = await newWorkspace(data, folder, project.name, false);
				await save(data);
				created = true;
			}
			const bundle = join(record.workspace, ...folder.split("/"));
			const files = [];
			const walk = async (dir, rel) => {
				for (const entry of await readdir(dir, { withFileTypes: true })) {
					if (entry.name.startsWith(".")) continue;
					const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
					if (entry.isDirectory()) await walk(join(dir, entry.name), path);
					else if (entry.isFile()) files.push({
						path,
						source: entry.name.endsWith(".md") ? await readFile(join(dir, entry.name), "utf8") : ""
					});
				}
			};
			try {
				writeIndex(bundle);
			} catch (error) {
				console.warn("[okf] index failed before publishing; rendering the index as it is:", error);
			}
			await walk(bundle, "");
			const rendered = renderBundle(files, {
				name: project.name,
				folder,
				hubWeb: webUrl(team.url),
				branch: baseOf(data),
				...project.summary === void 0 ? {} : { summary: project.summary },
				...project.owner === void 0 ? {} : { owner: project.owner },
				repos: await roundRepos(data, record)
			});
			await rm(join(record.workspace, ...rendered.dir.split("/")), {
				recursive: true,
				force: true
			});
			await rm(join(record.workspace, ...rendered.landing.split("/")), { force: true });
			for (const page of rendered.pages) {
				const target = join(record.workspace, ...page.path.split("/"));
				await mkdir(join(target, ".."), { recursive: true });
				await writeFile(target, page.content);
			}
			await options.library.put(entryFor(record));
			const pending = await git(record.workspace, [
				"status",
				"--porcelain",
				"--untracked-files=all",
				"--",
				rendered.dir,
				rendered.landing
			]);
			return {
				record,
				created,
				dir: rendered.dir,
				pages: rendered.pages.length,
				skipped: rendered.skipped,
				...pending === "" ? { unchanged: true } : {}
			};
		});
		const { record } = prepared;
		if (prepared.unchanged === true) return prepared;
		try {
			const pr = await openPr(record.id, {
				...record.pr === void 0 ? { title: `Publish ${record.wikiName} to the wiki` } : {},
				summary: `Renders \`${record.wiki}/\` into \`${prepared.dir}/\` for the Azure DevOps wiki. A person reviews published pages before they are synced.`
			});
			const fresh = (await load()).maintains.find((item) => item.id === record.id) ?? record;
			return {
				...prepared,
				record: fresh,
				pr
			};
		} catch (error) {
			if (error instanceof LibraryError && error.code === "nothing-changed") return {
				...prepared,
				unchanged: true
			};
			return {
				...prepared,
				prError: error.message
			};
		}
	};
	const wikiAt = async (path) => {
		const data = await load();
		if (data.team === void 0) return void 0;
		const here = fold(canonical(path));
		const inside = (dir) => {
			const root = fold(canonical(dir));
			return here === root || here.startsWith(`${root}${sep}`);
		};
		const open = data.maintains.find((record) => record.closed === void 0 && inside(record.workspace));
		if (open !== void 0) return open.wiki;
		const folders = /* @__PURE__ */ new Set([...(await projectsIn(mainDir, data.team)).map((project) => project.folder), ...data.maintains.map((record) => record.wiki)]);
		for (const folder of folders) if (inside(workspaceDirOf(folder))) return folder;
	};
	return {
		status,
		connect,
		refresh,
		wiki,
		pulls,
		create,
		maintain: openRound,
		changes,
		openPr,
		draftPr,
		attach,
		publish,
		setupHub,
		initialize,
		sync,
		setRepos,
		review,
		wikiAt,
		discard,
		reset: resetAll
	};
}
/**
* The `TOOLCHAIN_VERSION` a toolchain declares (okf.js in its banner, the retired okf.py as a constant).
* @param source - the script.
* @returns the version (a date such as `2026.11.23`), or undefined when it declares none.
*/
function toolchainVersion(source) {
	return /^(?:\/\/ okf\.js )?TOOLCHAIN_VERSION\s*=\s*["']([\w.-]+)["']/m.exec(source)?.[1];
}
/**
* A hub AGENTS.md with its rules (everything above `## Project registry`)
* taken from the template, and its registry kept as it is.
* @param current - the hub's AGENTS.md.
* @param template - the plugin's template AGENTS.md.
* @returns the new text; the current one when either has no registry heading.
*/
function withAgentRules(current, template) {
	const heading = /^## Project registry\s*$/m;
	const mine = heading.exec(current);
	const theirs = heading.exec(template);
	if (mine === null || theirs === null) return current;
	return template.slice(0, theirs.index) + current.slice(mine.index);
}
/**
* Compare two dotted versions numerically, part by part.
* @param a - one version.
* @param b - the other.
* @returns negative, zero or positive as a is older, the same or newer.
*/
function compareVersions(a, b) {
	const left = a.split(/[.-]/).map(Number);
	const right = b.split(/[.-]/).map(Number);
	for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
		const diff = (Number.isFinite(left[index]) ? left[index] ?? 0 : 0) - (Number.isFinite(right[index]) ? right[index] ?? 0 : 0);
		if (diff !== 0) return diff;
	}
	return 0;
}
/**
* Whether two remote URLs name the same repository: the same after dropping
* a user name (Azure DevOps clone URLs carry `org@`), a trailing `.git` or
* slash, and the case of the host (and, on Azure DevOps, of the whole path,
* which it treats case-insensitively).
* @param a - one URL.
* @param b - the other.
* @returns whether they match.
*/
function sameRemote(a, b) {
	const norm = (value) => {
		const text = value.trim();
		try {
			const url = new URL(text);
			const host = url.hostname.toLowerCase();
			const path = decodeURIComponent(url.pathname).replace(/\/+$/, "").replace(/\.git$/, "");
			const azure = host === "dev.azure.com" || host.endsWith(".visualstudio.com");
			return `${url.protocol}//${host}${url.port === "" ? "" : `:${url.port}`}${azure ? path.toLowerCase() : path}`;
		} catch {
			const scp = /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(text);
			return scp === null ? text : `${(scp[1] ?? "").toLowerCase()}:${(scp[2] ?? "").replace(/\/+$/, "").replace(/\.git$/, "")}`;
		}
	};
	return a.trim() !== "" && norm(a) === norm(b);
}
/**
* Rename a folder, retrying briefly while Windows reports it in use.
* @param from - the folder.
* @param to - the new name.
* @returns false when it stayed locked (EBUSY, EPERM or EACCES after the retries).
* @throws {Error} any other failure.
*/
async function renameUnlessLocked(from, to) {
	for (let attempt = 0;; attempt += 1) try {
		await rename(from, to);
		return true;
	} catch (error) {
		if (![
			"EBUSY",
			"EPERM",
			"EACCES"
		].includes(String(error.code))) throw error;
		if (attempt >= 4) return false;
		await new Promise((done) => {
			setTimeout(done, 250);
		});
	}
}
/**
* A path in the form two spellings of one folder share: case-folded on
* Windows, whose file system ignores case.
* @param path - a canonical path.
* @returns the comparable path.
*/
function fold(path) {
	return process.platform === "win32" ? path.toLowerCase() : path;
}
/**
* The pull request description.
* @param summary - what changed, in a sentence.
* @param pages - each changed page with its review state before and after.
* @param eligible - the auto-merge verdict.
* @param reasons - why it needs a person.
* @param lint - lint output.
* @param notes - anything the run noticed.
* @param workspace - the maintenance workspace id.
* @returns markdown.
*/
function prBody(summary, pages, eligible, reasons, lint, notes, workspace) {
	return [
		summary,
		"",
		"### Pages",
		"",
		"| Page | Change | Before | After |",
		"|---|---|---|---|",
		...pages.length === 0 ? ["| (none) | | | |"] : pages.map((page) => `| \`${page.path}\` | ${page.status} | ${page.before} | ${page.after} |`),
		"",
		"### Auto-merge",
		"",
		eligible ? "Eligible: lint passed and every page touched was unreviewed. CI re-checks this before merging." : `Needs a person:\n${reasons.map((reason) => `- ${reason}`).join("\n")}`,
		"",
		"Pages written by the agent are unreviewed drafts. A person marks a page reviewed with Mark reviewed on the Team Wiki page, which records `verified: { by: \"human:<id>\", at: <date-time> }`, sets `status: stable` (removing a `needs-review` tag) and a `stale_after` date. A review counts only while it is not older than the page's `generated.at` (OKF v0.3).",
		...lint === "" ? [] : [
			"",
			"<details><summary>lint</summary>",
			"",
			"```",
			lint.slice(0, 4e3),
			"```",
			"</details>"
		],
		...notes.length === 0 ? [] : ["", ...notes.map((note) => `> ${note}`)],
		"",
		`<!-- dsh-okf team-wiki workspace=${workspace} eligible=${String(eligible)} -->`
	].join("\n");
}
//#endregion
//#region src/host/tools.ts
/**
* Model tools for wiki upkeep: Sync from code and Open pull request, the same
* two steps the Team Wiki page runs, so a DSH automation task (a
* Schedule reminder in a session in the project's maintenance workspace) can
* keep a project wiki in step with its code:
*
*   wiki_sync_from_code  →  the agent edits the pages it names  →  wiki_open_pr
*
* and `wiki_pr_draft`, with which the session's agent writes the pull request
* title and summary from what it changed (the Open pull request dialog
* prefills it, and its Ask the agent button asks for it).
*
* Both call the Team service directly; nothing here duplicates its git or
* pull request work. A quiet day costs one `git ls-remote`.
*
* @module
*/
/** The tool names, for the README and the smoke test. */
const TOOL_NAMES = {
	sync: "wiki_sync_from_code",
	openPr: "wiki_open_pr",
	draft: "wiki_pr_draft"
};
/** Where each repository is, e.g. `commit 1234567890`, or with names when there are several. */
function commitsOf(repos) {
	return repos.length === 1 ? `commit ${(repos[0]?.to ?? "").slice(0, 10)}` : repos.map((repo) => `${repoLabel(repo.repo)} at ${repo.to.slice(0, 10)}`).join(", ");
}
/** What moved, one phrase per repository. */
function movedText(repos) {
	const [only] = repos;
	if (repos.length === 1) return `The code moved from ${(only?.from ?? "").slice(0, 10)} to ${(only?.to ?? "").slice(0, 10)}`;
	return `The project's code: ${repos.map((repo) => `${repoLabel(repo.repo)} ${repo.state === "new" ? `is read through (at ${repo.to.slice(0, 10)})` : repo.state === "same" ? "has not changed" : `moved from ${(repo.from ?? "").slice(0, 10)} to ${repo.to.slice(0, 10)}`}`).join("; ")}`;
}
/** A JSON object schema with string properties. */
function stringsSchema(properties, required = []) {
	return {
		type: "object",
		properties: Object.fromEntries(Object.entries(properties).map(([key, description]) => [key, {
			type: "string",
			description
		}])),
		...required.length === 0 ? {} : { required: [...required] },
		additionalProperties: false
	};
}
/**
* Read the optional string arguments a tool declares.
* @param args - the model's arguments.
* @param keys - the declared keys.
* @returns the present, non-blank values, trimmed.
* @throws {Error} on anything that is not an object of strings.
*/
function strings$1(args, keys) {
	if (args === void 0 || args === null) return {};
	if (typeof args !== "object" || Array.isArray(args)) throw new Error("Arguments must be an object.");
	const out = {};
	for (const [key, value] of Object.entries(args)) {
		if (!keys.includes(key)) throw new Error(`Unknown argument "${key}". Allowed: ${keys.join(", ")}.`);
		if (value === void 0 || value === null) continue;
		if (typeof value !== "string") throw new Error(`"${key}" must be a string.`);
		if (value.trim() !== "") out[key] = value.trim();
	}
	return out;
}
/** A value as lossless JSON: no `undefined` fields. */
function plain(value) {
	return JSON.parse(JSON.stringify(value));
}
/** One text block. */
function text(value) {
	return [{
		type: "text",
		text: value
	}];
}
/**
* Which project wiki a call means: the one it names, else the one whose
* maintenance workspace the session runs in, else the only one there is.
* @param team - the Team service.
* @param named - the `folder` argument.
* @param exec - the call, for the session's working directory.
* @returns the wiki folder.
* @throws {Error} naming the choices when it cannot tell.
*/
async function wikiOf(team, named, exec) {
	const status = await team.status();
	if (status.team === void 0) throw new Error("No team wiki repository is connected. Connect one on the Wiki Workbench page first.");
	const folders = status.wikis.filter((wiki) => wiki.missing !== true).map((wiki) => wiki.folder);
	if (named !== void 0) {
		const folder = named.replace(/^\/+|\/+$/g, "");
		if (!folders.includes(folder)) throw new Error(`There is no project wiki "${named}". Project wikis: ${folders.join(", ") || "(none)"}.`);
		return folder;
	}
	const cwd = exec.agent?.session.header.cwd;
	const here = cwd === void 0 ? void 0 : await team.wikiAt(cwd);
	if (here !== void 0) return here;
	if (folders.length === 1 && folders[0] !== void 0) return folders[0];
	throw new Error(`Name the project wiki with "folder". Project wikis: ${folders.join(", ") || "(none)"}.`);
}
/**
* The two tools.
* @param team - the Team service.
* @returns the definitions to register.
*/
function wikiTools(team) {
	return [
		{
			name: TOOL_NAMES.sync,
			description: [
				"Team Wiki: Sync from code. Checks whether a project's code repositories (one or several) have commits its wiki does not reflect yet.",
				"If not, answers status \"up-to-date\" and there is nothing to do.",
				"If so, it prepares the project's maintenance workspace (a wiki branch, the code checked out read-only under .code/) and answers status \"task\" with the workspace and a task listing the changed code and the wiki pages that cite it.",
				"Do that task: edit the pages in the workspace, run the lint it names, then call wiki_open_pr.",
				"\"folder\" is the wiki folder in the hub (e.g. \"payments\"); omit it in a session that runs in that wiki's maintenance workspace."
			].join(" "),
			parameters: stringsSchema({ folder: "Project wiki folder in the hub, e.g. \"payments\". Optional in its maintenance workspace." }),
			output: {
				schema: { type: "object" },
				render: (_args, value) => {
					const answer = value;
					if (answer.status === "up-to-date") return text(`The ${answer.folder} wiki already reflects the code (${commitsOf(answer.repos)}). Nothing to do.`);
					if (answer.status === "nothing-to-do") return text(`The ${answer.folder} wiki records ${commitsOf(answer.repos)} now, and no page needs changing. Nothing to do.`);
					return text([
						answer.readThrough ? `The ${answer.wiki} wiki records no code commit it can diff from, so this is a full read-through of the code (${commitsOf(answer.repos)}).` : `${movedText(answer.repos)}: ${String(answer.files)} files changed, ${String(answer.pages)} wiki pages cite them.`,
						`Workspace: ${answer.workspace} (branch ${answer.branch}). Paths in the task are relative to it.`,
						`When the pages are done, call ${TOOL_NAMES.openPr} with folder "${answer.folder}".`,
						"",
						answer.task
					].join("\n"));
				}
			},
			async execute(args, exec) {
				const folder = await wikiOf(team, strings$1(args, ["folder"]).folder, exec);
				const answer = await team.sync(folder);
				if (!("record" in answer)) return plain({
					status: "up-to-date",
					folder,
					repos: [...answer.repos]
				});
				const info = answer.sync;
				const task = answer.initialize?.prompt;
				if (info === void 0 || task === void 0) {
					if (answer.initializeError !== void 0) throw new Error(answer.initializeError);
					return plain({
						status: "nothing-to-do",
						folder,
						workspace: answer.workspace,
						repos: [...info?.repos ?? []]
					});
				}
				if (info.upToDate === true) return plain({
					status: "up-to-date",
					folder,
					repos: [...info.repos]
				});
				return plain({
					status: "task",
					folder,
					wiki: answer.record.wikiName,
					workspace: answer.workspace,
					branch: answer.record.branch,
					readThrough: info.fallback === true,
					repos: [...info.repos],
					files: info.files,
					pages: info.pages,
					task
				});
			}
		},
		{
			name: TOOL_NAMES.openPr,
			description: [
				"Team Wiki: Open pull request. Commits the project wiki's maintenance workspace (marking pages the agent wrote as unreviewed drafts), runs the OKF toolchain's lint, pushes the wiki branch and opens or updates its pull request on the hub.",
				"Call it after finishing the task wiki_sync_from_code gave. If lint fails nothing is pushed: fix what it reports and call it again.",
				"A person reviews and merges the pull request; this tool never merges."
			].join(" "),
			parameters: stringsSchema({
				folder: "Project wiki folder in the hub, e.g. \"payments\". Optional in its maintenance workspace.",
				title: "Pull request title. Default: the one saved with wiki_pr_draft, else one written from the changed pages.",
				summary: "What changed and why, for the pull request description. Default: the one saved with wiki_pr_draft."
			}),
			output: {
				schema: { type: "object" },
				render: (_args, value) => {
					const answer = value;
					switch (answer.status) {
						case "opened": return text([`${answer.reused ? "Updated" : "Opened"} pull request #${String(answer.number)}: ${answer.url}`, `${String(answer.files.length)} files on ${answer.branch}. ${answer.eligible ? "Eligible for auto-merge once CI agrees." : `Needs a person: ${answer.reasons.join("; ")}`}`].join("\n"));
						case "pushed": return text(`Pushed ${answer.branch} (${String(answer.files.length)} files), but no pull request was opened: ${answer.note}`);
						case "nothing-changed": return text(`Nothing in the ${answer.folder} wiki has changed, so there is no pull request to open.`);
						case "no-round": return text(`The ${answer.folder} wiki has no open maintenance round. Call ${TOOL_NAMES.sync} first.`);
					}
				}
			},
			async execute(args, exec) {
				const input = strings$1(args, [
					"folder",
					"title",
					"summary"
				]);
				const folder = await wikiOf(team, input.folder, exec);
				const record = (await team.status()).maintains.find((item) => item.wiki === folder);
				if (record === void 0) return plain({
					status: "no-round",
					folder
				});
				try {
					const answer = await team.openPr(record.id, {
						...input.title === void 0 ? {} : { title: input.title },
						...input.summary === void 0 ? {} : { summary: input.summary }
					});
					if (answer.pr === void 0) return plain({
						status: "pushed",
						folder,
						branch: answer.branch,
						files: [...answer.files],
						note: answer.notes.join(" ") || "the hub host did not open one"
					});
					return plain({
						status: "opened",
						folder,
						number: answer.pr.number,
						url: answer.pr.url,
						reused: answer.pr.reused,
						eligible: answer.eligible,
						reasons: [...answer.reasons],
						files: [...answer.files],
						branch: answer.branch
					});
				} catch (error) {
					if (error instanceof LibraryError && error.code === "nothing-changed") return plain({
						status: "nothing-changed",
						folder
					});
					throw error;
				}
			}
		},
		{
			name: TOOL_NAMES.draft,
			description: [
				"Team Wiki: write the pull request title and summary for a project wiki's pending changes. The Open pull request dialog prefills what you give here (the person can still edit it), and Open pull request uses it when nothing is typed.",
				"Call it when you finish a set of wiki edits, before telling the user to press Open pull request, and whenever the user asks for the pull request summary.",
				"First look at what actually changed (git status and git diff in the maintenance workspace, against the wiki branch's base), then describe the content changes: what each page now says that it did not, and why. Do not just list file names.",
				"It does not commit, push or open anything. Call it again after further edits: a summary written before the pages changed is shown as out of date."
			].join(" "),
			parameters: stringsSchema({
				folder: "Project wiki folder in the hub, e.g. \"payments\". Optional in its maintenance workspace.",
				title: "Pull request title: one line, under 70 characters, saying what changed (e.g. \"Payments: document refunds and multi-currency\").",
				summary: "Pull request description in Markdown: a short lead sentence, then the changes in content grouped by page or topic, with the reason for each where known."
			}, ["title", "summary"]),
			output: {
				schema: { type: "object" },
				render: (_args, value) => {
					const answer = value;
					return text(`Saved the pull request title and summary for the ${answer.folder} wiki (${String(answer.files)} changed files). ${answer.pr === void 0 ? "The Open pull request dialog prefills them." : `They go to pull request #${String(answer.pr)} on the next Open pull request.`}`);
				}
			},
			async execute(args, exec) {
				const input = strings$1(args, [
					"folder",
					"title",
					"summary"
				]);
				if (input.title === void 0 || input.summary === void 0) throw new Error("Give both \"title\" and \"summary\".");
				const folder = await wikiOf(team, input.folder, exec);
				const answer = await team.draftPr(folder, {
					title: input.title,
					summary: input.summary
				});
				return plain({
					status: "saved",
					folder,
					files: answer.files,
					...answer.pr === void 0 ? {} : { pr: answer.pr.number }
				});
			}
		}
	];
}
//#endregion
//#region src/types/okf.ts
/** Route prefix shared by both halves. */
const API_BASE = "/api/okf";
/** Every exact route the Host registers. */
const ROUTES = {
	/** GET: `{ entries, libraryDir }`. */
	library: `${API_BASE}/library`,
	/** POST `FetchRequest`: clone a remote into the library. */
	fetch: `${API_BASE}/fetch`,
	/** POST `{ id }`: pull the latest commit of a git entry. */
	update: `${API_BASE}/update`,
	/** POST `AddLocalRequest`: register a bundle already on disk. */
	addLocal: `${API_BASE}/add-local`,
	/** POST `PickFolderRequest`: open the system folder dialog on the Host's machine. */
	pickFolder: `${API_BASE}/pick-folder`,
	/** POST `{ path }`: what a folder chosen in DSH's own folder dialog holds (`PickFolderAnswer`). */
	folderKind: `${API_BASE}/folder-kind`,
	/** POST `{ id }`: make a bundle editable in place, in a workspace of its own. */
	editWorkspace: `${API_BASE}/edit-workspace`,
	/** POST `{ id, deleteFiles? }`: forget an entry. */
	remove: `${API_BASE}/remove`,
	/** GET `?id=`: the bundle summary. */
	bundle: `${API_BASE}/bundle`,
	/** GET `?id=&path=`: one page. */
	page: `${API_BASE}/page`,
	/** GET `?id=`: the bundle's link graph (`GraphAnswer`). */
	graph: `${API_BASE}/graph`,
	/** POST `OpenFileRequest`: open a bundle file (a workbook, PDF, image kept under sources/) with its default app on the Host's machine. */
	openFile: `${API_BASE}/open-file`,
	/** GET `?id=&path=`: the same file as a browser download; HEAD checks that it is there. */
	file: `${API_BASE}/file`,
	/** GET `?sessionId=`: the selection, or null. POST `{ sessionId, bundleId|null }`: set or clear it. */
	session: `${API_BASE}/session`,
	team: `${API_BASE}/team`,
	teamConnect: `${API_BASE}/team/connect`,
	teamRefresh: `${API_BASE}/team/refresh`,
	teamWiki: `${API_BASE}/team/wiki`,
	teamPulls: `${API_BASE}/team/pulls`,
	teamCreate: `${API_BASE}/team/create`,
	teamMaintain: `${API_BASE}/team/maintain`,
	teamPublish: `${API_BASE}/team/publish`,
	teamDiscard: `${API_BASE}/team/discard`,
	teamReset: `${API_BASE}/team/reset`,
	teamSetup: `${API_BASE}/team/setup`,
	teamInitialize: `${API_BASE}/team/initialize`,
	teamSync: `${API_BASE}/team/sync`,
	teamRepos: `${API_BASE}/team/repos`,
	teamReview: `${API_BASE}/team/review`,
	teamChanges: `${API_BASE}/team/changes`,
	teamOpenPr: `${API_BASE}/team/open-pr`,
	teamAttach: `${API_BASE}/team/attach`
};
//#endregion
//#region src/host/graph.ts
/**
* The link graph of one bundle, for the Wiki graph tab in DSH's right sidebar.
*
* Nodes are the bundle's pages (reserved `index.md` / `log.md` and the root
* SCHEMA.md left out: they link to everything and would hide the structure), pages that are linked to
* but not written yet, and the `sources` a page cites. Edges are Markdown links
* between pages (`/`-rooted from the bundle root or relative to the page,
* `[[wiki-link]]` shorthand resolved like `okf.js links` does), `superseded_by`,
* and page → source citations.
*
* The idea follows Knowledge Compiler's vault-graph (link graph, epistemic
* edges, spotlight on neighbours); no code is taken from it.
*
* @module
*/
/** Past this many pages the graph lists the first ones only. */
const GRAPH_PAGE_CAP = 1500;
const LINK_RE = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
const RESERVED = /* @__PURE__ */ new Set(["index.md", "log.md"]);
/**
* Remove fenced blocks and inline code, so example links are not graphed.
* @param body - markdown.
* @returns the prose.
*/
function stripCode(body) {
	return body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "").replace(/`[^`\n]*`/g, "");
}
/**
* A bundle-relative path with forward slashes and no leading slash.
* @param root - the bundle root.
* @param path - an absolute path.
* @returns e.g. `concepts/foo.md`, or undefined when outside the bundle.
*/
function inBundle(root, path) {
	const r = relative(root, path);
	if (r === "" || r.startsWith("..") || resolve(root, r) !== path) return void 0;
	return r.split(sep).join("/");
}
/**
* A short label for a cited URL: its last path segment and host.
* @param url - the resource.
* @returns the label.
*/
function urlLabel(url) {
	try {
		const parsed = new URL(url);
		const last = parsed.pathname.split("/").filter((part) => part !== "").at(-1);
		return last === void 0 ? parsed.host : `${decodeURIComponent(last)} · ${parsed.host}`;
	} catch {
		return url;
	}
}
/**
* Build the graph of a bundle.
* @param entry - the library entry.
* @param now - the time `stale_after` is checked against.
* @returns nodes, edges and a stamp that changes when any page does.
*/
function bundleGraph(entry, now = Date.now()) {
	const root = resolve(entry.root);
	const files = markdownFiles(root).filter((path) => !RESERVED.has(path.split(sep).at(-1) ?? "") && path !== resolve(root, "SCHEMA.md"));
	const truncated = files.length > GRAPH_PAGE_CAP;
	const pages = files.slice(0, GRAPH_PAGE_CAP);
	const nodes = /* @__PURE__ */ new Map();
	const edges = /* @__PURE__ */ new Map();
	let stamp = `${String(pages.length)}`;
	const loaded = [];
	for (const path of pages) {
		const id = inBundle(root, path);
		if (id === void 0) continue;
		let source = "";
		try {
			stamp += `|${id}:${String(statSync(path).mtimeMs)}`;
			source = readFileSync(path, "utf8");
		} catch {}
		const { meta, body } = parsePage(source);
		const tags = list(meta, "tags");
		const stage = pageStage({
			status: text$1(meta, "status"),
			lifecycle: text$1(meta, "lifecycle"),
			tags,
			path: id
		});
		const stale = stage === "active" && freshness(text$1(meta, "stale_after"), now) === "stale";
		const review = reviewState(source);
		const name = id.split("/").at(-1) ?? id;
		const type = text$1(meta, "type");
		const description = text$1(meta, "description");
		nodes.set(id, {
			id,
			kind: "page",
			title: text$1(meta, "title") ?? /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? name.replace(/\.md$/i, ""),
			...type === void 0 ? {} : { type },
			...description === void 0 ? {} : { description },
			...stage === void 0 ? {} : { stage: stale ? "needs_review" : stage },
			reviewed: review.state === "reviewed",
			...tags.length === 0 ? {} : { tags }
		});
		loaded.push({
			id,
			path,
			body,
			source,
			meta
		});
	}
	const byKey = /* @__PURE__ */ new Map();
	for (const node of nodes.values()) for (const key of /* @__PURE__ */ new Set([(node.id.split("/").at(-1) ?? "").replace(/\.md$/i, "").toLowerCase(), node.title.trim().toLowerCase()])) if (key !== "") byKey.set(key, [...byKey.get(key) ?? [], node.id]);
	const edge = (from, to, kind) => {
		if (from === to) return;
		const key = `${kind}\u0000${from}\u0000${to}`;
		if (!edges.has(key)) edges.set(key, {
			from,
			to,
			kind
		});
	};
	const pageTarget = (target, from) => {
		const absolute = resolveTarget(target, from, root);
		if (absolute === void 0 || !absolute.toLowerCase().endsWith(".md")) return void 0;
		const id = inBundle(root, absolute);
		if (id === void 0 || RESERVED.has(id.split("/").at(-1) ?? "")) return void 0;
		if (!nodes.has(id)) nodes.set(id, {
			id,
			kind: "missing",
			title: (id.split("/").at(-1) ?? id).replace(/\.md$/i, ""),
			reviewed: false
		});
		return id;
	};
	for (const page of loaded) {
		const prose = stripCode(page.body);
		for (const match of prose.matchAll(LINK_RE)) {
			const to = pageTarget(match[1] ?? "", page.path);
			if (to !== void 0) edge(page.id, to, "link");
		}
		for (const match of prose.matchAll(WIKILINK_RE)) {
			const wanted = (match[1] ?? "").trim();
			const to = wanted.includes("/") || wanted.toLowerCase().endsWith(".md") ? pageTarget(wanted.startsWith("/") ? wanted : `/${wanted}`, page.path) : byKey.get(wanted.toLowerCase())?.length === 1 ? byKey.get(wanted.toLowerCase())?.[0] : void 0;
			if (to !== void 0) edge(page.id, to, "link");
		}
		const superseded = text$1(page.meta, "superseded_by");
		if (superseded !== void 0) {
			const to = pageTarget(superseded, page.path);
			if (to !== void 0) edge(page.id, to, "supersedes");
		}
		for (const cited of sourceEntries(page.source)) {
			const local = localSource(cited.resource, page.path, root);
			const inside = local === void 0 ? void 0 : inBundle(root, local);
			let id;
			let title;
			if (inside !== void 0 && inside.toLowerCase().endsWith(".md") && nodes.has(inside)) {
				edge(page.id, inside, "source");
				continue;
			}
			if (inside !== void 0) {
				id = inside;
				title = cited.title ?? inside.split("/").at(-1) ?? inside;
			} else if (local !== void 0) {
				id = `file:${local}`;
				title = cited.title ?? local.split(/[\\/]/).at(-1) ?? local;
			} else {
				id = `url:${cited.resource}`;
				title = cited.title ?? urlLabel(cited.resource);
			}
			if (!nodes.has(id)) nodes.set(id, {
				id,
				kind: "source",
				title,
				resource: cited.resource,
				reviewed: false
			});
			edge(page.id, id, "source");
		}
	}
	return {
		bundleId: entry.id,
		name: entry.name,
		root: entry.root,
		nodes: [...nodes.values()],
		edges: [...edges.values()],
		truncated,
		stamp: String(hash(stamp))
	};
}
/**
* A small non-cryptographic string hash (FNV-1a), for the change stamp.
* @param value - the text.
* @returns a 32-bit unsigned number.
*/
function hash(value) {
	let h = 2166136261;
	for (let i = 0; i < value.length; i++) {
		h ^= value.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return h;
}
//#endregion
//#region src/index.ts
/**
* Host half of the OKF bundle plugin.
*
* - Routes (exact Fetch routes on Connection's `/api` channel, so its Host/Origin
*   fence and browser-cookie check run first): list the library, fetch a bundle
*   from a git or Azure DevOps remote, update it, add a local folder, remove an
*   entry, read a bundle's catalog and pages, and get/set the bundle of a session.
* - Team Wiki routes (`/api/okf/team/*`, see `host/team.ts`): the team wiki
*   repository's project wikis with review counts, their open pull requests and
*   auto-merge verdicts, New project wiki, Maintain (a clone on a wiki branch
*   that becomes a DSH Workspace), and Open pull request.
* - A system-prompt context that tells the model which bundle its session uses,
*   where its folder is, and what its catalog holds. The model reads the pages
*   with the Harness's own file tools.
* - The OKF skills okf-generate and okf-consume (`skills/`, vendored
*   unchanged by `scripts/sync-skills.mjs`, see `host/skills.ts`) as a DSH
*   skill provider, reached through `ctx.inject(['skills'])`, so
*   `/okf-generate` and `/okf-consume` work without copying them anywhere.
* - The OKF toolchain (`okf/toolchain.ts`, built as `lib/okf.js`): Open pull
*   request runs it in-process, and wiki repositories carry it as `scripts/okf.js`.
* - Two model tools, `wiki_sync_from_code` and `wiki_open_pr` (see
*   `host/tools.ts`), so an automation task can run Sync from code and Open
*   pull request without the page. Reached through `ctx.inject(['tools'])`.
*
* `connection` is the only hard dependency. `systemPrompt` is reached through
* `ctx.inject`, so the library and preview keep working even if a Harness build
* does not expose it to an out-of-tree plugin.
*
* Routes use `connection.fetch.register`, not `connection.rpc.handle`: under
* the Harness's strict injection `rpc.handle` throws for an out-of-tree plugin
* (see dsh-claude-usage's README).
*
* @module @local/dsh-okf
*/
/** The Host service this half cannot work without. */
const inject = ["connection"];
/**
* The DSH home folder, as `@deepseek-ai/dsh-home-paths` resolves it without
* config: `$DSH_HOME` (blank means unset), else `~/.dsh`.
* @returns the folder.
*/
function dshHome() {
	const env = process.env.DSH_HOME?.trim();
	return env === void 0 || env === "" ? join(homedir(), ".dsh") : env;
}
/**
* The shared agent home DSH scans for skills: `$DSH_AGENTS_HOME`, else `~/.agents`.
* @returns the folder.
*/
function agentsHome() {
	const env = process.env.DSH_AGENTS_HOME?.trim();
	return env === void 0 || env === "" ? join(homedir(), ".agents") : env;
}
/** Headers every answer carries. */
const JSON_HEADERS = {
	"content-type": "application/json",
	"cache-control": "no-store"
};
/**
* A JSON answer.
* @param value - the body.
* @param status - the HTTP status.
* @returns the response.
*/
function json(value, status = 200) {
	return new Response(JSON.stringify(value), {
		status,
		headers: JSON_HEADERS
	});
}
/**
* Turn any failure into an error answer.
* @param error - what was thrown.
* @returns 4xx for a request the library refused or git rejected, 500 otherwise.
*/
function failure(error) {
	if (error instanceof LibraryError) return json({ error: {
		code: error.code,
		message: error.message,
		...error.detail === void 0 ? {} : { detail: error.detail }
	} }, error.status);
	if (error instanceof GitError) return json({ error: {
		code: `git-${error.code}`,
		message: error.message
	} }, 502);
	if (error instanceof RunError) return json({ error: {
		code: "command-failed",
		message: [error.message, error.stdout].filter(Boolean).join("\n").slice(0, 6e3)
	} }, 502);
	if (error instanceof GitHubError) return json({ error: {
		code: `github-${String(error.status)}`,
		message: `GitHub: ${error.message}`
	} }, 502);
	if (error.code === "ENOENT") return json({ error: {
		code: "not-found",
		message: "No such page or folder."
	} }, 404);
	return json({ error: {
		code: "failed",
		message: error instanceof Error ? error.message : String(error)
	} }, 500);
}
/**
* Read a POST body as a JSON object.
* @param request - the request.
* @returns the object.
* @throws {LibraryError} when the body is not a JSON object.
*/
async function body(request) {
	let value;
	try {
		value = await request.json();
	} catch {
		throw new LibraryError("bad-request", "The request body must be JSON.");
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new LibraryError("bad-request", "The request body must be a JSON object.");
	return value;
}
/**
* Read an optional string field.
* @param record - the body.
* @param key - the field.
* @returns the string, or undefined when absent or blank.
* @throws {LibraryError} when present but not a string.
*/
function optional(record, key) {
	const value = record[key];
	if (value === void 0 || value === null || value === "") return void 0;
	if (typeof value !== "string") throw new LibraryError("bad-request", `"${key}" must be a string.`);
	return value;
}
/**
* Read a required string field.
* @param record - the body or query.
* @param key - the field.
* @returns the string.
* @throws {LibraryError} when missing.
*/
function required(record, key) {
	const value = optional(record, key);
	if (value === void 0 || value.trim() === "") throw new LibraryError("bad-request", `"${key}" is required.`);
	return value;
}
/**
* Resolve a bundle-relative file, as a request error when it leaves the bundle.
* @param root - the bundle root.
* @param path - the requested path.
* @returns the absolute path.
* @throws {LibraryError} `bad-path`.
*/
function bundlePath(root, path) {
	try {
		return resolveFile(root, path);
	} catch (error) {
		throw new LibraryError("bad-path", error.message);
	}
}
/**
* Wrap a handler with the method check and the error mapping.
* @param methods - allowed methods.
* @param handler - the handler.
* @returns a Fetch handler bound to the library.
*/
function route(methods, handler) {
	return async (request, services) => {
		if (!methods.includes(request.method)) return new Response(null, {
			status: 405,
			headers: { allow: methods.join(", ") }
		});
		try {
			return await handler(request, services);
		} catch (error) {
			return failure(error);
		}
	};
}
/** Every handler, keyed by route path. Exported for the smoke test. */
const handlers = {
	[ROUTES.library]: {
		methods: ["GET"],
		handle: route(["GET"], async (_request, { library }) => {
			await library.refresh();
			return json({
				entries: await library.list(),
				libraryDir: library.dir
			});
		})
	},
	[ROUTES.fetch]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			const wanted = {
				url: required(record, "url"),
				...optionalFields(record, [
					"ref",
					"path",
					"id",
					"name"
				])
			};
			return json({ entry: await library.fetch(wanted) });
		})
	},
	[ROUTES.update]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			return json(await library.update(required(record, "id"), record.force === true));
		})
	},
	[ROUTES.addLocal]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			const wanted = {
				path: required(record, "path"),
				...optionalFields(record, ["id", "name"]),
				...record.initialize === true ? { initialize: true } : {},
				...optionalFields(record, ["subfolder"])
			};
			return json(await library.addLocal(wanted));
		})
	},
	[ROUTES.pickFolder]: {
		methods: ["POST"],
		handle: route(["POST"], async (request) => {
			const start = optional(await body(request), "start");
			const path = await pickFolder({
				title: "Choose the folder of an OKF bundle, an empty folder for a new one, or a project folder to hold one",
				...start === void 0 ? {} : { start }
			});
			if (path === null) return json({ path: null });
			return json({
				path,
				kind: await folderKind(path)
			});
		})
	},
	[ROUTES.folderKind]: {
		methods: ["POST"],
		handle: route(["POST"], async (request) => {
			const path = required(await body(request), "path");
			return json({
				path,
				kind: await folderKind(path)
			});
		})
	},
	[ROUTES.openFile]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			await openFile(bundlePath((await library.get(required(record, "id"))).root, required(record, "path")));
			return json({ ok: true });
		})
	},
	[ROUTES.file]: {
		methods: ["GET", "HEAD"],
		handle: route(["GET", "HEAD"], async (request, { library }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			const entry = await library.get(required(query, "id"));
			return await downloadFile(entry.root, bundlePath(entry.root, required(query, "path")), request.method === "HEAD");
		})
	},
	[ROUTES.editWorkspace]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			return json(await library.editWorkspace(required(record, "id")));
		})
	},
	[ROUTES.remove]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { library }) => {
			const record = await body(request);
			await library.remove(required(record, "id"), record.deleteFiles === true);
			return json({ ok: true });
		})
	},
	[ROUTES.bundle]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { library }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			return json(await summarize(await library.get(required(query, "id"))));
		})
	},
	[ROUTES.page]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { library }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			const entry = await library.get(required(query, "id"));
			try {
				return json(await readPage(entry, required(query, "path")));
			} catch (error) {
				if (error instanceof Error && error.message.startsWith("Not a markdown page")) throw new LibraryError("bad-path", error.message);
				throw error;
			}
		})
	},
	[ROUTES.graph]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { library }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			return json(bundleGraph(await library.get(required(query, "id"))));
		})
	},
	[ROUTES.session]: {
		methods: ["GET", "POST"],
		handle: route(["GET", "POST"], async (request, { library }) => {
			if (request.method === "GET") {
				const query = Object.fromEntries(new URL(request.url).searchParams);
				return json(await library.getSession(required(query, "sessionId")));
			}
			const record = await body(request);
			const bundleId = record.bundleId;
			if (bundleId !== null && typeof bundleId !== "string") throw new LibraryError("bad-request", "\"bundleId\" must be a string or null.");
			return json(await library.setSession(required(record, "sessionId"), bundleId));
		})
	},
	[ROUTES.team]: {
		methods: ["GET"],
		handle: route(["GET"], async (_request, { team }) => json(await team.status()))
	},
	[ROUTES.teamConnect]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.connect({
				url: required(record, "url"),
				...optionalFields(record, ["ref", "root"])
			}));
		})
	},
	[ROUTES.teamRefresh]: {
		methods: ["POST"],
		handle: route(["POST"], async (_request, { team }) => json(await team.refresh()))
	},
	[ROUTES.teamWiki]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { team }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			return json(await team.wiki(required(query, "folder")));
		})
	},
	[ROUTES.teamPulls]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { team }) => json(await team.pulls(new URL(request.url).searchParams.get("refresh") === "1")))
	},
	[ROUTES.teamCreate]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.create({
				name: required(record, "name"),
				...optionalFields(record, [
					"folder",
					"template",
					"owner",
					"summary"
				]),
				repos: strings(record.repos ?? record.repo),
				...record.initialize === true ? { initialize: true } : {},
				...optionalFields(record, ["subfolder"])
			}));
		})
	},
	[ROUTES.teamMaintain]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.maintain(required(record, "folder")));
		})
	},
	[ROUTES.teamReview]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			const paths = Array.isArray(record.paths) ? record.paths.filter((path) => typeof path === "string") : [];
			return json(await team.review(required(record, "folder"), paths));
		})
	},
	[ROUTES.teamSync]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.sync(required(record, "folder")));
		})
	},
	[ROUTES.teamRepos]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			if (!Array.isArray(record.repos)) throw new LibraryError("bad-request", "\"repos\" must be a list of repository URLs.");
			return json(await team.setRepos(required(record, "folder"), strings(record.repos)));
		})
	},
	[ROUTES.teamInitialize]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.initialize(required(record, "folder")));
		})
	},
	[ROUTES.teamSetup]: {
		methods: ["POST"],
		handle: route(["POST"], async (_request, { team }) => json(await team.setupHub()))
	},
	[ROUTES.teamDiscard]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.discard(required(record, "folder"), record.force === true));
		})
	},
	[ROUTES.teamReset]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.reset({
				force: record.force === true,
				closePulls: record.closePulls === true
			}));
		})
	},
	[ROUTES.teamPublish]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.publish(required(record, "folder")));
		})
	},
	[ROUTES.teamChanges]: {
		methods: ["GET"],
		handle: route(["GET"], async (request, { team }) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			return json(await team.changes(required(query, "id")));
		})
	},
	[ROUTES.teamOpenPr]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json(await team.openPr(required(record, "id"), optionalFields(record, ["title", "summary"])));
		})
	},
	[ROUTES.teamAttach]: {
		methods: ["POST"],
		handle: route(["POST"], async (request, { team }) => {
			const record = await body(request);
			return json({ entry: await team.attach(required(record, "folder")) });
		})
	}
};
/**
* What a chosen folder holds, so the form can say what Add will do.
* @param path - an absolute folder.
* @returns bundle, empty, or other.
*/
async function folderKind(path) {
	try {
		if (await isBundleRoot(path) || (await findLocalBundleRoots(path)).length > 0) return "bundle";
		return await isEmptyFolder(path) ? "empty" : "other";
	} catch {
		return "other";
	}
}
/**
* The strings in a field that takes a list (or one string, as older pages send).
* @param value - the field.
* @returns the strings; anything else in it is dropped.
*/
function strings(value) {
	return (Array.isArray(value) ? value : [value]).filter((item) => typeof item === "string");
}
/**
* Copy the optional string fields that are present.
* @param record - the body.
* @param keys - the fields.
* @returns an object holding only the present fields.
*/
function optionalFields(record, keys) {
	const out = {};
	for (const key of keys) {
		const value = optional(record, key);
		if (value !== void 0) out[key] = value;
	}
	return out;
}
/**
* Read a positive number from config.
* @param value - the configured value.
* @param fallback - the default.
* @param name - the key, for the error.
* @returns the number.
* @throws {Error} when set to something that is not a non-negative finite number.
*/
function count(value, fallback, name) {
	if (value === void 0 || value === null) return fallback;
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`@local/dsh-okf: config.${name} must be a non-negative number`);
	return Math.floor(value);
}
/**
* Skills as hub files: `skills/<path>` → the file the plugin ships.
* @param root - a folder of skills: the OKF ones, or the hub template's own.
* @returns repository path → source file.
*/
function skillFiles(root) {
	const out = {};
	const walk = (dir, rel) => {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || entry.name === "__pycache__") continue;
			const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
			if (entry.isDirectory()) walk(join(dir, entry.name), path);
			else if (entry.isFile()) out[`skills/${path}`] = join(dir, entry.name);
		}
	};
	walk(root, "");
	return out;
}
/**
* Register the routes and the prompt context.
* @param ctx - the Host context.
* @param config - the row config.
*/
function apply(ctx, config = {}) {
	const settings = config ?? {};
	const skillsRoot = fileURLToPath(new URL("../skills/", import.meta.url));
	let skillsServed = false;
	const skillRoots = [
		...settings.skillDirs ?? [],
		join(dshHome(), "skills"),
		join(agentsHome(), "skills")
	];
	const bundledSkill = async (name) => {
		if (!skillsServed) return void 0;
		return (await bundledSkills(skillsRoot)).find((skill) => skill.name === name && skill.invocation.userInvocable)?.file;
	};
	const library = openLibrary({
		dir: settings.libraryDir ?? join(dshHome(), "okf"),
		...settings.gitPath === void 0 ? {} : { gitPath: settings.gitPath },
		gitTimeoutMs: count(settings.gitTimeoutMs, 3e5, "gitTimeoutMs"),
		setupSkill: settings.setupSkill ?? "okf-generate",
		skillRoots,
		bundledSkill,
		agentKit: {
			skillsDir: skillsRoot,
			okfScript: fileURLToPath(new URL("./okf.js", import.meta.url))
		}
	});
	const knowledge = {
		indexChars: count(settings.indexChars, 8e3, "indexChars"),
		agentActor: settings.team?.agentActor ?? "dsh/agent",
		okfScript: fileURLToPath(new URL("./okf.js", import.meta.url)),
		agentDraft: settings.tools !== false
	};
	const teamRow = settings.team ?? {};
	const setupSkill = settings.setupSkill ?? "okf-generate";
	const resolveSetupSkill = async () => {
		if (setupSkill === "") return void 0;
		return (await findSkill(setupSkill, skillRoots) ?? await bundledSkill(setupSkill)) === void 0 ? void 0 : setupSkill;
	};
	const okfScript = teamRow.okfScript ?? "scripts/okf.js";
	const team = openTeam({
		setupSkill: resolveSetupSkill,
		dir: join(library.dir, "team"),
		library,
		git: settings.gitPath ?? "git",
		okfScript,
		hubTemplate: {
			dir: fileURLToPath(new URL("../templates/hub/", import.meta.url)),
			files: {
				[okfScript]: fileURLToPath(new URL("./okf.js", import.meta.url)),
				...Object.fromEntries(Object.entries(skillFiles(skillsRoot)).filter(([path]) => !path.startsWith("skills/okf-consume/"))),
				...skillFiles(fileURLToPath(new URL("../templates/hub/skills/", import.meta.url))),
				".github/wiki/check-pr.js": fileURLToPath(new URL("./check-pr.js", import.meta.url)),
				".github/wiki/workflows/wiki-lint.yml": fileURLToPath(new URL("../examples/wiki-lint.yml", import.meta.url)),
				".github/wiki/workflows/wiki-auto-merge.yml": fileURLToPath(new URL("../examples/wiki-auto-merge.yml", import.meta.url)),
				".github/wiki/workflows/wiki-auto-complete-ado.yml": fileURLToPath(new URL("../examples/wiki-auto-complete-ado.yml", import.meta.url)),
				".github/wiki/workflows/wiki-publish-to-ado.yml": fileURLToPath(new URL("../examples/wiki-publish-to-ado.yml", import.meta.url))
			}
		},
		githubHost: teamRow.githubHost ?? "github.com",
		githubApi: teamRow.githubApi ?? ((teamRow.githubHost ?? "github.com") === "github.com" ? "https://api.github.com" : `https://${teamRow.githubHost ?? ""}/api/v3`),
		...teamRow.azureApi === void 0 ? {} : { azureApi: teamRow.azureApi },
		autoMergeLabel: teamRow.autoMergeLabel ?? "wiki-auto-merge",
		agentActor: teamRow.agentActor ?? "dsh/agent",
		allowDiscard: teamRow.allowDelete === true,
		agentDraft: settings.tools !== false,
		commitAuthor: teamRow.commitAuthor ?? "DSH Wiki <dsh-wiki@users.noreply.github.com>",
		timeoutMs: count(settings.gitTimeoutMs, 3e5, "gitTimeoutMs"),
		...teamRow.url === void 0 || teamRow.url.trim() === "" ? {} : { preset: {
			url: teamRow.url,
			...teamRow.ref === void 0 ? {} : { ref: teamRow.ref },
			...teamRow.root === void 0 ? {} : { root: teamRow.root }
		} }
	});
	const services = {
		library,
		team
	};
	for (const [path, handler] of Object.entries(handlers)) ctx.connection.fetch.register({
		path,
		methods: handler.methods,
		requestBody: "buffered",
		fetch: (request) => handler.handle(request, services)
	});
	const cache = new IndexCache(library);
	const refreshCache = () => {
		cache.refresh().catch((error) => {
			console.warn("[okf] index cache refresh failed:", error);
		});
	};
	library.onChange(refreshCache);
	library.refresh().then(refreshCache, (error) => {
		console.warn("[okf] library read failed:", error);
	});
	if (settings.promptContext !== false) ctx.inject(["systemPrompt"], (scope) => {
		scope.systemPrompt.context(sessionContext(library, cache, knowledge));
	});
	if (settings.skills !== false) ctx.inject(["skills"], (scope) => {
		try {
			scope.skills.registerProvider(skillProvider(skillsRoot));
			skillsServed = true;
		} catch (error) {
			console.warn("[okf] could not offer the OKF skills to DSH:", error);
		}
	});
	if (settings.tools !== false) ctx.inject(["tools"], (scope) => {
		for (const tool of wikiTools(team)) scope.tools.register(tool);
	});
}
//#endregion
export { agentsHome, apply, bundleGraph, discoverWikis, dshHome, handlers, inject, judge, openLibrary, openTeam, parseRemote, readWikiPages, redact, reviewState, stampAgentEdit };
/*
Includes yaml (https://github.com/eemeli/yaml).
Copyright Eemeli Aro <eemeli@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
*/