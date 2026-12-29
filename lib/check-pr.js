import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
//#region src/host/stage.ts
/** The tag that flags a stable page for re-checking. */
const REVIEW_TAG = "needs-review";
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
	const flagged = page.tags?.includes(REVIEW_TAG) === true;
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
//#region src/host/publish.ts
/**
* A page or folder name as an Azure DevOps wiki file name.
* @param title - the title shown in the wiki.
* @returns the name (without `.md`).
*/
function adoName(title) {
	return (title.replace(/[\\/#\r\n\t]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "Untitled").replace(/%/g, "%25").replace(/[:<>*?|"-]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`).replace(/ /g, "-");
}
/**
* The project a `published/Projects/…` path belongs to, as its file name.
* @param path - hub-relative.
* @returns the encoded project name, or undefined.
*/
function publishedProject(path) {
	return /^published\/Projects\/([^/]+?)(?:\.md$|\/)/.exec(path)?.[1];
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
//#region src/check-pr.ts
/**
* CI check for an agent's team wiki pull request: may it auto-merge?
*
* Runs in the wiki repository's workflow (examples/wiki-auto-merge.yml):
*
*     node check-pr.js <base-ref> [head-ref=HEAD] [wiki-root]
*
* The project a change belongs to comes from the hub's AGENTS.md registry
* (its Bundle column; `published/Projects/<Project>/` belongs to that project
* too), on either side of the change. Without a registry, it is the folder
* directly under `wiki-root` (default: the repository root) that holds a
* SCHEMA.md, or `wiki-root` itself when it is a bundle. A pull request must
* touch exactly one project. Changes to `published/` and `AGENTS.md` always
* need a person.
*
* Exit 0: eligible (only unreviewed pages, new captures, index.md files, log.md).
* Exit 1: needs a person; the reasons are printed. Exit 2: usage or git error.
* When `GITHUB_OUTPUT` is set, writes `wiki=<folder>` there so the workflow
* lints that project wiki. The verdict is recomputed from git here, never read
* from the label the agent set. Node built-ins only.
*
*     node check-pr.js --wikis <base-ref> [head-ref=HEAD] [wiki-root]
*
* prints instead the bundle folders to lint for that change, one per line
* (`.` is the repository root), and always exits 0 when git works: every wiki
* with a changed file, and every one the change registers in AGENTS.md. A wiki
* the change removes is left out, unless the registry still lists it.
* examples/wiki-lint.yml runs it on every pull request.
*/
const args = process.argv.slice(2);
const listOnly = args[0] === "--wikis";
const [baseRef, headRef = "HEAD", rootArg = ""] = listOnly ? args.slice(1) : args;
if (baseRef === void 0) {
	console.error("usage: node check-pr.js [--wikis] <base-ref> [head-ref=HEAD] [wiki-root]");
	process.exit(2);
}
const root = rootArg.replace(/\\/g, "/").replace(/^\.\/|\/$/g, "");
/**
* Run git.
* @param args - arguments.
* @returns stdout.
*/
function git(...args) {
	return execFileSync("git", args, {
		encoding: "utf8",
		maxBuffer: 67108864,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		]
	});
}
/**
* A file at a ref, or undefined.
* @param ref - the commit.
* @param path - the path.
* @returns the text.
*/
function show(ref, path) {
	try {
		return git("show", `${ref}:${path}`);
	} catch {
		return;
	}
}
/**
* Whether a file exists at either ref.
* @param refs - the commits.
* @param path - the path.
* @returns true when one has it.
*/
function existsAt(refs, path) {
	return refs.some((ref) => {
		try {
			git("cat-file", "-e", `${ref}:${path}`);
			return true;
		} catch {
			return false;
		}
	});
}
try {
	const mergeBase = git("merge-base", baseRef, headRef).trim();
	const parts = git("diff", "--name-status", "--no-renames", "-z", mergeBase, headRef).split("\0");
	const files = [];
	for (let index = 0; index + 1 < parts.length; index += 2) {
		const code = parts[index] ?? "";
		const path = parts[index + 1] ?? "";
		const status = code.startsWith("A") ? "added" : code.startsWith("D") ? "deleted" : "modified";
		const before = status === "added" ? void 0 : show(mergeBase, path);
		const after = status === "deleted" ? void 0 : show(headRef, path);
		files.push({
			path,
			status,
			...before === void 0 ? {} : { before },
			...after === void 0 ? {} : { after }
		});
	}
	const refs = [mergeBase, headRef];
	const prefix = root === "" ? "" : `${root}/`;
	const registry = [...parseRegistry(show(mergeBase, "AGENTS.md") ?? "")?.entries ?? [], ...parseRegistry(show(headRef, "AGENTS.md") ?? "")?.entries ?? []];
	const added = files.filter((file) => file.status === "added" && file.path.endsWith("/SCHEMA.md")).map((file) => file.path.slice(0, -10));
	const rootIsWiki = registry.length === 0 && existsAt(refs, `${prefix}SCHEMA.md`);
	const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
	const wikiOf = (path) => {
		const published = publishedProject(path);
		if (published !== void 0) return registry.find((entry) => adoName(entry.project) === published || slug(entry.project) === slug(published))?.bundle;
		const match = [...registry.map((entry) => entry.bundle), ...added].sort((a, b) => b.length - a.length).find((folder) => path.startsWith(`${folder}/`));
		if (match !== void 0 || registry.length > 0) return match;
		if (!path.startsWith(prefix)) return void 0;
		const first = path.slice(prefix.length).split("/");
		if (first.length > 1 && existsAt(refs, `${prefix}${first[0] ?? ""}/SCHEMA.md`)) return `${prefix}${first[0] ?? ""}`;
		return rootIsWiki ? root : void 0;
	};
	if (listOnly) {
		const bundles = (ref) => parseRegistry(show(ref, "AGENTS.md") ?? "")?.entries.map((entry) => entry.bundle) ?? [];
		const before = new Set(bundles(mergeBase));
		const registered = new Set(bundles(headRef));
		const unregistered = (path) => {
			const parts = path.split("/").slice(0, -1);
			if (/^(\.|scripts$|skills$)/.test(parts[0] ?? ".")) return void 0;
			return parts.map((_, index) => parts.slice(0, index + 1).join("/")).find((folder) => existsAt(refs, `${folder}/SCHEMA.md`));
		};
		const touched = files.filter((file) => !file.path.startsWith("published/")).map((file) => wikiOf(file.path) ?? unregistered(file.path));
		const lintable = [.../* @__PURE__ */ new Set([...touched, ...[...registered].filter((bundle) => !before.has(bundle))])].filter((wiki) => wiki !== void 0).filter((wiki) => wiki === "" || registered.has(wiki) || existsAt([headRef], wiki));
		for (const wiki of lintable.sort()) console.log(wiki === "" ? "." : wiki);
		process.exit(0);
	}
	const wikis = [...new Set(files.map((file) => wikiOf(file.path)).filter((wiki) => wiki !== void 0))];
	const wiki = wikis.length === 1 ? wikis[0] ?? "" : "";
	if (process.env.GITHUB_OUTPUT !== void 0 && process.env.GITHUB_OUTPUT !== "") appendFileSync(process.env.GITHUB_OUTPUT, `wiki=${wiki}\n`);
	if (process.env.TF_BUILD === "True") console.log(`##vso[task.setvariable variable=wiki;isOutput=true]${wiki}`);
	const verdict = judge(wiki, files);
	if (wikis.length === 0) verdict.reasons.push(`touches no project wiki under ${root || "the repository root"}`);
	if (wikis.length > 1) verdict.reasons.push(`touches ${String(wikis.length)} project wikis: ${wikis.join(", ")}`);
	console.log(`project wiki: ${wiki || "(none)"}`);
	for (const page of verdict.pages) console.log(`${page.status.padEnd(8)} ${page.path}  [${page.before === void 0 ? "new" : describeReview(page.before)} → ${page.after === void 0 ? "deleted" : describeReview(page.after)}]`);
	if (verdict.reasons.length === 0) {
		console.log("eligible for auto-merge");
		process.exit(0);
	}
	console.log("needs a human review:");
	for (const reason of verdict.reasons) console.log(`- ${reason}`);
	process.exit(1);
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(2);
}
//#endregion
export {};
