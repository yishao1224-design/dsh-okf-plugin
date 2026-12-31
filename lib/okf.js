#!/usr/bin/env node
// okf.js TOOLCHAIN_VERSION = "2026.12.31.5" (OKF toolchain of @local/dsh-okf; generated, do not edit)
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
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
	const head = scalar$1((own[0] ?? "").replace(/^tags\s*:/, "")) ?? "";
	const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
	if (head.startsWith("[")) return head.replace(/^\[|\]$/g, "").split(",").map(unquote).filter((tag) => tag !== "");
	if (head !== "") return [unquote(head)];
	return own.slice(1).flatMap((line) => {
		const item = /^\s*-\s*(.*)$/.exec(line);
		const value = item === null ? void 0 : scalar$1(item[1] ?? "");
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
function scalar$1(raw) {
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
		const value = match === null ? void 0 : scalar$1(match[1] ?? "");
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
			const bare = scalar$1(joined);
			if (bare !== void 0) out.push({ resource: bare });
			continue;
		}
		const flow = joined.startsWith("{");
		const field = (name) => {
			const match = flow ? new RegExp(`(?:^|[\\s{,])${name}\\s*:\\s*([^,}\\n]+)`).exec(joined) : new RegExp(`^\\s*${name}\\s*:(.*)$`, "m").exec(joined);
			return match === null ? void 0 : scalar$1(match[1] ?? "");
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
		status: scalar$1((keyLines(page.block, "status")?.[0] ?? "").replace(/^status\s*:/, "")),
		lifecycle: scalar$1((keyLines(page.block, "lifecycle")?.[0] ?? "").replace(/^lifecycle\s*:/, "")),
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
function parseNameStatus(raw) {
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
//#endregion
//#region src/host/frontmatter.ts
/**
* Read a YAML scalar.
* @param raw - the text after `key:`, trimmed.
* @returns the scalar value.
*/
function scalar(raw) {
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
	return inner.split(",").map((item) => String(scalar(item.trim()) ?? "")).filter((item) => item !== "");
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
			meta[key] = scalar(value);
			continue;
		}
		const items = [];
		let nested = false;
		while (index + 1 < lines.length && /^(\s+|-\s|-$)/.test(lines[index + 1] ?? "")) {
			index += 1;
			const child = lines[index] ?? "";
			const item = /^\s*-\s+(.*)$/.exec(child);
			if (item !== null && !/^[A-Za-z_][\w-]*\s*:/.test(item[1] ?? "") && !/^\s{4,}/.test(child)) items.push(String(scalar(item[1] ?? "") ?? ""));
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
	const names = cells(lines[registry.startLine] ?? "").map((name) => plain(name).toLowerCase());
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
const PAGE_CAP = 5e3;
/**
* A file's text.
* @param path - the file.
* @returns the text, or undefined when it cannot be read.
*/
function read$1(path) {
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
			if (out.length >= PAGE_CAP || entry.name.startsWith(".")) continue;
			const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
			if (entry.isDirectory()) {
				if (rel === "" && (entry.name === "sources" || entry.name === "archive")) continue;
				walk(join(folder, entry.name), path);
			} else if (entry.name.endsWith(".md")) out.push({
				path,
				frontmatter: frontmatterOf(read$1(join(folder, entry.name)) ?? "")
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
	const logs = [join(dir, "log.md"), ...rotated.map((name) => join(dir, "archive", name))].map((path) => read$1(path) ?? "");
	const out = repos.map((repo) => logCommit(logs, repos, repo));
	if (out.every((item) => item !== void 0)) return out;
	const fromSchema = schemaCommit(read$1(join(dir, "SCHEMA.md")) ?? "");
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
	let text = read$1(log);
	for (const entry of [...entries].reverse()) text = addLogCommit(text, entry, today());
	if (text !== void 0) writeFileSync(log, text);
	let fixed = 0;
	for (const page of bundleFrontmatters(bundle)) {
		const file = join(bundle, ...page.path.split("/"));
		const before = read$1(file);
		if (before === void 0) continue;
		const out = fixSourceLinks(before);
		if (out.count === 0) continue;
		writeFileSync(file, out.text);
		fixed += out.count;
	}
	if (fixed > 0) writeFileSync(log, addLogLine(read$1(log), `* **Fix**: rewrote ${String(fixed)} Azure DevOps source link${fixed === 1 ? "" : "s"} from \`/blob/<sha>/<path>\` to \`?path=/<path>&version=GC<sha>\`, the form Azure DevOps serves.`, today()));
	const schema = join(bundle, "SCHEMA.md");
	const before = read$1(schema);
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
const NO_PROJECT_RULES = "*(none yet)*";
/** How the bullets of the section began before it was marked: these the shared text replaces, any other is the project's own. */
const EARLIER = /* @__PURE__ */ new Set([
	"Drafts first",
	"Reviews are people",
	"Review cycle",
	"Retire, don't delete",
	"Cite sources by URL; keep no captures",
	"Sources stay as they came",
	"Cite each claim",
	"Pin what can change under you",
	"Link",
	"Saved answers",
	"Folders come from this file",
	"Log every change"
]);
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
/**
* Bring a SCHEMA.md's shared rules up to date. The rest of the file stays as
* it is. In a section from before the marks, what is not one of the plugin's
* earlier rules moves to `# Project rules`.
* @param source - the SCHEMA.md text.
* @returns the new text, the state it was in, and the project's own rules that moved.
*/
function updateRules(source) {
	const state = rulesState(source);
	if (state === "current" || state === "newer") return {
		text: source,
		state,
		kept: []
	};
	const schema = source.replace(/\r\n/g, "\n");
	const kept = [];
	let text;
	const block = marked(schema);
	const old = earlier(schema);
	if (block !== void 0) text = schema.slice(0, block.start) + sharedRules() + schema.slice(block.end);
	else if (old !== void 0) {
		for (const item of schema.slice(old.body, old.end).split(/\n(?=- |\S)/)) {
			const lead = /^- \*\*(.+?)\.?\*\*/.exec(item.trim())?.[1];
			if (item.trim() !== "" && (lead === void 0 || !EARLIER.has(lead))) kept.push(item.trimEnd());
		}
		text = `${schema.slice(0, old.start)}${sharedRules()}\n\n${schema.slice(old.end)}`;
	} else text = `${schema.trimEnd()}\n\n${sharedRules()}\n`;
	const own = /^# Project rules[ \t]*$/m.exec(text);
	if (own === null) {
		const at = text.indexOf(END) + 25;
		text = `${text.slice(0, at)}\n\n# Project rules\n\n${kept.length === 0 ? NO_PROJECT_RULES : kept.join("\n").trim()}\n\n${text.slice(at).replace(/^\n+/, "")}`;
	} else if (kept.length > 0) {
		const at = own.index + own[0].length;
		text = `${text.slice(0, at)}\n\n${kept.join("\n").trim()}\n${text.slice(at)}`;
	}
	text = `${text.trimEnd()}\n`;
	return {
		text: source.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text,
		state,
		kept: kept.map((item) => (item.split("\n")[0] ?? "").trim())
	};
}
/**
* The toolchain's own version, as a date. Bump it on every change to this
* module, and to the hub's rules (templates/hub/AGENTS.md), checker and workflows, which travel with it: the plugin compares it with a wiki repository's `scripts/okf.js`
* to decide whether that copy is out of date.
*/
const TOOLCHAIN_VERSION = "2026.12.31.5";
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
const LINK_RE = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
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
/** Every page of a bundle, read. */
function pagesOf(root) {
	return conceptFiles(root).map((path) => load(root, path));
}
/** Whether a bundle sits in a team wiki hub: an AGENTS.md with a project registry in its folder or above it. */
function teamHub(root) {
	for (let dir = resolve(root);; dir = dirname(dir)) {
		if (/^## Project registry\s*$/m.test(read(join(dir, "AGENTS.md")) ?? "")) return true;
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
	const links = [...stripCode(page.body).matchAll(LINK_RE)].map((match) => match[1] ?? "");
	if (status === "deprecated") {
		const superseded = text(page.meta, "superseded_by");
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
		else if (text(page.meta, "stale_after") === void 0) warnings.push("reviewed, but it has no 'stale_after', so it never comes up for review again");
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
		if (target === void 0 || target === page || text(target.meta, "status") !== "deprecated") continue;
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
	const rules = rulesState(read(join(root, "SCHEMA.md")) ?? "");
	const ruled = rules !== "absent" && rules !== "earlier";
	if (rules === "behind" || rules === "earlier") warnings.push("/SCHEMA.md: its Team rules are behind this toolchain's; when a person agrees, 'okf.js rules' brings them up to date and keeps the rest of the file");
	const inHub = teamHub(root);
	const pageAt = new Map(pagesOf(root).map((page) => [page.path, page]));
	let rootPages = 0;
	const pages = [...pageAt.values()];
	const files = pages.map((page) => page.path);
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
		const type = (text(page.meta, "type") ?? "").trim();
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
		if (freshness(text(page.meta, "stale_after"), now) === "stale" && (status === "" || status === "stable") && !tags.includes("needs-review")) warnings.push(`${r}: review overdue since ${text(page.meta, "stale_after") ?? ""}; re-verify it, or tag it ${REVIEW_TAG} if that cannot be done now`);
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
		const prose = stripCode(page.body);
		for (const label of new Set([...prose.matchAll(FOOTNOTE_RE)].map((match) => match[1] ?? ""))) if (!ids.has(label)) warnings.push(`${r}: footnote [^${label}] has no sources entry with that id`);
		const bare = [...ids].filter((id) => new RegExp(`(?<![!^\\]])\\[${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\](?![(:[])`).test(prose));
		if (bare.length > 0) infos.push(`${r}: cites ${bare.map((id) => `[${id}]`).join(", ")} inline; OKF v0.3 cites with footnotes ([^id]), which 'okf.js migrate' converts`);
		if (/^#+\s*Citations\s*$/m.test(page.body)) warnings.push(`${r}: '# Citations' section; cite with [^source-id] footnotes and the 'sources' frontmatter instead`);
		if (tagsKnown !== void 0) {
			for (const tag of tags) if (!tagsKnown.has(tag)) warnings.push(`${r}: tag '${tag}' is not in SCHEMA.md's tag taxonomy`);
		}
		for (const href of new Set([...prose.matchAll(LINK_RE)].map((match) => match[1] ?? ""))) if (missingTarget(href, page.path, root)) warnings.push(`${r}: link to ${href}, which does not exist in the bundle`);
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
		if (name === "index.md" && dirname(path) !== resolve(root) && opensFrontmatter(read(path) ?? "")) errors.push(`${rel(root, path)}: an index.md below the bundle root has no frontmatter (OKF §8)`);
		if (name === "log.md") {
			const source = read(path) ?? "";
			if (opensFrontmatter(source)) errors.push(`${rel(root, path)}: log.md has no frontmatter (OKF §9)`);
			const dates = [...source.matchAll(/^##\s+(.+?)\s*$/gm)].map((match) => match[1] ?? "");
			for (const heading of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(heading)) errors.push(`${rel(root, path)}: log heading '## ${heading}' is not YYYY-MM-DD (OKF §9)`);
			const sorted = [...dates].sort().reverse();
			if (dates.join() !== sorted.join()) warnings.push(`${rel(root, path)}: log.md puts the newest date first`);
		}
	}
	if (rootPages > 20) infos.push(`${String(rootPages)} pages at the bundle root; propose topic folders (for a code project, one per main module) in SCHEMA.md's Folders, or use the ones listed there, and move pages with 'okf.js move'`);
	const index = read(join(root, "index.md"));
	if (index === void 0) warnings.push("/index.md: missing; run 'okf.js index'");
	else {
		const front = readFrontmatter(index);
		if (front.state === "broken") errors.push(`/index.md:${String(front.line)}: the frontmatter cannot be read: ${front.why} (OKF §4)`);
		else if (text(parsePage(index).meta, "okf_version") !== "0.3") warnings.push(`/index.md: okf_version is not "0.3"; run 'okf.js migrate'`);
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
* Bring the shared rules in a bundle's SCHEMA.md up to date ({@link updateRules}).
* @param root - the bundle root.
* @returns what happened, or undefined when there is no SCHEMA.md.
*/
function refreshRules(root) {
	const path = join(root, "SCHEMA.md");
	const before = read(path);
	if (before === void 0) return void 0;
	const { text: after, state, kept } = updateRules(before);
	if (after !== before) write(path, after);
	return {
		state,
		kept
	};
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
//#region src/okf/hub.ts
/**
* The team wiki workflows as `okf.js` commands, for agents that work in a hub
* without the plugin (its Team Wiki page does the same in DSH):
*
* - `new-project`: lay out a project's bundle and register it in AGENTS.md;
* - `sync-status`: check out the project's code read-only under `.code/`, and
*   list what changed since the commit the wiki records and which pages cite it;
* - `sync-record`: record in log.md the commits sync-status reported;
* - `review-queue`: the pages waiting for a person, and why;
* - `mark-reviewed`: record a person's review on pages they confirmed.
*
* The steps that need judgement (what to write, whom to ask) are in the hub's
* `skills/wiki-*`; these are the ones that go wrong when done by hand.
*
* @module
*/
/** A command that cannot go on, with the reason for the person or agent. */
var HubError = class extends Error {};
/** Where the code checkouts go, in the hub's folder; never committed. */
const CODE_DIR = ".code";
/** What sync-status last reported, per bundle: what sync-record records. */
const STATE_FILE = "okf-sync.json";
/** Items listed before "and N more". */
const LIST_CAP = 150;
/** Clones and fetches, at most. */
const GIT_TIMEOUT_MS = 9e5;
/**
* The hub a folder is in: the nearest folder up whose AGENTS.md holds a project registry.
* @param from - where to start.
* @returns the hub.
*/
function findHub(from) {
	for (let dir = resolve(from);; dir = dirname(dir)) {
		const agents = join(dir, "AGENTS.md");
		if (existsSync(agents)) {
			const source = readFileSync(agents, "utf8");
			const registry = parseRegistry(source);
			if (registry !== void 0) return {
				dir,
				agents,
				source,
				entries: registry.entries
			};
		}
		if (dirname(dir) === dir) throw new HubError("no team wiki hub here: no AGENTS.md with a project registry in this folder or above it; run this in a clone of the hub");
	}
}
/**
* The registered project of a bundle folder.
* @param root - the bundle root.
* @returns the hub and the project.
*/
function projectOf(root) {
	const hub = findHub(root);
	const folder = relative(hub.dir, root).split(sep).join("/");
	const entry = hub.entries.find((item) => item.bundle === folder);
	if (entry === void 0) throw new HubError(`${folder === "" ? "the hub folder itself" : `${folder}/`} is not a project in AGENTS.md's registry; registered: ${hub.entries.map((item) => `${item.bundle}/`).join(", ") || "none"}`);
	return {
		hub,
		entry
	};
}
/**
* Run git without ever waiting for a typed password.
* @param cwd - the folder.
* @param args - the arguments.
* @returns its output.
*/
function git(cwd, ...args) {
	try {
		return execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			],
			maxBuffer: 268435456,
			timeout: GIT_TIMEOUT_MS,
			env: {
				...process.env,
				GIT_TERMINAL_PROMPT: "0",
				GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes"
			}
		});
	} catch (error) {
		const failed = error;
		const lines = (failed.stderr ?? "").split(/\r?\n/).filter((line) => line.trim() !== "");
		throw new HubError((lines.length > 0 ? lines.slice(-3).join(" ") : failed.message).slice(0, 400), { cause: error });
	}
}
/**
* The same, or undefined when git fails.
* @param cwd - the folder.
* @param args - the arguments.
* @returns its output.
*/
function tryGit(cwd, ...args) {
	try {
		return git(cwd, ...args);
	} catch {
		return;
	}
}
/**
* Lay out a new project's bundle and register it.
* @param from - a folder in the hub.
* @param project - the project.
* @returns the bundle folder (relative to the hub), its root, and remarks.
*/
function newProject(from, project) {
	const hub = findHub(from);
	const oneLine = (value) => {
		const clean = value?.replace(/\s+/g, " ").trim();
		return clean === void 0 || clean === "" ? void 0 : clean.slice(0, 300);
	};
	const name = oneLine(project.name) ?? "";
	if (name === "" || name.length > 80) throw new HubError("give the project a name of at most 80 characters (--name)");
	const parents = new Set(hub.entries.map((entry) => entry.bundle.split("/").slice(0, -1).join("/")));
	const parent = parents.size === 1 ? [...parents][0] ?? "" : "";
	const asked = project.folder === void 0 ? void 0 : cleanBundle(project.folder).split("/").map(wikiSlug);
	const segments = asked === void 0 || asked.length === 1 ? [...parent === "" ? [] : parent.split("/"), asked?.[0] ?? wikiSlug(name)] : asked;
	if (segments.some((segment) => segment === "")) throw new HubError(asked === void 0 ? `"${name}" has no letter or digit to make a folder name from; pass --folder` : "the folder name needs at least one letter or digit, and stays inside the hub");
	const folder = segments.join("/");
	if (ROOT_TOOL_DIRS.has(segments[0] ?? "") || segments[0] === "published") throw new HubError(`${segments[0] ?? ""}/ is not for project wikis; pass another --folder`);
	if (hub.entries.some((entry) => entry.project.toLowerCase() === name.toLowerCase())) throw new HubError(`the registry already has a project named ${name}; update it instead`);
	const clash = hub.entries.find((entry) => entry.bundle === folder || entry.bundle.startsWith(`${folder}/`) || folder.startsWith(`${entry.bundle}/`));
	if (clash !== void 0) throw new HubError(`${folder}/ overlaps the project ${clash.project} (${clash.bundle}/); pass another --folder`);
	const root = join(hub.dir, ...segments);
	if (existsSync(root)) throw new HubError(`${folder}/ already exists in the hub; pass another --folder`);
	const repos = splitRepos(project.repos ?? "");
	for (const repo of repos) checkRemote(repo);
	const owner = oneLine(project.owner);
	const summary = oneLine(project.summary);
	const entry = {
		project: name,
		bundle: folder,
		...repos.length === 0 ? {} : { repos },
		...owner === void 0 ? {} : { owner },
		...summary === void 0 ? {} : { summary }
	};
	const next = addRegistryRow(hub.source, entry);
	if (parseRegistry(next)?.entries.some((item) => item.bundle === folder) !== true) throw new HubError(`the registry in AGENTS.md cannot take a row for "${name}"`);
	initBundle(root, {
		name,
		description: summary ?? `The ${name} project wiki: what the project is, how it works, and how the team works on it.`
	});
	setWikiName(root, name);
	writeFileSync(hub.agents, next);
	const notes = [];
	for (const repo of repos) {
		const other = hub.entries.find((item) => item.repos?.some((url) => repoKey(url) === repoKey(repo)) === true);
		if (other !== void 0) notes.push(`${repo} is also a repository of ${other.project} (${other.bundle}/): check that this is a different project`);
	}
	if (repos.length === 0) notes.push("no code repository given (--repo): sync-status has nothing to read until AGENTS.md lists one");
	if (owner === void 0) notes.push("no owner given (--owner): nobody is named to review the drafts");
	if (summary === void 0) notes.push("no summary given (--summary): the registry row and index.md have no description of the project");
	return {
		folder,
		root,
		notes
	};
}
/**
* Refuse what is not a plain git URL, or carries a password.
* @param url - the repository, as registered.
*/
function checkRemote(url) {
	if (/^https?:\/\/[^/@]*:[^/@]*@/i.test(url)) throw new HubError("a repository URL carries a password or token; register it without");
	if (!REMOTE.test(url)) throw new HubError(`"${url}" is not a git URL (https or ssh)`);
}
/**
* Read what sync-status left.
* @param hub - the hub.
* @returns the state, empty when there is none.
*/
function readState(hub) {
	try {
		return JSON.parse(readFileSync(join(hub.dir, CODE_DIR, STATE_FILE), "utf8"));
	} catch {
		return {};
	}
}
/**
* Save it, or drop a bundle's part.
* @param hub - the hub.
* @param folder - the bundle folder.
* @param items - its repositories; none removes them.
*/
function writeState(hub, folder, items) {
	const { [folder]: _old, ...rest } = readState(hub);
	writeFileSync(join(hub.dir, CODE_DIR, STATE_FILE), `${JSON.stringify(items.length === 0 ? rest : {
		...rest,
		[folder]: items
	}, null, 2)}\n`);
}
/**
* The code folder, kept out of every commit through `.git/info/exclude`.
* @param hub - the hub.
* @returns the folder.
*/
function codeDir(hub) {
	const path = tryGit(hub.dir, "rev-parse", "--git-path", "info/exclude")?.trim();
	if (path === void 0 || path === "") throw new HubError("the hub folder is not a git clone");
	const exclude = resolve(hub.dir, path);
	const before = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
	if (!/^\/?\.code\/?$/m.test(before)) {
		mkdirSync(dirname(exclude), { recursive: true });
		writeFileSync(exclude, `${before.replace(/\s*$/, "")}${before.trim() === "" ? "" : "\n"}${CODE_DIR}/\n`);
	}
	const dir = join(hub.dir, CODE_DIR);
	mkdirSync(dir, { recursive: true });
	return dir;
}
/**
* A repository at its latest commit, detached, in its own folder under
* `.code/`: cloned with its history but without old file contents, or
* fetched when an earlier run (or the plugin) cloned it.
* @param base - the code folder.
* @param url - the repository.
* @returns the folder's name and the commit.
*/
function checkout(base, url) {
	checkRemote(url);
	const taken = /* @__PURE__ */ new Set();
	let seg;
	for (const entry of readdirSync(base, { withFileTypes: true })) {
		taken.add(entry.name.toLowerCase());
		const dir = join(base, entry.name);
		if (seg !== void 0 || !entry.isDirectory() || !existsSync(join(dir, ".git")) || existsSync(join(dir, ".git", "shallow"))) continue;
		const remote = tryGit(dir, "config", "--get", "remote.origin.url")?.trim();
		if (remote !== void 0 && repoKey(remote) === repoKey(url)) seg = entry.name;
	}
	if (seg !== void 0) {
		const dir = join(base, seg);
		git(dir, "fetch", "--quiet", "origin", "HEAD");
		git(dir, "checkout", "--quiet", "--force", "--detach", "FETCH_HEAD");
	} else {
		const name = wikiSlug(repoLabel(url)) || "code";
		seg = name;
		for (let count = 2; taken.has(seg); count += 1) seg = `${name}-${String(count)}`;
		git(base, "clone", "--quiet", "--filter=blob:none", "--single-branch", "--", url, seg);
		git(join(base, seg), "checkout", "--quiet", "--detach");
	}
	return {
		seg,
		commit: git(join(base, seg), "rev-parse", "HEAD").trim()
	};
}
/**
* Bring a project's code up to date under `.code/` and say what changed since
* the commit the wiki records for each repository.
* @param root - the bundle root.
* @returns the report, and how many repositories could not be read.
*/
function syncStatus(root) {
	const { hub, entry } = projectOf(root);
	const repos = entry.repos ?? [];
	if (repos.length === 0) throw new HubError(`${entry.project} has no code repository in AGENTS.md's registry; ask the person for its URL and add it to the Repo cell`);
	const base = codeDir(hub);
	const recorded = recordedCommits(root, repos);
	const pages = bundleFrontmatters(root);
	const short = (sha) => sha.slice(0, 10);
	const labels = {
		A: "added",
		M: "modified",
		D: "deleted",
		R: "renamed",
		C: "copied",
		T: "type changed"
	};
	const lines = [`${entry.project} (${entry.bundle}/), ${String(repos.length)} code ${repos.length === 1 ? "repository" : "repositories"}`];
	const state = [];
	let failed = 0;
	let work = 0;
	for (const [index, repo] of repos.entries()) {
		const known = recorded[index];
		let code;
		try {
			code = checkout(base, repo);
		} catch (error) {
			failed += 1;
			lines.push("", `## ${repoLabel(repo)}: UNREADABLE`, `repository: ${repo}`, `error: ${error.message}`);
			continue;
		}
		const dir = join(base, code.seg);
		const at = `${CODE_DIR}/${code.seg}`;
		const mark = known === void 0 ? {} : { recorded: known.commit };
		if (known !== void 0 && sameCommit(known.commit, code.commit)) {
			lines.push("", `## ${repoLabel(repo)}: UNCHANGED at ${short(code.commit)}`, `repository: ${repo}`);
			if (!known.named) state.push({
				repo,
				commit: code.commit,
				...mark
			});
			continue;
		}
		work += 1;
		const from = known !== void 0 && tryGit(dir, "cat-file", "-e", `${known.commit}^{commit}`) !== void 0 ? known.commit : void 0;
		state.push({
			repo,
			commit: code.commit,
			...from === void 0 ? {} : { from },
			...mark
		});
		lines.push("", `## ${repoLabel(repo)}: ${from === void 0 ? `NEW, read it through at ${short(code.commit)}` : `CHANGED ${short(from)} -> ${short(code.commit)}`}`, `repository: ${repo}`, `checkout: ${at}/ (read-only)`, `cite a file as: ${sourceTemplate(repo, code.commit)}`);
		if (from === void 0) {
			if (known !== void 0) lines.push(`note: the wiki records ${short(known.commit)}, which is not in this repository's history any more, so there is nothing to compare with`);
			continue;
		}
		const list = (items, more) => [...items.slice(0, LIST_CAP).map((item) => `- ${item}`), ...items.length > LIST_CAP ? [`- … and ${String(items.length - LIST_CAP)} more: ${more}`] : []];
		const changes = parseNameStatus(git(dir, "diff", "--name-status", "-z", "-M", from, code.commit));
		const commits = git(dir, "log", "--no-decorate", "--format=%h %s", `${from}..${code.commit}`).split("\n").filter((line) => line !== "");
		const affected = affectedPages(pages.map((page) => ({
			path: page.path,
			frontmatter: linesAbout(page.frontmatter, repos, repo)
		})), changes);
		lines.push(`see a change: git -C ${at} diff ${short(from)} ${short(code.commit)} -- <path>`, "", `Commits (${String(commits.length)}):`, ...list(commits, `git -C ${at} log --oneline ${short(from)}..${short(code.commit)}`), "", `Changed files (${String(changes.length)}):`, ...list(changes.map((change) => `${labels[change.status] ?? change.status}: ${change.path}${change.from === void 0 ? "" : ` (from ${change.from})`}`), `git -C ${at} diff --name-status ${short(from)} ${short(code.commit)}`), "", `Pages citing changed files (${String(affected.length)}):`, ...affected.map((page) => {
			const review = reviewState(readFileSync(join(root, ...page.path.split("/")), "utf8"));
			return `- ${page.path}: ${page.cites.join(", ")}${review.state === "reviewed" ? ` [reviewed by ${review.reviewer ?? "?"}]` : review.stage === "deprecated" ? " [deprecated]" : ""}`;
		}));
	}
	writeState(hub, entry.bundle, work === 0 ? [] : state);
	lines.push("", `sync-status: ${work === 0 ? "nothing new in the code that could be read" : `${String(work)} ${work === 1 ? "repository" : "repositories"} to bring the wiki up to date with; update the pages, then run 'okf.js sync-record --bundle ${entry.bundle}'`}${failed === 0 ? "" : `; ${String(failed)} could not be read`}`);
	return {
		lines,
		failed
	};
}
/**
* Record the commits the last sync-status reported in the bundle's log.md:
* those the pages were brought up to date with, not whatever is newest now.
* @param root - the bundle root.
* @returns what was recorded.
*/
function syncRecord(root) {
	const { hub, entry } = projectOf(root);
	const items = readState(hub)[entry.bundle] ?? [];
	if (items.length === 0) throw new HubError(`nothing to record: run 'okf.js sync-status --bundle ${entry.bundle}' first, and update the pages it affects`);
	const now = recordedCommits(root, entry.repos ?? []);
	for (const item of items) {
		const at = (entry.repos ?? []).findIndex((repo) => repoKey(repo) === repoKey(item.repo));
		if (at < 0) throw new HubError(`${item.repo} is no longer a repository of ${entry.project}; run sync-status again`);
		const current = now[at];
		if (current?.named === true && current.commit !== item.recorded) throw new HubError(`the log now records ${current.commit.slice(0, 10)} for ${item.repo}, not what sync-status compared with; run sync-status again`);
	}
	recordSync(root, items.map((item) => ({
		commit: item.commit,
		repo: item.repo,
		...item.from === void 0 ? {} : { from: item.from }
	})));
	writeState(hub, entry.bundle, []);
	return items.map((item) => `recorded ${item.repo} at ${item.commit}`);
}
/**
* The pages waiting for a person: stable ones due for another look (the
* `needs-review` tag, a passed `stale_after`), any whose pinned source moved,
* and the ones nobody has reviewed since they were written or last changed.
* Retired pages are left out.
* @param root - the bundle root.
* @param now - the instant to judge `stale_after` at.
* @returns the queue, pages to re-check first, and how many pages are fine.
*/
function reviewQueue(root, now = Date.now()) {
	const files = conceptFiles(root).filter((path) => reviewable(relative(root, path).split(sep).join("/")) === void 0);
	const report = drift(root, files);
	const moved = /* @__PURE__ */ new Map();
	for (const result of report.results) {
		if (result.state === "ok") continue;
		const page = result.page.replace(/^\//, "");
		moved.set(page, [...moved.get(page) ?? [], `source ${result.resource} ${result.state === "gone" ? "is missing" : "changed since it was pinned"}`]);
	}
	const pages = [];
	let reviewed = 0;
	for (const file of files) {
		const path = relative(root, file).split(sep).join("/");
		const source = readFileSync(file, "utf8");
		const page = parsePage(source);
		const review = reviewState(source);
		if (review.stage === "deprecated" || review.stage === "archived") continue;
		const due = text(page.meta, "stale_after");
		const fresh = freshness(due, now);
		const check = [
			...review.stage === "needs_review" ? [`tagged ${REVIEW_TAG$1}`] : [],
			...review.stage === "draft" || fresh === "fresh" ? [] : [fresh === "stale" ? `stale_after ${due ?? ""} has passed` : `stale_after "${due ?? ""}" is not a date`],
			...moved.get(path) ?? []
		];
		if (check.length === 0 && review.state === "reviewed") {
			reviewed += 1;
			continue;
		}
		const by = review.generatedBy === void 0 ? "" : ` by ${review.generatedBy}${review.generatedAt === void 0 ? "" : ` on ${review.generatedAt.slice(0, 10)}`}`;
		pages.push({
			path,
			title: text(page.meta, "title") ?? path,
			kind: check.length > 0 ? "check" : "draft",
			reasons: [...check, ...review.state === "reviewed" ? [`last reviewed by ${review.reviewer ?? "?"} on ${(review.reviewedAt ?? "?").slice(0, 10)}`] : [review.verifiedBeforeChange === true ? `changed${by} since its last review` : `never reviewed${by === "" ? "" : `, written${by}`}`]]
		});
	}
	return {
		pages: [...pages.filter((page) => page.kind === "check"), ...pages.filter((page) => page.kind === "draft")],
		reviewed,
		gitUnavailable: report.gitUnavailable
	};
}
/**
* Why a file can never be marked reviewed, by its path.
* @param path - bundle-relative.
* @returns the reason, or undefined for a page.
*/
function reviewable(path) {
	if (path.split("/").includes("..") || !path.endsWith(".md")) return "is not a page of this wiki";
	if (path === "SCHEMA.md" || path === "log.md" || /(^|\/)index\.md$/.test(path) || path.startsWith("sources/")) return "is not a page people review";
	return path.startsWith("archive/") ? "is archived; archived pages are never edited" : void 0;
}
/**
* Record a person's review on the pages they confirmed: all of them, or none
* when one cannot be marked.
* @param root - the bundle root.
* @param paths - bundle-relative pages.
* @param by - the person's id, as they gave it.
* @param until - when the pages are due again (`YYYY-MM-DD`); default 182 days from today.
* @returns the pages marked, the id and the date.
*/
function markPages(root, paths, by, until) {
	const reviewer = by.trim().replace(/^human:/, "");
	if (!/^[^\s"'\\{}[\],:#]+$/.test(reviewer)) throw new HubError("--by needs the id the person gave, without spaces or quotes, for example alice");
	const staleAfter = until ?? today(new Date(Date.now() + 157248e5));
	if (!/^\d{4}-\d{2}-\d{2}$/.test(staleAfter) || (parseInstant(staleAfter) ?? 0) <= Date.now()) throw new HubError("--stale-after needs a future date, YYYY-MM-DD");
	const wanted = [...new Set(paths.map((path) => path.replace(/\\/g, "/").replace(/^(\.?\/)+/, "")))];
	if (wanted.length === 0) throw new HubError("name the pages the person confirmed (bundle-relative paths)");
	const problems = [];
	const out = [];
	for (const path of wanted) {
		const file = join(root, ...path.split("/"));
		const refused = reviewable(path) ?? (existsSync(file) && statSync(file).isFile() ? void 0 : "does not exist in this bundle");
		if (refused !== void 0) {
			problems.push(`${path} ${refused}`);
			continue;
		}
		const before = readFileSync(file, "utf8");
		if (reviewState(before).stage === "deprecated") {
			problems.push(`${path} is deprecated`);
			continue;
		}
		let after;
		try {
			after = markReviewed(before, reviewer, staleAfter);
		} catch (error) {
			problems.push(`${path}: ${error.message}`);
			continue;
		}
		if (reviewState(after).state !== "reviewed") problems.push(`${path}: its generated.at (${reviewState(before).generatedAt ?? "none"}) is later than now, so a review would not count; correct that time first`);
		else out.push({
			file,
			text: after
		});
	}
	if (problems.length > 0) throw new HubError(`nothing was marked:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
	for (const { file, text: next } of out) writeFileSync(file, next);
	return {
		marked: wanted,
		reviewer,
		staleAfter
	};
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
*     lint                                     check the bundle against the OKF spec
*                                              and its own conventions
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
*     rules [--print]                          bring the Team rules in SCHEMA.md up to
*                                              date, leaving the rest of it alone;
*                                              --print only shows the current ones
*     version
*
*   In a team wiki hub (see its skills/wiki-*):
*     new-project --name NAME [--repo URL]… [--owner WHO] [--summary TEXT] [--folder DIR]
*                                              lay out a project's bundle and register
*                                              it in AGENTS.md
*     sync-status                              check the project's code out under .code/
*                                              and list what changed since the wiki's last
*                                              sync, and the pages that cite it
*     sync-record                              then, with the pages updated: record the
*                                              commits sync-status reported in log.md
*     review-queue                             the pages waiting for a person, and why
*     mark-reviewed PAGE… --by ID [--stale-after DATE]
*                                              record a person's review on pages that
*                                              person confirmed
*
* `--bundle` is relative to the current folder; without it the folder itself
* is the bundle when it holds SCHEMA.md, else its one subfolder that does.
* Exit 0 on success, 1 when lint finds errors, drift finds moved sources or
* sync-status cannot read a repository, 2 on a usage problem.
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
	const add = (value) => {
		const before = flags.get(key ?? "");
		flags.set(key ?? "", key === "repo" && typeof before === "string" ? `${before}<br>${value}` : value);
	};
	if (inline !== void 0) add(inline);
	else if ([
		"bundle",
		"name",
		"description",
		"python",
		"validator",
		"hash",
		"sha256",
		"type",
		"limit",
		"repo",
		"owner",
		"summary",
		"folder",
		"by",
		"stale-after"
	].includes(key ?? "") && next !== void 0) {
		add(next);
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
	console.error("usage: node okf.js <init|lint|search|similar|index|links|log|move|drift|migrate|rules|version|new-project|sync-status|sync-record|review-queue|mark-reviewed> [--bundle DIR] …");
	process.exit(2);
}
if (command === void 0) usage("no command");
if (command === "version" || command === "--version") {
	console.log(`okf.js ${TOOLCHAIN_VERSION} (OKF 0.3)`);
	process.exit(0);
}
if (command === "rules" && flags.has("print")) {
	console.log(sharedRules());
	process.exit(0);
}
if (command === "new-project") {
	const words = (name) => {
		if (flags.get(name) === true) usage(`--${name} needs a value`);
		const value = flag(name);
		return value === void 0 ? void 0 : unmojibake(value);
	};
	const [name, folder, repos, owner, summary] = [
		"name",
		"folder",
		"repo",
		"owner",
		"summary"
	].map(words);
	hubCommand(() => {
		const made = newProject(process.cwd(), {
			name: name ?? "",
			...folder === void 0 ? {} : { folder },
			...repos === void 0 ? {} : { repos },
			...owner === void 0 ? {} : { owner },
			...summary === void 0 ? {} : { summary }
		});
		console.log(`created ${made.folder}/ (SCHEMA.md, index.md, log.md) and registered it in AGENTS.md`);
		for (const note of made.notes) console.log(`note: ${note}`);
		console.log(`next: fill in the Domain and tags in ${made.folder}/SCHEMA.md${repos === void 0 ? "" : `, then run 'okf.js sync-status --bundle ${made.folder}' to check out the code and read it through`}`);
	});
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
	case "rules": {
		const done = refreshRules(root);
		if (done === void 0) usage(`no SCHEMA.md in ${root}`);
		if (done.state === "current") console.log("rules: the Team rules in SCHEMA.md are up to date");
		else if (done.state === "newer") console.log("rules: SCHEMA.md has newer Team rules than this okf.js; left as they are");
		else {
			console.log(`rules: ${done.state === "absent" ? "added the Team rules to" : "brought the Team rules up to date in"} SCHEMA.md`);
			if (done.kept.length > 0) console.log(`  moved to Project rules, because they are not the plugin's:\n${done.kept.map((line) => `    ${line}`).join("\n")}`);
			console.log(`next: read the diff${done.state === "earlier" ? " (a change someone made inside one of the old Team rules is not carried over; put it under Project rules)" : ""}, then run lint and add a log entry`);
		}
		break;
	}
	case "sync-status": {
		const failed = hubCommand(() => {
			const report = syncStatus(root);
			console.log(report.lines.join("\n"));
			return report.failed;
		});
		process.exitCode = failed > 0 ? 1 : 0;
		break;
	}
	case "sync-record":
		hubCommand(() => {
			console.log(syncRecord(root).join("\n"));
		});
		break;
	case "review-queue": {
		const queue = reviewQueue(root);
		const headings = {
			check: "Check again against the sources",
			draft: "Not reviewed yet"
		};
		for (const kind of ["check", "draft"]) {
			const pages = queue.pages.filter((page) => page.kind === kind);
			if (pages.length > 0) console.log(`${headings[kind]} (${String(pages.length)}):\n${pages.map((page) => `- ${page.path} — ${page.title}: ${page.reasons.join("; ")}`).join("\n")}\n`);
		}
		if (queue.gitUnavailable) console.log("git unavailable; blob: pins not checked");
		console.log(`review-queue: ${String(queue.pages.length)} page(s) waiting, ${String(queue.reviewed)} reviewed and current`);
		break;
	}
	case "mark-reviewed": {
		const by = flag("by");
		if (by === void 0) usage("mark-reviewed needs --by with the id the person gave");
		if (flags.get("stale-after") === true) usage("--stale-after needs a date, YYYY-MM-DD");
		hubCommand(() => {
			const done = markPages(root, positional, unmojibake(by), flag("stale-after"));
			for (const page of done.marked) console.log(`marked ${page}: reviewed by human:${done.reviewer}, stale after ${done.staleAfter}`);
			console.log("next: run index and lint, and add a log entry");
		});
		break;
	}
	default: usage(`unknown command '${command}'`);
}
/**
* Run a hub command, ending with its reason when it cannot go on.
* @param work - the command.
* @returns what it returns.
*/
function hubCommand(work) {
	try {
		return work();
	} catch (error) {
		if (!(error instanceof HubError)) throw error;
		console.error(`okf.js ${command ?? ""}: ${error.message}`);
		process.exit(2);
	}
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