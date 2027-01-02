window.__ModuleLoader__.load({
	id: "@local/dsh-okf",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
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
		//#endregion
		//#region src/client/styles.ts
		const feedback = "background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 90ms ease";
		const mono = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
		const table = {
			chip: {
				display: "inline-flex",
				alignItems: "center",
				gap: 5,
				height: 26,
				maxWidth: 200,
				padding: "0 9px",
				borderWidth: .5,
				borderStyle: "solid",
				borderColor: "var(--dsw-alias-border-l3)",
				borderRadius: 7,
				background: "transparent",
				color: "var(--dsw-alias-label-secondary)",
				font: "inherit",
				fontSize: 12,
				lineHeight: 1,
				whiteSpace: "nowrap",
				cursor: "pointer",
				userSelect: "none",
				transition: feedback
			},
			chipActive: {
				color: "var(--dsw-alias-label-primary)",
				borderColor: "var(--dsw-alias-brand-primary)"
			},
			chipCompact: {
				height: 28,
				maxWidth: 160,
				borderColor: "transparent",
				borderRadius: 8,
				padding: "0 8px"
			},
			chipText: {
				overflow: "hidden",
				textOverflow: "ellipsis"
			},
			hover: {
				background: "var(--dsw-alias-interactive-bg-hover)",
				color: "var(--dsw-alias-label-primary)"
			},
			pressed: {
				background: "var(--dsw-alias-interactive-bg-active)",
				transform: "scale(0.97)"
			},
			backdrop: {
				position: "fixed",
				inset: 0,
				zIndex: 1e3,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				padding: 16,
				background: "rgb(0 0 0 / 0.36)",
				pointerEvents: "auto",
				fontFamily: "inherit"
			},
			dialog: {
				display: "flex",
				flexDirection: "column",
				width: "min(1180px, 100%)",
				height: "min(820px, 100%)",
				border: "0.5px solid var(--dsw-alias-border-l3)",
				borderRadius: 14,
				overflow: "hidden",
				background: "var(--dsw-alias-bg-base)",
				color: "var(--dsw-alias-label-primary)",
				boxShadow: "0 16px 48px rgb(0 0 0 / 0.28)",
				fontSize: 13
			},
			header: {
				display: "flex",
				alignItems: "center",
				gap: 12,
				flexWrap: "wrap",
				padding: "12px 16px",
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)"
			},
			title: {
				margin: 0,
				fontSize: 15,
				fontWeight: 600,
				flex: "none"
			},
			sessionBar: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				flex: 1,
				minWidth: 240,
				flexWrap: "wrap"
			},
			muted: {
				color: "var(--dsw-alias-label-tertiary)",
				fontSize: 12
			},
			secondary: { color: "var(--dsw-alias-label-secondary)" },
			body: {
				display: "flex",
				flex: 1,
				minHeight: 0
			},
			side: {
				display: "flex",
				flexDirection: "column",
				width: 300,
				flex: "none",
				minHeight: 0,
				borderRight: "0.5px solid var(--dsw-alias-border-l3)",
				background: "var(--dsw-alias-bg-layer-1, transparent)"
			},
			sideScroll: {
				flex: 1,
				overflowY: "auto",
				padding: 10
			},
			sectionTitle: {
				margin: "4px 4px 8px",
				fontSize: 11,
				fontWeight: 600,
				letterSpacing: .4,
				textTransform: "uppercase",
				color: "var(--dsw-alias-label-tertiary)"
			},
			main: {
				flex: 1,
				minWidth: 0,
				display: "flex",
				flexDirection: "column",
				minHeight: 0
			},
			mainScroll: {
				flex: 1,
				overflowY: "auto",
				padding: "14px 18px 24px"
			},
			entry: {
				display: "block",
				width: "100%",
				textAlign: "left",
				padding: "8px 10px",
				marginBottom: 4,
				borderWidth: .5,
				borderStyle: "solid",
				borderColor: "transparent",
				borderRadius: 8,
				background: "transparent",
				color: "inherit",
				font: "inherit",
				cursor: "pointer",
				transition: feedback
			},
			entrySelected: {
				borderColor: "var(--dsw-alias-border-l2)",
				background: "var(--dsw-alias-interactive-bg-active)"
			},
			entryName: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				fontWeight: 600,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			},
			entryMeta: {
				marginTop: 3,
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary)",
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			},
			badge: {
				display: "inline-block",
				flex: "none",
				padding: "1px 6px",
				borderRadius: 9,
				fontSize: 10,
				fontWeight: 500,
				border: "0.5px solid var(--dsw-alias-border-l3)",
				color: "var(--dsw-alias-label-secondary)"
			},
			badgeBrand: {
				borderColor: "var(--dsw-alias-brand-primary)",
				color: "var(--dsw-alias-brand-primary)"
			},
			badgeWarn: {
				borderColor: "var(--dsw-alias-state-warn-primary)",
				color: "var(--dsw-alias-state-warn-primary)"
			},
			badgeError: {
				borderColor: "var(--dsw-alias-state-error-primary)",
				color: "var(--dsw-alias-state-error-primary)"
			},
			badgeOk: {
				borderColor: "var(--dsw-alias-state-success-primary)",
				color: "var(--dsw-alias-state-success-primary)"
			},
			button: {
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				gap: 4,
				minHeight: 28,
				padding: "3px 10px",
				borderWidth: .5,
				borderStyle: "solid",
				borderColor: "var(--dsw-alias-border-l3)",
				borderRadius: 7,
				background: "transparent",
				color: "var(--dsw-alias-label-primary)",
				font: "inherit",
				fontSize: 12,
				whiteSpace: "nowrap",
				cursor: "pointer",
				userSelect: "none",
				transition: feedback
			},
			buttonPrimary: {
				background: "var(--dsw-alias-brand-primary)",
				borderColor: "var(--dsw-alias-brand-primary)",
				color: "var(--dsw-alias-bg-base)"
			},
			buttonDanger: { color: "var(--dsw-alias-state-error-primary)" },
			disabled: {
				opacity: .45,
				cursor: "not-allowed",
				transform: "none"
			},
			iconButton: {
				minWidth: 28,
				padding: "3px 6px"
			},
			row: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				flexWrap: "wrap"
			},
			input: {
				width: "100%",
				boxSizing: "border-box",
				minHeight: 30,
				padding: "5px 9px",
				border: "0.5px solid var(--dsw-alias-border-l2)",
				borderRadius: 7,
				outline: "none",
				background: "var(--dsw-alias-bg-base)",
				color: "var(--dsw-alias-label-primary)",
				font: "inherit",
				fontSize: 12
			},
			select: {
				minHeight: 28,
				maxWidth: 320,
				padding: "3px 8px",
				border: "0.5px solid var(--dsw-alias-border-l2)",
				borderRadius: 7,
				background: "var(--dsw-alias-bg-base)",
				color: "var(--dsw-alias-label-primary)",
				font: "inherit",
				fontSize: 12
			},
			label: {
				display: "block",
				margin: "8px 0 4px",
				fontSize: 11,
				color: "var(--dsw-alias-label-secondary)"
			},
			form: {
				marginTop: 10,
				padding: 10,
				border: "0.5px solid var(--dsw-alias-border-l3)",
				borderRadius: 10
			},
			tabs: {
				display: "flex",
				gap: 4,
				marginBottom: 4
			},
			tab: { flex: 1 },
			tabActive: {
				borderColor: "var(--dsw-alias-brand-primary)",
				color: "var(--dsw-alias-brand-primary)"
			},
			note: {
				margin: "6px 0 0",
				fontSize: 11,
				lineHeight: 1.45,
				color: "var(--dsw-alias-label-tertiary)",
				overflowWrap: "anywhere"
			},
			error: {
				margin: "8px 0 0",
				padding: "6px 8px",
				borderRadius: 7,
				fontSize: 12,
				whiteSpace: "pre-wrap",
				overflowWrap: "anywhere",
				color: "var(--dsw-alias-state-error-primary)",
				border: "0.5px solid var(--dsw-alias-state-error-primary)"
			},
			success: {
				margin: "8px 0 0",
				fontSize: 12,
				color: "var(--dsw-alias-state-success-primary)"
			},
			candidate: {
				fontFamily: mono,
				fontSize: 11
			},
			previewHead: {
				display: "flex",
				flexDirection: "column",
				gap: 6,
				paddingBottom: 12,
				marginBottom: 12,
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)"
			},
			previewTitle: {
				margin: 0,
				fontSize: 17,
				fontWeight: 600,
				overflowWrap: "anywhere"
			},
			stats: {
				display: "flex",
				gap: 6,
				flexWrap: "wrap"
			},
			group: {
				margin: "14px 0 6px",
				fontSize: 11,
				fontWeight: 600,
				letterSpacing: .4,
				textTransform: "uppercase",
				color: "var(--dsw-alias-label-tertiary)"
			},
			pageRow: {
				display: "block",
				width: "100%",
				textAlign: "left",
				padding: "7px 9px",
				borderRadius: 7,
				border: "none",
				background: "transparent",
				color: "inherit",
				font: "inherit",
				cursor: "pointer",
				transition: feedback
			},
			pageTitle: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				flexWrap: "wrap",
				fontWeight: 500
			},
			pageDesc: {
				marginTop: 2,
				fontSize: 12,
				color: "var(--dsw-alias-label-secondary)",
				lineHeight: 1.4
			},
			pagePath: {
				fontFamily: mono,
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary)"
			},
			metaTable: {
				width: "100%",
				borderCollapse: "collapse",
				margin: "8px 0 16px",
				fontSize: 12
			},
			metaKey: {
				width: 140,
				padding: "3px 8px 3px 0",
				verticalAlign: "top",
				color: "var(--dsw-alias-label-tertiary)",
				fontFamily: mono,
				fontSize: 11
			},
			metaValue: {
				padding: "3px 0",
				verticalAlign: "top",
				overflowWrap: "anywhere",
				fontFamily: mono,
				fontSize: 11,
				whiteSpace: "pre-wrap"
			},
			empty: {
				padding: "40px 12px",
				textAlign: "center",
				color: "var(--dsw-alias-label-tertiary)"
			},
			markdown: {
				lineHeight: 1.6,
				fontSize: 13.5,
				overflowWrap: "anywhere"
			},
			mdHeading: {
				margin: "18px 0 8px",
				fontWeight: 600,
				lineHeight: 1.3
			},
			mdParagraph: { margin: "0 0 10px" },
			mdCode: {
				padding: "1px 5px",
				borderRadius: 4,
				background: "var(--dsw-alias-interactive-bg-hover)",
				fontFamily: mono,
				fontSize: "0.9em"
			},
			mdPre: {
				margin: "0 0 12px",
				padding: "10px 12px",
				borderRadius: 8,
				overflowX: "auto",
				background: "var(--dsw-alias-interactive-bg-hover)",
				fontFamily: mono,
				fontSize: 12,
				lineHeight: 1.5
			},
			mdQuote: {
				margin: "0 0 12px",
				padding: "2px 12px",
				borderLeft: "3px solid var(--dsw-alias-border-l2)",
				color: "var(--dsw-alias-label-secondary)"
			},
			mdList: {
				margin: "0 0 10px",
				paddingLeft: 22
			},
			mdItem: { margin: "2px 0" },
			mdRule: {
				margin: "16px 0",
				border: "none",
				borderTop: "0.5px solid var(--dsw-alias-border-l3)"
			},
			mdLink: {
				color: "var(--dsw-alias-link)",
				textDecoration: "none",
				cursor: "pointer"
			},
			mdTableWrap: {
				margin: "0 0 12px",
				overflowX: "auto"
			},
			mdTable: {
				borderCollapse: "collapse",
				fontSize: 12.5
			},
			mdCell: {
				padding: "5px 9px",
				border: "0.5px solid var(--dsw-alias-border-l3)",
				verticalAlign: "top"
			},
			mdHeadCell: {
				fontWeight: 600,
				background: "var(--dsw-alias-interactive-bg-hover)"
			},
			twPage: {
				display: "flex",
				flexDirection: "column",
				height: "100%",
				minHeight: 0,
				background: "var(--dsw-alias-bg-base)",
				color: "var(--dsw-alias-label-primary)",
				fontSize: 14,
				lineHeight: 1.45
			},
			twHeader: {
				display: "flex",
				alignItems: "center",
				gap: "10px 8px",
				flexWrap: "wrap",
				padding: "18px 32px 0"
			},
			twTitle: {
				margin: 0,
				fontSize: 20,
				fontWeight: 600
			},
			twRepo: {
				fontFamily: mono,
				fontSize: 12,
				color: "var(--dsw-alias-label-tertiary)",
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap",
				minWidth: 0
			},
			twMono: {
				fontFamily: mono,
				fontSize: 11,
				color: "var(--dsw-alias-label-tertiary)",
				overflowWrap: "anywhere"
			},
			twSpacer: { flex: 1 },
			twAction: {
				minHeight: 32,
				padding: "0 12px",
				gap: 6,
				borderRadius: 8,
				fontSize: 14
			},
			twActionQuiet: { borderColor: "transparent" },
			twTabs: {
				display: "flex",
				flex: "none",
				gap: 22,
				padding: "12px 32px 0",
				overflowX: "auto",
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)"
			},
			twTab: {
				flex: "none",
				minHeight: 38,
				padding: 0,
				borderWidth: 0,
				borderBottomWidth: 2,
				borderStyle: "solid",
				borderColor: "transparent",
				background: "transparent",
				color: "var(--dsw-alias-label-secondary)",
				font: "inherit",
				fontWeight: 400,
				cursor: "pointer",
				whiteSpace: "nowrap"
			},
			twTabActive: {
				color: "var(--dsw-alias-label-primary)",
				borderColor: "var(--dsw-alias-brand-primary)",
				fontWeight: 600
			},
			twScroll: {
				flex: 1,
				minHeight: 0,
				overflowY: "auto"
			},
			twContent: {
				maxWidth: 1120,
				padding: "22px 32px 36px",
				boxSizing: "border-box"
			},
			twHint: {
				margin: "12px 32px 0",
				color: "var(--dsw-alias-label-secondary)"
			},
			twToolbar: {
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				gap: 8
			},
			twSearch: {
				flex: "0 1 220px",
				minWidth: 120,
				height: 32,
				marginLeft: "auto",
				padding: "0 10px",
				boxSizing: "border-box",
				border: "0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3))",
				borderRadius: 8,
				background: "transparent",
				color: "inherit",
				font: "inherit"
			},
			twEllipsis: {
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap",
				minWidth: 0
			},
			twMenu: {
				position: "absolute",
				top: "calc(100% + 6px)",
				zIndex: 5,
				width: 270,
				maxHeight: 360,
				overflowY: "auto",
				padding: 6,
				boxSizing: "border-box",
				border: "0.5px solid var(--dsw-alias-border-l3)",
				borderRadius: 10,
				background: "var(--dsw-alias-bg-layer-3)",
				boxShadow: "0 8px 28px rgb(0 0 0 / 0.16)",
				fontSize: 14,
				fontWeight: 400
			},
			twMenuNote: {
				padding: "6px 10px 8px",
				fontSize: 13,
				color: "var(--dsw-alias-label-secondary)"
			},
			twMenuItem: {
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: 12,
				width: "100%",
				minHeight: 32,
				padding: "6px 10px",
				boxSizing: "border-box",
				border: "none",
				borderRadius: 6,
				background: "transparent",
				color: "var(--dsw-alias-label-primary)",
				font: "inherit",
				textAlign: "left",
				textDecoration: "none",
				cursor: "pointer"
			},
			twTable: {
				width: "100%",
				borderCollapse: "separate",
				borderSpacing: 0,
				tableLayout: "fixed"
			},
			twHeadCell: {
				padding: "0 12px 8px 0",
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)",
				textAlign: "left",
				fontSize: 13,
				fontWeight: 400,
				color: "var(--dsw-alias-label-secondary)"
			},
			twCell: {
				padding: "13px 12px 13px 0",
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)",
				textAlign: "left",
				verticalAlign: "top",
				fontWeight: 400,
				overflowWrap: "anywhere"
			},
			twName: {
				padding: 0,
				border: "none",
				background: "transparent",
				color: "inherit",
				font: "inherit",
				fontSize: 15,
				fontWeight: 600,
				textAlign: "left",
				cursor: "pointer"
			},
			twDot: {
				display: "inline-block",
				flex: "none",
				width: 8,
				height: 8,
				borderRadius: "50%"
			},
			twStatus: {
				display: "inline-flex",
				alignItems: "baseline",
				gap: 8
			},
			twBar: {
				display: "inline-block",
				height: 5,
				borderRadius: 3,
				overflow: "hidden",
				background: "var(--dsw-alias-interactive-bg-active)"
			},
			twBarFill: {
				display: "block",
				height: "100%",
				background: "var(--dsw-alias-brand-primary)"
			},
			twDetailHead: {
				display: "flex",
				alignItems: "flex-start",
				gap: "12px 8px",
				flexWrap: "wrap",
				marginTop: 4
			},
			twDetailName: {
				margin: 0,
				fontSize: 22,
				fontWeight: 600,
				lineHeight: 1.3
			},
			twProjectMenu: {
				minHeight: 0,
				padding: 0,
				gap: 8,
				fontSize: 22,
				fontWeight: 600
			},
			twSection: {
				margin: 0,
				fontSize: 15,
				fontWeight: 600
			},
			twStepRow: {
				display: "grid",
				gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
				gap: 8,
				margin: 0,
				padding: 0,
				listStyle: "none"
			},
			twStep: {
				paddingTop: 9,
				borderTop: "3px solid var(--dsw-alias-interactive-bg-active)",
				color: "var(--dsw-alias-label-secondary)"
			},
			twCheck: {
				flex: "none",
				width: 16,
				height: 16,
				margin: 0,
				accentColor: "var(--dsw-alias-brand-primary)"
			},
			twRow: {
				display: "flex",
				alignItems: "flex-start",
				gap: "8px 14px",
				flexWrap: "wrap",
				padding: "11px 0",
				borderBottom: "0.5px solid var(--dsw-alias-border-l3)"
			},
			twRowMain: {
				flex: "1 1 220px",
				minWidth: 0,
				overflowWrap: "anywhere"
			},
			twReasons: {
				margin: "4px 0 0",
				paddingLeft: 18,
				fontSize: 12,
				color: "var(--dsw-alias-label-secondary)"
			},
			twLink: {
				color: "var(--dsw-alias-link)",
				textDecoration: "none"
			},
			twForm: {
				maxWidth: 560,
				margin: "28px auto",
				padding: "0 22px",
				display: "flex",
				flexDirection: "column",
				gap: 4
			},
			twModal: {
				display: "flex",
				flexDirection: "column",
				width: "min(620px, 100%)",
				maxHeight: "100%",
				overflow: "hidden",
				border: "0.5px solid var(--dsw-alias-border-l3)",
				borderRadius: 14,
				background: "var(--dsw-alias-bg-base)",
				color: "var(--dsw-alias-label-primary)",
				boxShadow: "0 16px 48px rgb(0 0 0 / 0.28)",
				fontSize: 13
			},
			twModalBody: {
				padding: "14px 18px",
				overflowY: "auto",
				display: "flex",
				flexDirection: "column",
				gap: 4
			},
			twModalFoot: {
				display: "flex",
				justifyContent: "flex-end",
				gap: 8,
				padding: "12px 18px",
				borderTop: "0.5px solid var(--dsw-alias-border-l3)"
			},
			twSteps: {
				margin: "10px 0 0",
				padding: "10px 12px 10px 30px",
				borderRadius: 10,
				background: "var(--dsw-alias-interactive-bg-hover)",
				fontSize: 12,
				lineHeight: 1.6,
				color: "var(--dsw-alias-label-secondary)"
			},
			twTextarea: {
				minHeight: 70,
				resize: "vertical",
				fontFamily: "inherit"
			},
			twNotice: {
				margin: "12px 32px 0",
				padding: "8px 10px",
				borderRadius: 8,
				fontSize: 13,
				display: "flex",
				gap: 8,
				alignItems: "flex-start"
			}
		};
		/**
		* Read one style by name.
		* @param name - a key of this module's table.
		* @returns the style object.
		* @throws {Error} when the name is missing, which is a build-time mistake.
		*/
		function st(name) {
			const style = table[name];
			if (style === void 0) throw new Error(`okf: no style named ${JSON.stringify(name)}`);
			return style;
		}
		/**
		* Merge several named styles, skipping falsy names.
		* @param names - style names, or false/undefined to skip.
		* @returns the merged style.
		*/
		function sx(...names) {
			return Object.assign({}, ...names.filter((name) => typeof name === "string").map(st));
		}
		//#endregion
		//#region src/client/markdown.tsx
		/**
		* A small markdown renderer that builds React elements directly.
		*
		* Bundles come from remote repositories, so their text is untrusted. Building
		* elements (never `innerHTML`) means raw HTML in a page renders as text and
		* cannot run script. Links are limited to http(s) and mailto; any other href
		* is shown as text. Bundle links (`/concepts/foo.md`, `../entities/bar.md`)
		* are handed to `onBundleLink` so the preview can open the page in place;
		* links to other bundle files (a workbook or PDF kept under `sources/`) go
		* to `onFileLink`, which opens them with their default app.
		*
		* Covers what OKF pages use: ATX headings, paragraphs, emphasis, inline code,
		* fenced code, block quotes, nested lists, GFM tables, rules, links, images
		* (shown as links: the preview loads no remote content).
		*/
		/**
		* Resolve a link found in a page to a bundle-relative path.
		* @param href - the link target.
		* @param pagePath - the page holding the link.
		* @returns the bundle path, or undefined when the link leaves the bundle or is not a page.
		*/
		function bundleTarget(href, pagePath) {
			const target = bundleFile(href, pagePath);
			return target?.toLowerCase().endsWith(".md") === true ? target : void 0;
		}
		/**
		* Resolve a link found in a page to a bundle-relative file of any kind.
		* @param href - the link target.
		* @param pagePath - the page holding the link.
		* @returns the bundle path, or undefined when the link is external or leaves the bundle.
		*/
		function bundleFile(href, pagePath) {
			if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#")) return void 0;
			const target = href.split("#")[0]?.split("?")[0] ?? "";
			if (target === "") return void 0;
			const base = target.startsWith("/") ? [] : pagePath.split("/").slice(0, -1);
			for (const part of target.split("/")) {
				if (part === "" || part === ".") continue;
				if (part === "..") {
					if (base.length === 0) return void 0;
					base.pop();
				} else base.push(decodeURIComponent(part));
			}
			return base.join("/");
		}
		/**
		* Whether an external href is safe to open.
		* @param href - the target.
		* @returns true for http(s) and mailto.
		*/
		function safeExternal(href) {
			return /^(https?:|mailto:)/i.test(href);
		}
		let keySeed = 0;
		/** @returns a fresh element key. */
		const key = () => `m${String(keySeed += 1)}`;
		/**
		* Render inline markdown.
		* @param text - one paragraph's text.
		* @param options - link handling.
		* @returns the nodes.
		*/
		function inline(text, options) {
			const nodes = [];
			const pattern = /(`+)([\s\S]*?[^`])\1(?!`)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>|\*\*([^*]+?)\*\*|__([^_]+?)__|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|~~([^~]+?)~~/g;
			let last = 0;
			for (const match of text.matchAll(pattern)) {
				const at = match.index ?? 0;
				if (at > last) nodes.push(text.slice(last, at));
				last = at + match[0].length;
				if (match[2] !== void 0) nodes.push((0, react.createElement)("code", {
					key: key(),
					style: st("mdCode")
				}, match[2].trim()));
				else if (match[4] !== void 0) nodes.push(link(match[4], `🖼 ${match[3] || match[4]}`, options));
				else if (match[6] !== void 0) nodes.push(link(match[6], inline(match[5] ?? "", options), options));
				else if (match[7] !== void 0) nodes.push(link(match[7], match[7], options));
				else if (match[8] !== void 0 || match[9] !== void 0) nodes.push((0, react.createElement)("strong", { key: key() }, inline(match[8] ?? match[9] ?? "", options)));
				else if (match[10] !== void 0 || match[11] !== void 0) nodes.push((0, react.createElement)("em", { key: key() }, inline(match[10] ?? match[11] ?? "", options)));
				else if (match[12] !== void 0) nodes.push((0, react.createElement)("del", { key: key() }, inline(match[12], options)));
			}
			if (last < text.length) nodes.push(text.slice(last));
			return nodes;
		}
		/**
		* One link.
		* @param href - the target.
		* @param label - what to show.
		* @param options - link handling.
		* @returns a bundle link, an external link, or plain text.
		*/
		function link(href, label, options) {
			const target = bundleTarget(href, options.pagePath);
			if (target !== void 0) return (0, react.createElement)("a", {
				key: key(),
				href: "#",
				style: st("mdLink"),
				title: target,
				onClick: (event) => {
					event.preventDefault();
					options.onBundleLink(target);
				}
			}, label);
			const file = options.onFileLink === void 0 ? void 0 : bundleFile(href, options.pagePath);
			if (file !== void 0 && file !== "") return (0, react.createElement)("a", {
				key: key(),
				href: "#",
				style: st("mdLink"),
				title: file,
				onClick: (event) => {
					event.preventDefault();
					options.onFileLink?.(file);
				}
			}, label);
			if (safeExternal(href)) return (0, react.createElement)("a", {
				key: key(),
				href: fixSourceLink(href),
				target: "_blank",
				rel: "noopener noreferrer",
				style: st("mdLink")
			}, label);
			return (0, react.createElement)("span", {
				key: key(),
				title: href
			}, label);
		}
		/**
		* Split a table row into cells.
		* @param line - `| a | b |`.
		* @returns the cell texts.
		*/
		function cells(line) {
			return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
		}
		/**
		* Render block markdown.
		* @param source - the markdown.
		* @param options - link handling.
		* @returns the nodes.
		*/
		function renderMarkdown(source, options) {
			const lines = source.replace(/\r\n?/g, "\n").split("\n");
			const out = [];
			let index = 0;
			const isBlank = (line) => line === void 0 || line.trim() === "";
			const listMarker = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
			while (index < lines.length) {
				const line = lines[index] ?? "";
				if (isBlank(line)) {
					index += 1;
					continue;
				}
				const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
				if (fence !== null) {
					const close = fence[1] ?? "```";
					const code = [];
					index += 1;
					while (index < lines.length && !(lines[index] ?? "").trim().startsWith(close)) {
						code.push(lines[index] ?? "");
						index += 1;
					}
					index += 1;
					out.push((0, react.createElement)("pre", {
						key: key(),
						style: st("mdPre")
					}, (0, react.createElement)("code", null, code.join("\n"))));
					continue;
				}
				const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
				if (heading !== null) {
					const level = (heading[1] ?? "#").length;
					const style = {
						...st("mdHeading"),
						fontSize: [
							20,
							17,
							15,
							14,
							13,
							13
						][level - 1]
					};
					out.push((0, react.createElement)(`h${String(level)}`, {
						key: key(),
						style
					}, inline(heading[2] ?? "", options)));
					index += 1;
					continue;
				}
				if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
					out.push((0, react.createElement)("hr", {
						key: key(),
						style: st("mdRule")
					}));
					index += 1;
					continue;
				}
				if (/^\s*>/.test(line)) {
					const quote = [];
					while (index < lines.length && /^\s*>/.test(lines[index] ?? "")) {
						quote.push((lines[index] ?? "").replace(/^\s*>\s?/, ""));
						index += 1;
					}
					out.push((0, react.createElement)("blockquote", {
						key: key(),
						style: st("mdQuote")
					}, renderMarkdown(quote.join("\n"), options)));
					continue;
				}
				if (line.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[index + 1] ?? "")) {
					const head = cells(line);
					const align = cells(lines[index + 1] ?? "").map((cell) => cell.endsWith(":") ? cell.startsWith(":") ? "center" : "right" : "left");
					index += 2;
					const rows = [];
					while (index < lines.length && !isBlank(lines[index]) && (lines[index] ?? "").includes("|")) {
						rows.push(cells(lines[index] ?? ""));
						index += 1;
					}
					out.push((0, react.createElement)("div", {
						key: key(),
						style: st("mdTableWrap")
					}, (0, react.createElement)("table", { style: st("mdTable") }, (0, react.createElement)("thead", null, (0, react.createElement)("tr", null, head.map((cell, column) => (0, react.createElement)("th", {
						key: String(column),
						style: {
							...st("mdCell"),
							...st("mdHeadCell"),
							textAlign: align[column]
						}
					}, inline(cell, options))))), (0, react.createElement)("tbody", null, rows.map((row, rowIndex) => (0, react.createElement)("tr", { key: String(rowIndex) }, head.map((_, column) => (0, react.createElement)("td", {
						key: String(column),
						style: {
							...st("mdCell"),
							textAlign: align[column]
						}
					}, inline(row[column] ?? "", options)))))))));
					continue;
				}
				const first = listMarker.exec(line);
				if (first !== null) {
					const indent = (first[1] ?? "").length;
					const ordered = /\d/.test(first[2] ?? "");
					const items = [];
					while (index < lines.length) {
						const current = lines[index] ?? "";
						const marker = listMarker.exec(current);
						if (marker !== null && (marker[1] ?? "").length === indent) {
							items.push({ lines: [marker[3] ?? ""] });
							index += 1;
							continue;
						}
						const item = items.at(-1);
						if (item === void 0) break;
						if (isBlank(current)) {
							const next = lines[index + 1];
							const nextMarker = next === void 0 ? null : listMarker.exec(next);
							if (next !== void 0 && (nextMarker !== null && (nextMarker[1] ?? "").length >= indent || /^\s{2,}\S/.test(next))) {
								item.lines.push("");
								index += 1;
								continue;
							}
							break;
						}
						if (/^\s+\S/.test(current) && current.length - current.trimStart().length > indent) {
							item.lines.push(current.slice(Math.min(indent + 2, current.length - current.trimStart().length)));
							index += 1;
							continue;
						}
						if (marker !== null) break;
						item.lines.push(current.trim());
						index += 1;
					}
					out.push((0, react.createElement)(ordered ? "ol" : "ul", {
						key: key(),
						style: st("mdList")
					}, items.map((item) => {
						const text = item.lines.join("\n");
						const task = /^\[([ xX])\]\s+/.exec(text);
						const content = task === null ? text : text.slice(task[0].length);
						const parts = content.split("\n");
						const nestedAt = parts.findIndex((part) => listMarker.test(part) || /^\s*(```|>|#)/.test(part));
						const headLines = nestedAt < 0 ? parts : parts.slice(0, nestedAt);
						const tight = !headLines.some((part) => part.trim() === "");
						const body = tight && nestedAt < 0 ? inline(content.replace(/\n/g, " "), options) : tight && nestedAt > 0 ? [...inline(headLines.join(" "), options), ...renderMarkdown(parts.slice(nestedAt).join("\n"), options)] : renderMarkdown(content, options);
						return (0, react.createElement)("li", {
							key: key(),
							style: st("mdItem")
						}, task === null ? body : (0, react.createElement)(react.Fragment, null, (0, react.createElement)("span", { "aria-hidden": true }, task[1] === " " ? "☐ " : "☑ "), body));
					})));
					continue;
				}
				const paragraph = [];
				while (index < lines.length && !isBlank(lines[index])) {
					const current = lines[index] ?? "";
					if (paragraph.length > 0 && (/^(#{1,6}\s|```|~~~|\s*>)/.test(current) || listMarker.test(current))) break;
					paragraph.push(current.trim());
					index += 1;
				}
				out.push((0, react.createElement)("p", {
					key: key(),
					style: st("mdParagraph")
				}, inline(paragraph.join(" "), options)));
			}
			return out;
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
		/**
		* The document-relative form of a route, which is what the browser fetches.
		* @param route - an absolute route from {@link ROUTES}.
		* @returns the route without its leading slash.
		*/
		function relative(route) {
			return route.replace(/^\//, "");
		}
		//#endregion
		//#region src/client/store.ts
		/**
		* The browser half's one store: the library list, each session's selected
		* bundle, and which dialog view is open. No React here; components read it
		* through `useSyncExternalStore`.
		*
		* Every request is a same-origin, document-relative fetch of a Host route, so
		* the session cookie rides along and Connection's fence applies.
		*/
		/** Deadline for an ordinary call. */
		const REQUEST_TIMEOUT_MS = 15e3;
		/** Deadline for a clone or update, which can take a while on a big repository. */
		const GIT_TIMEOUT_MS = 33e4;
		/** Deadline for the folder dialog: a person is choosing (the Host gives up at 15 minutes). */
		const PICK_TIMEOUT_MS = 96e4;
		/** An error answer from the Host, or a transport failure. */
		var ApiFailure = class extends Error {
			code;
			status;
			detail;
			/**
			* @param code - machine code (`offline` for a transport failure).
			* @param message - what to show.
			* @param status - HTTP status, 0 when there was no answer.
			* @param detail - extra data, e.g. candidate paths.
			*/
			constructor(code, message, status, detail) {
				super(message);
				this.name = "ApiFailure";
				this.code = code;
				this.status = status;
				if (detail !== void 0) this.detail = detail;
			}
		};
		/**
		* Call one route.
		* @param fetcher - the fetch to use.
		* @param route - an absolute route from ROUTES.
		* @param options - method, query, body, deadline.
		* @returns the parsed JSON body.
		* @throws {ApiFailure} for an error answer, a non-JSON answer, or no answer.
		*/
		async function call(fetcher, route, options = {}) {
			const query = options.query === void 0 ? "" : `?${new URLSearchParams(options.query).toString()}`;
			let response;
			try {
				response = await fetcher(`${relative(route)}${query}`, {
					method: options.method ?? "GET",
					cache: "no-store",
					credentials: "same-origin",
					signal: AbortSignal.timeout(options.timeoutMs ?? 15e3),
					...options.body === void 0 ? {} : {
						body: JSON.stringify(options.body),
						headers: { "content-type": "application/json" }
					}
				});
			} catch (error) {
				const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
				throw new ApiFailure(timeout ? "timeout" : "offline", timeout ? "The DSH Host did not answer in time." : "The DSH Host does not answer.", 0);
			}
			let parsed;
			try {
				parsed = await response.json();
			} catch {
				throw new ApiFailure("offline", "The OKF Host half is not answering. Restart dsh web after installing the plugin.", response.status);
			}
			if (!response.ok) {
				const error = parsed?.error;
				throw new ApiFailure(error?.code ?? "failed", error?.message ?? `HTTP ${String(response.status)}`, response.status, error?.detail);
			}
			return parsed;
		}
		/** How long to wait for a just-created Workspace to appear in the list snapshot. */
		const WORKSPACE_WAIT_MS = 1e4;
		/**
		* Wait until the Workspace list snapshot holds an id: `create` answers before
		* the list feed delivers the new row, and `connectWorkspace` reads the list.
		* @param workspaces - the service.
		* @param workspaceId - the id to wait for.
		* @param timeoutMs - how long to wait.
		* @returns when the row is there.
		* @throws {Error} when it does not appear in time.
		*/
		function waitForWorkspace(workspaces, workspaceId, timeoutMs = WORKSPACE_WAIT_MS) {
			const present = () => workspaces.list.getSnapshot().items.some((item) => item.workspaceId === workspaceId);
			if (present()) return Promise.resolve();
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					stop();
					reject(/* @__PURE__ */ new Error("The new workspace did not appear in DSH in time."));
				}, timeoutMs);
				const stop = workspaces.list.subscribe(() => {
					if (!present()) return;
					clearTimeout(timer);
					stop();
					resolve();
				});
			});
		}
		/**
		* Title a project wiki's maintenance Workspace `📘 <project> wiki`, so it stands
		* out in the sidebar (the row's icon is fixed; the title is all a plugin can
		* set). Only a title still at its default (the folder name) is changed, and a
		* clash with another Workspace's title just leaves it as it is.
		* @param workspaces - DSH's service.
		* @param workspace - the Workspace just registered.
		* @param entry - the library entry it is for.
		*/
		async function markWikiWorkspace(workspaces, workspace, entry) {
			const project = entry.team?.project;
			if (project === void 0 || workspaces.rename === void 0) return;
			const title = wikiWorkspaceTitle(project);
			const current = workspaces.list.getSnapshot().items.find((item) => item.workspaceId === workspace.workspaceId)?.title ?? workspace.title;
			const folder = workspace.path.split(/[\\/]/).filter((part) => part !== "").at(-1) ?? "";
			if (current === title || current !== folder) return;
			await workspaces.rename(workspace.workspaceId, title).catch(() => void 0);
		}
		/**
		* The sidebar title of a project wiki's maintenance Workspace.
		* @param project - the project's name.
		* @returns the title.
		*/
		function wikiWorkspaceTitle(project) {
			return `📘 ${project} wiki`;
		}
		/** Without a page around it, the store only has the Host's default app. */
		const NO_SURFACES = {
			atHost: () => void 0,
			preview: () => false,
			download: () => {
				throw new Error("This page cannot download files.");
			}
		};
		/**
		* Create the store.
		* @param fetcher - the fetch to use; defaults to the page's global one.
		* @param navigation - DSH's Workspace services when reachable; read at call time, since they can arrive after the store.
		* @param files - how this page can open bundle files.
		* @returns the store; the caller must dispose it.
		*/
		function createOkfStore(fetcher = (input, init) => globalThis.fetch(input, init), navigation = () => void 0, files = NO_SURFACES) {
			const listeners = /* @__PURE__ */ new Set();
			let state = {
				library: {
					status: "loading",
					entries: []
				},
				selections: {},
				dialog: { open: false },
				team: {
					status: { status: "idle" },
					pulls: { status: "idle" },
					wikis: {},
					changes: {}
				}
			};
			let disposed = false;
			let libraryInflight;
			const selectionInflight = /* @__PURE__ */ new Map();
			/** Bumped by select(), so an older selection read cannot undo it. */
			const selectionVersion = /* @__PURE__ */ new Map();
			/** Maintenance sessions' agents, by round: not state, nothing renders from it. */
			const askers = /* @__PURE__ */ new Map();
			const set = (next) => {
				if (disposed) return;
				state = {
					...state,
					...next
				};
				for (const listener of [...listeners]) listener();
			};
			const setSelection = (sessionId, selection) => {
				set({ selections: {
					...state.selections,
					[sessionId]: selection
				} });
			};
			let libraryQueued;
			const fetchLibrary = async () => {
				try {
					const answer = await call(fetcher, ROUTES.library);
					set({ library: {
						status: "ready",
						entries: answer.entries,
						libraryDir: answer.libraryDir
					} });
				} catch (error) {
					set({ library: {
						...state.library,
						status: "offline",
						error: error.message
					} });
				}
			};
			const refreshLibrary = () => {
				if (libraryInflight === void 0) {
					const run = fetchLibrary().finally(() => {
						if (libraryInflight === run) libraryInflight = void 0;
					});
					libraryInflight = run;
					return run;
				}
				libraryQueued ??= libraryInflight.then(() => {
					libraryQueued = void 0;
					return refreshLibrary();
				});
				return libraryQueued;
			};
			const loadSelection = (sessionId) => {
				let inflight = selectionInflight.get(sessionId);
				if (inflight === void 0) {
					const asked = selectionVersion.get(sessionId) ?? 0;
					inflight = (async () => {
						try {
							const answer = await call(fetcher, ROUTES.session, { query: { sessionId } });
							if ((selectionVersion.get(sessionId) ?? 0) !== asked) return;
							setSelection(sessionId, {
								loaded: true,
								bundleId: answer?.bundleId ?? null
							});
						} catch (error) {
							if ((selectionVersion.get(sessionId) ?? 0) !== asked) return;
							setSelection(sessionId, {
								loaded: true,
								bundleId: state.selections[sessionId]?.bundleId ?? null,
								error: error.message
							});
						}
					})().finally(() => {
						selectionInflight.delete(sessionId);
					});
					selectionInflight.set(sessionId, inflight);
				}
				return inflight;
			};
			/** Drop selections that point at a removed bundle. */
			const forget = (id) => {
				const selections = {};
				for (const [session, selection] of Object.entries(state.selections)) selections[session] = selection.bundleId === id ? {
					loaded: true,
					bundleId: null
				} : selection;
				set({
					selections,
					dialog: state.dialog.bundleId === id ? {
						open: state.dialog.open,
						...state.dialog.sessionId === void 0 ? {} : { sessionId: state.dialog.sessionId }
					} : state.dialog
				});
			};
			const select = async (sessionId, bundleId) => {
				const before = state.selections[sessionId];
				selectionVersion.set(sessionId, (selectionVersion.get(sessionId) ?? 0) + 1);
				setSelection(sessionId, {
					loaded: true,
					bundleId
				});
				try {
					await call(fetcher, ROUTES.session, {
						method: "POST",
						body: {
							sessionId,
							bundleId
						}
					});
				} catch (error) {
					setSelection(sessionId, {
						loaded: true,
						bundleId: before?.bundleId ?? null,
						error: error.message
					});
					throw error;
				}
			};
			const setTeam = (next) => {
				set({ team: {
					...state.team,
					...next
				} });
			};
			const failed = (before, error) => ({
				...before,
				status: "failed",
				error: error.message
			});
			const loadTeam = async () => {
				setTeam({ status: {
					...state.team.status,
					status: "loading"
				} });
				try {
					setTeam({ status: {
						status: "ready",
						data: await call(fetcher, ROUTES.team, { timeoutMs: GIT_TIMEOUT_MS })
					} });
				} catch (error) {
					setTeam({ status: failed(state.team.status, error) });
				}
			};
			const loadPulls = async (force = false) => {
				setTeam({ pulls: {
					...state.team.pulls,
					status: "loading"
				} });
				try {
					const data = await call(fetcher, ROUTES.teamPulls, {
						...force ? { query: { refresh: "1" } } : {},
						timeoutMs: GIT_TIMEOUT_MS
					});
					setTeam({ pulls: {
						status: "ready",
						data
					} });
					if (data.statusChanged === true) {
						setTeam({ wikis: {} });
						await loadTeam();
					}
				} catch (error) {
					setTeam({ pulls: failed(state.team.pulls, error) });
				}
			};
			/** Register the workspace, open a session there with the entry attached, and show it. */
			const openWorkspace = async (entry, path, prompt) => {
				const services = navigation();
				if (services === void 0) return {
					opened: false,
					reason: "unavailable"
				};
				try {
					const workspace = await services.workspaces.create({ path });
					await waitForWorkspace(services.workspaces, workspace.workspaceId);
					await markWikiWorkspace(services.workspaces, workspace, entry);
					const sessionId = await services.uiWorkspace.connectWorkspace(workspace.workspaceId);
					await select(sessionId, entry.id);
					services.layout?.selectPanel(null);
					if (prompt !== void 0 && services.uiWorkspace.startSession !== void 0) {
						services.uiWorkspace.startSession(workspace.workspaceId, {
							prompt,
							clearPreviousDraft: true
						});
						return {
							opened: true,
							prefilled: true
						};
					}
					services.uiWorkspace.openSession(sessionId);
					return {
						opened: true,
						prefilled: false
					};
				} catch (error) {
					return {
						opened: false,
						reason: error.message
					};
				}
			};
			const afterMaintain = async (answer) => {
				await Promise.all([refreshLibrary(), loadTeam()]);
				return {
					answer,
					...await openWorkspace(answer.entry, answer.workspace, answer.setup?.prompt ?? answer.initialize?.prompt)
				};
			};
			refreshLibrary();
			return {
				getSnapshot: () => state,
				subscribe(listener) {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				refreshLibrary,
				loadSelection,
				select,
				openDialog(options = {}) {
					const bundleId = options.bundleId ?? (options.sessionId === void 0 ? void 0 : state.selections[options.sessionId]?.bundleId ?? void 0) ?? state.library.entries[0]?.id;
					set({ dialog: {
						open: true,
						...options.sessionId === void 0 ? {} : { sessionId: options.sessionId },
						...bundleId === void 0 ? {} : { bundleId }
					} });
					refreshLibrary();
				},
				closeDialog() {
					set({ dialog: { open: false } });
				},
				preview(bundleId) {
					const { pagePath: _drop, bundleId: _old, ...rest } = state.dialog;
					set({ dialog: {
						...rest,
						...bundleId === void 0 ? {} : { bundleId }
					} });
				},
				openPage(pagePath) {
					const { pagePath: _drop, ...rest } = state.dialog;
					set({ dialog: {
						...rest,
						...pagePath === void 0 ? {} : { pagePath }
					} });
				},
				async fetchBundle(request) {
					const answer = await call(fetcher, ROUTES.fetch, {
						method: "POST",
						body: request,
						timeoutMs: GIT_TIMEOUT_MS
					});
					await refreshLibrary();
					return answer.entry;
				},
				async addLocal(path, id, initialize = false, subfolder) {
					const answer = await call(fetcher, ROUTES.addLocal, {
						method: "POST",
						body: {
							path,
							...id === void 0 ? {} : { id },
							...initialize ? { initialize: true } : {},
							...initialize && subfolder !== void 0 ? { subfolder } : {}
						},
						...initialize ? { timeoutMs: GIT_TIMEOUT_MS } : {}
					});
					await refreshLibrary();
					return answer;
				},
				async openFile(id, path) {
					if (files.atHost() !== false) try {
						await call(fetcher, ROUTES.openFile, {
							method: "POST",
							body: {
								id,
								path
							}
						});
						return "app";
					} catch (error) {
						if (!(error instanceof ApiFailure && error.code === "no-opener")) throw error;
					}
					const query = new URLSearchParams({
						id,
						path
					}).toString();
					const url = `${relative(ROUTES.file)}?${query}`;
					const found = await fetcher(url, {
						method: "HEAD",
						cache: "no-store",
						credentials: "same-origin",
						signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
					});
					if (!found.ok) throw new ApiFailure("not-found", found.status === 404 ? "There is no such file in the bundle." : `The DSH Host answered ${String(found.status)}.`, found.status);
					const root = state.library.entries.find((entry) => entry.id === id)?.root;
					if (root !== void 0 && files.preview(`${root.replace(/[\\/]+$/, "")}/${path}`)) {
						set({ dialog: {
							...state.dialog,
							open: false
						} });
						return "preview";
					}
					files.download(url, path.split("/").at(-1) ?? path);
					return "download";
				},
				folderKind: (path) => call(fetcher, ROUTES.folderKind, {
					method: "POST",
					body: { path }
				}),
				pickFolder: (start) => call(fetcher, ROUTES.pickFolder, {
					method: "POST",
					body: start === void 0 || start.trim() === "" ? {} : { start: start.trim() },
					timeoutMs: PICK_TIMEOUT_MS
				}),
				async update(id, force = false) {
					const answer = await call(fetcher, ROUTES.update, {
						method: "POST",
						body: {
							id,
							force
						},
						timeoutMs: GIT_TIMEOUT_MS
					});
					await refreshLibrary();
					return answer;
				},
				async remove(id, deleteFiles) {
					await call(fetcher, ROUTES.remove, {
						method: "POST",
						body: {
							id,
							deleteFiles
						}
					});
					forget(id);
					await refreshLibrary();
				},
				async editAsWorkspace(id, prompt) {
					const answer = await call(fetcher, ROUTES.editWorkspace, {
						method: "POST",
						body: { id },
						timeoutMs: GIT_TIMEOUT_MS
					});
					await refreshLibrary();
					const services = navigation();
					if (services === void 0) return {
						entry: answer.entry,
						workspace: answer.workspace,
						opened: false,
						reason: "unavailable"
					};
					try {
						const workspace = await services.workspaces.create({ path: answer.workspace });
						await waitForWorkspace(services.workspaces, workspace.workspaceId);
						const sessionId = await services.uiWorkspace.connectWorkspace(workspace.workspaceId);
						await select(sessionId, answer.entry.id);
						if (prompt !== void 0 && services.uiWorkspace.startSession !== void 0) services.uiWorkspace.startSession(workspace.workspaceId, {
							prompt,
							clearPreviousDraft: true
						});
						else services.uiWorkspace.openSession(sessionId);
						set({ dialog: { open: false } });
						return {
							entry: answer.entry,
							workspace: answer.workspace,
							opened: true
						};
					} catch (error) {
						return {
							entry: answer.entry,
							workspace: answer.workspace,
							opened: false,
							reason: error.message
						};
					}
				},
				summary: (id) => call(fetcher, ROUTES.bundle, { query: { id } }),
				page: (id, path) => call(fetcher, ROUTES.page, { query: {
					id,
					path
				} }),
				graph: (id) => call(fetcher, ROUTES.graph, { query: { id } }),
				loadTeam,
				async connectTeam(request) {
					const data = await call(fetcher, ROUTES.teamConnect, {
						method: "POST",
						body: request,
						timeoutMs: GIT_TIMEOUT_MS
					});
					setTeam({
						status: {
							status: "ready",
							data
						},
						wikis: {},
						pulls: { status: "idle" }
					});
					loadPulls();
				},
				async refreshTeam() {
					setTeam({ status: {
						...state.team.status,
						status: "loading"
					} });
					try {
						const data = await call(fetcher, ROUTES.teamRefresh, {
							method: "POST",
							body: {},
							timeoutMs: GIT_TIMEOUT_MS
						});
						setTeam({
							status: {
								status: "ready",
								data
							},
							wikis: {}
						});
					} catch (error) {
						setTeam({ status: failed(state.team.status, error) });
					}
					await loadPulls(true);
				},
				async setupHub() {
					const data = await call(fetcher, ROUTES.teamSetup, {
						method: "POST",
						body: {},
						timeoutMs: GIT_TIMEOUT_MS
					});
					setTeam({
						status: {
							status: "ready",
							data
						},
						wikis: {}
					});
				},
				async loadWiki(folder) {
					const before = state.team.wikis[folder] ?? { status: "idle" };
					setTeam({ wikis: {
						...state.team.wikis,
						[folder]: {
							...before,
							status: "loading"
						}
					} });
					try {
						const data = await call(fetcher, ROUTES.teamWiki, { query: { folder } });
						setTeam({ wikis: {
							...state.team.wikis,
							[folder]: {
								status: "ready",
								data
							}
						} });
					} catch (error) {
						setTeam({ wikis: {
							...state.team.wikis,
							[folder]: failed(before, error)
						} });
					}
				},
				loadPulls,
				async createWiki(request) {
					const answer = await call(fetcher, ROUTES.teamCreate, {
						method: "POST",
						body: request,
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					return afterMaintain(answer);
				},
				async initializeWiki(folder) {
					const answer = await call(fetcher, ROUTES.teamInitialize, {
						method: "POST",
						body: { folder },
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					return afterMaintain(answer);
				},
				async reviewPages(folder, paths) {
					const answer = await call(fetcher, ROUTES.teamReview, {
						method: "POST",
						body: {
							folder,
							paths
						},
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					await Promise.all([
						refreshLibrary(),
						loadTeam(),
						loadPulls(true)
					]);
					return answer;
				},
				async syncWiki(folder) {
					const answer = await call(fetcher, ROUTES.teamSync, {
						method: "POST",
						body: { folder },
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					if ("upToDate" in answer) return answer;
					return afterMaintain(answer);
				},
				async setRepos(folder, repos) {
					const answer = await call(fetcher, ROUTES.teamRepos, {
						method: "POST",
						body: {
							folder,
							repos
						},
						timeoutMs: GIT_TIMEOUT_MS
					});
					await Promise.all([refreshLibrary(), loadTeam()]);
					return answer;
				},
				async maintainWiki(folder) {
					const answer = await call(fetcher, ROUTES.teamMaintain, {
						method: "POST",
						body: { folder },
						timeoutMs: GIT_TIMEOUT_MS
					});
					return afterMaintain(answer);
				},
				async discardWiki(folder, force) {
					const answer = await call(fetcher, ROUTES.teamDiscard, {
						method: "POST",
						body: {
							folder,
							force
						},
						timeoutMs: GIT_TIMEOUT_MS
					});
					setTeam({ wikis: {} });
					loadTeam();
					loadPulls(true);
					return answer;
				},
				async resetTeam(force, closePulls) {
					const answer = await call(fetcher, ROUTES.teamReset, {
						method: "POST",
						body: {
							force,
							closePulls
						},
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					setTeam({
						wikis: {},
						changes: {},
						pulls: { status: "idle" }
					});
					await Promise.all([refreshLibrary(), loadTeam()]);
					return answer;
				},
				async publishWiki(folder) {
					const answer = await call(fetcher, ROUTES.teamPublish, {
						method: "POST",
						body: { folder },
						timeoutMs: GIT_TIMEOUT_MS * 2
					});
					loadTeam();
					loadPulls(true);
					return answer;
				},
				async loadChanges(maintainId) {
					const before = state.team.changes[maintainId] ?? { status: "idle" };
					setTeam({ changes: {
						...state.team.changes,
						[maintainId]: {
							...before,
							status: "loading"
						}
					} });
					try {
						const data = await call(fetcher, ROUTES.teamChanges, {
							query: { id: maintainId },
							timeoutMs: GIT_TIMEOUT_MS
						});
						setTeam({ changes: {
							...state.team.changes,
							[maintainId]: {
								status: "ready",
								data
							}
						} });
						if (data.record.closed !== void 0 && state.team.status.data?.maintains.some((record) => record.id === maintainId) === true) {
							setTeam({ wikis: {} });
							loadTeam();
						}
					} catch (error) {
						setTeam({ changes: {
							...state.team.changes,
							[maintainId]: failed(before, error)
						} });
					}
				},
				async openPr(maintainId, request) {
					const answer = await call(fetcher, ROUTES.teamOpenPr, {
						method: "POST",
						body: {
							id: maintainId,
							...request
						},
						timeoutMs: GIT_TIMEOUT_MS * 2
					}).catch(async (error) => {
						await refreshLibrary();
						loadTeam();
						throw error;
					});
					if (answer.round !== void 0) await refreshLibrary();
					loadTeam();
					loadPulls(true);
					return answer;
				},
				async previewWiki(folder) {
					const answer = await call(fetcher, ROUTES.teamAttach, {
						method: "POST",
						body: { folder }
					});
					await refreshLibrary();
					set({ dialog: {
						open: true,
						bundleId: answer.entry.id
					} });
				},
				registerAgentAsker(maintainId, ask) {
					askers.set(maintainId, ask);
					return () => {
						if (askers.get(maintainId) === ask) askers.delete(maintainId);
					};
				},
				agentAsker(maintainId) {
					return askers.get(maintainId);
				},
				openPrDialog(maintainId) {
					const { prDialog: _drop, ...rest } = state.team;
					set({ team: {
						...rest,
						...maintainId === void 0 ? {} : { prDialog: { maintainId } }
					} });
				},
				setNotice(notice) {
					const { notice: _drop, ...rest } = state.team;
					set({ team: {
						...rest,
						...notice === void 0 ? {} : { notice }
					} });
				},
				dispose() {
					disposed = true;
					listeners.clear();
				}
			};
		}
		//#endregion
		//#region src/client/components.tsx
		/**
		* The OKF browser UI: a chip in each session's header, and one dialog (rendered
		* in the frame's overlay layer) holding the library, the add form, the bundle
		* preview and the page reader.
		*
		* The chip shows which bundle the session uses and opens the dialog for that
		* session. The dialog's header carries the session's bundle selector, so the
		* one surface covers all three jobs: fetch, preview, select.
		*/
		/**
		* Read the whole store.
		* @param store - the store.
		* @returns the current state, re-rendering on change.
		*/
		function useOkf(store) {
			const subscribe = (0, react.useCallback)((listener) => store.subscribe(listener), [store]);
			const get = (0, react.useCallback)(() => store.getSnapshot(), [store]);
			return (0, react.useSyncExternalStore)(subscribe, get, get);
		}
		/**
		* A pressable control with hover and pressed states.
		* @param props - handler, label, variant.
		* @returns the button.
		*/
		function Button({ onClick, children, variant, disabled = false, title, style, type = "button", ariaLabel }) {
			const [hover, setHover] = (0, react.useState)(false);
			const [press, setPress] = (0, react.useState)(false);
			const merged = {
				...sx("button", variant === "primary" && "buttonPrimary", variant === "danger" && "buttonDanger"),
				...!disabled && variant !== "primary" && hover ? st("hover") : {},
				...!disabled && press ? st("pressed") : {},
				...disabled ? st("disabled") : {},
				...style
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type,
				style: merged,
				disabled,
				title,
				"aria-label": ariaLabel,
				onClick,
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
					setPress(false);
				},
				onPointerDown: () => {
					setPress(true);
				},
				onPointerUp: () => {
					setPress(false);
				},
				onPointerCancel: () => {
					setPress(false);
				},
				children
			});
		}
		/**
		* A small book glyph.
		* @returns the icon.
		*/
		function BookIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "13",
				height: "13",
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				style: { flex: "none" },
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M2.5 2.5h4a2 2 0 0 1 2 2v9a1.5 1.5 0 0 0-1.5-1.5h-4.5zM13.5 2.5h-4a2 2 0 0 0-2 2v9a1.5 1.5 0 0 1 1.5-1.5h4.5z",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.2",
					strokeLinejoin: "round"
				})
			});
		}
		/**
		* The session chip. It sits in the session header and in the composer's tool
		* row: DSH hides the header utilities while a session is still blank, which is
		* exactly when a bundle is usually chosen, so the composer copy is the one that
		* is always reachable. `compact` drops the border to match the composer controls.
		* @param props - store, session id, translate seat, and the compact flag.
		* @returns the chip.
		*/
		function SessionChip({ store, sessionId, t, compact = false }) {
			const state = useOkf(store);
			const [hover, setHover] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				store.loadSelection(sessionId);
			}, [store, sessionId]);
			const selection = state.selections[sessionId];
			const name = (selection?.bundleId === null || selection === void 0 ? void 0 : state.library.entries.find((candidate) => candidate.id === selection.bundleId))?.name ?? selection?.bundleId ?? void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				style: {
					...sx("chip", name !== void 0 && "chipActive", compact && "chipCompact"),
					...hover ? st("hover") : {}
				},
				title: name === void 0 ? t("chip.title") : t("chip.titleSelected", { name }),
				"aria-label": name === void 0 ? t("chip.title") : t("chip.titleSelected", { name }),
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
				},
				onClick: () => {
					store.openDialog({ sessionId });
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BookIcon, {}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: st("chipText"),
					children: name === void 0 ? t("chip.none") : `OKF · ${name}`
				})]
			});
		}
		/**
		* The plugin's own folder dialog, for a DSH whose folder dialog is not loaded:
		* the Host opens the system's.
		* @param props - what to run, once.
		* @returns nothing.
		*/
		function HostPicker({ run }) {
			const started = (0, react.useRef)(false);
			(0, react.useEffect)(() => {
				if (started.current) return;
				started.current = true;
				run();
			}, [run]);
			return null;
		}
		/**
		* The overlay entry: renders the dialog while it is open, nothing otherwise.
		* @param props - store and translate seat.
		* @returns the dialog or null.
		*/
		function OkfDialog({ store, t, renderFactorySlot }) {
			const state = useOkf(store);
			const { dialog } = state;
			const [request, setRequest] = (0, react.useState)(void 0);
			const pickFolder = (start) => renderFactorySlot === void 0 ? store.pickFolder(start) : new Promise((resolve) => {
				setRequest({
					start,
					settle: (answer) => {
						setRequest(void 0);
						resolve(answer);
					}
				});
			});
			const picking = request !== void 0;
			(0, react.useEffect)(() => {
				if (!dialog.open || picking) return void 0;
				const onKey = (event) => {
					if (event.key === "Escape") store.closeDialog();
				};
				document.addEventListener("keydown", onKey);
				return () => {
					document.removeEventListener("keydown", onKey);
				};
			}, [
				dialog.open,
				picking,
				store
			]);
			(0, react.useEffect)(() => {
				if (!dialog.open) setRequest(void 0);
			}, [dialog.open]);
			if (!dialog.open) return null;
			const entry = state.library.entries.find((candidate) => candidate.id === dialog.bundleId);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("backdrop"),
				onPointerDown: (event) => {
					if (event.target === event.currentTarget) store.closeDialog();
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: st("dialog"),
					role: "dialog",
					"aria-modal": "true",
					"aria-label": t("dialog.title"),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("header"),
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: st("title"),
								children: t("dialog.title")
							}),
							dialog.sessionId === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: { flex: 1 } }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionBar, {
								store,
								state,
								sessionId: dialog.sessionId,
								t
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								onClick: () => {
									store.closeDialog();
								},
								ariaLabel: t("dialog.close"),
								style: st("iconButton"),
								children: "✕"
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("body"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(LibraryPane, {
							store,
							state,
							pickFolder,
							t
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: st("main"),
							children: entry === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: st("empty"),
								children: t("preview.pick")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Preview, {
								store,
								entry,
								pagePath: dialog.pagePath,
								sessionId: dialog.sessionId,
								selected: dialog.sessionId !== void 0 && state.selections[dialog.sessionId]?.bundleId === entry.id,
								t
							}, `${entry.id}:${entry.fetchedAt ?? ""}:${entry.origin.kind === "git" ? entry.origin.commit ?? "" : ""}`)
						})]
					})]
				}), request !== void 0 && renderFactorySlot?.("directory.browser", {
					open: true,
					busy: false,
					onPicked: (path) => {
						request.settle(store.folderKind(path));
					},
					onCancel: () => {
						request.settle(Promise.resolve({ path: null }));
					},
					onError: (message) => {
						request.settle(Promise.reject(new Error(message)));
					}
				}, { fallback: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(HostPicker, { run: () => {
					request.settle(store.pickFolder(request.start));
				} }) })]
			});
		}
		/**
		* The header's "this session uses" selector.
		* @param props - store, state, session id, translate seat.
		* @returns the selector.
		*/
		function SessionBar({ store, state, sessionId, t }) {
			const selection = state.selections[sessionId];
			const [saved, setSaved] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const choose = (bundleId) => {
				setSaved(false);
				setError(void 0);
				store.select(sessionId, bundleId).then(() => {
					setSaved(true);
				}, (failure) => {
					setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("sessionBar"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						style: st("secondary"),
						htmlFor: "okf-session-select",
						children: t("session.label")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
						id: "okf-session-select",
						style: st("select"),
						value: selection?.bundleId ?? "",
						disabled: selection?.loaded !== true,
						onChange: (event) => {
							choose(event.target.value === "" ? null : event.target.value);
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("session.none")
							}),
							state.library.entries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: entry.id,
								children: entry.name
							}, entry.id)),
							selection?.bundleId != null && !state.library.entries.some((entry) => entry.id === selection.bundleId) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: selection.bundleId,
								children: selection.bundleId
							})
						]
					}),
					saved && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("success"),
						children: t("session.saved")
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: {
							...st("muted"),
							color: "var(--dsw-alias-state-error-primary)"
						},
						children: error
					}),
					!saved && error === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("muted"),
						children: t("session.hint")
					})
				]
			});
		}
		/**
		* The library column: entries, then the add form.
		* @param props - store, state, translate seat.
		* @returns the column.
		*/
		function LibraryPane({ store, state, pickFolder, t }) {
			const [adding, setAdding] = (0, react.useState)(false);
			const { library, dialog } = state;
			const sessionBundle = dialog.sessionId === void 0 ? void 0 : state.selections[dialog.sessionId]?.bundleId;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("side"),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: st("sideScroll"),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("sectionTitle"),
							children: t("library.title")
						}),
						library.status === "offline" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("error"),
							children: [t("library.offline"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: { marginTop: 6 },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									onClick: () => {
										store.refreshLibrary();
									},
									children: t("action.retry")
								})
							})]
						}),
						library.status === "ready" && library.entries.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("note"),
							children: t("library.empty")
						}),
						library.entries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EntryRow, {
							entry,
							selected: dialog.bundleId === entry.id,
							inSession: sessionBundle === entry.id,
							onClick: () => {
								store.preview(entry.id);
							},
							t
						}, entry.id)),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: { marginTop: 8 },
							children: adding ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AddForm, {
								store,
								pickFolder,
								t,
								onDone: (entry) => {
									setAdding(false);
									if (entry !== void 0) store.preview(entry.id);
								}
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								onClick: () => {
									setAdding(true);
								},
								style: { width: "100%" },
								children: `＋ ${t("add.open")}`
							})
						}),
						library.libraryDir !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("note"),
							children: t("library.dir", { dir: library.libraryDir })
						})
					]
				})
			});
		}
		/**
		* One library entry.
		* @param props - the entry and its flags.
		* @returns the row.
		*/
		function EntryRow({ entry, selected, inSession, onClick, t }) {
			const [hover, setHover] = (0, react.useState)(false);
			const where = entry.origin.kind === "git" ? `${entry.origin.url}${entry.origin.path === "" ? "" : ` · ${entry.origin.path}`}` : entry.root;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				style: {
					...sx("entry", selected && "entrySelected"),
					...!selected && hover ? st("hover") : {}
				},
				onClick,
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
				},
				title: where,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					style: st("entryName"),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: {
								overflow: "hidden",
								textOverflow: "ellipsis"
							},
							children: entry.name
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("badge"),
							children: entry.origin.kind === "git" ? providerLabel(entry) : t("origin.local")
						}),
						entry.workspace !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: sx("badge", "badgeOk"),
							children: t("badge.editable")
						}),
						inSession && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: sx("badge", "badgeBrand"),
							children: t("library.inSession")
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: {
						...st("entryMeta"),
						display: "block"
					},
					children: where
				})]
			});
		}
		/**
		* The provider label of a git entry.
		* @param entry - a git entry.
		* @returns e.g. "GitHub".
		*/
		function providerLabel(entry) {
			if (entry.origin.kind !== "git") return "";
			return entry.origin.provider === "github" ? "GitHub" : entry.origin.provider === "azure-devops" ? "Azure DevOps" : "Git";
		}
		/**
		* The add form: fetch from git, or add a local folder.
		* @param props - store, translate seat, and the done callback.
		* @returns the form.
		*/
		function AddForm({ store, pickFolder, t, onDone }) {
			const [tab, setTab] = (0, react.useState)("git");
			const [url, setUrl] = (0, react.useState)("");
			const [ref, setRef] = (0, react.useState)("");
			const [path, setPath] = (0, react.useState)("");
			const [id, setId] = (0, react.useState)("");
			const [local, setLocal] = (0, react.useState)("");
			const [picked, setPicked] = (0, react.useState)(void 0);
			const [picking, setPicking] = (0, react.useState)(false);
			const [subfolder, setSubfolder] = (0, react.useState)("wiki");
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const submit = (override) => {
				setBusy(true);
				setError(void 0);
				(tab === "git" ? store.fetchBundle({
					url,
					...ref.trim() === "" ? {} : { ref: ref.trim() },
					...(override ?? path).trim() === "" ? {} : { path: (override ?? path).trim() },
					...id.trim() === "" ? {} : { id: id.trim() }
				}) : store.addLocal(override ?? local, id.trim() === "" ? void 0 : id.trim(), true, override === void 0 && picked === "other" ? subfolder.trim() : void 0).then(async (answer) => {
					if (answer.created !== void 0) await store.editAsWorkspace(answer.entry.id, answer.created.prompt).catch(() => void 0);
					return answer.entry;
				})).then((entry) => {
					setBusy(false);
					onDone(entry);
				}, (failure) => {
					setBusy(false);
					if (tab === "local" && picked !== "other" && failure instanceof ApiFailure && failure.code === "no-bundle") {
						setPicked("other");
						return;
					}
					setError(failure);
				});
			};
			const browse = () => {
				setPicking(true);
				setError(void 0);
				pickFolder(local).then((answer) => {
					setPicking(false);
					if (answer.path === null) return;
					setLocal(answer.path);
					setPicked(answer.kind);
				}, (failure) => {
					setPicking(false);
					setError(failure);
				});
			};
			const candidates = error instanceof ApiFailure && error.code === "many-bundles" ? error.detail?.candidates ?? [] : [];
			const canSubmit = !busy && !picking && (tab === "git" ? url.trim() !== "" : local.trim() !== "" && (picked !== "other" || subfolder.trim() !== ""));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
				style: st("form"),
				onSubmit: (event) => {
					event.preventDefault();
					if (canSubmit) submit();
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("tabs"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							style: {
								...st("tab"),
								...tab === "git" ? st("tabActive") : {}
							},
							onClick: () => {
								setTab("git");
								setError(void 0);
							},
							children: t("add.tabGit")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							style: {
								...st("tab"),
								...tab === "local" ? st("tabActive") : {}
							},
							onClick: () => {
								setTab("local");
								setError(void 0);
							},
							children: t("add.tabLocal")
						})]
					}),
					tab === "git" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							style: st("label"),
							htmlFor: "okf-url",
							children: t("add.url")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							id: "okf-url",
							style: st("input"),
							value: url,
							onChange: (event) => {
								setUrl(event.target.value);
							},
							placeholder: "https://dev.azure.com/org/project/_git/repo",
							spellCheck: false,
							autoFocus: true
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("note"),
							children: t("add.urlHint")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							style: st("label"),
							htmlFor: "okf-ref",
							children: t("add.ref")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							id: "okf-ref",
							style: st("input"),
							value: ref,
							onChange: (event) => {
								setRef(event.target.value);
							},
							placeholder: "e.g. main",
							spellCheck: false
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							style: st("label"),
							htmlFor: "okf-path",
							children: t("add.path")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							id: "okf-path",
							style: st("input"),
							value: path,
							onChange: (event) => {
								setPath(event.target.value);
							},
							placeholder: "e.g. okf",
							spellCheck: false
						})
					] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							style: st("label"),
							htmlFor: "okf-local",
							children: t("add.localPath")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								...st("row"),
								flexWrap: "nowrap"
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								id: "okf-local",
								style: {
									...st("input"),
									flex: 1,
									minWidth: 0
								},
								value: local,
								onChange: (event) => {
									setLocal(event.target.value);
									setPicked(void 0);
								},
								placeholder: "D:\\\\repos\\\\project\\\\okf",
								spellCheck: false,
								autoFocus: true
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								disabled: busy || picking,
								title: t("add.browseHint"),
								onClick: browse,
								children: picking ? t("add.browsing") : t("add.browse")
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("note"),
							children: picked === "empty" ? t("add.emptyPicked") : picked === "other" ? t("add.otherPicked") : t("add.localHint")
						}),
						picked === "other" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
								style: st("label"),
								htmlFor: "okf-subfolder",
								children: t("add.subfolder")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								id: "okf-subfolder",
								style: st("input"),
								value: subfolder,
								onChange: (event) => {
									setSubfolder(event.target.value);
								},
								placeholder: "wiki",
								spellCheck: false
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: st("note"),
								children: t("add.subfolderHint", { path: `${local.trim().replace(/[\\/]+$/, "")}${local.includes("/") && !local.includes("\\") ? "/" : "\\"}${subfolder.trim() || "wiki"}` })
							})
						] })
					] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						style: st("label"),
						htmlFor: "okf-id",
						children: t("add.id")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: "okf-id",
						style: st("input"),
						value: id,
						onChange: (event) => {
							setId(event.target.value);
						},
						spellCheck: false
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("row"),
							marginTop: 10
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							type: "submit",
							variant: "primary",
							disabled: !canSubmit,
							children: busy ? tab === "git" ? t("add.busy") : t("add.busyLocal") : tab === "git" ? t("add.submit") : picked === "empty" ? t("add.submitCreate") : picked === "other" ? t("add.submitSubfolder") : t("add.submitLocal")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							onClick: () => {
								onDone();
							},
							disabled: busy,
							children: t("add.cancel")
						})]
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: error.message
					}),
					candidates.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: { marginTop: 8 },
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("note"),
							children: t("add.pick")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: {
								...st("row"),
								marginTop: 4
							},
							children: candidates.map((candidate) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								style: st("candidate"),
								onClick: () => {
									if (tab === "git") setPath(candidate);
									else {
										setLocal(candidate);
										setPicked(void 0);
									}
									submit(candidate);
								},
								children: candidate === "" ? "/" : candidate
							}, candidate))
						})]
					}),
					tab === "git" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: st("note"),
						children: t("add.auth")
					})
				]
			});
		}
		/**
		* The bundle preview: header, actions, catalog, or one page.
		* @param props - the entry, the page being read, the session context.
		* @returns the preview.
		*/
		function Preview({ store, entry, pagePath, sessionId, selected, t }) {
			const [summary, setSummary] = (0, react.useState)({ status: "loading" });
			const [reload, setReload] = (0, react.useState)(0);
			(0, react.useEffect)(() => {
				let live = true;
				setSummary({ status: "loading" });
				store.summary(entry.id).then((value) => {
					if (live) setSummary({
						status: "ready",
						value
					});
				}, (failure) => {
					if (live) setSummary({
						status: "error",
						message: failure.message
					});
				});
				return () => {
					live = false;
				};
			}, [
				store,
				entry.id,
				reload
			]);
			const scroller = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				scroller.current?.scrollTo?.({ top: 0 });
			}, [pagePath]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("mainScroll"),
				ref: scroller,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PreviewHeader, {
						store,
						entry,
						summary: summary.status === "ready" ? summary.value : void 0,
						sessionId,
						selected,
						t,
						onChanged: () => {
							setReload((value) => value + 1);
						}
					}),
					summary.status === "loading" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("empty"),
						children: t("preview.loading")
					}),
					summary.status === "error" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: t("error.generic", { message: summary.message })
					}),
					summary.status === "ready" && (pagePath === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Catalog, {
						summary: summary.value,
						onOpen: (path) => {
							store.openPage(path);
						},
						t
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PageView, {
						store,
						entry,
						path: pagePath,
						summary: summary.value,
						t
					}))
				]
			});
		}
		/**
		* The preview's head: name, origin, stats and the entry's actions.
		* @param props - the entry, its summary when loaded, and the session context.
		* @returns the head.
		*/
		function PreviewHeader({ store, entry, summary, sessionId, selected, t, onChanged }) {
			const [busy, setBusy] = (0, react.useState)(false);
			const [message, setMessage] = (0, react.useState)(void 0);
			const [confirming, setConfirming] = (0, react.useState)(false);
			const [deleteFiles, setDeleteFiles] = (0, react.useState)(true);
			const origin = entry.origin;
			const update = (force) => {
				setBusy(true);
				setMessage(void 0);
				store.update(entry.id, force).then(({ entry: next, changed }) => {
					setBusy(false);
					const commit = next.origin.kind === "git" ? (next.origin.commit ?? "").slice(0, 8) : "";
					setMessage({
						kind: "ok",
						text: changed ? t("action.updatedNew", { commit }) : t("action.updated", { commit })
					});
					onChanged();
				}, (failure) => {
					setBusy(false);
					setMessage({
						kind: "error",
						text: failure.message,
						dirty: /local copy has edits/i.test(failure.message)
					});
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("previewHead"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
						style: st("previewTitle"),
						children: entry.name
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("muted"),
							overflowWrap: "anywhere"
						},
						children: [origin.kind === "git" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							origin.url,
							origin.ref === void 0 ? "" : ` @ ${origin.ref}`,
							origin.path === "" ? "" : ` · ${origin.path}`
						] }) : entry.root, entry.workspace !== void 0 && entry.workspace !== entry.root && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: entry.workspace })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("stats"),
						children: [
							summary !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								children: t("preview.pages", { count: String(summary.pages.length) })
							}),
							summary !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: sx("badge", summary.okfVersion === void 0 ? "badgeWarn" : "badgeOk"),
								children: summary.okfVersion === void 0 ? t("preview.noVersion") : t("preview.version", { version: summary.okfVersion })
							}),
							origin.kind === "git" && origin.commit !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								children: t("preview.commit", { commit: origin.commit.slice(0, 8) })
							}),
							entry.fetchedAt !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								children: t("preview.fetched", { at: new Date(entry.fetchedAt).toLocaleString() })
							}),
							entry.workspace !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: sx("badge", "badgeOk"),
								title: entry.workspace,
								children: t("badge.editable")
							}),
							summary !== void 0 && Object.entries(summary.types).sort((a, b) => b[1] - a[1]).map(([type, n]) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								children: `${type} ${String(n)}`
							}, `t-${type}`)),
							summary !== void 0 && Object.entries(summary.states).sort((a, b) => b[1] - a[1]).map(([state, n]) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: sx("badge", stateTone(state)),
								children: `${state} ${String(n)}`
							}, `s-${state}`))
						]
					}),
					summary !== void 0 && summary.untyped.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: {
							...st("muted"),
							color: "var(--dsw-alias-state-warn-primary)"
						},
						title: summary.untyped.join("\n"),
						children: t("preview.untyped", { count: String(summary.untyped.length) })
					}),
					summary?.truncated === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("muted"),
						children: t("preview.truncated", { count: String(summary.pages.length) })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("row"),
							marginTop: 4
						},
						children: [
							sessionId !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								variant: selected ? void 0 : "primary",
								disabled: selected,
								onClick: () => {
									store.select(sessionId, entry.id).catch(() => void 0);
								},
								children: selected ? `✓ ${t("action.using")}` : t("action.use")
							}),
							origin.kind === "git" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								disabled: busy,
								onClick: () => {
									update(false);
								},
								children: busy ? t("action.updating") : t("action.update")
							}),
							!confirming && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								variant: "danger",
								disabled: busy,
								onClick: () => {
									setConfirming(true);
								},
								children: t("action.remove")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(EditWorkspace, {
						store,
						entry,
						t
					}),
					confirming && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("form"),
							marginTop: 4
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("action.removeConfirm", { name: entry.name }) }),
							origin.kind === "git" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								style: {
									...st("row"),
									marginTop: 6,
									fontSize: 12
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: deleteFiles,
									onChange: (event) => {
										setDeleteFiles(event.target.checked);
									}
								}), t("action.removeFiles")]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									...st("row"),
									marginTop: 8
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									variant: "danger",
									onClick: () => {
										store.remove(entry.id, origin.kind === "git" && deleteFiles).catch((failure) => {
											setMessage({
												kind: "error",
												text: failure.message
											});
										});
									},
									children: t("action.removeYes")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									onClick: () => {
										setConfirming(false);
									},
									children: t("add.cancel")
								})]
							})
						]
					}),
					message?.kind === "ok" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("success"),
						children: message.text
					}),
					message?.kind === "error" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("error"),
						children: [message.text, message.dirty === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: { marginTop: 6 },
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								variant: "danger",
								onClick: () => {
									update(true);
								},
								children: t("action.forceUpdate")
							})
						})]
					})
				]
			});
		}
		/**
		* Edit as workspace: one button that makes the bundle editable where it is (a
		* git bundle's own checkout, a local bundle's folder) and opens a session in
		* that folder with the bundle attached. On an editable bundle it reopens it.
		* @param props - the entry.
		* @returns the control.
		*/
		function EditWorkspace({ store, entry, t }) {
			const [busy, setBusy] = (0, react.useState)(false);
			const [result, setResult] = (0, react.useState)(void 0);
			const editable = entry.workspace !== void 0;
			const run = () => {
				setBusy(true);
				setResult(void 0);
				store.editAsWorkspace(entry.id).then((outcome) => {
					setBusy(false);
					if (outcome.opened) return;
					setResult({
						kind: "manual",
						path: outcome.workspace,
						name: outcome.entry.name,
						...outcome.reason === void 0 || outcome.reason === "unavailable" ? {} : { reason: outcome.reason }
					});
				}, (failure) => {
					setBusy(false);
					setResult({
						kind: "error",
						text: failure.message
					});
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...st("row"),
						marginTop: 4
					},
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
						disabled: busy,
						title: editable ? entry.workspace ?? "" : t("edit.hint"),
						onClick: run,
						children: busy ? t("edit.busy") : editable ? t("edit.openExisting") : t("edit.open")
					})
				}),
				result?.kind === "manual" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						...st("note"),
						marginTop: 6
					},
					children: [t("edit.manual", {
						path: result.path,
						name: result.name
					}), result.reason !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("edit.manualReason", { reason: result.reason }) })]
				}),
				result?.kind === "error" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("error"),
					children: result.text
				})
			] });
		}
		/**
		* The badge tone of a stage or status value.
		* @param state - the value.
		* @returns a badge style name.
		*/
		function stateTone(state) {
			if (state === void 0) return void 0;
			if (state === "needs_review" || state === "draft") return "badgeWarn";
			if (state === "deprecated" || state === "archived") return "badgeError";
			if (state === "active" || state === "stable") return "badgeOk";
		}
		/**
		* The catalog: a filter and the pages grouped by top folder.
		* @param props - the summary, the open handler, the translate seat.
		* @returns the catalog.
		*/
		function Catalog({ summary, onOpen, t }) {
			const [filter, setFilter] = (0, react.useState)("");
			const groups = (0, react.useMemo)(() => {
				const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
				const matched = summary.pages.filter((page) => {
					if (words.length === 0) return true;
					const hay = `${page.title} ${page.path} ${page.description ?? ""} ${page.tags.join(" ")} ${page.type ?? ""} ${page.stage ?? ""}`.toLowerCase();
					return words.every((word) => hay.includes(word));
				});
				const byGroup = /* @__PURE__ */ new Map();
				for (const page of matched) {
					const group = page.path.includes("/") ? page.path.split("/")[0] ?? "" : "";
					byGroup.set(group, [...byGroup.get(group) ?? [], page]);
				}
				return [...byGroup.entries()].sort((a, b) => a[0] === "" ? -1 : b[0] === "" ? 1 : a[0].localeCompare(b[0]));
			}, [summary, filter]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
					style: st("input"),
					value: filter,
					onChange: (event) => {
						setFilter(event.target.value);
					},
					placeholder: t("preview.filter"),
					"aria-label": t("preview.filter"),
					spellCheck: false
				}),
				groups.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("empty"),
					children: t("preview.noMatch")
				}),
				groups.map(([group, pages]) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: st("group"),
					children: `${group === "" ? t("preview.root") : group} · ${String(pages.length)}`
				}), pages.map((page) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PageRow, {
					page,
					onOpen
				}, page.path))] }, group))
			] });
		}
		/**
		* One catalog row.
		* @param props - the page and the open handler.
		* @returns the row.
		*/
		function PageRow({ page, onOpen }) {
			const [hover, setHover] = (0, react.useState)(false);
			const state = page.stage ?? page.status;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				style: {
					...st("pageRow"),
					...hover ? st("hover") : {}
				},
				onClick: () => {
					onOpen(page.path);
				},
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					style: st("pageTitle"),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: page.title }),
						page.type !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("badge"),
							children: page.type
						}),
						state !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: sx("badge", stateTone(state)),
							children: state
						}),
						page.tags.map((tag) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("badge"),
							children: `#${tag}`
						}, tag)),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("pagePath"),
							children: page.path
						})
					]
				}), page.description !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: {
						...st("pageDesc"),
						display: "block"
					},
					children: page.description
				})]
			});
		}
		/**
		* Mark reviewed, for a Team Wiki page being read in the preview.
		* @param props - store, the project wiki's folder, the page.
		* @returns the button and what it did.
		*/
		function MarkReviewed({ store, folder, path, t }) {
			const [state, setState] = (0, react.useState)({ busy: false });
			const mark = () => {
				setState({ busy: true });
				store.reviewPages(folder, [path]).then((answer) => {
					const text = answer.prError !== void 0 ? t("team.reviewFailed", {
						count: answer.marked.length,
						who: answer.reviewer,
						reason: answer.prError
					}) : answer.pr?.pr !== void 0 ? t("team.reviewDone", {
						count: answer.marked.length,
						who: answer.reviewer,
						number: answer.pr.pr.number
					}) : t("team.reviewPushed", {
						count: answer.marked.length,
						who: answer.reviewer,
						branch: answer.record.branch
					});
					setState({
						busy: false,
						text,
						error: answer.prError !== void 0 || answer.marked.length === 0
					});
				}, (failure) => {
					setState({
						busy: false,
						text: failure.message,
						error: true
					});
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				style: {
					...st("row"),
					marginLeft: "auto",
					gap: 8
				},
				children: [state.text !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: state.error === true ? st("error") : st("note"),
					children: state.text
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					variant: "primary",
					disabled: state.busy,
					title: t("team.markHint"),
					onClick: mark,
					children: state.busy ? t("team.marking") : t("team.markReviewed")
				})]
			});
		}
		/**
		* A page's `sources`: pages open in place, files kept as-is (a workbook, a
		* PDF) open as `store.openFile` decides, URLs open in the browser, and files
		* outside the bundle (a repo file the page pins) show as text.
		* @param props - the entries and how to open them.
		* @returns the list.
		*/
		function SourceList({ sources, pagePath, openPage, openFile, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: { margin: "0 0 14px" },
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...st("muted"),
						marginBottom: 4
					},
					children: t("page.sources")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					style: {
						margin: 0,
						paddingLeft: 18
					},
					children: sources.map((source, index) => {
						const label = source.title ?? source.id ?? source.resource;
						const id = source.id === void 0 ? "" : `[${source.id}] `;
						const file = bundleFile(source.resource, pagePath);
						let target;
						if (/^https?:\/\//i.test(source.resource)) target = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
							style: st("mdLink"),
							href: fixSourceLink(source.resource),
							target: "_blank",
							rel: "noopener noreferrer",
							children: label
						});
						else if (file !== void 0 && file !== "") {
							const isPage = file.toLowerCase().endsWith(".md");
							target = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
								style: st("mdLink"),
								href: "#",
								title: file,
								onClick: (event) => {
									event.preventDefault();
									if (isPage) openPage(file);
									else openFile(file);
								},
								children: label
							});
						} else target = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							title: source.resource,
							children: [
								label,
								" ",
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									style: st("muted"),
									children: [
										"(",
										t("page.outside"),
										")"
									]
								})
							]
						});
						return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [id, target] }, `${String(index)}:${source.resource}`);
					})
				})]
			});
		}
		/** What to say once a file opened. */
		const OPENED = {
			app: "page.opened",
			preview: "page.previewed",
			download: "page.downloaded"
		};
		/**
		* One page: back link, frontmatter, rendered body.
		* @param props - the entry and page path.
		* @returns the page.
		*/
		function PageView({ store, entry, path, summary, t }) {
			const [page, setPage] = (0, react.useState)({ status: "loading" });
			(0, react.useEffect)(() => {
				let live = true;
				setPage({ status: "loading" });
				store.page(entry.id, path).then((value) => {
					if (live) setPage({
						status: "ready",
						value
					});
				}, (failure) => {
					if (live) setPage({
						status: "error",
						message: failure.message
					});
				});
				return () => {
					live = false;
				};
			}, [
				store,
				entry.id,
				path
			]);
			const known = summary.pages.find((candidate) => candidate.path === path);
			const [opening, setOpening] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				setOpening(void 0);
			}, [path]);
			/** Open a bundle file that is not a page (a workbook, PDF, image). */
			const open = (target) => {
				if (target.toLowerCase().endsWith(".md")) {
					store.openPage(target);
					return;
				}
				setOpening(void 0);
				store.openFile(entry.id, target).then((where) => {
					setOpening({
						text: t(OPENED[where], { name: target.split("/").at(-1) ?? target }),
						error: false
					});
				}, (failure) => {
					setOpening({
						text: t("page.openFailed", {
							path: target,
							message: failure.message
						}),
						error: true
					});
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						...st("row"),
						marginBottom: 10
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							onClick: () => {
								store.openPage(void 0);
							},
							children: `← ${t("action.back")}`
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("pagePath"),
							children: path
						}),
						(entry.teamWiki ?? entry.team?.wiki) !== void 0 && known !== void 0 && !known.reserved && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkReviewed, {
							store,
							folder: entry.teamWiki ?? entry.team?.wiki ?? "",
							path,
							t
						})
					]
				}),
				page.status === "loading" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("empty"),
					children: t("preview.loading")
				}),
				page.status === "error" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("error"),
					children: t("error.generic", { message: page.message })
				}),
				page.status === "ready" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					!/^\s*#\s/.test(page.value.body) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
						style: st("previewTitle"),
						children: known?.title ?? path
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("stats"),
							marginBottom: 6
						},
						children: [
							known?.type !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								children: known.type
							}),
							(known?.stage ?? known?.status) !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: sx("badge", stateTone(known?.stage ?? known?.status)),
								children: (known?.stage ?? known?.status)?.replace("_", " ")
							}),
							known?.generatedAt !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("badge"),
								title: known.generatedAt,
								children: known.generatedAt.slice(0, 10)
							})
						]
					}),
					Object.keys(page.value.meta).length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
						style: { margin: "0 0 14px" },
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", {
							style: {
								...st("muted"),
								cursor: "pointer"
							},
							children: `${t("page.meta")} · ${String(Object.keys(page.value.meta).length)}`
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("table", {
							style: st("metaTable"),
							"aria-label": t("page.meta"),
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: Object.entries(page.value.meta).map(([key, value]) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
								style: st("metaKey"),
								children: key
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
								style: st("metaValue"),
								children: Array.isArray(value) ? value.join(", ") : String(value)
							})] }, key)) })
						})]
					}),
					page.value.sources !== void 0 && page.value.sources.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SourceList, {
						sources: page.value.sources,
						pagePath: path,
						openPage: (target) => {
							store.openPage(target);
						},
						openFile: open,
						t
					}),
					opening !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							...opening.error ? st("error") : st("note"),
							marginBottom: 10
						},
						children: opening.text
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("markdown"),
						children: page.value.body.trim() === "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: st("muted"),
							children: t("page.empty")
						}) : renderMarkdown(page.value.body, {
							pagePath: path,
							onBundleLink: (target) => {
								store.openPage(target);
							},
							onFileLink: open
						})
					})
				] })
			] });
		}
		//#endregion
		//#region src/client/locales.ts
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			"chip.none": "OKF",
			"chip.title": "选择本会话使用的 OKF 知识包，或浏览知识库",
			"chip.titleSelected": "本会话使用知识包 {name}。点击更改或预览",
			"dialog.title": "OKF 知识包",
			"dialog.close": "关闭",
			"session.label": "本会话使用",
			"session.none": "不使用知识包",
			"session.saved": "已保存。从下一轮对话起生效。",
			"session.hint": "智能体会在每轮对话中收到所选知识包的目录和文件夹位置，并用自己的文件工具阅读页面。只有在知识包自己的编辑工作区里，它才能修改页面。",
			"library.title": "知识库",
			"library.empty": "还没有知识包。从 Git 仓库获取一个，或添加本地文件夹。",
			"library.offline": "无法连接 OKF 主机端。安装插件后需要重启 dsh web。",
			"library.dir": "存放位置：{dir}",
			"library.inSession": "本会话",
			"origin.git": "Git",
			"origin.local": "本地",
			"add.open": "添加知识包",
			"add.cancel": "取消",
			"add.tabGit": "从 Git 仓库",
			"add.tabLocal": "本地文件夹",
			"add.url": "仓库地址",
			"add.urlHint": "GitHub、Azure DevOps（dev.azure.com/组织/项目/_git/仓库）或任意 Git 地址；HTTPS 或 SSH。",
			"add.ref": "分支或标签（可选）",
			"add.path": "知识包所在目录（可选，自动查找）",
			"add.id": "库内 ID（可选）",
			"add.localPath": "本地文件夹的绝对路径",
			"add.browse": "浏览…",
			"add.browsing": "正在选择…",
			"add.browseHint": "选择运行 dsh 的电脑上的文件夹。",
			"add.localHint": "选择包含 OKF 知识包的文件夹；选择空文件夹则会在其中新建一个知识库和编辑工作区。",
			"add.emptyPicked": "这个文件夹是空的。“创建知识库”会把它直接初始化为一个 OKF 知识包（SCHEMA.md、index.md、log.md 就放在这个文件夹里，外加 AGENTS.md，以及 .agents/skills/ 下的 OKF 技能和 okf.js，任何编程 agent 都能直接用；不 git init），并作为编辑工作区打开。如果 DSH 中有 okf-generate 技能，新会话的输入框会预填 /okf-generate，按发送即可由它完善 SCHEMA.md。",
			"add.otherPicked": "这个文件夹里没有 OKF 知识包，也不是空的（例如一个代码项目）。可以在它里面新建一个子文件夹作为知识库：子文件夹里只放知识包本身，agent 规则写进项目根目录的 AGENTS.md（没有就新建，已有就追加到末尾），OKF 技能和 okf.js 放进项目根目录的 .agents/skills/，不会执行 git init（项目是 git 仓库时它随项目一起提交），编辑工作区就是这个项目文件夹。也可以重新选择一个知识包文件夹或空文件夹。",
			"add.subfolder": "知识库子文件夹名",
			"add.subfolderHint": "知识库将建在 {path}。如果它已经是一个知识包，会直接添加。",
			"add.submitSubfolder": "在此文件夹内新建知识库",
			"add.submitCreate": "创建知识库",
			"add.busyLocal": "正在添加…",
			"add.submit": "获取",
			"add.submitLocal": "添加",
			"add.busy": "正在获取…",
			"add.auth": "认证使用 Git 自身的凭据管理器或 SSH 密钥。也可以在启动 dsh 前设置环境变量 DSH_OKF_AZURE_TOKEN、DSH_OKF_GITHUB_TOKEN 或 DSH_OKF_GIT_TOKEN。",
			"add.pick": "此位置包含多个知识包，请选择一个：",
			"action.update": "更新",
			"action.updating": "正在更新…",
			"action.updated": "已是最新的 {commit}",
			"action.updatedNew": "已更新到 {commit}",
			"action.remove": "移除",
			"action.removeConfirm": "从知识库移除 {name}？",
			"action.removeFiles": "同时删除下载的文件",
			"action.removeYes": "移除",
			"action.use": "在本会话使用",
			"action.using": "本会话正在使用",
			"action.retry": "重试",
			"action.back": "返回目录",
			"action.forceUpdate": "覆盖本地修改并更新",
			"preview.pick": "选择左侧的知识包进行预览。",
			"preview.loading": "正在读取…",
			"preview.pages": "{count} 个页面",
			"preview.version": "OKF {version}",
			"preview.noVersion": "未声明 OKF 版本",
			"preview.fetched": "获取于 {at}",
			"preview.commit": "提交 {commit}",
			"preview.filter": "筛选页面（标题、路径、描述、标签）",
			"preview.untyped": "{count} 个页面缺少 OKF 必需的 type 字段",
			"preview.truncated": "页面过多，仅列出前 {count} 个。",
			"preview.noMatch": "没有匹配的页面。",
			"preview.root": "根目录",
			"page.meta": "元数据",
			"page.empty": "此页面没有正文。",
			"page.sources": "来源",
			"page.opened": "已用默认程序打开 {name}。",
			"page.previewed": "已在右侧栏打开 {name}。",
			"page.downloaded": "正在下载 {name}。",
			"page.openFailed": "无法打开 {path}：{message}",
			"page.outside": "在知识库之外",
			"error.generic": "出错了：{message}",
			"edit.open": "作为工作区编辑",
			"edit.openExisting": "打开编辑工作区",
			"edit.hint": "把知识包所在的文件夹注册为 DSH 工作区，并在其中打开一个已附加此知识包的会话。智能体只能在该工作区的会话中修改知识包。之后“更新”只做快进合并，不会丢弃你的修改。",
			"edit.busy": "正在准备…",
			"edit.manual": "{name} 现在可以编辑了，文件夹：{path}。在侧边栏用“添加工作区…”添加这个文件夹，然后在那里的会话中选择 {name}。",
			"edit.manualReason": "无法自动打开工作区：{reason}",
			"badge.editable": "可编辑",
			"panel": "Wiki 工作台",
			"team.title": "Wiki 工作台",
			"team.loading": "正在读取团队 Wiki…",
			"team.refresh": "刷新",
			"team.refreshing": "正在刷新…",
			"team.changeRepo": "更换仓库",
			"team.new": "+ 新建项目 Wiki",
			"team.tabWikis": "项目 Wiki",
			"team.tabBundles": "本机知识库",
			"team.repoRead": "分支 {branch}，读取于 {at}",
			"team.openRepo": "打开仓库网页",
			"team.allProjects": "所有项目",
			"team.switchProject": "切换项目",
			"team.filterAll": "全部 {count}",
			"team.filterAttention": "需要处理 {count}",
			"team.findProject": "查找项目",
			"team.noMatch": "没有匹配的结果。",
			"team.noAttention": "没有需要处理的项目。",
			"team.colProject": "项目",
			"team.colCode": "代码",
			"team.colPull": "PR",
			"team.reviewedOf": "{reviewed} / {pages}",
			"team.reviewedPages": "{pages} 页中已审阅 {reviewed} 页",
			"team.missingShort": "没有文件夹",
			"team.codeSame": "已同步",
			"team.codeUnknown": "未检查",
			"team.codeNone": "没有代码仓库",
			"team.codeAt": "代码在 {commit}",
			"team.pullNone": "没有",
			"team.pullUnknown": "未知",
			"team.pullFailedShort": "#{number} 检查失败",
			"team.pullPersonShort": "#{number} 待审阅",
			"team.pullAutoShort": "#{number} 自动合并",
			"team.tabOverview": "概览",
			"team.tabSettings": "设置",
			"team.todo": "待办",
			"team.todoNone": "没有待办",
			"team.todoNoneDetail": "页面都已审阅，也没有要处理的代码更新或 PR。",
			"team.todoNoPulls": "PR 还没有读取到。",
			"team.todoFirstPr": "这个 Wiki 还不在团队仓库里",
			"team.todoFirstPrDetail": "页面写好后创建第一个 PR",
			"team.todoCode": "{repos} 有新提交",
			"team.todoUnread": "还没有读过 {repos}",
			"team.todoCodeMany": "一次同步会处理所有仓库",
			"team.todoReview": "{count} 页待审阅",
			"team.countUnreviewed": "{count} 页未审阅",
			"team.countOverdue": "{count} 页审阅过期",
			"team.reviewPages": "审阅页面",
			"team.fixInSession": "在会话里修复",
			"team.reviewOn": "在 {host} 上审阅",
			"team.round": "进行中的改动",
			"team.stepEdit": "编辑",
			"team.stepReview": "审阅",
			"team.stepMerged": "合并",
			"team.roundNoPr": "在分支 {branch} 上，还没有 PR。",
			"team.roundPr": "来自分支 {branch}。继续编辑会更新同一个 PR。",
			"team.codeReposHint": "“从代码同步”会读这些仓库来更新页面。",
			"team.publishedCopy": "Azure DevOps 副本",
			"team.publishNote": "发布会创建一个 PR，由人合并",
			"team.localWorkspace": "本地工作区",
			"team.pointerShow": "查看内容",
			"team.readPage": "在预览中打开这一页",
			"team.flagged": "标记为需要审阅",
			"team.noToken": "DSH 主机端没有设置 DSH_OKF_GITHUB_TOKEN，无法创建 PR，列表也可能触发 GitHub 匿名访问限额。请在启动 dsh 前设置。",
			"team.noTokenAzure": "DSH 主机端没有设置 DSH_OKF_AZURE_TOKEN（需要 Code: Read & Write 权限的 PAT），无法创建或列出 PR。请在启动 dsh 前设置。",
			"team.connectTitle": "连接团队 Wiki 仓库",
			"team.connectHint": "一个 hub 仓库存放团队所有项目的 OKF bundle，在 AGENTS.md 的登记表里注册，共用 scripts/okf.js、agent 技能、CI 和自动合并规则。可以连一个空仓库，连上后一键初始化。",
			"team.branch": "基准分支（可选，默认用远端默认分支）",
			"team.root": "项目 Wiki 所在文件夹（只在没有 AGENTS.md 登记表时使用）",
			"team.connect": "连接",
			"team.connecting": "正在克隆…",
			"team.noWikis": "还没有项目 Wiki。用「新建项目 Wiki」建一个，它会登记到 AGENTS.md。（没有登记表时，{root} 下带 SCHEMA.md 的文件夹也算。）",
			"team.pendingWiki": "新建，未合并",
			"team.pendingNoPr": "还没有 PR",
			"team.markReviewed": "标记为已审核",
			"team.markSelected": "标记 {count} 页为已审核",
			"team.marking": "标记中…",
			"team.selectAll": "全选",
			"team.markHint": "以你的身份（token 对应的 GitHub 或 Azure DevOps 用户）写入 verified，设为 status: stable（去掉 needs-review 标签），stale_after 设为半年后，然后开或更新这个项目的 PR",
			"team.reviewDone": "已以 {who} 的身份把 {count} 页标记为已审核，PR #{number}。PR 合并后这里就会显示为已审核。",
			"team.reviewPushed": "已以 {who} 的身份把 {count} 页标记为已审核，在分支 {branch} 上。",
			"team.reviewFailed": "已以 {who} 的身份把 {count} 页标记为已审核，但开 PR 失败：{reason}",
			"team.reviewSkipped": "跳过：{list}",
			"team.pendingOpenPrHint": "第一次开 PR 没成功（比如当时还没设置 token），在这里重新提交并开 PR",
			"team.maintaining": "分支 {branch}",
			"team.prNumber": "PR #{number}",
			"team.prMerged": "PR #{number} 已合并",
			"team.prClosed": "PR #{number} 已关闭",
			"team.roundClosed": "本轮已结束",
			"team.roundDoneHint": "本轮的 PR 已合并或关闭，没有要提交的改动了。到 Wiki 工作台的项目页点“编辑 Wiki”开始下一轮。",
			"team.leftoverHint": "本轮的 PR 已合并或关闭，之后又改了页面：为这些改动基于最新的基础分支新建分支并创建新的 PR",
			"team.leftoverNote": "{pr}。之后的改动会放到基于最新基础分支的新分支上，创建新的 PR。",
			"team.maintain": "编辑 Wiki",
			"team.maintainOpen": "继续编辑",
			"team.maintainHint": "打开这个 Wiki 的维护工作区（独立克隆，在 wiki/… 分支上），并在其中打开可编辑它的会话。修改通过“创建 PR”提交给团队。",
			"team.opening": "正在打开…",
			"team.preview": "预览",
			"team.previewHint": "把基准分支上的这个 Wiki 以只读方式加入知识库，并在 OKF 对话框中打开。可以通过 OKF 按钮附加到任意会话。",
			"team.statReviewed": "已审阅",
			"team.tabPulls": "PR {count}",
			"team.tabPages": "页面 {count}",
			"team.tabReview": "待审阅 {count}",
			"team.noPages": "这个 Wiki 还没有页面。",
			"team.noReview": "所有页面都已审阅且未过期。",
			"team.pullsNotGithub": "只列出 GitHub 和 Azure DevOps 仓库的 PR。",
			"team.pullsFetchFailed": "无法获取 PR 分支，部分判定缺失。",
			"team.noPulls": "没有涉及这个 Wiki 的未合并 PR。",
			"team.draft": "草稿",
			"team.pullMeta": "{author} · {branch} · {files} 个文件 · 更新于 {at}",
			"team.openSession": "打开会话",
			"team.checksFailed": "检查失败",
			"team.needsHuman": "需要人工审阅",
			"team.eligibleRunning": "检查通过后自动合并",
			"team.eligible": "会自动合并",
			"team.filterPages": "筛选页面",
			"team.reviewedBy": "已审阅 · {who} · {at}",
			"team.unreviewed": "未审阅",
			"team.unreviewedBy": "未审阅 · {who} · {at}",
			"team.stale": "{at} 起过期",
			"team.bundlesHint": "这台电脑上会话可以读取的所有知识库。",
			"team.maintainBadge": "编辑中",
			"team.openInDialog": "打开",
			"team.newTitle": "新建项目 Wiki",
			"team.newName": "名称",
			"team.newFolder": "文件夹",
			"team.newWhere": "放在 {repo} 的 {path}，与其他项目 Wiki 并列。",
			"team.newTemplate": "起始模板",
			"team.templateCopy": "团队 SCHEMA（复制自 {name}）",
			"team.templateDefault": "默认 SCHEMA",
			"team.templateImportGroup": "迁入本地知识库（整库搬入）",
			"team.templateImport": "{name}（本地）",
			"team.importHint": "会复制 {path} 中的页面、SCHEMA.md、log.md 和 sources/ 文件（不含 scripts/、AGENTS.md、隐藏文件夹），用 migrate 升级到当前 OKF 规则，并在注册表中加一行。本地文件夹保持不变。",
			"team.imported": "已从本地知识库 {name} 迁入 {files} 个文件（migrate 改了 {migrated} 个）；lint：{errors} 个错误，{warnings} 个警告。会话里的 agent 会按团队规则整理，完成后再打开拉取请求。",
			"team.newStep1": "在新分支 {branch} 上创建工作区；生成 SCHEMA.md、index.md 和 log.md；有 okf-generate 技能时，会话里预填 /okf-generate 来完善 SCHEMA.md",
			"team.newStep2": "注册为 DSH 工作区，并在其中打开维护会话",
			"team.newStep3": "在 AGENTS.md 登记表里加一行。准备好后点 Open pull request 提交第一个 PR；合并后出现在列表中",
			"team.create": "创建并打开工作区",
			"team.creating": "正在创建…",
			"team.created": "已在分支 {branch} 上创建 {name}。",
			"team.createdPr": "初始化 PR 是 #{number}。",
			"team.createdNext": "准备好后点 Open pull request 提交。",
			"team.setupPrefilled": "/{skill} 已经填进会话的输入框，检查一下就按发送。",
			"team.createdNoPr": "初始化 PR 没有创建：{reason}",
			"team.openPr": "创建 PR",
			"team.updatePr": "更新 PR #{number}",
			"team.updatePrShort": "更新 PR",
			"team.prButtonHint": "对这个 Wiki 运行 OKF 工具链（links、index、lint、log），提交、推送分支，并创建或更新 PR",
			"team.prBranch": "分支 {branch} · 只提交 {folder}",
			"team.changedFiles": "改动（{count}）",
			"team.noChanges": "还没有改动。",
			"team.reviewedEdited": "已审阅页面：将重置为未审阅",
			"team.outsideFiles": "Wiki 之外的 {count} 个改动不会提交。",
			"team.agentsNeedsReview": "需要人工审阅",
			"team.agentsNeedsReviewHint": "AGENTS.md 是整个 hub 共用的注册表和规则：改了它的 PR 不会自动合并，要等人审阅",
			"team.prTitle": "标题",
			"team.prTitleDefault": "更新 {name} Wiki",
			"team.prTitleKeep": "保留当前标题",
			"team.prSummary": "说明（可以改）",
			"team.prAsk": "让 agent 写",
			"team.prAskAgain": "让 agent 重写",
			"team.prAskHint": "在会话里请 agent 看过改动后写标题和说明，写好后自动填进来",
			"team.prAsking": "等 agent 写…",
			"team.prAskCancel": "不等了",
			"team.prAskSent": "已在会话里请 agent 写标题和说明，写好后会自动填进来。",
			"team.prAskBusy": "会话输入框里有还没发送的文字。先发送或清空它，再试一次。",
			"team.prAskTimeout": "agent 还没写好。它写好后重新打开这个对话框就能看到。",
			"team.prAskFilled": "已填入 agent 写的标题和说明。",
			"team.prAskNoSession": "想让 agent 写说明，请从这个 wiki 的会话里点 Open pull request。",
			"team.prFromAgent": "由 agent 写于 {time}",
			"team.prFromAgentStale": "由 agent 写于 {time}，之后页面又改过，可能已过时",
			"team.prFromRules": "按改动的页面标题和描述自动生成",
			"team.prUseRules": "改用自动生成的",
			"team.prAskPrompt": "Write the pull request title and summary for the {name} wiki's pending changes. First read what changed: git status, and git diff against origin/{base} for the {folder}/ folder (untracked files too). Then call wiki_pr_draft with a title and a summary that describe what the pages now say and why, grouped by page or topic, not just a list of files. Do not edit pages, commit, push or open the pull request.",
			"team.prExplain": "lint 必须通过。只涉及未审阅页面、新增来源、index.md 和 log.md 的改动会打上自动合并标签，CI 会再检查一次。修改已审阅页面、删除页面或改 SCHEMA.md 需要人工审阅。",
			"team.prBusy": "正在检查并推送…",
			"team.pushed": "已推送 {branch}",
			"team.prOpened": "已创建 PR #{number}",
			"team.prUpdated": "已更新 PR #{number}",
			"team.stamped": "因为被修改而重置为未审阅草稿：{pages}",
			"team.rootPlaceholder": "留空 = 仓库根目录",
			"team.missing": "登记表里有，但仓库里还没有这个文件夹",
			"team.owner": "负责人 {owner}",
			"team.codeRepos": "代码仓库",
			"team.addRepo": "添加仓库",
			"team.editRepos": "管理仓库",
			"team.editReposHint": "给这个项目添加或移除代码仓库",
			"team.repoNumber": "代码仓库 {number}",
			"team.removeRepo": "移除代码仓库 {number}",
			"team.repoPending": "待合并",
			"team.repoPendingHint": "在当前这轮维护里添加的，PR 合并后写进 AGENTS.md 登记表",
			"team.repoUnread": "还没读过",
			"team.reposTitle": "{name} 的代码仓库",
			"team.reposRead": "保存后读新加的仓库，更新 wiki",
			"team.reposReadHint": "等同于按一次“从代码同步”：新仓库会通读，其他仓库只看上次以来的改动。",
			"team.reposWhere": "改动写进这个项目当前一轮维护的 AGENTS.md，随 PR 一起提交，需要人工合并。",
			"team.reposRemoved": "移除的仓库之后不再同步；引用它的页面会保留，需要时请自己整理。",
			"team.reposSave": "保存",
			"team.reposSaving": "保存中…",
			"team.reposSaved": "代码仓库已更新，记在分支 {branch} 里。准备好后点“创建 PR”提交。",
			"team.syncFoundMany": "{repos} 个仓库共改了 {files} 个文件，{pages} 个页面引用了这些文件。",
			"team.syncRepoNew": "{name}：第一次读，通读 {to}",
			"team.syncRepoSame": "{name}：没有新提交",
			"team.syncRepoChanged": "{name}：{from} 到 {to}，{files} 个文件",
			"team.notPublished": "还没有发布",
			"team.published": "已发布",
			"team.publishedAt": "{at} 发布",
			"team.notRegistered": "不在 AGENTS.md 登记表里",
			"team.pointerTitle": "给代码仓库的片段",
			"team.pointerHint": "把它放进代码仓库的 AGENTS.md，那里的 agent 就能找到这个 Wiki。",
			"team.copy": "复制",
			"team.copied": "已复制",
			"team.newRepo": "代码仓库 URL",
			"team.newOwner": "负责人",
			"team.newSummary": "一句话简介",
			"team.emptyTitle": "这个仓库还是空的",
			"team.emptyText": "{name} 里还没有任何提交。要把它设成团队 Wiki hub，会生成下面这些文件，作为第一个提交直接推到 {branch} 分支（空仓库没法开 PR）。之后的改动都走 PR。",
			"team.setUp": "初始化 hub",
			"team.settingUp": "初始化中…",
			"team.initNoRepo": "AGENTS.md 登记表里没有这个项目的代码仓库 URL",
			"team.initPrefilled": "代码已 clone 到 {code}/。通读任务已经填进 session 的输入框，检查一下就按发送。",
			"team.initCopied": "代码已 clone 到 {code}/。这个版本的 dsh 不支持预填，任务已复制到剪贴板，粘贴到 session 里发送：",
			"team.initFailed": "没能准备代码：{reason}",
			"team.sync": "从代码同步",
			"team.syncing": "对比代码中…",
			"team.syncHint": "拉取各代码仓库的最新提交，打开 session 并预填任务：wiki 还没对应过代码时通读代码写页面，之后只更新上次以来改动影响到的页面",
			"team.syncUpToDate": "代码没有新提交，wiki 已经对应 {commit}。",
			"team.syncFound": "代码从 {from} 到 {to} 改了 {files} 个文件，{pages} 个页面引用了这些文件。",
			"team.syncFallback": "wiki 还没有对应过代码，这次先通读代码写页面。",
			"team.codeUpdated": "有新提交",
			"team.codeRecorded": "wiki 对应代码提交 {commit}",
			"team.codeNotRecorded": "wiki 还没有记录对应的代码提交",
			"team.codeHead": "代码仓库最新是 {commit}（{at} 检查）",
			"team.codeCheckFailed": "检查代码仓库失败：{reason}",
			"team.newInitialize": "读代码仓库，起草第一批页面",
			"team.newInitializeHint": "把代码只读 clone 到 .code/（不会进 PR），并在 session 里预填通读任务。需要至少填一个代码仓库 URL。",
			"team.publish": "发布",
			"team.reset": "删除本地 team wiki",
			"team.resetHint": "测试用:删除本机上整个 Team Wiki 的本地状态(team.json、main/ 检出和所有维护文件夹),页面回到连接仓库之前的样子;远端 hub 仓库不受影响",
			"team.resetExplain": "将删除本机上的 Team Wiki 状态:team.json、main/ 检出、所有维护文件夹及其库条目。远端 hub 仓库、它的分支和拉取请求都保持不变。",
			"team.resetRounds": "有 {count} 个进行中的维护轮次({pulls} 个带拉取请求),其本地文件夹会被删除。",
			"team.resetClosePulls": "同时关闭这 {count} 个拉取请求并删除它们的远端分支",
			"team.resetConfirm": "输入 {name} 确认删除",
			"team.resetAnyway": "仍然删除",
			"team.resetting": "正在删除…",
			"team.resetDone": "已删除本地 team wiki。",
			"team.resetPullsClosed": "已关闭 {count} 个拉取请求。",
			"team.discard": "丢弃本地改动",
			"team.discardHint": "测试用:关闭这一轮的拉取请求,删除其远端分支和本地维护文件夹;hub 的基础分支不受影响",
			"team.discardConfirm": "输入 {folder} 确认丢弃",
			"team.discardAnyway": "仍然丢弃",
			"team.discarding": "正在丢弃…",
			"team.discardDone": "已丢弃 {folder} 的本地维护轮次。",
			"team.discardPrClosed": "已关闭拉取请求 #{number}。",
			"team.discardBranch": "已删除远端分支。",
			"team.cancel": "取消",
			"team.publishHint": "把这个 Wiki 渲染到 published/Projects/，供 Azure DevOps Wiki 使用，并开一个 PR 等人审",
			"team.publishing": "发布中…",
			"team.publishDone": "已把 {pages} 个页面渲染到 {dir}。PR #{number} 等人审核，合并后同步到 Azure DevOps Wiki。",
			"team.publishPushed": "已把 {pages} 个页面渲染到 {dir}，推送到分支 {branch}。",
			"team.publishUnchanged": "{dir} 里的发布页面已经和 bundle 一致，没有要提交的。",
			"team.publishFailed": "已把 {pages} 个页面渲染到 {dir}，但 PR 没开成：",
			"team.publishSkipped": "（{count} 个页面没发布：源文件、已废弃或记录类页面）",
			"graph.title": "Wiki 关系图",
			"graph.guideDescription": "本会话知识包里页面之间的链接关系",
			"graph.noBundle": "本会话还没有选用知识包。选一个查看它的关系图：",
			"graph.noEntries": "知识库里还没有知识包。点会话里的 OKF 按钮添加一个。",
			"graph.offline": "无法连接 OKF 主机端。安装插件后需要重启 dsh web。",
			"graph.loading": "正在读取关系图…",
			"graph.failed": "无法读取关系图：{message}",
			"graph.empty": "这个知识包还没有页面。",
			"graph.bundle": "知识包",
			"graph.sessionBundle": "{name}（本会话）",
			"graph.search": "搜索页面",
			"graph.colorStage": "按状态",
			"graph.colorType": "按类型",
			"graph.sources": "来源",
			"graph.sourcesHint": "显示页面引用的来源（sources 字段）",
			"graph.twoHop": "两跳",
			"graph.twoHopHint": "聚焦时同时显示邻居的邻居",
			"graph.fit": "适应窗口",
			"graph.refresh": "刷新",
			"graph.counts": "{pages} 个页面 · {links} 条链接",
			"graph.truncated": "页面过多，只画出前 {count} 个。",
			"graph.stage.reviewed": "已审阅",
			"graph.stage.active": "未审阅",
			"graph.stage.draft": "草稿",
			"graph.stage.needs_review": "待复查",
			"graph.stage.deprecated": "已弃用",
			"graph.missing": "未写的页面",
			"graph.source": "来源",
			"graph.openNow": "已在侧栏打开",
			"graph.untyped": "无类型",
			"graph.open": "打开",
			"graph.openLink": "打开链接",
			"graph.openFile": "打开文件",
			"graph.degree": "链出 {out} · 链入 {in}",
			"graph.missingHint": "有页面链接到这里，但这个页面还没写。",
			"graph.hint": "单击节点聚焦它的邻居，双击打开页面。拖动平移，滚轮缩放。",
			"graph.clear": "取消聚焦"
		};
		/** English dictionary, key-identical to the Chinese source of truth. */
		const en = {
			"chip.none": "OKF",
			"chip.title": "Choose an OKF knowledge bundle for this session, or browse the library",
			"chip.titleSelected": "This session uses the bundle {name}. Click to change or preview it",
			"dialog.title": "OKF bundles",
			"dialog.close": "Close",
			"session.label": "This session uses",
			"session.none": "No bundle",
			"session.saved": "Saved. It applies from the next turn.",
			"session.hint": "Each turn, the agent receives the selected bundle’s catalog and folder, and reads the pages with its own file tools. It can edit pages only in the bundle’s own editing workspace.",
			"library.title": "Library",
			"library.empty": "No bundles yet. Fetch one from a git repository, or add a local folder.",
			"library.offline": "The OKF Host half does not answer. Restart dsh web after installing the plugin.",
			"library.dir": "Stored in {dir}",
			"library.inSession": "This session",
			"origin.git": "Git",
			"origin.local": "Local",
			"add.open": "Add bundle",
			"add.cancel": "Cancel",
			"add.tabGit": "From git",
			"add.tabLocal": "Local folder",
			"add.url": "Repository URL",
			"add.urlHint": "GitHub, Azure DevOps (dev.azure.com/org/project/_git/repo) or any git remote; HTTPS or SSH.",
			"add.ref": "Branch or tag (optional)",
			"add.path": "Bundle folder in the repository (optional, found automatically)",
			"add.id": "Library id (optional)",
			"add.localPath": "Absolute path of a local folder",
			"add.browse": "Browse…",
			"add.browsing": "Choosing…",
			"add.browseHint": "Choose a folder on the computer running dsh.",
			"add.localHint": "Choose a folder holding an OKF bundle, or an empty folder to start a new knowledge base and editing workspace there.",
			"add.emptyPicked": "This folder is empty. Create knowledge base makes this folder itself a new OKF bundle (SCHEMA.md, index.md and log.md at its top level, plus AGENTS.md, and the OKF skills and okf.js under .agents/skills/ so any coding agent can use them; no git init) and opens it as an editing workspace. When DSH has the okf-generate skill, the new session opens with /okf-generate prefilled to fill in SCHEMA.md, ready to send.",
			"add.otherPicked": "This folder holds no OKF bundle and is not empty (a code project, say). You can start a knowledge base in a subfolder of it: the subfolder holds only the bundle, the agent rules go into the project's root AGENTS.md (created, or appended to its end) and the OKF skills and okf.js into the project's .agents/skills/, no git init runs (in a git repository it is committed with the project), and the project folder becomes the editing workspace. Or choose a bundle folder or an empty folder instead.",
			"add.subfolder": "Knowledge base subfolder",
			"add.subfolderHint": "The knowledge base goes in {path}. If that is already a bundle, it is just added.",
			"add.submitSubfolder": "Create knowledge base in this folder",
			"add.submitCreate": "Create knowledge base",
			"add.busyLocal": "Adding…",
			"add.submit": "Fetch",
			"add.submitLocal": "Add",
			"add.busy": "Fetching…",
			"add.auth": "Authentication uses git’s own credential manager or SSH keys. You can also set DSH_OKF_AZURE_TOKEN, DSH_OKF_GITHUB_TOKEN or DSH_OKF_GIT_TOKEN before starting dsh.",
			"add.pick": "This location holds several bundles. Choose one:",
			"action.update": "Update",
			"action.updating": "Updating…",
			"action.updated": "Already at {commit}",
			"action.updatedNew": "Updated to {commit}",
			"action.remove": "Remove",
			"action.removeConfirm": "Remove {name} from the library?",
			"action.removeFiles": "Also delete the downloaded files",
			"action.removeYes": "Remove",
			"action.use": "Use in this session",
			"action.using": "Used by this session",
			"action.retry": "Retry",
			"action.back": "Back to the catalog",
			"action.forceUpdate": "Overwrite local edits and update",
			"preview.pick": "Choose a bundle on the left to preview it.",
			"preview.loading": "Reading…",
			"preview.pages": "{count} pages",
			"preview.version": "OKF {version}",
			"preview.noVersion": "No OKF version declared",
			"preview.fetched": "Fetched {at}",
			"preview.commit": "Commit {commit}",
			"preview.filter": "Filter pages (title, path, description, tags)",
			"preview.untyped": "{count} pages lack the type field OKF requires",
			"preview.truncated": "Too many pages; only the first {count} are listed.",
			"preview.noMatch": "No page matches.",
			"preview.root": "Root",
			"page.meta": "Metadata",
			"page.empty": "This page has no body.",
			"page.sources": "Sources",
			"page.opened": "Opened {name} with its default app.",
			"page.previewed": "Opened {name} in the right sidebar.",
			"page.downloaded": "Downloading {name}.",
			"page.openFailed": "Could not open {path}: {message}",
			"page.outside": "outside the bundle",
			"error.generic": "Something went wrong: {message}",
			"edit.open": "Edit as workspace",
			"edit.openExisting": "Open editing workspace",
			"edit.hint": "Registers the bundle’s own folder as a DSH workspace and opens a session there with the bundle attached. The agent can edit the bundle only from sessions in that workspace. From then on, Update only fast-forwards and never discards your changes.",
			"edit.busy": "Preparing…",
			"edit.manual": "{name} is now editable in {path}. Add that folder with Add workspace… in the sidebar, then pick {name} in a session there.",
			"edit.manualReason": "Could not open the workspace automatically: {reason}",
			"badge.editable": "Editable",
			"panel": "Wiki Workbench",
			"team.title": "Wiki Workbench",
			"team.loading": "Loading the team wiki…",
			"team.refresh": "Refresh",
			"team.refreshing": "Refreshing…",
			"team.changeRepo": "Change repository",
			"team.new": "+ New project wiki",
			"team.tabWikis": "Project wikis",
			"team.tabBundles": "Local library",
			"team.repoRead": "Branch {branch}, read {at}",
			"team.openRepo": "Open repository",
			"team.allProjects": "All projects",
			"team.switchProject": "Switch project",
			"team.filterAll": "All {count}",
			"team.filterAttention": "Needs attention {count}",
			"team.findProject": "Find a project",
			"team.noMatch": "Nothing matches.",
			"team.noAttention": "No project needs attention.",
			"team.colProject": "Project",
			"team.colCode": "Code",
			"team.colPull": "Pull request",
			"team.reviewedOf": "{reviewed} of {pages}",
			"team.reviewedPages": "{reviewed} of {pages} pages",
			"team.missingShort": "No folder yet",
			"team.codeSame": "In sync",
			"team.codeUnknown": "Not checked",
			"team.codeNone": "No repository",
			"team.codeAt": "the code is at {commit}",
			"team.pullNone": "None open",
			"team.pullUnknown": "Unknown",
			"team.pullFailedShort": "#{number} checks failed",
			"team.pullPersonShort": "#{number} needs review",
			"team.pullAutoShort": "#{number} auto-merge",
			"team.tabOverview": "Overview",
			"team.tabSettings": "Settings",
			"team.todo": "To do",
			"team.todoNone": "Nothing to do",
			"team.todoNoneDetail": "Every page is reviewed, and no code change or pull request is waiting.",
			"team.todoNoPulls": "The pull requests have not been read yet.",
			"team.todoFirstPr": "This wiki is not in the team repository yet",
			"team.todoFirstPrDetail": "Open its first pull request when the pages are ready",
			"team.todoCode": "New commits in {repos}",
			"team.todoUnread": "Not read yet: {repos}",
			"team.todoCodeMany": "One sync covers all of them",
			"team.todoReview": "Pages that need review: {count}",
			"team.countUnreviewed": "{count} unreviewed",
			"team.countOverdue": "{count} overdue",
			"team.reviewPages": "Review pages",
			"team.fixInSession": "Fix in session",
			"team.reviewOn": "Review on {host}",
			"team.round": "Changes in progress",
			"team.stepEdit": "Edit",
			"team.stepReview": "Review",
			"team.stepMerged": "Merged",
			"team.roundNoPr": "On branch {branch}. No pull request yet.",
			"team.roundPr": "is open from branch {branch}. More edits go into the same pull request.",
			"team.codeReposHint": "Sync from code reads these to update the pages.",
			"team.publishedCopy": "Azure DevOps copy",
			"team.publishNote": "Publishing opens a pull request for a person to merge",
			"team.localWorkspace": "Local workspace",
			"team.pointerShow": "Show the text",
			"team.readPage": "Open this page in the preview",
			"team.flagged": "Flagged for review",
			"team.noToken": "DSH_OKF_GITHUB_TOKEN is not set for the DSH Host, so pull requests cannot be opened and the list may hit GitHub’s anonymous rate limit. Set it before starting dsh.",
			"team.noTokenAzure": "DSH_OKF_AZURE_TOKEN (a PAT with Code: Read & Write) is not set for the DSH Host, so pull requests cannot be opened or listed. Set it before starting dsh.",
			"team.connectTitle": "Connect the team wiki repository",
			"team.connectHint": "One hub repository holds every project's OKF bundle, registered in its AGENTS.md, sharing scripts/okf.js, the agent skills, CI and the auto-merge rule. An empty repository works too: set it up after connecting.",
			"team.branch": "Base branch (optional, defaults to the remote’s default branch)",
			"team.root": "Folder holding the project wikis (used only without an AGENTS.md registry)",
			"team.connect": "Connect",
			"team.connecting": "Cloning…",
			"team.noWikis": "No project wikis yet. Add one with New project wiki; it is registered in AGENTS.md. (Without a registry, any folder under {root} with a SCHEMA.md counts too.)",
			"team.pendingWiki": "New, not merged",
			"team.pendingNoPr": "No pull request yet",
			"team.markReviewed": "Mark reviewed",
			"team.markSelected": "Mark {count} reviewed",
			"team.marking": "Marking…",
			"team.selectAll": "Select all",
			"team.markHint": "Record that you (the GitHub or Azure DevOps user behind the token) reviewed it: verified, status: stable (dropping a needs-review tag), stale_after in six months; then open or update the project's pull request",
			"team.reviewDone": "Marked {count} pages reviewed as {who}; PR #{number}. They show as reviewed here once it merges.",
			"team.reviewPushed": "Marked {count} pages reviewed as {who}, on branch {branch}.",
			"team.reviewFailed": "Marked {count} pages reviewed as {who}, but the pull request failed: {reason}",
			"team.reviewSkipped": "Skipped: {list}",
			"team.pendingOpenPrHint": "The first try to open its pull request did not succeed (e.g. no token was set yet); commit and open it now",
			"team.maintaining": "On branch {branch}",
			"team.prNumber": "PR #{number}",
			"team.prMerged": "PR #{number} merged",
			"team.prClosed": "PR #{number} closed",
			"team.roundClosed": "Round finished",
			"team.roundDoneHint": "This round's pull request merged or closed, so there is nothing left to open. Press Edit wiki on the project's Wiki Workbench page to start the next round.",
			"team.leftoverHint": "This round's pull request merged or closed, and pages were edited since: open a new pull request for them, on a new branch from the latest base",
			"team.leftoverNote": "{pr}. The edits made since then go onto a new branch from the latest base, in a new pull request.",
			"team.maintain": "Edit wiki",
			"team.maintainOpen": "Continue editing",
			"team.maintainHint": "Opens this wiki’s maintenance workspace (its own clone on a wiki/… branch) and a session there that may edit it. Changes reach the team through Open pull request.",
			"team.opening": "Opening…",
			"team.preview": "Preview",
			"team.previewHint": "Adds the wiki as it is on the base branch to your library (read-only) and opens it in the OKF dialog. Attach it to any session from the OKF chip.",
			"team.statReviewed": "Reviewed",
			"team.tabPulls": "Pull requests {count}",
			"team.tabPages": "Pages {count}",
			"team.tabReview": "Needs review {count}",
			"team.noPages": "This wiki has no pages yet.",
			"team.noReview": "Every page is reviewed and current.",
			"team.pullsNotGithub": "Pull requests are listed for GitHub and Azure DevOps repositories only.",
			"team.pullsFetchFailed": "Could not fetch the pull request branches, so some verdicts are missing.",
			"team.noPulls": "No open pull requests touch this wiki.",
			"team.draft": "Draft",
			"team.pullMeta": "{author} · {branch} · {files} files · updated {at}",
			"team.openSession": "Open session",
			"team.checksFailed": "Checks failed",
			"team.needsHuman": "Needs a person to review",
			"team.eligibleRunning": "Merges by itself when checks pass",
			"team.eligible": "Merges by itself",
			"team.filterPages": "Filter pages",
			"team.reviewedBy": "Reviewed · {who} · {at}",
			"team.unreviewed": "Unreviewed",
			"team.unreviewedBy": "Unreviewed · {who} · {at}",
			"team.stale": "Stale since {at}",
			"team.bundlesHint": "Everything on this machine that a chat session can read.",
			"team.maintainBadge": "Editing",
			"team.openInDialog": "Open",
			"team.newTitle": "New project wiki",
			"team.newName": "Name",
			"team.newFolder": "Folder",
			"team.newWhere": "Lives in {repo} at {path}, next to the other project wikis.",
			"team.newTemplate": "Start from",
			"team.templateCopy": "Team SCHEMA (copied from {name})",
			"team.templateDefault": "Default SCHEMA",
			"team.templateImportGroup": "Move in a local knowledge base (whole)",
			"team.templateImport": "{name} (local)",
			"team.importHint": "Copies the pages, SCHEMA.md, log.md and sources/ files from {path} (not scripts/, AGENTS.md or hidden folders), brings them to the current OKF rules with migrate, and adds the registry row. The local folder is left as it is.",
			"team.imported": "Moved in {files} files from the local knowledge base {name} ({migrated} changed by migrate); lint: {errors} errors, {warnings} warnings. The agent in the session tidies it up to the team rules; open the pull request after that.",
			"team.newStep1": "Makes a workspace on a new branch {branch} and lays out SCHEMA.md, index.md and log.md. With the okf-generate skill, the session opens with /okf-generate prefilled to fill in the schema",
			"team.newStep2": "Registers it as a DSH workspace and opens a session there to maintain the wiki",
			"team.newStep3": "Adds a row to the AGENTS.md registry. Press Open pull request when the wiki is ready to send it as the first pull request; once merged, the wiki shows in the list",
			"team.create": "Create and open workspace",
			"team.creating": "Creating…",
			"team.created": "Created {name} on branch {branch}.",
			"team.createdPr": "Its setup pull request is PR #{number}.",
			"team.createdNext": "Press Open pull request when it is ready.",
			"team.setupPrefilled": "/{skill} is in the session's message box: check it and press send.",
			"team.createdNoPr": "The setup pull request was not opened: {reason}",
			"team.openPr": "Open pull request",
			"team.updatePr": "Update PR #{number}",
			"team.updatePrShort": "Update pull request",
			"team.prButtonHint": "Run the OKF toolchain (links, index, lint, log) over this wiki, commit it, push the branch and open or update its pull request",
			"team.prBranch": "Branch {branch} · only {folder} is committed",
			"team.changedFiles": "Changed ({count})",
			"team.noChanges": "Nothing changed yet.",
			"team.reviewedEdited": "Reviewed page: resets to unreviewed",
			"team.outsideFiles": "{count} changed files outside the wiki are left out.",
			"team.agentsNeedsReview": "Needs a person's review",
			"team.agentsNeedsReviewHint": "AGENTS.md holds the hub's shared registry and rules: a pull request that changes it is never auto-merged and waits for a person",
			"team.prTitle": "Title",
			"team.prTitleDefault": "Update the {name} wiki",
			"team.prTitleKeep": "Keep the current title",
			"team.prSummary": "Summary (edit as you like)",
			"team.prAsk": "Ask the agent to write it",
			"team.prAskAgain": "Ask the agent again",
			"team.prAskHint": "Ask this session's agent to read the changes and write the title and summary; they fill in here when it is done",
			"team.prAsking": "Waiting for the agent…",
			"team.prAskCancel": "Stop waiting",
			"team.prAskSent": "Asked the agent in the session; its title and summary fill in here when it is done.",
			"team.prAskBusy": "The session's message box has text you have not sent. Send or clear it, then try again.",
			"team.prAskTimeout": "The agent has not written it yet. Open this dialog again once it has.",
			"team.prAskFilled": "Filled in the agent's title and summary.",
			"team.prAskNoSession": "To have the agent write it, press Open pull request in this wiki's session.",
			"team.prFromAgent": "Written by the agent at {time}",
			"team.prFromAgentStale": "Written by the agent at {time}; pages changed since, so it may be out of date",
			"team.prFromRules": "Built from the changed pages' titles and descriptions",
			"team.prUseRules": "Use the built one instead",
			"team.prAskPrompt": "Write the pull request title and summary for the {name} wiki's pending changes. First read what changed: git status, and git diff against origin/{base} for the {folder}/ folder (untracked files too). Then call wiki_pr_draft with a title and a summary that describe what the pages now say and why, grouped by page or topic, not just a list of files. Do not edit pages, commit, push or open the pull request.",
			"team.prExplain": "Lint must pass. A change that only touches unreviewed pages, new captures, index.md and log.md is labelled for auto-merge; CI re-checks it. Editing a reviewed page, deleting a page or changing SCHEMA.md needs a person.",
			"team.prBusy": "Checking and pushing…",
			"team.pushed": "Pushed {branch}",
			"team.prOpened": "Opened PR #{number}",
			"team.prUpdated": "Updated PR #{number}",
			"team.stamped": "Reset to unreviewed drafts because they were edited: {pages}",
			"team.rootPlaceholder": "blank = repository root",
			"team.missing": "Registered, but the folder is not in the repository yet",
			"team.owner": "Owner {owner}",
			"team.codeRepos": "Code repositories",
			"team.addRepo": "Add repository",
			"team.editRepos": "Manage repositories",
			"team.editReposHint": "Add or remove this project's code repositories",
			"team.repoNumber": "Code repository {number}",
			"team.removeRepo": "Remove code repository {number}",
			"team.repoPending": "Not merged yet",
			"team.repoPendingHint": "Added in the current maintenance round; it is in the AGENTS.md registry once the pull request merges",
			"team.repoUnread": "Not read yet",
			"team.reposTitle": "Code repositories of {name}",
			"team.reposRead": "Then read the new repositories and update the wiki",
			"team.reposReadHint": "The same as Sync from code: new repositories are read through, the others only for what changed since the last sync.",
			"team.reposWhere": "The change goes into AGENTS.md in the project's current maintenance round and its pull request, which a person merges.",
			"team.reposRemoved": "A removed repository is no longer synced. Pages that cite it stay; tidy them up yourself if needed.",
			"team.reposSave": "Save",
			"team.reposSaving": "Saving…",
			"team.reposSaved": "The code repositories are updated on branch {branch}. Press Open pull request when it is ready.",
			"team.syncFoundMany": "{files} files changed across {repos} repositories; {pages} pages cite them.",
			"team.syncRepoNew": "{name}: read through for the first time, at {to}",
			"team.syncRepoSame": "{name}: no new commits",
			"team.syncRepoChanged": "{name}: {from} to {to}, {files} files",
			"team.notPublished": "Not published yet",
			"team.published": "Published",
			"team.publishedAt": "Published {at}",
			"team.notRegistered": "Not in the AGENTS.md registry",
			"team.pointerTitle": "Snippet for the code repository",
			"team.pointerHint": "Put it in the code repository's AGENTS.md so agents there find this wiki.",
			"team.copy": "Copy",
			"team.copied": "Copied",
			"team.newRepo": "Code repository URL",
			"team.newOwner": "Owner",
			"team.newSummary": "One-line summary",
			"team.emptyTitle": "This repository is empty",
			"team.emptyText": "{name} has no commits yet. Setting it up as the team wiki hub writes the files below and pushes them as the first commit of {branch} (an empty repository has no branch to open a pull request against). Every change after that goes through pull requests.",
			"team.setUp": "Set up the hub",
			"team.settingUp": "Setting up…",
			"team.initNoRepo": "The AGENTS.md registry has no code repository URL for this project",
			"team.initPrefilled": "The code is checked out at {code}/. The read-through task is in the session's message box: check it and press send.",
			"team.initCopied": "The code is checked out at {code}/. This dsh cannot prefill the message box, so the task is on the clipboard; paste it into the session:",
			"team.initFailed": "Could not prepare the code: {reason}",
			"team.sync": "Sync from code",
			"team.syncing": "Comparing…",
			"team.syncHint": "Fetch the code repositories' latest commits and open a session with the task prefilled: a full read-through the first time, then only the pages the changes since the last sync affect",
			"team.syncUpToDate": "The code has no new commits; the wiki reflects {commit}.",
			"team.syncFound": "{files} files changed in the code from {from} to {to}; {pages} pages cite them.",
			"team.syncFallback": "The wiki has not been synced with the code yet, so this round reads the code through.",
			"team.codeUpdated": "New commits",
			"team.codeRecorded": "The wiki reflects code commit {commit}",
			"team.codeNotRecorded": "The wiki records no code commit yet",
			"team.codeHead": "The code repository is at {commit} (checked {at})",
			"team.codeCheckFailed": "Could not check the code repository: {reason}",
			"team.newInitialize": "Read the code repository and draft the first pages",
			"team.newInitializeHint": "Clones the code read-only into .code/ (never part of a pull request) and prefills the read-through task in the session. Needs at least one code repository URL.",
			"team.publish": "Publish",
			"team.reset": "Delete local team wiki",
			"team.resetHint": "For testing: delete all of this computer's Team Wiki state (team.json, the main/ checkout and every maintenance folder), so the page is back to Connect. The hub repository is not touched.",
			"team.resetExplain": "Deletes this computer's Team Wiki state: team.json, the main/ checkout, every maintenance folder and their library entries. The hub repository, its branches and pull requests stay as they are.",
			"team.resetRounds": "{count} open maintenance round(s) ({pulls} with a pull request) lose their local folders.",
			"team.resetClosePulls": "Also close these {count} pull request(s) and delete their branches on the remote",
			"team.resetConfirm": "Type {name} to delete the local team wiki",
			"team.resetAnyway": "Delete anyway",
			"team.resetting": "Deleting…",
			"team.resetDone": "Deleted the local team wiki.",
			"team.resetPullsClosed": "Closed {count} pull request(s).",
			"team.discard": "Discard changes",
			"team.discardHint": "For testing: close this round's pull request, delete its branch on the remote and its local maintenance folder. The hub's base branch is not touched.",
			"team.discardConfirm": "Type {folder} to discard this round",
			"team.discardAnyway": "Discard anyway",
			"team.discarding": "Discarding…",
			"team.discardDone": "Discarded the local round of {folder}.",
			"team.discardPrClosed": "Closed pull request #{number}.",
			"team.discardBranch": "Deleted its branch on the remote.",
			"team.cancel": "Cancel",
			"team.publishHint": "Render this wiki into published/Projects/ for the Azure DevOps wiki and open a pull request for a person to review",
			"team.publishing": "Publishing…",
			"team.publishDone": "Rendered {pages} pages into {dir}. Pull request #{number} waits for a person's review; once merged they sync to the Azure DevOps wiki.",
			"team.publishPushed": "Rendered {pages} pages into {dir} and pushed them on {branch}.",
			"team.publishUnchanged": "The published pages in {dir} already match the bundle; nothing to propose.",
			"team.publishFailed": "Rendered {pages} pages into {dir}, but the pull request was not opened:",
			"team.publishSkipped": "({count} files not published: source captures, deprecated pages and bookkeeping.)",
			"graph.title": "Wiki graph",
			"graph.guideDescription": "How the pages of this session's wiki link to each other",
			"graph.noBundle": "This session has no knowledge bundle yet. Pick one to see its graph:",
			"graph.noEntries": "The library has no bundles yet. Add one with the OKF button in a session.",
			"graph.offline": "Cannot reach the OKF Host half. Restart dsh web after installing the plugin.",
			"graph.loading": "Reading the graph…",
			"graph.failed": "Could not read the graph: {message}",
			"graph.empty": "This bundle has no pages yet.",
			"graph.bundle": "Bundle",
			"graph.sessionBundle": "{name} (this session)",
			"graph.search": "Search pages",
			"graph.colorStage": "By status",
			"graph.colorType": "By type",
			"graph.sources": "Sources",
			"graph.sourcesHint": "Show the sources pages cite (the sources field)",
			"graph.twoHop": "2 hops",
			"graph.twoHopHint": "Spotlight neighbours' neighbours too",
			"graph.fit": "Fit",
			"graph.refresh": "Refresh",
			"graph.counts": "{pages} pages · {links} links",
			"graph.truncated": "Too many pages: only the first {count} are drawn.",
			"graph.stage.reviewed": "Reviewed",
			"graph.stage.active": "Unreviewed",
			"graph.stage.draft": "Draft",
			"graph.stage.needs_review": "Needs review",
			"graph.stage.deprecated": "Deprecated",
			"graph.missing": "Not written yet",
			"graph.source": "Source",
			"graph.openNow": "Open in the sidebar",
			"graph.untyped": "No type",
			"graph.open": "Open",
			"graph.openLink": "Open link",
			"graph.openFile": "Open file",
			"graph.degree": "{out} out · {in} in",
			"graph.missingHint": "Pages link here, but this page is not written yet.",
			"graph.hint": "Click a node to spotlight its neighbours, double-click to open the page. Drag to pan, scroll to zoom.",
			"graph.clear": "Clear focus"
		};
		//#endregion
		//#region src/client/team-status.ts
		const CODE_TONE = {
			same: "ok",
			changed: "warn",
			unread: "warn",
			unknown: "idle",
			pending: "idle"
		};
		const PULL_TONE = {
			failed: "error",
			person: "warn",
			auto: "ok"
		};
		/**
		* The project's code repositories, as the open round has them when it changed them.
		* @param wiki - the project wiki.
		* @returns the remotes.
		*/
		function reposOf(wiki) {
			return wiki.roundRepos ?? wiki.repos ?? [];
		}
		/**
		* Where one repository stands.
		* @param wiki - the project wiki.
		* @param repo - one of {@link reposOf}.
		* @returns its standing; `unknown` when the host could not check it.
		*/
		function codeStanding(wiki, repo) {
			if (wiki.repos?.includes(repo) !== true) return "pending";
			const code = wiki.code?.find((item) => item.repo === repo);
			if (code === void 0) return "unknown";
			if (code.recorded === void 0) return "unread";
			if (code.behind === true) return "changed";
			return code.head === void 0 ? "unknown" : "same";
		}
		/**
		* The one code state the project table shows: the one that needs work first.
		* @param wiki - the project wiki.
		* @returns the standing, or undefined without code repositories.
		*/
		function worstCode(wiki) {
			const all = reposOf(wiki).map((repo) => codeStanding(wiki, repo));
			return [
				"changed",
				"unread",
				"unknown",
				"pending",
				"same"
			].find((state) => all.includes(state));
		}
		/**
		* What a pull request waits for.
		* @param pull - the pull request.
		* @returns failed checks first, then a person, else it merges by itself.
		*/
		function pullStanding(pull) {
			if (pull.checks === "failure") return "failed";
			return pull.eligible ? "auto" : "person";
		}
		/**
		* The pull request the project table shows.
		* @param pulls - a project's pull requests.
		* @returns the one that needs work first.
		*/
		function worstPull(pulls) {
			return [
				"failed",
				"person",
				"auto"
			].map((state) => pulls.find((pull) => pullStanding(pull) === state)).find((pull) => pull !== void 0);
		}
		/**
		* Whether a page waits for a person's review.
		* @param page - the page.
		* @returns true when unreviewed or past its review date.
		*/
		function needsReview(page) {
			return page.review === "unreviewed" || page.overdue;
		}
		/**
		* Every project, in registry order, then the new ones not on the base branch yet.
		* @param data - the host's status.
		* @param pulls - the open pull requests, when loaded.
		* @returns the rows.
		*/
		function projectRows(data, pulls) {
			const of = (folder) => (pulls ?? []).filter((pull) => pull.wikis.includes(folder));
			return [...data.wikis.map((wiki) => ({
				kind: "wiki",
				folder: wiki.folder,
				name: wiki.name,
				wiki,
				record: data.maintains.find((record) => record.id === wiki.maintainId),
				pulls: of(wiki.folder)
			})), ...data.maintains.filter((record) => record.isNew === true && !data.wikis.some((wiki) => wiki.folder === record.wiki)).map((record) => ({
				kind: "pending",
				folder: record.wiki,
				name: record.wikiName,
				record,
				pulls: of(record.wiki)
			}))];
		}
		/**
		* Whether someone has to do something about a project. Unreviewed pages alone
		* do not count: most wikis have some, and the table shows how many.
		* @param row - the project.
		* @returns true when it belongs under Needs attention.
		*/
		function needsAttention(row) {
			if (row.pulls.some((pull) => pullStanding(pull) !== "auto")) return true;
			if (row.kind === "pending") return row.record.pr === void 0;
			const code = worstCode(row.wiki);
			return row.wiki.missing === true || code === "changed" || code === "unread" || row.wiki.stats.overdue > 0;
		}
		//#endregion
		//#region src/client/team.tsx
		/**
		* The Team Wiki page: a sidebar entry (`sidebar.panellist`) that shows a
		* `main` panel with one table of the team wiki repository's projects (reviewed
		* pages, code, pull request) and, per project, a page with what to do next, its
		* pages, pull requests and settings. New project wiki and Edit wiki each open a
		* session in the project's own maintenance workspace. The Local library tab is
		* the plugin's existing library.
		*
		* Two helpers ride along in a maintenance session: a header button that opens
		* the Open pull request dialog, and that dialog itself (in `shell.overlay`).
		*/
		/** How often an open workspace pull request is checked for a merge. */
		const PR_POLL_MS = 18e4;
		/** How often a finished round's session looks for edits made since its pull request. */
		const LEFTOVER_POLL_MS = 3e4;
		/** While the dialog waits for the agent's summary: how often it looks, and for how long. */
		const DRAFT_POLL_MS = 3e3;
		const DRAFT_WAIT_MS = 6e5;
		/**
		* The sidebar glyph.
		* @param props - the size the sidebar asks for.
		* @returns the icon.
		*/
		function TeamWikiIcon({ size }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M2.5 3.5h4a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3.5h-4A1.5 1.5 0 0 0 8 5v8a1.5 1.5 0 0 1 1.5-1.5h4z",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.3",
					strokeLinejoin: "round"
				})
			});
		}
		/** Which project the page last showed, so coming back from a session lands there again. */
		const lastProject = /* @__PURE__ */ new WeakMap();
		/**
		* The page: the project table, or one project.
		* @param props - store and translate seat.
		* @returns the page.
		*/
		function TeamWikiPage({ store, t }) {
			const state = useOkf(store);
			const team = state.team;
			const [tab, setTab] = (0, react.useState)("wikis");
			const [project, setProject] = (0, react.useState)(() => lastProject.get(store));
			const [creating, setCreating] = (0, react.useState)(false);
			const [changingRepo, setChangingRepo] = (0, react.useState)(false);
			const [resetting, setResetting] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				if (team.status.status === "idle") store.loadTeam();
			}, [store, team.status.status]);
			const data = team.status.data;
			(0, react.useEffect)(() => {
				if (data?.team !== void 0 && team.pulls.status === "idle") store.loadPulls();
			}, [
				store,
				data?.team,
				team.pulls.status
			]);
			const waiting = (data?.maintains.length ?? 0) > 0;
			(0, react.useEffect)(() => {
				if (!waiting) return;
				const check = (force = false) => {
					if (store.getSnapshot().team.pulls.status !== "loading") store.loadPulls(force);
				};
				const onFocus = () => {
					check(true);
				};
				const onTick = () => {
					check(false);
				};
				window.addEventListener("focus", onFocus);
				const timer = window.setInterval(onTick, PR_POLL_MS);
				return () => {
					window.removeEventListener("focus", onFocus);
					window.clearInterval(timer);
				};
			}, [store, waiting]);
			const open = (folder) => {
				if (folder === void 0) lastProject.delete(store);
				else lastProject.set(store, folder);
				setProject(folder);
			};
			if (data === void 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("twPage"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PageHeader, { t }), team.status.status === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: st("twForm"),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: team.status.error
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
						onClick: () => {
							store.loadTeam();
						},
						children: t("action.retry")
					}) })]
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("empty"),
					children: t("team.loading")
				})]
			});
			if (data.team === void 0 || changingRepo) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("twPage"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PageHeader, { t }),
					team.notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, {
						store,
						notice: team.notice,
						t
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ConnectForm, {
						store,
						t,
						current: data.team,
						onDone: () => {
							open(void 0);
							setChangingRepo(false);
						},
						onCancel: data.team === void 0 ? void 0 : () => {
							setChangingRepo(false);
						}
					})
				]
			});
			const rows = projectRows(data, team.pulls.data?.pulls);
			const row = rows.find((candidate) => candidate.folder === project);
			const notices = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				team.notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, {
					store,
					notice: team.notice,
					t
				}),
				team.status.status === "failed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...st("twNotice"),
						...st("error"),
						margin: "12px 32px 0"
					},
					children: team.status.error
				}),
				!data.hasToken && data.team.provider === "github" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("twHint"),
					children: t("team.noToken")
				}),
				!data.hasToken && data.team.provider === "azure-devops" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("twHint"),
					children: t("team.noTokenAzure")
				})
			] });
			if (row !== void 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("twPage"),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProjectPage, {
					store,
					state,
					data,
					row,
					rows,
					notices,
					onOpen: open,
					t
				}, row.folder)
			});
			const busy = team.status.status === "loading" || team.pulls.status === "loading";
			const web = webUrl(data.team.url);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("twPage"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PageHeader, {
						t,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Menu, {
								label: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: st("twEllipsis"),
									children: data.team.name.replace(/^[^/]+\//, "")
								}),
								title: data.team.url,
								children: (close) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: st("twMenuNote"),
										children: data.refreshedAt === void 0 ? data.baseBranch : t("team.repoRead", {
											branch: data.baseBranch ?? "main",
											at: new Date(data.refreshedAt).toLocaleString()
										})
									}),
									/^https?:\/\//.test(web) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
										style: st("twMenuItem"),
										href: web,
										target: "_blank",
										rel: "noreferrer",
										onClick: close,
										children: t("team.openRepo")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MenuItem, {
										onClick: () => {
											close();
											setChangingRepo(true);
										},
										children: t("team.changeRepo")
									}),
									data.allowDiscard === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MenuItem, {
										danger: true,
										title: t("team.resetHint"),
										onClick: () => {
											close();
											setResetting(true);
										},
										children: t("team.reset")
									})
								] })
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Action, {
								quiet: true,
								disabled: busy,
								onClick: () => {
									store.refreshTeam();
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RefreshIcon, {}), busy ? t("team.refreshing") : t("team.refresh")]
							}),
							data.empty !== true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
								variant: "primary",
								onClick: () => {
									setCreating(true);
								},
								children: t("team.new")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Tabs, {
						items: [{
							id: "wikis",
							label: t("team.tabWikis")
						}, {
							id: "bundles",
							label: t("team.tabBundles")
						}],
						current: tab,
						onPick: setTab
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("twScroll"),
						children: [
							notices,
							resetting && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ResetControl, {
								store,
								data,
								t,
								onClose: () => {
									setResetting(false);
								}
							}),
							tab === "wikis" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProjectsTab, {
								store,
								state,
								data,
								rows,
								t,
								onOpen: open,
								onCreate: () => {
									setCreating(true);
								}
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BundlesTab, {
								store,
								entries: state.library.entries,
								t
							})
						]
					}),
					creating && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NewWikiDialog, {
						store,
						data,
						t,
						onClose: () => {
							setCreating(false);
						}
					})
				]
			});
		}
		/**
		* The page header of the project table.
		* @param props - header actions.
		* @returns the header.
		*/
		function PageHeader({ t, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("twHeader"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", {
						style: st("twTitle"),
						children: t("team.title")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: st("twSpacer") }),
					children
				]
			});
		}
		/**
		* A button at the page's size. `quiet` has no border.
		* @param props - as {@link Button}.
		* @returns the button.
		*/
		function Action({ quiet = false, style, ...rest }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
				...rest,
				style: {
					...sx("twAction", quiet && "twActionQuiet"),
					...style
				}
			});
		}
		/**
		* A status dot. The words beside it say the same, so it is hidden from screen readers.
		* @param props - its tone.
		* @returns the dot.
		*/
		function Dot({ tone }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				"aria-hidden": "true",
				style: {
					...st("twDot"),
					background: TONE_COLOR[tone]
				}
			});
		}
		const TONE_COLOR = {
			ok: "var(--dsw-alias-state-success-primary)",
			warn: "var(--dsw-alias-state-warn-primary)",
			error: "var(--dsw-alias-state-error-primary)",
			idle: "var(--dsw-alias-label-tertiary)"
		};
		/**
		* A dot and its words.
		* @param props - tone, text, tooltip.
		* @returns the status.
		*/
		function Status({ tone, title, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				style: st("twStatus"),
				title,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Dot, { tone }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children })]
			});
		}
		/**
		* How many pages are reviewed, as a bar.
		* @param props - the counts.
		* @returns the bar.
		*/
		function ReviewBar({ reviewed, pages, width }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				"aria-hidden": "true",
				style: {
					...st("twBar"),
					width
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
					...st("twBarFill"),
					width: pages === 0 ? 0 : `${String(Math.round(reviewed / pages * 100))}%`
				} })
			});
		}
		/** @returns the refresh glyph. */
		function RefreshIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M13.5 8a5.5 5.5 0 1 1-1.7-4M13.5 1.5V4.5H10.5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.5",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
		}
		/** @returns the chevron of a menu button. */
		function Chevron() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "10",
				height: "10",
				viewBox: "0 0 10 10",
				"aria-hidden": "true",
				style: { flex: "none" },
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M2 3.5 5 6.5 8 3.5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.4"
				})
			});
		}
		/**
		* A button that opens a small menu; Escape or a click elsewhere closes it.
		* @param props - the button's label and style, the items.
		* @returns the button and its menu.
		*/
		function Menu({ label, title, buttonStyle, align = "right", children }) {
			const [open, setOpen] = (0, react.useState)(false);
			const box = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				if (!open) return void 0;
				const onPointer = (event) => {
					if (box.current?.contains(event.target) !== true) setOpen(false);
				};
				const onKey = (event) => {
					if (event.key === "Escape") setOpen(false);
				};
				document.addEventListener("pointerdown", onPointer);
				document.addEventListener("keydown", onKey);
				return () => {
					document.removeEventListener("pointerdown", onPointer);
					document.removeEventListener("keydown", onKey);
				};
			}, [open]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: box,
				style: {
					position: "relative",
					minWidth: 0
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					"aria-expanded": open,
					title,
					style: {
						...sx("button", "twAction", "twActionQuiet"),
						maxWidth: "100%",
						...buttonStyle
					},
					onClick: () => {
						setOpen(!open);
					},
					children: [label, /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, {})]
				}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...st("twMenu"),
						[align]: 0
					},
					children: children(() => {
						setOpen(false);
					})
				})]
			});
		}
		/**
		* One choice of a {@link Menu}.
		* @param props - label, click.
		* @returns the item.
		*/
		function MenuItem({ onClick, children, danger = false, title }) {
			const [hover, setHover] = (0, react.useState)(false);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				title,
				style: {
					...st("twMenuItem"),
					...hover ? { background: "var(--dsw-alias-interactive-bg-hover)" } : {},
					...danger ? st("buttonDanger") : {}
				},
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
				},
				onClick,
				children
			});
		}
		/**
		* One row of tabs.
		* @param props - the tabs, the current one.
		* @returns the row.
		*/
		function Tabs({ items, current, onPick }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("twTabs"),
				role: "tablist",
				children: items.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					role: "tab",
					"aria-selected": item.id === current,
					style: sx("twTab", item.id === current && "twTabActive"),
					onClick: () => {
						onPick(item.id);
					},
					children: item.label
				}, item.id))
			});
		}
		/**
		* A pair of filters, one of them on.
		* @param props - the filters, the current one.
		* @returns the buttons.
		*/
		function Filters({ items, current, onPick }) {
			return items.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				"aria-pressed": item.id === current,
				style: {
					...sx("button", "twAction"),
					...item.id === current ? { background: "var(--dsw-alias-interactive-bg-active)" } : {}
				},
				onClick: () => {
					onPick(item.id);
				},
				children: item.label
			}, item.id));
		}
		/**
		* A name that opens something.
		* @param props - the name, click.
		* @returns the button.
		*/
		function NameButton({ onClick, children, title, style }) {
			const [hover, setHover] = (0, react.useState)(false);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				title,
				style: {
					...st("twName"),
					...style,
					...hover ? { textDecoration: "underline" } : {}
				},
				onPointerEnter: () => {
					setHover(true);
				},
				onPointerLeave: () => {
					setHover(false);
				},
				onClick,
				children
			});
		}
		/**
		* Whether an element is narrower than a width: the page's column shrinks with DSH's sidebars, not with the window.
		* @param limit - the width in px.
		* @returns a ref for the element, and the answer.
		*/
		function useNarrow(limit) {
			const box = (0, react.useRef)(null);
			const [narrow, setNarrow] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				if (box.current === null || typeof ResizeObserver === "undefined") return void 0;
				const observer = new ResizeObserver((entries) => {
					setNarrow((entries[0]?.contentRect.width ?? limit) < limit);
				});
				observer.observe(box.current);
				return () => {
					observer.disconnect();
				};
			}, [limit]);
			return [box, narrow];
		}
		/**
		* Connect (or change) the team wiki repository.
		* @param props - store, the current repository, callbacks.
		* @returns the form.
		*/
		function ConnectForm({ store, t, current, onDone, onCancel }) {
			const [url, setUrl] = (0, react.useState)(current?.url ?? "");
			const [ref, setRef] = (0, react.useState)(current?.ref ?? "");
			const [root, setRoot] = (0, react.useState)(current?.root ?? "");
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const submit = () => {
				setBusy(true);
				setError(void 0);
				store.connectTeam({
					url: url.trim(),
					...ref.trim() === "" ? {} : { ref: ref.trim() },
					root: root.trim()
				}).then(() => {
					setBusy(false);
					onDone();
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
				style: st("twForm"),
				onSubmit: (event) => {
					event.preventDefault();
					submit();
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						style: {
							...st("twDetailName"),
							fontSize: 16
						},
						children: t("team.connectTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: st("note"),
						children: t("team.connectHint")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						style: st("label"),
						htmlFor: "okf-team-url",
						children: t("add.url")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: "okf-team-url",
						style: st("input"),
						value: url,
						placeholder: "https://github.com/acme/team-wiki",
						onChange: (event) => {
							setUrl(event.target.value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						style: st("label"),
						htmlFor: "okf-team-ref",
						children: t("team.branch")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: "okf-team-ref",
						style: st("input"),
						value: ref,
						placeholder: "main",
						onChange: (event) => {
							setRef(event.target.value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						style: st("label"),
						htmlFor: "okf-team-root",
						children: t("team.root")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: "okf-team-root",
						style: st("input"),
						value: root,
						placeholder: t("team.rootPlaceholder"),
						onChange: (event) => {
							setRoot(event.target.value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: st("note"),
						children: t("add.auth")
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: error
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("row"),
							marginTop: 10
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							type: "submit",
							variant: "primary",
							disabled: busy || url.trim() === "",
							children: busy ? t("team.connecting") : t("team.connect")
						}), onCancel !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							onClick: onCancel,
							children: t("add.cancel")
						})]
					})
				]
			});
		}
		/**
		* The Project wikis tab: every project in one table.
		* @param props - store, state, status, the rows, callbacks.
		* @returns the tab.
		*/
		function ProjectsTab({ store, state, data, rows, t, onOpen, onCreate }) {
			const [filter, setFilter] = (0, react.useState)("all");
			const [query, setQuery] = (0, react.useState)("");
			const [box, narrow] = useNarrow(700);
			if (data.empty === true) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EmptyHub, {
				store,
				data,
				t
			});
			if (rows.length === 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("empty"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("team.noWikis", { root: data.team?.root || "/" }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
					variant: "primary",
					onClick: onCreate,
					children: t("team.new")
				})]
			});
			const attention = rows.filter(needsAttention);
			const needle = query.trim().toLowerCase();
			const shown = (filter === "all" ? rows : attention).filter((row) => `${row.name} ${row.folder} ${row.kind === "wiki" ? `${row.wiki.owner ?? ""} ${row.wiki.summary ?? ""}` : ""}`.toLowerCase().includes(needle));
			const pulls = state.team.pulls;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: box,
				style: st("twContent"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("twToolbar"),
							marginBottom: 20
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Filters, {
							items: [{
								id: "all",
								label: t("team.filterAll", { count: rows.length })
							}, {
								id: "attention",
								label: t("team.filterAttention", { count: attention.length })
							}],
							current: filter,
							onPick: setFilter
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "search",
							style: st("twSearch"),
							value: query,
							placeholder: t("team.findProject"),
							"aria-label": t("team.findProject"),
							onChange: (event) => {
								setQuery(event.target.value);
							}
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PullsProblem, {
						pulls,
						t
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
						style: st("twTable"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
								scope: "col",
								style: {
									...st("twHeadCell"),
									width: narrow ? "31%" : "42%"
								},
								children: t("team.colProject")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
								scope: "col",
								style: {
									...st("twHeadCell"),
									width: narrow ? "20%" : "19%"
								},
								children: t("team.statReviewed")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
								scope: "col",
								style: {
									...st("twHeadCell"),
									width: narrow ? "22%" : "17%"
								},
								children: t("team.colCode")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
								scope: "col",
								style: {
									...st("twHeadCell"),
									width: narrow ? "27%" : "22%"
								},
								children: t("team.colPull")
							})
						] }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: shown.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProjectTableRow, {
							row,
							narrow,
							known: pulls.data !== void 0 && pulls.data.note === void 0,
							t,
							onOpen: () => {
								onOpen(row.folder);
							}
						}, row.folder)) })]
					}),
					shown.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("empty"),
						children: needle === "" ? t("team.noAttention") : t("team.noMatch")
					})
				]
			});
		}
		/**
		* One project in the table.
		* @param props - the project, whether the pull requests could be read.
		* @returns the row.
		*/
		function ProjectTableRow({ row, narrow, known, t, onOpen }) {
			const wiki = row.kind === "wiki" ? row.wiki : void 0;
			const about = wiki === void 0 ? row.folder : [wiki.summary, wiki.owner].filter(Boolean).join(" · ") || `${wiki.folder}/`;
			const code = wiki === void 0 ? void 0 : worstCode(wiki);
			const pull = worstPull(row.pulls);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("th", {
					scope: "row",
					style: st("twCell"),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NameButton, {
						onClick: onOpen,
						children: row.name
					}), !narrow && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							...st("secondary"),
							...st("twEllipsis")
						},
						title: about,
						children: about
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
					style: st("twCell"),
					children: wiki === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("secondary"),
						children: t("team.pendingWiki")
					}) : wiki.missing === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
						tone: "warn",
						title: t("team.missing"),
						children: t("team.missingShort")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						style: {
							display: "flex",
							flexWrap: "wrap",
							alignItems: "center",
							gap: "4px 10px"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("team.reviewedOf", {
							reviewed: wiki.stats.reviewed,
							pages: wiki.stats.pages
						}) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReviewBar, {
							reviewed: wiki.stats.reviewed,
							pages: wiki.stats.pages,
							width: 72
						})]
					})
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
					style: st("twCell"),
					children: wiki === void 0 || code === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						style: st("secondary"),
						children: wiki === void 0 ? "–" : t("team.codeNone")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
						tone: CODE_TONE[code],
						title: codeTitle(wiki, t),
						children: t(CODE_TEXT[code])
					})
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
					style: st("twCell"),
					children: pull !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Status, {
						tone: PULL_TONE[pullStanding(pull)],
						title: pull.title,
						children: [t(PULL_SHORT[pullStanding(pull)], { number: pull.number }), row.pulls.length > 1 ? ` +${String(row.pulls.length - 1)}` : ""]
					}) : row.record?.pr !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
						tone: "idle",
						children: t("team.prNumber", { number: row.record.pr.number })
					}) : row.kind === "pending" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
						tone: "warn",
						children: t("team.pendingNoPr")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
						tone: "idle",
						children: known ? t("team.pullNone") : t("team.pullUnknown")
					})
				})
			] });
		}
		const CODE_TEXT = {
			same: "team.codeSame",
			changed: "team.codeUpdated",
			unread: "team.repoUnread",
			unknown: "team.codeUnknown",
			pending: "team.repoPending"
		};
		const PULL_SHORT = {
			failed: "team.pullFailedShort",
			person: "team.pullPersonShort",
			auto: "team.pullAutoShort"
		};
		/**
		* Why the pull requests are missing or incomplete, if they are.
		* @param props - the host's answer.
		* @returns the line, or nothing.
		*/
		function PullsProblem({ pulls, t }) {
			const note = pulls.data?.note;
			if (pulls.status === "failed") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					...st("error"),
					margin: "0 0 16px"
				},
				children: pulls.error
			});
			if (note === "not-github") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					...st("secondary"),
					marginBottom: 16
				},
				children: t("team.pullsNotGithub")
			});
			if (note?.startsWith("fetch-failed") === true) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					...st("secondary"),
					marginBottom: 16
				},
				children: t("team.pullsFetchFailed")
			});
			return null;
		}
		/**
		* The page's notice line.
		* @param props - store, the notice.
		* @returns the line.
		*/
		function Notice({ store, notice, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					...st("twNotice"),
					...notice.kind === "error" ? st("error") : { border: "0.5px solid var(--dsw-alias-state-success-primary)" }
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: {
						flex: 1,
						whiteSpace: "pre-wrap"
					},
					children: notice.text
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					onClick: () => {
						store.setNotice(void 0);
					},
					ariaLabel: t("dialog.close"),
					children: "×"
				})]
			});
		}
		/**
		* Delete local team wiki (testing, `team.allowDelete`): says what goes and
		* what stays, offers to close the open rounds' pull requests (off by
		* default: the hub is not touched), asks to type the repository's name, and
		* asks once more when a round holds unsaved work.
		* @param props - store, the status, close.
		* @returns the panel.
		*/
		function ResetControl({ store, data, t, onClose }) {
			const [typed, setTyped] = (0, react.useState)("");
			const [closePulls, setClosePulls] = (0, react.useState)(false);
			const [busy, setBusy] = (0, react.useState)(false);
			const [unsaved, setUnsaved] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			const name = data.team?.name ?? "";
			const rounds = data.maintains.length;
			const pulls = data.maintains.filter((record) => record.pr !== void 0).length;
			const run = (force) => {
				setBusy(true);
				setError(void 0);
				store.resetTeam(force, closePulls).then((answer) => {
					setBusy(false);
					onClose();
					const done = [
						t("team.resetDone"),
						closePulls && answer.pullsClosed > 0 ? t("team.resetPullsClosed", { count: answer.pullsClosed }) : "",
						...answer.notes
					].filter(Boolean).join("\n");
					store.setNotice({
						kind: answer.notes.length > 0 ? "error" : "ok",
						text: done
					});
				}, (failure) => {
					setBusy(false);
					if (failure.code === "unsaved") setUnsaved(failure.message);
					else setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					...st("note"),
					display: "flex",
					flexDirection: "column",
					gap: 6,
					margin: "12px 32px 0"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("team.resetExplain") }),
					rounds > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("team.resetRounds", {
						count: rounds,
						pulls
					}) }),
					pulls > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						style: {
							display: "flex",
							gap: 6,
							alignItems: "center"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							checked: closePulls,
							disabled: busy,
							onChange: (event) => {
								setClosePulls(event.target.checked);
							}
						}), t("team.resetClosePulls", { count: pulls })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("team.resetConfirm", { name }) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						style: st("input"),
						value: typed,
						placeholder: name,
						"aria-label": t("team.resetConfirm", { name }),
						onChange: (event) => {
							setTyped(event.target.value);
						}
					}),
					unsaved !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: unsaved
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: error
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("row"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							variant: "primary",
							disabled: busy || typed.trim() !== name,
							onClick: () => {
								run(unsaved !== void 0);
							},
							children: busy ? t("team.resetting") : unsaved === void 0 ? t("team.reset") : t("team.resetAnyway")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							disabled: busy,
							onClick: onClose,
							children: t("team.cancel")
						})]
					})
				]
			});
		}
		/**
		* Discard local round (testing, `team.allowDelete`): type the folder to
		* confirm; uncommitted or unpushed work asks once more.
		* @param props - store, the wiki folder.
		* @returns the control.
		*/
		function DiscardControl({ store, folder, t }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [typed, setTyped] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [unsaved, setUnsaved] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			const run = (force) => {
				setBusy(true);
				setError(void 0);
				store.discardWiki(folder, force).then((answer) => {
					setBusy(false);
					setOpen(false);
					const done = [
						t("team.discardDone", { folder }),
						answer.pr === void 0 ? "" : answer.prClosed ? t("team.discardPrClosed", { number: answer.pr }) : "",
						answer.branchDeleted ? t("team.discardBranch") : "",
						...answer.notes
					].filter(Boolean).join("\n");
					store.setNotice({
						kind: answer.notes.length > 0 ? "error" : "ok",
						text: done
					});
				}, (failure) => {
					setBusy(false);
					if (failure.code === "unsaved") setUnsaved(failure.message);
					else setError(failure.message);
				});
			};
			if (!open) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
				variant: "danger",
				title: t("team.discardHint"),
				onClick: () => {
					setOpen(true);
					setTyped("");
					setUnsaved(void 0);
					setError(void 0);
				},
				children: t("team.discard")
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					...st("note"),
					display: "flex",
					flexDirection: "column",
					gap: 6,
					flexBasis: "100%"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("team.discardConfirm", { folder }) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						style: st("input"),
						value: typed,
						placeholder: folder,
						"aria-label": t("team.discardConfirm", { folder }),
						onChange: (event) => {
							setTyped(event.target.value);
						}
					}),
					unsaved !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: unsaved
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("error"),
						children: error
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("row"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							variant: "primary",
							disabled: busy || typed.trim() !== folder,
							onClick: () => {
								run(unsaved !== void 0);
							},
							children: busy ? t("team.discarding") : unsaved === void 0 ? t("team.discard") : t("team.discardAnyway")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
							disabled: busy,
							onClick: () => {
								setOpen(false);
							},
							children: t("team.cancel")
						})]
					})
				]
			});
		}
		/**
		* One project: what to do next, its pages, pull requests and settings.
		* @param props - store, state, the project, all projects (to switch), the page's notices.
		* @returns the page.
		*/
		function ProjectPage({ store, state, data, row, rows, notices, onOpen, t }) {
			const wiki = row.kind === "wiki" ? row.wiki : void 0;
			const record = row.record;
			const [tab, setTab] = (0, react.useState)("overview");
			const [busy, setBusy] = (0, react.useState)(void 0);
			const [error, setError] = (0, react.useState)(void 0);
			const [editingRepos, setEditingRepos] = (0, react.useState)(false);
			const detail = state.team.wikis[row.folder];
			const readable = wiki !== void 0 && wiki.missing !== true;
			(0, react.useEffect)(() => {
				if (readable && (detail === void 0 || detail.status === "idle")) store.loadWiki(row.folder);
			}, [
				store,
				row.folder,
				readable,
				detail
			]);
			const fail = (failure) => {
				setBusy(void 0);
				setError(failure.message);
			};
			const maintain = () => {
				setBusy("maintain");
				setError(void 0);
				store.maintainWiki(row.folder).then((outcome) => {
					setBusy(void 0);
					if (!outcome.opened) setError(manualText(outcome, t));
				}, fail);
			};
			const syncCode = () => {
				setBusy("sync");
				setError(void 0);
				store.syncWiki(row.folder).then((outcome) => {
					setBusy(void 0);
					if ("upToDate" in outcome) {
						store.setNotice({
							kind: "ok",
							text: upToDateText(outcome.repos, t)
						});
						return;
					}
					if (!outcome.opened) setError(manualText(outcome, t));
					const sync = outcome.answer.sync;
					const lead = sync === void 0 ? "" : sync.upToDate === true ? upToDateText(sync.repos, t) : sync.fallback === true ? t("team.syncFallback") : syncedText(sync, t);
					const notice = initText(outcome, t);
					store.setNotice({
						kind: notice?.kind ?? "ok",
						text: [lead, notice?.text].filter((part) => part !== void 0 && part !== "").join("\n")
					});
				}, fail);
			};
			const publish = () => {
				setBusy("publish");
				setError(void 0);
				store.publishWiki(row.folder).then((answer) => {
					setBusy(void 0);
					const skipped = answer.skipped.length === 0 ? "" : ` ${t("team.publishSkipped", { count: answer.skipped.length })}`;
					if (answer.prError !== void 0) store.setNotice({
						kind: "error",
						text: `${t("team.publishFailed", {
							pages: answer.pages,
							dir: answer.dir
						})}\n${answer.prError}`
					});
					else if (answer.unchanged === true) store.setNotice({
						kind: "ok",
						text: t("team.publishUnchanged", { dir: answer.dir })
					});
					else if (answer.pr?.pr !== void 0) store.setNotice({
						kind: "ok",
						text: `${t("team.publishDone", {
							pages: answer.pages,
							dir: answer.dir,
							number: answer.pr.pr.number
						})}${skipped}`
					});
					else store.setNotice({
						kind: "ok",
						text: `${t("team.publishPushed", {
							pages: answer.pages,
							dir: answer.dir,
							branch: answer.record.branch
						})}${skipped}${answer.pr?.notes.length ? `\n${answer.pr.notes.join("\n")}` : ""}`
					});
				}, fail);
			};
			const preview = (page) => {
				setBusy("preview");
				setError(void 0);
				store.previewWiki(row.folder).then(() => {
					setBusy(void 0);
					if (page !== void 0) store.openPage(page);
				}, fail);
			};
			const repos = wiki === void 0 ? [] : reposOf(wiki);
			const reposSaved = (answer, read) => {
				setEditingRepos(false);
				store.setNotice({
					kind: "ok",
					text: t("team.reposSaved", { branch: answer.record.branch })
				});
				if (read) syncCode();
			};
			const pages = detail?.data?.pages;
			const review = pages === void 0 ? Math.max(wiki?.stats.unreviewed ?? 0, wiki?.stats.overdue ?? 0) : pages.filter(needsReview).length;
			const syncButton = /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
				disabled: busy !== void 0 || !readable || repos.length === 0,
				title: wiki === void 0 ? void 0 : repos.length === 0 ? t("team.initNoRepo") : codeTitle(wiki, t),
				onClick: syncCode,
				children: busy === "sync" ? t("team.syncing") : t("team.sync")
			});
			const editLabel = busy === "maintain" ? t("team.opening") : record === void 0 ? t("team.maintain") : t("team.maintainOpen");
			const host = data.team?.provider === "azure-devops" ? "Azure DevOps" : "GitHub";
			const behind = wiki === void 0 ? [] : repos.filter((repo) => ["changed", "unread"].includes(codeStanding(wiki, repo)));
			const todos = [
				...row.kind === "pending" && row.record.pr === void 0 ? [{
					id: "first-pr",
					tone: "warn",
					title: t("team.todoFirstPr"),
					detail: t("team.todoFirstPrDetail"),
					action: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
						title: t("team.pendingOpenPrHint"),
						onClick: () => {
							store.openPrDialog(row.record.id);
						},
						children: t("team.openPr")
					})
				}] : [],
				...wiki?.missing === true ? [{
					id: "missing",
					tone: "warn",
					title: t("team.missingShort"),
					detail: t("team.missing"),
					action: null
				}] : [],
				...row.pulls.filter((pull) => pullStanding(pull) !== "auto").map((pull) => {
					const failed = pullStanding(pull) === "failed";
					return {
						id: `pr-${String(pull.number)}`,
						tone: PULL_TONE[pullStanding(pull)],
						title: `#${String(pull.number)} ${pull.title}`,
						detail: [pullText(pull, t), ...pull.eligible ? [] : pull.reasons.slice(0, 2)].join(" · "),
						action: failed && pull.maintainId !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
							disabled: busy !== void 0,
							onClick: maintain,
							children: t("team.fixInSession")
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LinkAction, {
							href: pull.url,
							children: t("team.reviewOn", { host })
						})
					};
				}),
				...behind.length > 0 && wiki !== void 0 ? [{
					id: "code",
					tone: "warn",
					title: behind.every((repo) => codeStanding(wiki, repo) === "unread") ? t("team.todoUnread", { repos: behind.map(repoLabel).join(", ") }) : t("team.todoCode", { repos: behind.map(repoLabel).join(", ") }),
					detail: behind.length === 1 ? commitText(wiki, behind[0] ?? "", t) : t("team.todoCodeMany"),
					action: syncButton
				}] : [],
				...readable && review > 0 ? [{
					id: "review",
					tone: "idle",
					title: t("team.todoReview", { count: review }),
					detail: reviewText(wiki.stats, t),
					action: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
						onClick: () => {
							setTab("pages");
						},
						children: t("team.reviewPages")
					})
				}] : []
			];
			const tabs = [
				{
					id: "overview",
					label: t("team.tabOverview")
				},
				...readable ? [{
					id: "pages",
					label: t("team.tabPages", { count: wiki.stats.pages })
				}] : [],
				{
					id: "pulls",
					label: t("team.tabPulls", { count: row.pulls.length })
				},
				...wiki !== void 0 || data.allowDiscard === true ? [{
					id: "settings",
					label: t("team.tabSettings")
				}] : []
			];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: { padding: "14px 32px 0" },
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Action, {
						quiet: true,
						style: {
							marginLeft: -12,
							color: "var(--dsw-alias-label-secondary)"
						},
						onClick: () => {
							onOpen(void 0);
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
							width: "10",
							height: "10",
							viewBox: "0 0 10 10",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
								d: "M6.5 1.5 3 5l3.5 3.5",
								fill: "none",
								stroke: "currentColor",
								strokeWidth: "1.4"
							})
						}), t("team.allProjects")]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("twDetailHead"),
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									flex: "1 1 260px",
									minWidth: 0
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", {
									style: st("twDetailName"),
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Menu, {
										align: "left",
										title: t("team.switchProject"),
										buttonStyle: st("twProjectMenu"),
										label: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("twEllipsis"),
											children: row.name
										}),
										children: (close) => rows.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(MenuItem, {
											onClick: () => {
												close();
												onOpen(item.folder);
											},
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												style: st("twEllipsis"),
												children: item.name
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Dot, { tone: needsAttention(item) ? "warn" : "ok" })]
										}, item.folder))
									})
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: {
										...st("secondary"),
										marginTop: 3,
										overflowWrap: "anywhere"
									},
									children: [
										wiki?.summary,
										wiki?.owner === void 0 ? void 0 : t("team.owner", { owner: wiki.owner }),
										wiki === void 0 ? t("team.pendingWiki") : void 0,
										wiki?.registered === false ? t("team.notRegistered") : void 0
									].filter(Boolean).join(" · ") || `${row.folder}/`
								})]
							}),
							wiki !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
								disabled: busy !== void 0 || !readable,
								title: t("team.previewHint"),
								onClick: () => {
									preview();
								},
								children: busy === "preview" ? t("preview.loading") : t("team.preview")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
								variant: "primary",
								disabled: busy !== void 0 || wiki?.missing === true,
								title: t("team.maintainHint"),
								onClick: maintain,
								children: editLabel
							})
						]
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Tabs, {
					items: tabs,
					current: tab,
					onPick: setTab
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: st("twScroll"),
					children: [
						notices,
						error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: {
								...st("error"),
								margin: "12px 32px 0"
							},
							children: error
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twContent"),
							children: [
								tab === "overview" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Overview, {
									wiki,
									record,
									repos,
									todos,
									ready: state.team.pulls.data !== void 0 && state.team.pulls.data.note === void 0,
									t
								}),
								tab === "pages" && wiki !== void 0 && (detail?.status === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("error"),
									children: detail.error
								}) : pages === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("empty"),
									children: t("preview.loading")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PageList, {
									pages,
									t,
									onRead: preview,
									onMark: (paths) => store.reviewPages(row.folder, paths).then((answer) => {
										store.setNotice(reviewNotice(answer, t));
									})
								})),
								tab === "pulls" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PullList, {
									state,
									pulls: row.pulls,
									host,
									busy: busy !== void 0,
									onSession: maintain,
									t
								}),
								tab === "settings" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 28,
										maxWidth: 760
									},
									children: [
										wiki !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", { children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
												style: st("twSection"),
												children: t("team.codeRepos")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												style: {
													...st("secondary"),
													margin: "2px 0 6px"
												},
												children: t("team.codeReposHint")
											}),
											repos.map((repo) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												style: st("twRow"),
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													style: st("twRowMain"),
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RepoLink, { repo }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														style: st("secondary"),
														children: commitText(wiki, repo, t)
													})]
												})
											}, repo)),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												style: {
													...st("twToolbar"),
													marginTop: 12
												},
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
													disabled: busy !== void 0 || !readable,
													title: t("team.editReposHint"),
													onClick: () => {
														setEditingRepos(true);
													},
													children: repos.length === 0 ? t("team.addRepo") : t("team.editRepos")
												}), repos.length > 0 && syncButton]
											})
										] }),
										wiki !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Setting, {
											title: t("team.publishedCopy"),
											text: `${publishedText(wiki, t)} · ${t("team.publishNote")}`,
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
												disabled: busy !== void 0 || !readable,
												title: t("team.publishHint"),
												onClick: publish,
												children: busy === "publish" ? t("team.publishing") : t("team.publish")
											})
										}),
										wiki !== void 0 && data.team !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Pointer, {
											hub: data.team.url,
											wiki,
											t
										}),
										data.allowDiscard === true && record !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Setting, {
											title: t("team.localWorkspace"),
											text: t("team.maintaining", { branch: record.branch }),
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DiscardControl, {
												store,
												folder: row.folder,
												t
											})
										})
									]
								})
							]
						})
					]
				}),
				editingRepos && wiki !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReposDialog, {
					store,
					wiki,
					repos,
					t,
					onClose: () => {
						setEditingRepos(false);
					},
					onSaved: reposSaved
				})
			] });
		}
		/**
		* A project's first tab: what to do next, how far the open round is, and where the wiki stands.
		* @param props - the project, its to-do list, whether the pull requests are in.
		* @returns the tab.
		*/
		function Overview({ wiki, record, repos, todos, ready, t }) {
			const at = record?.pr === void 0 ? 0 : 2;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					flexWrap: "wrap",
					gap: "32px 44px"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						flex: "999 1 420px",
						minWidth: 0
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							style: st("twSection"),
							children: todos.length > 0 ? t("team.todo") : t("team.todoNone")
						}),
						todos.length === 0 && wiki !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: {
								...st("secondary"),
								marginTop: 6
							},
							children: ready ? t("team.todoNoneDetail") : t("team.todoNoPulls")
						}),
						todos.map((todo) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								...st("twRow"),
								alignItems: "center",
								padding: "14px 0"
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: {
										alignSelf: "flex-start",
										marginTop: 1
									},
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Dot, { tone: todo.tone })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: st("twRowMain"),
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: todo.title }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: st("secondary"),
										children: todo.detail
									})]
								}),
								todo.action
							]
						}, todo.id)),
						record !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									...st("twSection"),
									margin: "30px 0 12px"
								},
								children: t("team.round")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ol", {
								style: st("twStepRow"),
								children: [
									"team.stepEdit",
									"team.openPr",
									"team.stepReview",
									"team.stepMerged"
								].map((key, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
									"aria-current": index === at ? "step" : void 0,
									style: {
										...st("twStep"),
										...index <= at ? { borderTopColor: "var(--dsw-alias-brand-primary)" } : {},
										...index === at ? {
											color: "var(--dsw-alias-label-primary)",
											fontWeight: 600
										} : {}
									},
									children: t(key)
								}, key))
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: {
									...st("secondary"),
									marginTop: 10,
									overflowWrap: "anywhere"
								},
								children: record.pr === void 0 ? t("team.roundNoPr", { branch: record.branch }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
										style: st("twLink"),
										href: record.pr.url,
										target: "_blank",
										rel: "noreferrer",
										children: t("team.prNumber", { number: record.pr.number })
									}),
									" ",
									t("team.roundPr", { branch: record.branch })
								] })
							})
						] })
					]
				}), wiki !== void 0 && wiki.missing !== true && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						flex: "1 1 250px",
						minWidth: 0,
						display: "flex",
						flexDirection: "column",
						gap: 24
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									...st("twSection"),
									marginBottom: 8
								},
								children: t("team.statReviewed")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReviewBar, {
								reviewed: wiki.stats.reviewed,
								pages: wiki.stats.pages,
								width: "100%"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: {
									...st("secondary"),
									marginTop: 8
								},
								children: t("team.reviewedPages", {
									reviewed: wiki.stats.reviewed,
									pages: wiki.stats.pages
								})
							})
						] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									...st("twSection"),
									marginBottom: 4
								},
								children: t("team.colCode")
							}),
							repos.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: st("secondary"),
								children: t("team.codeNone")
							}),
							repos.map((repo) => {
								const standing = codeStanding(wiki, repo);
								return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "baseline",
										gap: 8,
										padding: "4px 0"
									},
									title: commitText(wiki, repo, t),
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Dot, { tone: CODE_TONE[standing] }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: {
												...st("twEllipsis"),
												flex: 1
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RepoLink, { repo })
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("secondary"),
											children: t(CODE_TEXT[standing])
										})
									]
								}, repo);
							})
						] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							style: {
								...st("twSection"),
								marginBottom: 4
							},
							children: t("team.publishedCopy")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: st("secondary"),
							title: wiki.published?.path,
							children: publishedText(wiki, t)
						})] })
					]
				})]
			});
		}
		/**
		* One setting: what it is, and its button.
		* @param props - title, text, the button.
		* @returns the section.
		*/
		function Setting({ title, text, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: {
					display: "flex",
					flexWrap: "wrap",
					alignItems: "center",
					gap: "10px 16px"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						flex: "1 1 320px",
						minWidth: 0
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						style: st("twSection"),
						children: title
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							...st("secondary"),
							marginTop: 2,
							overflowWrap: "anywhere"
						},
						children: text
					})]
				}), children]
			});
		}
		/**
		* A link that looks like the page's buttons.
		* @param props - address, label.
		* @returns the link.
		*/
		function LinkAction({ href, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
				style: {
					...sx("button", "twAction"),
					textDecoration: "none"
				},
				href,
				target: "_blank",
				rel: "noreferrer",
				children
			});
		}
		/**
		* Whether and when the wiki was published.
		* @param wiki - the project wiki.
		* @param t - translate.
		* @returns the text.
		*/
		function publishedText(wiki, t) {
			if (wiki.published === void 0) return t("team.notPublished");
			return wiki.published.updated === void 0 ? t("team.published") : t("team.publishedAt", { at: wiki.published.updated });
		}
		/**
		* The commit the wiki reflects and the one the code is at.
		* @param wiki - the project wiki.
		* @param repo - one of its repositories.
		* @param t - translate.
		* @returns the text.
		*/
		function commitText(wiki, repo, t) {
			const standing = codeStanding(wiki, repo);
			if (standing === "pending") return t("team.repoPendingHint");
			const code = wiki.code?.find((item) => item.repo === repo);
			const recorded = code?.recorded === void 0 ? t("team.codeNotRecorded") : t("team.codeRecorded", { commit: code.recorded.slice(0, 10) });
			if (code?.error !== void 0) return `${recorded} · ${t("team.codeCheckFailed", { reason: code.error })}`;
			return standing === "changed" && code?.head !== void 0 ? `${recorded} · ${t("team.codeAt", { commit: code.head.slice(0, 10) })}` : recorded;
		}
		/**
		* How many pages are unreviewed and overdue.
		* @param stats - the counts.
		* @param t - translate.
		* @returns the text, without the zeros.
		*/
		function reviewText(stats, t) {
			return [stats.unreviewed > 0 ? t("team.countUnreviewed", { count: stats.unreviewed }) : "", stats.overdue > 0 ? t("team.countOverdue", { count: stats.overdue }) : ""].filter(Boolean).join(" · ");
		}
		/**
		* What a pull request waits for, in words.
		* @param pull - the pull request.
		* @param t - translate.
		* @returns the text.
		*/
		function pullText(pull, t) {
			const standing = pullStanding(pull);
			if (standing === "failed") return t("team.checksFailed");
			if (standing === "person") return t("team.needsHuman");
			return pull.checks === "pending" ? t("team.eligibleRunning") : t("team.eligible");
		}
		/**
		* One of a project's code repositories, by its short name.
		* @param props - the repository.
		* @returns the link (plain text when it is not a web URL).
		*/
		function RepoLink({ repo }) {
			const web = webUrl(repo);
			return /^https?:\/\//.test(web) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
				style: {
					...st("twLink"),
					color: "inherit"
				},
				href: web,
				target: "_blank",
				rel: "noreferrer",
				title: repo,
				children: repoLabel(repo)
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				title: repo,
				children: repo
			});
		}
		/**
		* The inputs for a project's code repositories, one each, with Add and Remove.
		* @param props - the values, and the first input's id (its label names it).
		* @returns the fields.
		*/
		function RepoFields({ id, values, onChange, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 6
				},
				children: [values.map((value, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						gap: 6
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: index === 0 ? id : void 0,
						"aria-label": t("team.repoNumber", { number: index + 1 }),
						style: st("input"),
						value,
						placeholder: "https://github.acme.com/payments/payments-service",
						onChange: (event) => {
							onChange(values.map((item, at) => at === index ? event.target.value : item));
						}
					}), values.length > 1 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
						ariaLabel: t("team.removeRepo", { number: index + 1 }),
						title: t("team.removeRepo", { number: index + 1 }),
						onClick: () => {
							onChange(values.filter((_, at) => at !== index));
						},
						children: "×"
					})]
				}, index)), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					onClick: () => {
						onChange([...values, ""]);
					},
					children: t("team.addRepo")
				}) })]
			});
		}
		/**
		* Change an existing project's code repositories.
		* @param props - the project, its repositories now, what to do once saved.
		* @returns the modal.
		*/
		function ReposDialog({ store, wiki, repos, t, onClose, onSaved }) {
			const [values, setValues] = (0, react.useState)([...repos, ""]);
			const [read, setRead] = (0, react.useState)(true);
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const next = values.map((value) => value.trim()).filter((value) => value !== "");
			const adding = next.some((value) => !repos.includes(value));
			const removing = repos.some((repo) => !next.includes(repo));
			const submit = () => {
				setBusy(true);
				setError(void 0);
				store.setRepos(wiki.folder, next).then((answer) => {
					onSaved(answer, read && answer.added.length > 0);
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("backdrop"),
				role: "presentation",
				onClick: (event) => {
					if (event.target === event.currentTarget && !busy) onClose();
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
					style: st("twModal"),
					role: "dialog",
					"aria-label": t("team.reposTitle", { name: wiki.name }),
					onSubmit: (event) => {
						event.preventDefault();
						submit();
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("header"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									style: st("title"),
									children: t("team.reposTitle", { name: wiki.name })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: st("twSpacer") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									disabled: busy,
									ariaLabel: t("dialog.close"),
									onClick: onClose,
									children: "×"
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalBody"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-edit-repo",
									children: t("team.newRepo")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RepoFields, {
									id: "okf-edit-repo",
									values,
									onChange: setValues,
									t
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									style: {
										display: "flex",
										gap: 8,
										alignItems: "flex-start",
										marginTop: 10,
										fontSize: 13,
										opacity: adding ? 1 : .5
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										checked: read && adding,
										disabled: !adding,
										onChange: (event) => {
											setRead(event.target.checked);
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
										t("team.reposRead"),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("br", {}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("note"),
											children: t("team.reposReadHint")
										})
									] })]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.reposWhere")
								}),
								removing && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.reposRemoved")
								}),
								error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("error"),
									children: error
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalFoot"),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								disabled: busy,
								onClick: onClose,
								children: t("add.cancel")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								type: "submit",
								variant: "primary",
								disabled: busy || !adding && !removing,
								children: busy ? t("team.reposSaving") : t("team.reposSave")
							})]
						})
					]
				})
			});
		}
		/**
		* A connected repository with no commits: offer to lay out the hub.
		* @param props - store, status, translator.
		* @returns the panel.
		*/
		function EmptyHub({ store, data, t }) {
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const setup = () => {
				setBusy(true);
				setError(void 0);
				store.setupHub().then(() => {
					setBusy(false);
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					maxWidth: 640,
					margin: "32px auto",
					padding: "0 24px"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						style: st("twDetailName"),
						children: t("team.emptyTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: st("note"),
						children: t("team.emptyText", {
							name: data.team?.name ?? "",
							branch: data.baseBranch ?? "main"
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
						style: {
							...st("mdPre"),
							whiteSpace: "pre-wrap"
						},
						children: [
							"AGENTS.md                     rules for agents + empty project registry",
							"README.md",
							"scripts/okf.js                shared OKF toolchain (lint, index, links, log, drift, migrate)",
							"skills/                       how agents write, sync and review pages",
							"published/Projects/           pages for the Azure DevOps wiki (generated)",
							".github/wiki/check-pr.js      pull request checker",
							".github/wiki/workflows/*.yml  lint, auto-merge and ADO sync (copy to .github/workflows to enable)"
						].join("\n")
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							...st("error"),
							marginBottom: 10,
							whiteSpace: "pre-wrap"
						},
						children: error
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
						variant: "primary",
						disabled: busy,
						onClick: setup,
						children: busy ? t("team.settingUp") : t("team.setUp")
					})
				]
			});
		}
		/**
		* The lines a project's code repository puts in its own AGENTS.md so agents
		* there find its bundle in the hub.
		* @param hub - the hub's remote.
		* @param wiki - the project.
		* @returns markdown.
		*/
		function pointerText(hub, wiki) {
			return [
				"## Team wiki",
				"",
				`Knowledge about this project lives in the team wiki hub ${webUrl(hub)}, in \`${wiki.folder}/\` ("${wiki.name}" in the hub's registry). Work in a clone of the hub: use one that is already on this machine, brought up to date, or clone it next to this repository.`,
				"",
				`- **Before answering** questions about this project's architecture, access or conventions, read the hub's \`AGENTS.md\` and \`${wiki.folder}/index.md\`, or search: \`node scripts/okf.js search "<words>" --bundle ${wiki.folder}\`.`,
				`- **To add or correct knowledge**, read \`${wiki.folder}/SCHEMA.md\` first, then change the pages in the hub and open a pull request there, as its \`AGENTS.md\` says. After code changes, follow the hub's \`skills/wiki-sync-from-code/SKILL.md\`.`,
				"- Do not copy wiki pages into this repository.",
				""
			].join("\n");
		}
		/**
		* The AGENTS.md pointer for the project's code repository, with Copy.
		* @param props - hub remote and project.
		* @returns the section.
		*/
		function Pointer({ hub, wiki, t }) {
			const [copied, setCopied] = (0, react.useState)(false);
			const text = pointerText(hub, wiki);
			const copy = () => {
				navigator.clipboard?.writeText(text).then(() => {
					setCopied(true);
				}, () => {
					setCopied(false);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Setting, {
				title: t("team.pointerTitle"),
				text: t("team.pointerHint"),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
					onClick: copy,
					children: copied ? t("team.copied") : t("team.copy")
				})
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
				style: { marginTop: 6 },
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", {
					style: {
						...st("secondary"),
						cursor: "pointer"
					},
					children: t("team.pointerShow")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
					style: {
						...st("mdPre"),
						whiteSpace: "pre-wrap",
						marginTop: 6
					},
					children: text
				})]
			})] });
		}
		/**
		* Explain an outcome that did not open a session.
		* @param outcome - what happened.
		* @param t - translate seat.
		* @returns the text.
		*/
		/**
		* What to tell the user after Mark reviewed.
		* @param answer - the host's answer.
		* @param t - translate.
		* @returns the notice.
		*/
		function reviewNotice(answer, t) {
			const count = answer.marked.length;
			const lead = answer.prError !== void 0 ? t("team.reviewFailed", {
				count,
				who: answer.reviewer,
				reason: answer.prError
			}) : answer.pr?.pr !== void 0 ? t("team.reviewDone", {
				count,
				who: answer.reviewer,
				number: answer.pr.pr.number
			}) : t("team.reviewPushed", {
				count,
				who: answer.reviewer,
				branch: answer.record.branch
			});
			const skipped = answer.skipped.length === 0 ? "" : `\n${t("team.reviewSkipped", { list: answer.skipped.join(", ") })}`;
			return {
				kind: answer.prError === void 0 && count > 0 ? "ok" : "error",
				text: `${lead}${skipped}`
			};
		}
		/**
		* The notice when no code repository has moved.
		* @param repos - the project's repositories.
		* @param t - translate.
		* @returns the text.
		*/
		function upToDateText(repos, t) {
			return t("team.syncUpToDate", { commit: repos.length === 1 ? (repos[0]?.to ?? "").slice(0, 10) : repos.map((repo) => `${repoLabel(repo.repo)} ${repo.to.slice(0, 10)}`).join(", ") });
		}
		/**
		* The notice for what Sync from code found: one line, or a total and a line per repository.
		* @param sync - what it found.
		* @param t - translate.
		* @returns the text.
		*/
		function syncedText(sync, t) {
			const [only] = sync.repos;
			if (sync.repos.length === 1) return t("team.syncFound", {
				files: sync.files,
				pages: sync.pages,
				from: (only?.from ?? "").slice(0, 10),
				to: (only?.to ?? "").slice(0, 10)
			});
			return [t("team.syncFoundMany", {
				files: sync.files,
				pages: sync.pages,
				repos: sync.repos.length
			}), ...sync.repos.map((repo) => {
				const names = {
					name: repoLabel(repo.repo),
					files: repo.files,
					from: (repo.from ?? "").slice(0, 10),
					to: repo.to.slice(0, 10)
				};
				return `- ${repo.state === "new" ? t("team.syncRepoNew", names) : repo.state === "same" ? t("team.syncRepoSame", names) : t("team.syncRepoChanged", names)}`;
			})].join("\n");
		}
		/**
		* Where a project's code stands against its wiki, for a tooltip.
		* @param wiki - the project wiki.
		* @param t - translate.
		* @returns the text.
		*/
		function codeTitle(wiki, t) {
			const parts = [t("team.syncHint")];
			const codes = wiki.code ?? [];
			if (codes.length === 0) parts.push(t("team.codeNotRecorded"));
			for (const code of codes) {
				if (codes.length > 1) parts.push("", repoLabel(code.repo));
				parts.push(code.recorded === void 0 ? t("team.codeNotRecorded") : t("team.codeRecorded", { commit: code.recorded.slice(0, 10) }));
				if (code.head !== void 0) parts.push(t("team.codeHead", {
					commit: code.head.slice(0, 10),
					at: new Date(code.checkedAt ?? "").toLocaleString()
				}));
				if (code.error !== void 0) parts.push(t("team.codeCheckFailed", { reason: code.error }));
			}
			return parts.join("\n");
		}
		/** The folders the code is checked out in, e.g. `.code/payments, .code/ledger`. */
		function checkoutText(answer) {
			return answer.initialize?.checkouts.map((item) => item.code).join(", ") ?? ".code";
		}
		/**
		* What to tell the user after Initialize from code.
		* @param outcome - the open outcome.
		* @param t - translator.
		* @returns the notice, or undefined when nothing was initialized.
		*/
		function initText(outcome, t) {
			const answer = outcome.answer;
			if (answer.initializeError !== void 0) return {
				kind: "error",
				text: t("team.initFailed", { reason: answer.initializeError })
			};
			if (answer.setup !== void 0) {
				if (outcome.prefilled === true) return {
					kind: "ok",
					text: t("team.setupPrefilled", { skill: answer.setup.skill })
				};
				navigator.clipboard?.writeText(answer.setup.prompt).catch(() => void 0);
				return {
					kind: "ok",
					text: `${t("team.initCopied", { code: checkoutText(answer) })}\n\n${answer.setup.prompt}`
				};
			}
			if (answer.initialize === void 0) return void 0;
			if (outcome.prefilled === true) return {
				kind: "ok",
				text: t("team.initPrefilled", { code: checkoutText(answer) })
			};
			navigator.clipboard?.writeText(answer.initialize.prompt).catch(() => void 0);
			return {
				kind: "ok",
				text: `${t("team.initCopied", { code: checkoutText(answer) })}\n\n${answer.initialize.prompt}`
			};
		}
		function manualText(outcome, t) {
			const base = t("edit.manual", {
				path: outcome.answer.workspace,
				name: outcome.answer.entry.name
			});
			return outcome.reason === void 0 || outcome.reason === "unavailable" ? base : `${base}\n${t("edit.manualReason", { reason: outcome.reason })}`;
		}
		/**
		* The pull requests of a wiki.
		* @param props - state, the list, the git host's name, and opening the round's session.
		* @returns the list.
		*/
		function PullList({ state, pulls, host, busy, onSession, t }) {
			const answer = state.team.pulls;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PullsProblem, {
					pulls: answer,
					t
				}),
				answer.data === void 0 && answer.status === "loading" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("empty"),
					children: t("preview.loading")
				}),
				answer.data !== void 0 && pulls.length === 0 && answer.data.note === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("secondary"),
					children: t("team.noPulls")
				}),
				pulls.map((pull) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						...st("twRow"),
						padding: "0 0 16px",
						marginBottom: 16
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("twRowMain"),
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: { fontWeight: 600 },
									children: pull.title
								}),
								" ",
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									style: st("secondary"),
									children: [
										"#",
										pull.number,
										pull.draft ? ` · ${t("team.draft")}` : ""
									]
								})
							] }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: { marginTop: 4 },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
									tone: PULL_TONE[pullStanding(pull)],
									children: pullText(pull, t)
								})
							}),
							!pull.eligible && pull.reasons.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
								style: {
									...st("twReasons"),
									fontSize: "inherit"
								},
								children: pull.reasons.slice(0, 6).map((reason) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: reason }, reason))
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								style: {
									...st("secondary"),
									marginTop: 4,
									overflowWrap: "anywhere"
								},
								children: t("team.pullMeta", {
									author: pull.author || "?",
									branch: pull.branch,
									files: pull.files,
									at: new Date(pull.updatedAt).toLocaleString()
								})
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("twToolbar"),
						children: [pull.maintainId !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
							disabled: busy,
							onClick: onSession,
							children: t("team.openSession")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LinkAction, {
							href: pull.url,
							children: t("team.reviewOn", { host })
						})]
					})]
				}, pull.number))
			] });
		}
		/**
		* The pages with their review state; the ones waiting for review can be marked.
		* @param props - the pages, reading one, marking some.
		* @returns the list.
		*/
		function PageList({ pages, t, onRead, onMark }) {
			const waiting = (0, react.useMemo)(() => pages.filter(needsReview), [pages]);
			const [view, setView] = (0, react.useState)(waiting.length > 0 ? "review" : "all");
			const [filter, setFilter] = (0, react.useState)("");
			const [picked, setPicked] = (0, react.useState)(/* @__PURE__ */ new Set());
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const shown = (0, react.useMemo)(() => {
				const needle = filter.trim().toLowerCase();
				return (view === "review" ? waiting : pages).filter((page) => `${page.title} ${page.path}`.toLowerCase().includes(needle));
			}, [
				pages,
				waiting,
				view,
				filter
			]);
			if (pages.length === 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("empty"),
				children: t("team.noPages")
			});
			const markable = shown.filter(needsReview);
			const chosen = markable.filter((page) => picked.has(page.path)).map((page) => page.path);
			const allChosen = markable.length > 0 && chosen.length === markable.length;
			const mark = () => {
				setBusy(true);
				setError(void 0);
				onMark(chosen).then(() => {
					setBusy(false);
					setPicked(/* @__PURE__ */ new Set());
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			const toggle = (path) => {
				setPicked((before) => {
					const next = new Set(before);
					if (next.has(path)) next.delete(path);
					else next.add(path);
					return next;
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						...st("twToolbar"),
						marginBottom: 12
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Filters, {
							items: [{
								id: "review",
								label: t("team.tabReview", { count: waiting.length })
							}, {
								id: "all",
								label: t("team.filterAll", { count: pages.length })
							}],
							current: view,
							onPick: setView
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "search",
							style: st("twSearch"),
							value: filter,
							placeholder: t("team.filterPages"),
							"aria-label": t("team.filterPages"),
							onChange: (event) => {
								setFilter(event.target.value);
							}
						}),
						waiting.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
							variant: "primary",
							disabled: busy || chosen.length === 0,
							title: t("team.markHint"),
							onClick: mark,
							children: busy ? t("team.marking") : chosen.length === 0 ? t("team.markReviewed") : t("team.markSelected", { count: chosen.length })
						})
					]
				}),
				error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...st("error"),
						marginBottom: 6
					},
					children: error
				}),
				markable.length > 1 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
					style: {
						...st("twRow"),
						...st("secondary"),
						alignItems: "center",
						cursor: "pointer"
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						type: "checkbox",
						style: st("twCheck"),
						checked: allChosen,
						onChange: () => {
							setPicked(allChosen ? /* @__PURE__ */ new Set() : new Set(markable.map((page) => page.path)));
						}
					}), t("team.selectAll")]
				}),
				shown.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: st("empty"),
					children: filter.trim() === "" ? t("team.noReview") : t("team.noMatch")
				}),
				shown.map((page) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						...st("twRow"),
						flexWrap: "nowrap"
					},
					children: [
						needsReview(page) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							style: {
								...st("twCheck"),
								marginTop: 3
							},
							checked: picked.has(page.path),
							onChange: () => {
								toggle(page.path);
							},
							"aria-label": page.title
						}) : markable.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
							flex: "none",
							width: 16
						} }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								flex: 1,
								minWidth: 0
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NameButton, {
								style: {
									fontSize: 14,
									fontWeight: 500
								},
								title: t("team.readPage"),
								onClick: () => {
									onRead(page.path);
								},
								children: page.title
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									...st("secondary"),
									...st("twEllipsis")
								},
								title: page.path,
								children: [page.path, page.type === void 0 ? "" : ` · ${page.type}`]
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: { maxWidth: "46%" },
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Status, {
								tone: needsReview(page) ? "warn" : "ok",
								children: pageText(page, t)
							})
						})
					]
				}, page.path))
			] });
		}
		/**
		* A page's review state in words.
		* @param page - the page.
		* @param t - translate.
		* @returns the text.
		*/
		function pageText(page, t) {
			const review = page.review === "reviewed" ? t("team.reviewedBy", {
				who: page.reviewer ?? "?",
				at: page.reviewedAt ?? "?"
			}) : page.generatedBy === void 0 ? t("team.unreviewed") : t("team.unreviewedBy", {
				who: page.generatedBy,
				at: page.generatedAt ?? "?"
			});
			if (!page.overdue) return review;
			return `${page.stage === "needs_review" ? t("team.flagged") : t("team.stale", { at: page.staleAfter ?? "?" })} · ${review}`;
		}
		/**
		* The All bundles tab: the plugin's library.
		* @param props - store and entries.
		* @returns the tab.
		*/
		function BundlesTab({ store, entries, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: st("twContent"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							...st("twToolbar"),
							marginBottom: 8
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: {
								...st("secondary"),
								flex: "1 1 260px"
							},
							children: t("team.bundlesHint")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
							onClick: () => {
								store.openDialog();
							},
							children: t("add.open")
						})]
					}),
					entries.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("empty"),
						children: t("library.empty")
					}),
					entries.map((entry) => {
						const where = entry.origin.kind === "git" ? entry.origin.url : entry.root;
						return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								...st("twRow"),
								flexWrap: "nowrap",
								alignItems: "center"
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										flex: 1,
										minWidth: 0
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: { fontWeight: 600 },
										children: entry.name
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											...st("secondary"),
											...st("twEllipsis")
										},
										title: where,
										children: where
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: {
										...st("secondary"),
										flex: "none"
									},
									children: entry.team !== void 0 ? t("team.maintainBadge") : [entry.origin.kind === "git" ? t("origin.git") : t("origin.local"), entry.workspace === void 0 ? "" : t("badge.editable")].filter(Boolean).join(" · ")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Action, {
									onClick: () => {
										store.openDialog({ bundleId: entry.id });
									},
									children: t("team.openInDialog")
								})
							]
						}, entry.id);
					})
				]
			});
		}
		/**
		* New project wiki.
		* @param props - store, status, close.
		* @returns the modal.
		*/
		function NewWikiDialog({ store, data, t, onClose }) {
			const [name, setName] = (0, react.useState)("");
			const [folder, setFolder] = (0, react.useState)("");
			const [folderTouched, setFolderTouched] = (0, react.useState)(false);
			const [repoFields, setRepoFields] = (0, react.useState)([""]);
			const repos = repoFields.map((value) => value.trim()).filter((value) => value !== "");
			const [owner, setOwner] = (0, react.useState)("");
			const [summary, setSummary] = (0, react.useState)("");
			const [initialize, setInitialize] = (0, react.useState)(true);
			const firstWiki = data.wikis[0]?.folder;
			const [template, setTemplate] = (0, react.useState)(firstWiki === void 0 ? "default" : `copy:${firstWiki}`);
			const locals = useOkf(store).library.entries.filter((entry) => entry.origin.kind === "local" && entry.team === void 0 && entry.teamWiki === void 0);
			const importing = template.startsWith("import:") ? locals.find((entry) => entry.id === template.slice(7)) : void 0;
			const pickTemplate = (value) => {
				setTemplate(value);
				const local = value.startsWith("import:") ? locals.find((entry) => entry.id === value.slice(7)) : void 0;
				if (local !== void 0 && name.trim() === "") setName(local.name);
			};
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const shownFolder = folderTouched ? folder : slugify(name);
			const root = data.team?.root ?? "okf";
			const path = root === "" ? shownFolder : `${root}/${shownFolder}`;
			const submit = () => {
				setBusy(true);
				setError(void 0);
				store.createWiki({
					name: name.trim(),
					folder: shownFolder,
					template,
					...repos.length === 0 ? {} : { repos },
					...owner.trim() === "" ? {} : { owner: owner.trim() },
					...summary.trim() === "" ? {} : { summary: summary.trim() },
					...initialize && repos.length > 0 ? { initialize: true } : {}
				}).then((outcome) => {
					setBusy(false);
					const init = initText(outcome, t);
					const moved = outcome.answer.imported;
					const importLine = moved === void 0 ? "" : `\n${t("team.imported", {
						name: moved.name,
						files: moved.files,
						migrated: moved.migrated,
						errors: moved.errors,
						warnings: moved.warnings
					})}`;
					const prText = outcome.answer.pr?.pr !== void 0 ? t("team.createdPr", { number: outcome.answer.pr.pr.number }) : outcome.answer.prError !== void 0 ? t("team.createdNoPr", { reason: outcome.answer.prError }) : t("team.createdNext");
					store.setNotice({
						kind: outcome.answer.prError === void 0 ? "ok" : "error",
						text: `${t("team.created", {
							name: outcome.answer.record.wikiName,
							branch: outcome.answer.record.branch
						})} ${prText}${outcome.opened ? "" : `\n${manualText(outcome, t)}`}${importLine}${init === void 0 ? "" : `\n${init.text}`}`
					});
					onClose();
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("backdrop"),
				role: "presentation",
				onClick: (event) => {
					if (event.target === event.currentTarget && !busy) onClose();
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
					style: st("twModal"),
					role: "dialog",
					"aria-label": t("team.newTitle"),
					onSubmit: (event) => {
						event.preventDefault();
						submit();
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("header"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									style: st("title"),
									children: t("team.newTitle")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: st("twSpacer") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									disabled: busy,
									ariaLabel: t("dialog.close"),
									onClick: onClose,
									children: "×"
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalBody"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-new-name",
									children: t("team.newName")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									id: "okf-new-name",
									style: st("input"),
									value: name,
									placeholder: "Settlement Wiki",
									onChange: (event) => {
										setName(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-new-folder",
									children: t("team.newFolder")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									id: "okf-new-folder",
									style: {
										...st("input"),
										fontFamily: "ui-monospace, monospace"
									},
									value: shownFolder,
									onChange: (event) => {
										setFolderTouched(true);
										setFolder(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.newWhere", {
										repo: data.team?.name ?? "",
										path
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-new-repo",
									children: t("team.newRepo")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RepoFields, {
									id: "okf-new-repo",
									values: repoFields,
									onChange: setRepoFields,
									t
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
										gap: 10
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										style: st("label"),
										htmlFor: "okf-new-owner",
										children: t("team.newOwner")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										id: "okf-new-owner",
										style: st("input"),
										value: owner,
										placeholder: "@alice",
										onChange: (event) => {
											setOwner(event.target.value);
										}
									})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										style: st("label"),
										htmlFor: "okf-new-summary",
										children: t("team.newSummary")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										id: "okf-new-summary",
										style: st("input"),
										value: summary,
										onChange: (event) => {
											setSummary(event.target.value);
										}
									})] })]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									style: {
										display: "flex",
										gap: 8,
										alignItems: "flex-start",
										marginTop: 10,
										fontSize: 13,
										opacity: repos.length === 0 ? .5 : 1
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										checked: initialize && repos.length > 0,
										disabled: repos.length === 0,
										onChange: (event) => {
											setInitialize(event.target.checked);
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
										t("team.newInitialize"),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("br", {}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("note"),
											children: t("team.newInitializeHint")
										})
									] })]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-new-template",
									children: t("team.newTemplate")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									id: "okf-new-template",
									style: {
										...st("select"),
										maxWidth: "100%"
									},
									value: template,
									onChange: (event) => {
										pickTemplate(event.target.value);
									},
									children: [
										data.wikis.map((wiki) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: `copy:${wiki.folder}`,
											children: t("team.templateCopy", { name: wiki.name })
										}, wiki.folder)),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "default",
											children: t("team.templateDefault")
										}),
										locals.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
											label: t("team.templateImportGroup"),
											children: locals.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: `import:${entry.id}`,
												children: t("team.templateImport", { name: entry.name })
											}, entry.id))
										})
									]
								}),
								importing !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.importHint", { path: importing.root })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("ol", {
									style: st("twSteps"),
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("team.newStep1", { branch: `wiki/new-${shownFolder || "…"}-…` }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("team.newStep2") }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("team.newStep3") })
									]
								}),
								error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("error"),
									children: error
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalFoot"),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								disabled: busy,
								onClick: onClose,
								children: t("add.cancel")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								type: "submit",
								variant: "primary",
								disabled: busy || name.trim() === "" || shownFolder === "",
								children: busy ? t("team.creating") : t("team.create")
							})]
						})
					]
				})
			});
		}
		/**
		* The folder a name suggests.
		* @param name - the wiki name.
		* @returns lowercase ASCII with dashes; a trailing "wiki" is dropped.
		*/
		function slugify(name) {
			return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-?wiki$/, "").slice(0, 40);
		}
		/**
		* The maintenance record a session works in, if any.
		* @param state - the store state.
		* @param sessionId - the session.
		* @returns the library entry and its record.
		*/
		function maintenanceOf(state, sessionId) {
			const bundleId = state.selections[sessionId]?.bundleId;
			if (bundleId === void 0 || bundleId === null) return void 0;
			const entry = state.library.entries.find((candidate) => candidate.id === bundleId);
			if (entry?.team === void 0) return void 0;
			const data = state.team.status.data;
			const id = entry.team.maintainId;
			return {
				entry,
				record: data?.maintains.find((candidate) => candidate.id === id) ?? data?.finished?.find((candidate) => candidate.id === id)
			};
		}
		/**
		* Let the Open pull request dialog put a prompt to this session's agent, by
		* typing it into the session's message box and sending it.
		* @param store - the store.
		* @param maintainId - the round the session works in.
		* @param props - DSH's session input props.
		*/
		function useAgentAsker(store, maintainId, { inputActions, useInput }) {
			const typed = useInput === void 0 ? void 0 : useInput((state) => state.draft ?? "");
			const typedRef = (0, react.useRef)(typed);
			typedRef.current = typed;
			const setDraft = inputActions?.setDraft;
			const submit = inputActions?.submit;
			(0, react.useEffect)(() => {
				if (maintainId === void 0 || setDraft === void 0 || submit === void 0) return void 0;
				const ask = (prompt) => {
					if ((typedRef.current ?? "").trim() !== "") return "composer-busy";
					setDraft(prompt);
					submit();
					return "sent";
				};
				return store.registerAgentAsker(maintainId, ask);
			}, [
				store,
				maintainId,
				setDraft,
				submit
			]);
		}
		/**
		* In a maintenance session: Open pull request (or the pull request's number).
		* @param props - store, session id, translate seat.
		* @returns the button, or nothing outside a maintenance session.
		*/
		function MaintainButton({ store, sessionId, t, compact = false, inputActions, useInput }) {
			const state = useOkf(store);
			(0, react.useEffect)(() => {
				store.loadSelection(sessionId);
			}, [store, sessionId]);
			const found = maintenanceOf(state, sessionId);
			useAgentAsker(store, found?.entry.team?.maintainId, {
				inputActions,
				useInput
			});
			(0, react.useEffect)(() => {
				if (found !== void 0 && state.team.status.status === "idle") store.loadTeam();
			}, [
				store,
				found,
				state.team.status.status
			]);
			const bundleId = state.selections[sessionId]?.bundleId;
			const unknown = typeof bundleId === "string" && state.library.status !== "loading" && !state.library.entries.some((candidate) => candidate.id === bundleId);
			const asked = (0, react.useRef)(void 0);
			(0, react.useEffect)(() => {
				if (!unknown || asked.current === bundleId) return;
				asked.current = bundleId;
				store.refreshLibrary();
			}, [
				store,
				unknown,
				bundleId
			]);
			const waiting = found?.record?.pr !== void 0 && found.record.closed === void 0;
			(0, react.useEffect)(() => {
				if (!waiting) return;
				const check = () => {
					if (store.getSnapshot().team.pulls.status !== "loading") store.loadPulls();
				};
				window.addEventListener("focus", check);
				const timer = window.setInterval(check, PR_POLL_MS);
				return () => {
					window.removeEventListener("focus", check);
					window.clearInterval(timer);
				};
			}, [store, waiting]);
			const finishedId = found?.record?.closed === void 0 ? void 0 : found.record.id;
			(0, react.useEffect)(() => {
				if (finishedId === void 0) return;
				const check = () => {
					if (store.getSnapshot().team.changes[finishedId]?.status !== "loading") store.loadChanges(finishedId);
				};
				check();
				window.addEventListener("focus", check);
				const timer = window.setInterval(check, LEFTOVER_POLL_MS);
				return () => {
					window.removeEventListener("focus", check);
					window.clearInterval(timer);
				};
			}, [store, finishedId]);
			if (found === void 0) return null;
			const pr = found.record?.pr;
			const closed = found.record?.closed;
			if (closed !== void 0) {
				if (finishedId !== void 0 && state.team.changes[finishedId]?.data?.leftover === true) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					variant: compact ? void 0 : "primary",
					style: compact ? {
						minHeight: 26,
						borderColor: "transparent"
					} : { minHeight: 26 },
					title: t("team.leftoverHint"),
					onClick: () => {
						store.openPrDialog(found.entry.team?.maintainId);
					},
					children: t("team.openPr")
				});
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					variant: compact ? void 0 : "primary",
					style: compact ? {
						minHeight: 26,
						borderColor: "transparent"
					} : { minHeight: 26 },
					title: t("team.roundDoneHint"),
					onClick: () => {
						store.openPrDialog(found.entry.team?.maintainId);
					},
					children: pr === void 0 ? t("team.roundClosed") : t(closed === "merged" ? "team.prMerged" : "team.prClosed", { number: pr.number })
				});
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
				variant: compact ? void 0 : "primary",
				style: compact ? {
					minHeight: 26,
					borderColor: "transparent"
				} : { minHeight: 26 },
				title: t("team.prButtonHint"),
				onClick: () => {
					store.openPrDialog(found.entry.team?.maintainId);
				},
				children: pr === void 0 ? t("team.openPr") : t("team.prNumber", { number: pr.number })
			});
		}
		/**
		* The Open pull request dialog for one maintenance workspace.
		* @param props - store and translate seat.
		* @returns the dialog while open, else nothing.
		*/
		function OpenPrDialog({ store, t }) {
			const state = useOkf(store);
			const maintainId = state.team.prDialog?.maintainId;
			if (maintainId === void 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(OpenPrBody, {
				store,
				state,
				maintainId,
				t
			}, maintainId);
		}
		/**
		* The dialog's body.
		* @param props - store, state, the workspace.
		* @returns the dialog.
		*/
		function OpenPrBody({ store, state, maintainId, t }) {
			const [active, setActive] = (0, react.useState)(maintainId);
			const changes = state.team.changes[active];
			const data = state.team.status.data;
			const record = data?.maintains.find((candidate) => candidate.id === active) ?? data?.finished?.find((candidate) => candidate.id === active) ?? changes?.data?.record;
			const leftover = changes?.data?.leftover === true;
			const [title, setTitle] = (0, react.useState)("");
			const [summary, setSummary] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const [result, setResult] = (0, react.useState)(void 0);
			const [prefilled, setPrefilled] = (0, react.useState)(false);
			const finished = record?.closed ?? changes?.data?.record.closed;
			const closed = finished !== void 0 && !leftover && result === void 0 ? finished : void 0;
			(0, react.useEffect)(() => {
				store.loadChanges(active);
			}, [store, active]);
			const fresh = record?.pr === void 0 || leftover && record.closed !== void 0;
			const suggested = changes?.data?.suggested;
			const drafted = changes?.data?.drafted;
			const [source, setSource] = (0, react.useState)(void 0);
			const takesTitle = record?.pr === void 0 || leftover;
			(0, react.useEffect)(() => {
				if (prefilled || changes?.data === void 0) return;
				const pick = drafted ?? suggested;
				if (pick === void 0) return;
				setPrefilled(true);
				setSource(drafted === void 0 ? "rules" : "agent");
				setSummary((current) => current.trim() === "" ? pick.summary : current);
				if (takesTitle) setTitle((current) => current.trim() === "" ? pick.title : current);
			}, [
				prefilled,
				changes?.data,
				drafted,
				suggested,
				takesTitle
			]);
			const asker = store.agentAsker(active);
			const [asking, setAsking] = (0, react.useState)(void 0);
			const [askNote, setAskNote] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				if (asking === void 0) return void 0;
				const timer = window.setInterval(() => {
					store.loadChanges(active);
				}, DRAFT_POLL_MS);
				const giveUp = window.setTimeout(() => {
					setAsking(void 0);
					setAskNote(t("team.prAskTimeout"));
				}, DRAFT_WAIT_MS);
				return () => {
					window.clearInterval(timer);
					window.clearTimeout(giveUp);
				};
			}, [
				store,
				active,
				asking,
				t
			]);
			(0, react.useEffect)(() => {
				if (asking === void 0 || drafted === void 0 || drafted.at < asking) return;
				setAsking(void 0);
				setPrefilled(true);
				setSource("agent");
				setSummary(drafted.summary);
				if (takesTitle) setTitle(drafted.title);
				setAskNote(t("team.prAskFilled"));
			}, [
				asking,
				drafted,
				takesTitle,
				t
			]);
			const ask = () => {
				if (asker === void 0 || record === void 0) return;
				const prompt = t("team.prAskPrompt", {
					name: record.wikiName,
					folder: record.wiki,
					base: data?.baseBranch ?? "main"
				});
				if (asker(prompt) === "composer-busy") {
					setAskNote(t("team.prAskBusy"));
					return;
				}
				setAsking((/* @__PURE__ */ new Date()).toISOString());
				setAskNote(t("team.prAskSent"));
			};
			const useRules = () => {
				if (suggested === void 0) return;
				setSource("rules");
				setSummary(suggested.summary);
				if (takesTitle) setTitle(suggested.title);
			};
			const time = (iso) => {
				const date = new Date(iso);
				return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString(void 0, {
					hour: "2-digit",
					minute: "2-digit"
				});
			};
			const close = () => {
				if (!busy) store.openPrDialog(void 0);
			};
			const submit = () => {
				setBusy(true);
				setError(void 0);
				store.openPr(active, {
					...title.trim() === "" ? {} : { title: title.trim() },
					...summary.trim() === "" ? {} : { summary: summary.trim() }
				}).then((answer) => {
					setBusy(false);
					setResult(answer);
					const next = answer.round ?? active;
					if (next !== active) setActive(next);
					store.loadChanges(next);
				}, (failure) => {
					setBusy(false);
					setError(failure.message);
				});
			};
			const files = changes?.data?.files ?? [];
			const inside = record === void 0 ? files : files.filter((file) => file.path.startsWith(`${record.wiki}/`) || file.path === "AGENTS.md");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: st("backdrop"),
				role: "presentation",
				onClick: (event) => {
					if (event.target === event.currentTarget) close();
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: st("twModal"),
					role: "dialog",
					"aria-label": t("team.openPr"),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("header"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BookIcon, {}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									style: st("title"),
									children: fresh ? t("team.openPr") : t("team.updatePr", { number: record.pr.number })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: st("twRepo"),
									children: record?.wikiName ?? ""
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: st("twSpacer") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
									disabled: busy,
									ariaLabel: t("dialog.close"),
									onClick: close,
									children: "×"
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalBody"),
							children: [closed !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									...st("form"),
									marginTop: 4
								},
								children: [record?.pr === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: st("success"),
									children: t("team.roundClosed")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
									style: st("twLink"),
									href: record.pr.url,
									target: "_blank",
									rel: "noreferrer",
									children: t(closed === "merged" ? "team.prMerged" : "team.prClosed", { number: record.pr.number })
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.roundDoneHint")
								})]
							}), closed === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								leftover && record?.closed !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.leftoverNote", { pr: record.pr === void 0 ? t("team.roundClosed") : t(record.closed === "merged" ? "team.prMerged" : "team.prClosed", { number: record.pr.number }) })
								}),
								record !== void 0 && !(leftover && record.closed !== void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.prBranch", {
										branch: record.branch,
										folder: record.wiki
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: {
										...st("group"),
										marginTop: 8
									},
									children: t("team.changedFiles", { count: inside.length })
								}),
								changes?.status === "loading" && changes.data === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("muted"),
									children: t("preview.loading")
								}),
								changes?.status === "failed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("error"),
									children: changes.error
								}),
								changes?.data !== void 0 && inside.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("muted"),
									children: t("team.noChanges")
								}),
								inside.slice(0, 40).map((file) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										...st("row"),
										fontSize: 12
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: sx("badge", file.status === "deleted" ? "badgeError" : file.status === "added" ? "badgeOk" : void 0),
											children: file.status
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("twMono"),
											children: record === void 0 || !file.path.startsWith(`${record.wiki}/`) ? file.path : file.path.slice(record.wiki.length + 1)
										}),
										file.review === "reviewed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: sx("badge", "badgeWarn"),
											children: t("team.reviewedEdited")
										}),
										file.path === "AGENTS.md" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: sx("badge", "badgeWarn"),
											title: t("team.agentsNeedsReviewHint"),
											children: t("team.agentsNeedsReview")
										})
									]
								}, file.path)),
								files.length > inside.length && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.outsideFiles", { count: files.length - inside.length })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-pr-title",
									children: t("team.prTitle")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									id: "okf-pr-title",
									style: st("input"),
									value: title,
									placeholder: fresh ? t("team.prTitleDefault", { name: record?.wikiName ?? "" }) : t("team.prTitleKeep"),
									onChange: (event) => {
										setTitle(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									style: st("label"),
									htmlFor: "okf-pr-summary",
									children: t("team.prSummary")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
									id: "okf-pr-summary",
									style: {
										...sx("input", "twTextarea"),
										minHeight: 160
									},
									value: summary,
									onChange: (event) => {
										setSummary(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										...st("row"),
										flexWrap: "wrap",
										gap: 8,
										marginTop: 6
									},
									children: [
										source === "agent" && drafted !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: sx("badge", drafted.stale === true ? "badgeWarn" : "badgeBrand"),
											"data-okf": "pr-source",
											children: t(drafted.stale === true ? "team.prFromAgentStale" : "team.prFromAgent", { time: time(drafted.at) })
										}),
										source === "rules" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("badge"),
											"data-okf": "pr-source",
											children: t("team.prFromRules")
										}),
										asker !== void 0 && data?.agentDraft === true && (asking === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
											disabled: busy || inside.length === 0,
											title: t("team.prAskHint"),
											onClick: ask,
											children: drafted === void 0 ? t("team.prAsk") : t("team.prAskAgain")
										}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: st("muted"),
											children: t("team.prAsking")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
											onClick: () => {
												setAsking(void 0);
												setAskNote(void 0);
											},
											children: t("team.prAskCancel")
										})] })),
										source === "agent" && suggested !== void 0 && asking === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
											disabled: busy,
											onClick: useRules,
											children: t("team.prUseRules")
										})
									]
								}),
								asker === void 0 && data?.agentDraft === true && drafted === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: t("team.prAskNoSession")
								}),
								askNote !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("note"),
									children: askNote
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: st("note"),
									children: t("team.prExplain")
								}),
								error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: st("error"),
									children: error
								}),
								result !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PrResult, {
									result,
									t
								})
							] })]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: st("twModalFoot"),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								disabled: busy,
								onClick: close,
								children: result === void 0 && closed === void 0 ? t("add.cancel") : t("dialog.close")
							}), closed === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
								variant: "primary",
								disabled: busy,
								onClick: submit,
								children: busy ? t("team.prBusy") : fresh ? t("team.openPr") : t("team.updatePrShort")
							})]
						})
					]
				})
			});
		}
		/**
		* What Open pull request did.
		* @param props - the answer.
		* @returns the summary.
		*/
		function PrResult({ result, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					...st("form"),
					marginTop: 10
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: st("row"),
						children: [result.pr === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("success"),
							children: t("team.pushed", { branch: result.branch })
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
							style: st("twLink"),
							href: result.pr.url,
							target: "_blank",
							rel: "noreferrer",
							children: result.pr.reused ? t("team.prUpdated", { number: result.pr.number }) : t("team.prOpened", { number: result.pr.number })
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: sx("badge", result.eligible ? "badgeOk" : "badgeWarn"),
							children: result.eligible ? t("team.eligible") : t("team.needsHuman")
						})]
					}),
					!result.eligible && result.reasons.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						style: st("twReasons"),
						children: result.reasons.map((reason) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: reason }, reason))
					}),
					result.stamped.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("note"),
						children: t("team.stamped", { pages: result.stamped.join(", ") })
					}),
					result.notes.map((note) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: st("note"),
						children: note
					}, note))
				]
			});
		}
		//#endregion
		//#region src/client/graph.tsx
		/**
		* The Wiki graph: a tab type in DSH's right sidebar (next to the file preview,
		* Local changes and the terminal) that draws the link graph of the session's
		* knowledge bundle.
		*
		* - Nodes are pages, coloured by review status (reviewed / unreviewed / draft /
		*   needs review / deprecated) or by `type`, sized by how many links they have.
		*   Pages linked to but not written yet are hollow; cited sources (toggle) are
		*   small squares.
		* - Edges are Markdown and `[[wiki]]` links, `superseded_by` (dashed) and
		*   `sources` citations (dotted).
		* - Click spotlights a node's neighbours (one or two hops) and shows a card;
		*   double-click opens the page in the sidebar's own file preview. Pages already
		*   open in this session's sidebar wear a ring.
		*
		* Layout is a small force simulation on a canvas, with no dependency. The idea
		* is borrowed from Knowledge Compiler's vault-graph; no code is.
		*
		* @module
		*/
		/** The tab kind `openTab` names. */
		const GRAPH_KIND = "okf-graph";
		/** This implementation's id, the key its body registers under. */
		const GRAPH_ID = "@local/dsh-okf/graph";
		/** How often a visible graph checks the bundle for changes. */
		const POLL_MS = 8e3;
		/** Status colours: mid tones that read on both themes. */
		const STAGE_COLORS = {
			reviewed: "#2f9e5f",
			active: "#3b82f6",
			draft: "#d99a26",
			needs_review: "#e8590c",
			deprecated: "#8a8f98",
			source: "#8b5cf6",
			missing: "#8a8f98"
		};
		const TYPE_PALETTE = [
			"#3b82f6",
			"#2f9e5f",
			"#d99a26",
			"#e8590c",
			"#8b5cf6",
			"#0ea5a4",
			"#db2777",
			"#65a30d",
			"#a16207",
			"#6366f1"
		];
		/**
		* The status bucket a node is coloured by.
		* @param node - the node.
		* @returns a key of {@link STAGE_COLORS}.
		*/
		function stageKey(node) {
			if (node.kind !== "page") return node.kind;
			if (node.stage === "deprecated" || node.stage === "archived") return "deprecated";
			if (node.stage === "draft" || node.stage === "needs_review") return node.stage;
			return node.reviewed ? "reviewed" : "active";
		}
		/**
		* Build a `dsh-resource://file/session/<id>/<path>` address, as DSH's
		* workspace-path utility spells it (`:` kept for drive letters).
		* @param sessionId - the session whose Host reads the file.
		* @param path - an absolute path.
		* @returns the address.
		*/
		function sessionFileAddress(sessionId, path) {
			const segment = (part) => encodeURIComponent(part).replace(/%3A/gi, ":");
			const normalized = path.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
			return `dsh-resource://file/session/${segment(sessionId)}/${normalized.split("/").map(segment).join("/")}`;
		}
		/**
		* The bundle page a file address points at, if any.
		* @param address - a `dsh-resource://file/…` address.
		* @param root - the bundle root on the Host.
		* @returns the bundle-relative path (`concepts/foo.md`), or undefined.
		*/
		function pageOfAddress(address, root) {
			const match = /^dsh-resource:\/\/file\/(?:session\/[^/]+|absolute)\/(.*?)(?:[?#].*)?$/.exec(address);
			if (match === null) return void 0;
			let path;
			try {
				path = (match[1] ?? "").split("/").map(decodeURIComponent).join("/");
			} catch {
				return;
			}
			const forward = (/^[A-Za-z]:/.test(path) || path.startsWith("/") ? path : `/${path}`).replace(/\\/g, "/");
			const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
			return (/^[A-Za-z]:/.test(base) ? forward.toLowerCase().startsWith(`${base.toLowerCase()}/`) : forward.startsWith(`${base}/`)) ? forward.slice(base.length + 1) : void 0;
		}
		const NO_TABS = [];
		/**
		* The tab body.
		* @param props - store, session, translate seat and the sidebar's tab hook.
		* @returns the graph page.
		*/
		function GraphTab({ store, sessionId, t, useTabInfo, openTabs }) {
			const { tab } = useTabInfo();
			const state = useOkf(store);
			const [picked, setPicked] = (0, react.useState)(void 0);
			const [answer, setAnswer] = (0, react.useState)({ status: "idle" });
			const [refreshTick, setRefreshTick] = (0, react.useState)(0);
			(0, react.useEffect)(() => {
				store.loadSelection(sessionId);
			}, [store, sessionId]);
			(0, react.useEffect)(() => {
				if (state.library.status !== "ready") store.refreshLibrary().catch(() => void 0);
			}, [store]);
			const sessionBundle = state.selections[sessionId]?.bundleId ?? void 0;
			const entries = state.library.entries;
			const bundleId = picked ?? sessionBundle ?? void 0;
			const current = entries.find((entry) => entry.id === bundleId);
			const stampRef = (0, react.useRef)(void 0);
			(0, react.useEffect)(() => {
				if (bundleId === void 0) return void 0;
				let alive = true;
				stampRef.current = void 0;
				setAnswer({ status: "loading" });
				const load = async () => {
					try {
						const value = await store.graph(bundleId);
						if (!alive) return;
						if (value.stamp === stampRef.current) return;
						stampRef.current = value.stamp;
						setAnswer({
							status: "ready",
							value
						});
					} catch (error) {
						if (alive && stampRef.current === void 0) setAnswer({
							status: "failed",
							error: error.message
						});
					}
				};
				load();
				if (!tab.visible) return () => {
					alive = false;
				};
				const timer = setInterval(() => {
					load();
				}, POLL_MS);
				return () => {
					alive = false;
					clearInterval(timer);
				};
			}, [
				store,
				bundleId,
				tab.visible,
				refreshTick
			]);
			const refresh = (0, react.useCallback)(() => {
				setRefreshTick((value) => value + 1);
			}, []);
			(0, react.useEffect)(() => tab.actions.bindCommands?.({ refresh }), [tab.actions, refresh]);
			const subscribeTabs = (0, react.useCallback)((listener) => openTabs?.subscribe(listener) ?? (() => void 0), [openTabs]);
			const getTabs = (0, react.useCallback)(() => openTabs?.getSnapshot() ?? NO_TABS, [openTabs]);
			const allTabs = (0, react.useSyncExternalStore)(subscribeTabs, getTabs, getTabs);
			const root = answer.value?.root;
			const openPages = (0, react.useMemo)(() => {
				const out = /* @__PURE__ */ new Set();
				if (root === void 0) return out;
				for (const open of allTabs) {
					if (open.sessionId !== sessionId) continue;
					const page = pageOfAddress(open.contentId, root);
					if (page !== void 0) out.add(page);
				}
				return out;
			}, [
				allTabs,
				sessionId,
				root
			]);
			const openPage = (0, react.useCallback)((id) => {
				if (root === void 0) return;
				const full = `${root.replace(/[\\/]+$/, "")}/${id}`;
				tab.actions.openResource(sessionFileAddress(sessionId, full), { preferNewPane: true });
			}, [
				root,
				sessionId,
				tab.actions
			]);
			const openSource = (0, react.useCallback)((node) => {
				if (node.id.startsWith("url:")) window.open(node.resource ?? node.id.slice(4), "_blank", "noopener");
				else if (bundleId !== void 0 && !node.id.startsWith("file:")) store.openFile(bundleId, node.id).catch(() => void 0);
			}, [bundleId, store]);
			const wrap = {
				display: "flex",
				flexDirection: "column",
				height: "100%",
				minHeight: 0,
				fontSize: 12,
				color: "var(--dsw-alias-label-primary)"
			};
			if (state.library.status === "offline") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					...wrap,
					padding: 16
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: st("muted"),
					children: t("graph.offline")
				})
			});
			if (bundleId === void 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					...wrap,
					padding: 16,
					gap: 10,
					overflowY: "auto"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: st("secondary"),
					children: entries.length === 0 ? t("graph.noEntries") : t("graph.noBundle")
				}), entries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					onClick: () => {
						setPicked(entry.id);
					},
					style: { justifyContent: "flex-start" },
					children: entry.name
				}, entry.id))]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: wrap,
				children: [
					entries.length > 1 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							display: "flex",
							alignItems: "center",
							gap: 6,
							padding: "8px 10px 0"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: st("muted"),
							children: t("graph.bundle")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
							value: bundleId,
							onChange: (event) => {
								setPicked(event.target.value === sessionBundle ? void 0 : event.target.value);
							},
							style: {
								flex: 1,
								minWidth: 0,
								font: "inherit",
								fontSize: 12,
								padding: "3px 6px",
								borderRadius: 6,
								border: "0.5px solid var(--dsw-alias-border-l3)",
								background: "transparent",
								color: "inherit"
							},
							children: entries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: entry.id,
								children: entry.id === sessionBundle ? t("graph.sessionBundle", { name: entry.name }) : entry.name
							}, entry.id))
						})]
					}),
					answer.status === "failed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							padding: 16,
							...st("muted")
						},
						children: t("graph.failed", { message: answer.error ?? "" })
					}),
					(answer.status === "loading" || answer.status === "idle") && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							padding: 16,
							...st("muted")
						},
						children: t("graph.loading")
					}),
					answer.status === "ready" && answer.value !== void 0 && (answer.value.nodes.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							padding: 16,
							...st("muted")
						},
						children: t("graph.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GraphView, {
						graph: answer.value,
						name: current?.name ?? answer.value.name,
						openPages,
						visible: tab.visible,
						t,
						onOpenPage: openPage,
						onOpenSource: openSource,
						onRefresh: refresh
					}, answer.value.bundleId))
				]
			});
		}
		/**
		* A stable pseudo-random number in [0, 1) for a string, so a graph lays out the same way each time.
		* @param value - the seed.
		* @param salt - a second seed.
		* @returns the number.
		*/
		function seeded(value, salt) {
			let h = 2166136261 ^ salt;
			for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
			return (h >>> 0) % 1e5 / 1e5;
		}
		/**
		* One step of the force layout.
		* @param nodes - the nodes.
		* @param links - index pairs.
		* @param alpha - the cooling factor.
		*/
		function tick(nodes, links, alpha) {
			const n = nodes.length;
			const k = 42;
			const cell = 168;
			if (n <= 500) for (let i = 0; i < n; i++) {
				const a = nodes[i];
				for (let j = i + 1; j < n; j++) {
					const b = nodes[j];
					repel(a, b, k, alpha);
				}
			}
			else {
				const grid = /* @__PURE__ */ new Map();
				nodes.forEach((node, index) => {
					const key = `${String(Math.floor(node.x / cell))},${String(Math.floor(node.y / cell))}`;
					const bucket = grid.get(key);
					if (bucket === void 0) grid.set(key, [index]);
					else bucket.push(index);
				});
				nodes.forEach((a, i) => {
					const cx = Math.floor(a.x / cell);
					const cy = Math.floor(a.y / cell);
					for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of grid.get(`${String(cx + dx)},${String(cy + dy)}`) ?? []) if (j > i) repel(a, nodes[j], k, alpha);
				});
			}
			for (const [from, to] of links) {
				const a = nodes[from];
				const b = nodes[to];
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const d = Math.max(1, Math.hypot(dx, dy));
				const pull = (d - k * 1.6) * .04 * alpha;
				const fx = dx / d * pull;
				const fy = dy / d * pull;
				a.vx += fx;
				a.vy += fy;
				b.vx -= fx;
				b.vy -= fy;
			}
			for (const node of nodes) {
				node.vx -= node.x * .012 * alpha;
				node.vy -= node.y * .012 * alpha;
				if (node.fixed) {
					node.vx = 0;
					node.vy = 0;
					continue;
				}
				node.vx *= .6;
				node.vy *= .6;
				node.x += Math.max(-40, Math.min(40, node.vx));
				node.y += Math.max(-40, Math.min(40, node.vy));
			}
		}
		/**
		* Push two nodes apart.
		* @param a - one node.
		* @param b - another.
		* @param k - the ideal distance.
		* @param alpha - the cooling factor.
		*/
		function repel(a, b, k, alpha) {
			let dx = a.x - b.x;
			let dy = a.y - b.y;
			let d2 = dx * dx + dy * dy;
			if (d2 < .01) {
				dx = .1;
				dy = .1;
				d2 = .02;
			}
			if (d2 > 9e4) return;
			const force = k * k * alpha / d2;
			a.vx += dx * force;
			a.vy += dy * force;
			b.vx -= dx * force;
			b.vy -= dy * force;
		}
		/**
		* The toolbar, canvas, detail card and legend.
		* @param props - the graph and callbacks.
		* @returns the view.
		*/
		function GraphView({ graph, name, openPages, visible, t, onOpenPage, onOpenSource, onRefresh }) {
			const [colorBy, setColorBy] = (0, react.useState)(() => initialColoring(graph.nodes));
			const [showSources, setShowSources] = (0, react.useState)(false);
			const [twoHop, setTwoHop] = (0, react.useState)(false);
			const [query, setQuery] = (0, react.useState)("");
			const [selected, setSelected] = (0, react.useState)(void 0);
			const [hovered, setHovered] = (0, react.useState)(void 0);
			const shown = (0, react.useMemo)(() => {
				const nodes = graph.nodes.filter((node) => showSources || node.kind !== "source");
				const ids = new Set(nodes.map((node) => node.id));
				return {
					nodes,
					edges: graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
				};
			}, [graph, showSources]);
			const typeColors = (0, react.useMemo)(() => {
				const counts = /* @__PURE__ */ new Map();
				for (const node of graph.nodes) if (node.kind === "page") counts.set(node.type ?? "", (counts.get(node.type ?? "") ?? 0) + 1);
				const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([type]) => type);
				return new Map(order.map((type, index) => [type, type === "" ? "#8a8f98" : TYPE_PALETTE[index % TYPE_PALETTE.length] ?? "#8a8f98"]));
			}, [graph]);
			const colorOf = (0, react.useCallback)((node) => {
				if (colorBy === "type" && node.kind === "page") return typeColors.get(node.type ?? "") ?? "#8a8f98";
				return STAGE_COLORS[stageKey(node)] ?? "#8a8f98";
			}, [colorBy, typeColors]);
			const neighbours = (0, react.useMemo)(() => {
				const map = /* @__PURE__ */ new Map();
				for (const edge of shown.edges) {
					map.set(edge.from, /* @__PURE__ */ new Set([...map.get(edge.from) ?? [], edge.to]));
					map.set(edge.to, /* @__PURE__ */ new Set([...map.get(edge.to) ?? [], edge.from]));
				}
				return map;
			}, [shown]);
			const focus = selected ?? hovered;
			const lit = (0, react.useMemo)(() => {
				if (focus === void 0) return void 0;
				const out = /* @__PURE__ */ new Set([focus]);
				const first = neighbours.get(focus) ?? /* @__PURE__ */ new Set();
				for (const id of first) out.add(id);
				if (twoHop) for (const id of first) for (const next of neighbours.get(id) ?? []) out.add(next);
				return out;
			}, [
				focus,
				neighbours,
				twoHop
			]);
			const matches = (0, react.useMemo)(() => {
				const q = query.trim().toLowerCase();
				if (q === "") return void 0;
				return new Set(shown.nodes.filter((node) => node.title.toLowerCase().includes(q) || node.id.toLowerCase().includes(q) || (node.tags ?? []).some((tag) => tag.toLowerCase().includes(q))).map((node) => node.id));
			}, [query, shown]);
			const canvasApi = (0, react.useRef)(null);
			const pageCount = graph.nodes.filter((node) => node.kind === "page").length;
			const linkCount = graph.edges.filter((edge) => edge.kind === "link").length;
			const selectedNode = selected === void 0 ? void 0 : graph.nodes.find((node) => node.id === selected);
			const legend = colorBy === "stage" ? [
				"reviewed",
				"active",
				"draft",
				"needs_review",
				"deprecated"
			].map((key) => ({
				key,
				color: STAGE_COLORS[key] ?? "",
				label: t(`graph.stage.${key}`),
				count: graph.nodes.filter((node) => stageKey(node) === key).length
			})).filter((item) => item.count > 0) : [...typeColors.entries()].map(([type, color]) => ({
				key: type,
				color,
				label: type === "" ? t("graph.untyped") : type,
				count: graph.nodes.filter((node) => node.kind === "page" && (node.type ?? "") === type).length
			}));
			const chip = (on) => ({
				font: "inherit",
				fontSize: 11,
				padding: "3px 8px",
				borderRadius: 6,
				cursor: "pointer",
				border: `0.5px solid ${on ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-border-l3)"}`,
				background: on ? "var(--dsw-alias-interactive-bg-hover)" : "transparent",
				color: on ? "var(--dsw-alias-label-primary)" : "var(--dsw-alias-label-secondary)"
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						flexWrap: "wrap",
						alignItems: "center",
						gap: 6,
						padding: "8px 10px"
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "search",
							value: query,
							placeholder: t("graph.search"),
							"aria-label": t("graph.search"),
							onChange: (event) => {
								setQuery(event.target.value);
							},
							onKeyDown: (event) => {
								if (event.key !== "Enter" || matches === void 0) return;
								const first = [...matches][0];
								if (first !== void 0) {
									setSelected(first);
									canvasApi.current?.center(first);
								}
							},
							style: {
								flex: "1 1 120px",
								minWidth: 90,
								font: "inherit",
								fontSize: 12,
								padding: "3px 8px",
								borderRadius: 6,
								border: "0.5px solid var(--dsw-alias-border-l3)",
								background: "transparent",
								color: "inherit"
							}
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(colorBy === "stage"),
							onClick: () => {
								setColorBy("stage");
							},
							children: t("graph.colorStage")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(colorBy === "type"),
							onClick: () => {
								setColorBy("type");
							},
							children: t("graph.colorType")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(showSources),
							title: t("graph.sourcesHint"),
							onClick: () => {
								setShowSources((value) => !value);
							},
							children: t("graph.sources")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(twoHop),
							title: t("graph.twoHopHint"),
							onClick: () => {
								setTwoHop((value) => !value);
							},
							children: t("graph.twoHop")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(false),
							onClick: () => {
								canvasApi.current?.fit();
							},
							children: t("graph.fit")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							style: chip(false),
							onClick: onRefresh,
							children: t("graph.refresh")
						})
					]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						padding: "0 10px 4px",
						...st("muted"),
						fontSize: 11
					},
					children: [
						name,
						" · ",
						t("graph.counts", {
							pages: pageCount,
							links: linkCount
						}),
						graph.truncated ? ` · ${t("graph.truncated", { count: pageCount })}` : ""
					]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						position: "relative",
						flex: 1,
						minHeight: 160
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(GraphCanvas, {
						nodes: shown.nodes,
						edges: shown.edges,
						colorOf,
						lit,
						matches,
						selected,
						openPages,
						running: visible,
						apiRef: canvasApi,
						onHover: setHovered,
						onSelect: setSelected,
						onOpen: (node) => {
							if (node.kind === "page") onOpenPage(node.id);
							else if (node.kind === "source") onOpenSource(node);
						}
					}), selectedNode !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							position: "absolute",
							left: 8,
							right: 8,
							bottom: 8,
							padding: "8px 10px",
							borderRadius: 8,
							border: "0.5px solid var(--dsw-alias-border-l3)",
							background: "var(--dsw-alias-bg-base)",
							boxShadow: "0 4px 16px rgb(0 0 0 / 0.12)",
							display: "flex",
							flexDirection: "column",
							gap: 4
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									display: "flex",
									alignItems: "center",
									gap: 6
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
										width: 8,
										height: 8,
										borderRadius: 4,
										flex: "none",
										background: colorOf(selectedNode)
									} }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", {
										style: {
											flex: 1,
											minWidth: 0,
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap"
										},
										children: selectedNode.title
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										"aria-label": t("graph.clear"),
										title: t("graph.clear"),
										style: {
											...chip(false),
											padding: "0 6px"
										},
										onClick: () => {
											setSelected(void 0);
										},
										children: "×"
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								style: {
									...st("muted"),
									fontSize: 11,
									wordBreak: "break-all"
								},
								children: [
									selectedNode.kind === "source" ? selectedNode.resource ?? selectedNode.id : selectedNode.id,
									selectedNode.type === void 0 ? "" : ` · ${selectedNode.type}`,
									selectedNode.kind === "page" ? ` · ${t(`graph.stage.${stageKey(selectedNode)}`)}` : "",
									" · ",
									t("graph.degree", {
										out: shown.edges.filter((edge) => edge.from === selectedNode.id).length,
										in: shown.edges.filter((edge) => edge.to === selectedNode.id).length
									})
								]
							}),
							selectedNode.kind === "missing" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: st("secondary"),
								children: t("graph.missingHint")
							}),
							selectedNode.description !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: {
									...st("secondary"),
									display: "-webkit-box",
									WebkitLineClamp: 2,
									WebkitBoxOrient: "vertical",
									overflow: "hidden"
								},
								children: selectedNode.description
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: {
									display: "flex",
									gap: 6
								},
								children: [
									selectedNode.kind === "page" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
										variant: "primary",
										onClick: () => {
											onOpenPage(selectedNode.id);
										},
										children: t("graph.open")
									}),
									selectedNode.kind === "source" && selectedNode.id.startsWith("url:") && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
										onClick: () => {
											onOpenSource(selectedNode);
										},
										children: t("graph.openLink")
									}),
									selectedNode.kind === "source" && !selectedNode.id.startsWith("url:") && !selectedNode.id.startsWith("file:") && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
										onClick: () => {
											onOpenSource(selectedNode);
										},
										children: t("graph.openFile")
									})
								]
							})
						]
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						flexWrap: "wrap",
						gap: "4px 10px",
						padding: "6px 10px 8px",
						fontSize: 11,
						color: "var(--dsw-alias-label-secondary)",
						borderTop: "0.5px solid var(--dsw-alias-border-l3)"
					},
					children: [
						legend.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								display: "inline-flex",
								alignItems: "center",
								gap: 4
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
									width: 8,
									height: 8,
									borderRadius: 4,
									background: item.color
								} }),
								item.label,
								" ",
								item.count
							]
						}, item.key)),
						graph.nodes.some((node) => node.kind === "missing") && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								display: "inline-flex",
								alignItems: "center",
								gap: 4
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
								width: 8,
								height: 8,
								borderRadius: 4,
								border: "1px dashed #8a8f98",
								boxSizing: "border-box"
							} }), t("graph.missing")]
						}),
						showSources && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								display: "inline-flex",
								alignItems: "center",
								gap: 4
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
								width: 7,
								height: 7,
								background: STAGE_COLORS.source
							} }), t("graph.source")]
						}),
						openPages.size > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								display: "inline-flex",
								alignItems: "center",
								gap: 4
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
								width: 8,
								height: 8,
								borderRadius: 5,
								border: "2px solid var(--dsw-alias-brand-primary)",
								boxSizing: "border-box"
							} }), t("graph.openNow")]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							style: {
								flexBasis: "100%",
								color: "var(--dsw-alias-label-tertiary)"
							},
							children: t("graph.hint")
						})
					]
				})
			] });
		}
		/**
		* The colouring a graph opens with: by status, unless every page shares one status and the pages have several types.
		* @param nodes - the graph's nodes.
		* @returns `stage` or `type`.
		*/
		function initialColoring(nodes) {
			const pages = nodes.filter((node) => node.kind === "page");
			const stages = new Set(pages.map(stageKey));
			const types = new Set(pages.map((node) => node.type ?? ""));
			return stages.size <= 1 && types.size > 1 ? "type" : "stage";
		}
		/**
		* The canvas: simulation, drawing and pointer handling.
		* @param props - what to draw and the callbacks.
		* @returns the canvas.
		*/
		function GraphCanvas({ nodes, edges, colorOf, lit, matches, selected, openPages, running, apiRef, onHover, onSelect, onOpen }) {
			const canvasRef = (0, react.useRef)(null);
			const sim = (0, react.useRef)({
				nodes: [],
				byId: /* @__PURE__ */ new Map(),
				links: [],
				alpha: 1
			});
			const view = (0, react.useRef)({
				x: 0,
				y: 0,
				scale: 1
			});
			const size = (0, react.useRef)({
				width: 0,
				height: 0
			});
			const touched = (0, react.useRef)(false);
			const hoverRef = (0, react.useRef)(void 0);
			const frame = (0, react.useRef)(0);
			const props = (0, react.useRef)({
				colorOf,
				lit,
				matches,
				selected,
				openPages,
				edges
			});
			props.current = {
				colorOf,
				lit,
				matches,
				selected,
				openPages,
				edges
			};
			(0, react.useEffect)(() => {
				const before = new Map(sim.current.nodes.map((node) => [node.node.id, node]));
				const degree = /* @__PURE__ */ new Map();
				for (const edge of edges) {
					degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
					degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
				}
				const spread = 40 * Math.sqrt(nodes.length + 1);
				const next = nodes.map((node) => {
					const old = before.get(node.id);
					const d = degree.get(node.id) ?? 0;
					const radius = node.kind === "source" ? 3.5 : Math.min(14, 3.5 + Math.sqrt(d) * 1.6);
					if (old !== void 0) return {
						...old,
						node,
						degree: d,
						radius
					};
					const angle = seeded(node.id, 1) * Math.PI * 2;
					const r = spread * Math.sqrt(seeded(node.id, 2));
					return {
						node,
						x: Math.cos(angle) * r,
						y: Math.sin(angle) * r,
						vx: 0,
						vy: 0,
						fixed: false,
						degree: d,
						radius
					};
				});
				const byId = new Map(next.map((node, index) => [node.node.id, index]));
				const links = [];
				for (const edge of edges) {
					const a = byId.get(edge.from);
					const b = byId.get(edge.to);
					if (a !== void 0 && b !== void 0) links.push([a, b]);
				}
				const added = next.length - [...byId.keys()].filter((id) => before.has(id)).length;
				sim.current = {
					nodes: next,
					byId,
					links,
					alpha: before.size === 0 ? 1 : Math.max(sim.current.alpha, added > 0 ? .6 : .25)
				};
				if (before.size === 0) {
					for (let i = 0; i < 120 && sim.current.alpha > .02; i++) {
						tick(next, links, sim.current.alpha);
						sim.current.alpha *= .975;
					}
					touched.current = false;
				}
			}, [nodes, edges]);
			const fit = (0, react.useCallback)(() => {
				const list = sim.current.nodes;
				const { width, height } = size.current;
				if (list.length === 0 || width === 0) return;
				let minX = Infinity;
				let minY = Infinity;
				let maxX = -Infinity;
				let maxY = -Infinity;
				for (const node of list) {
					minX = Math.min(minX, node.x);
					minY = Math.min(minY, node.y);
					maxX = Math.max(maxX, node.x);
					maxY = Math.max(maxY, node.y);
				}
				const scale = Math.min(2, Math.max(.05, Math.min((width - 128) / Math.max(1, maxX - minX), (height - 60 - 14) / Math.max(1, maxY - minY))));
				view.current = {
					scale,
					x: width / 2 - (minX + maxX) / 2 * scale,
					y: (height - 14) / 2 - (minY + maxY) / 2 * scale
				};
			}, []);
			const center = (0, react.useCallback)((id) => {
				const index = sim.current.byId.get(id);
				const node = index === void 0 ? void 0 : sim.current.nodes[index];
				if (node === void 0) return;
				const { width, height } = size.current;
				const scale = Math.max(view.current.scale, 1);
				view.current = {
					scale,
					x: width / 2 - node.x * scale,
					y: height / 2 - node.y * scale
				};
				touched.current = true;
			}, []);
			(0, react.useEffect)(() => {
				apiRef.current = {
					fit: () => {
						fit();
						touched.current = true;
					},
					center
				};
				return () => {
					apiRef.current = null;
				};
			}, [
				apiRef,
				fit,
				center
			]);
			(0, react.useEffect)(() => {
				const canvas = canvasRef.current;
				const box = canvas?.parentElement;
				if (canvas === null || box === null || box === void 0) return void 0;
				const measure = () => {
					const rect = box.getBoundingClientRect();
					const ratio = window.devicePixelRatio || 1;
					size.current = {
						width: rect.width,
						height: rect.height
					};
					canvas.width = Math.max(1, Math.round(rect.width * ratio));
					canvas.height = Math.max(1, Math.round(rect.height * ratio));
					canvas.style.width = `${String(rect.width)}px`;
					canvas.style.height = `${String(rect.height)}px`;
					if (!touched.current) fit();
				};
				measure();
				const observer = new ResizeObserver(measure);
				observer.observe(box);
				return () => {
					observer.disconnect();
				};
			}, [fit]);
			(0, react.useEffect)(() => {
				if (!running) return void 0;
				let alive = true;
				const draw = () => {
					if (!alive) return;
					const s = sim.current;
					if (s.alpha > .01) {
						tick(s.nodes, s.links, s.alpha);
						s.alpha *= .985;
						if (!touched.current) fit();
					}
					paint();
					frame.current = requestAnimationFrame(draw);
				};
				const paint = () => {
					const canvas = canvasRef.current;
					const ctx = canvas?.getContext("2d");
					if (canvas === null || canvas === void 0 || ctx === null || ctx === void 0) return;
					const ratio = window.devicePixelRatio || 1;
					const { x, y, scale } = view.current;
					const { colorOf: color, lit: on, matches: found, selected: chosen, openPages: opened, edges: lines } = props.current;
					const ink = getComputedStyle(canvas).color || "#888";
					const brand = getComputedStyle(canvas).getPropertyValue("--dsw-alias-brand-primary").trim() || "#3b82f6";
					ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
					ctx.clearRect(0, 0, size.current.width, size.current.height);
					ctx.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * x, ratio * y);
					const dim = (id) => on !== void 0 && !on.has(id) || found !== void 0 && !found.has(id);
					for (const edge of lines) {
						const ai = s().byId.get(edge.from);
						const bi = s().byId.get(edge.to);
						const a = ai === void 0 ? void 0 : s().nodes[ai];
						const b = bi === void 0 ? void 0 : s().nodes[bi];
						if (a === void 0 || b === void 0) continue;
						const faded = dim(edge.from) || dim(edge.to);
						const strong = on !== void 0 && !faded;
						ctx.globalAlpha = faded ? .06 : strong ? .75 : .28;
						ctx.strokeStyle = edge.kind === "supersedes" ? STAGE_COLORS.needs_review ?? ink : edge.kind === "source" ? STAGE_COLORS.source ?? ink : ink;
						ctx.lineWidth = (strong ? 1.4 : .8) / scale;
						ctx.setLineDash(edge.kind === "supersedes" ? [5 / scale, 3 / scale] : edge.kind === "source" ? [1.5 / scale, 2.5 / scale] : []);
						ctx.beginPath();
						ctx.moveTo(a.x, a.y);
						ctx.lineTo(b.x, b.y);
						ctx.stroke();
						if (scale > .7 && !faded) {
							const dx = b.x - a.x;
							const dy = b.y - a.y;
							const d = Math.hypot(dx, dy);
							if (d > b.radius + 6) {
								const ux = dx / d;
								const uy = dy / d;
								const tipX = b.x - ux * (b.radius + 1.5);
								const tipY = b.y - uy * (b.radius + 1.5);
								const head = 5 / Math.max(scale, 1);
								ctx.setLineDash([]);
								ctx.beginPath();
								ctx.moveTo(tipX, tipY);
								ctx.lineTo(tipX - ux * head - uy * head * .6, tipY - uy * head + ux * head * .6);
								ctx.lineTo(tipX - ux * head + uy * head * .6, tipY - uy * head - ux * head * .6);
								ctx.closePath();
								ctx.fillStyle = ctx.strokeStyle;
								ctx.fill();
							}
						}
					}
					ctx.setLineDash([]);
					const few = s().nodes.length <= 12;
					for (const node of s().nodes) {
						const id = node.node.id;
						ctx.globalAlpha = dim(id) ? .15 : 1;
						const fill = color(node.node);
						ctx.beginPath();
						if (node.node.kind === "source") {
							ctx.rect(node.x - node.radius, node.y - node.radius, node.radius * 2, node.radius * 2);
							ctx.fillStyle = fill;
							ctx.fill();
						} else if (node.node.kind === "missing") {
							ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
							ctx.setLineDash([2 / scale, 2 / scale]);
							ctx.strokeStyle = fill;
							ctx.lineWidth = 1.2 / scale;
							ctx.stroke();
							ctx.setLineDash([]);
						} else {
							ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
							ctx.fillStyle = fill;
							ctx.fill();
						}
						if (opened.has(id) || id === chosen) {
							ctx.beginPath();
							ctx.arc(node.x, node.y, node.radius + 3 / scale, 0, Math.PI * 2);
							ctx.strokeStyle = id === chosen ? ink : brand;
							ctx.lineWidth = 2 / scale;
							ctx.stroke();
						}
					}
					ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
					ctx.font = "11px system-ui, sans-serif";
					ctx.textAlign = "center";
					ctx.textBaseline = "top";
					ctx.fillStyle = ink;
					const hovered = hoverRef.current;
					const rank = (node) => {
						const id = node.node.id;
						if (id === chosen) return 1e9;
						if (id === hovered) return 1e8;
						if (on?.has(id) === true || found?.has(id) === true) return 1e6 + node.degree;
						return node.degree;
					};
					const placed = [];
					for (const node of [...s().nodes].sort((a, b) => rank(b) - rank(a))) {
						const id = node.node.id;
						if (dim(id)) continue;
						const important = id === chosen || id === hovered || on?.has(id) === true || found?.has(id) === true;
						if (!few && !important && scale < .45) continue;
						const label = node.node.title.length > 24 ? `${node.node.title.slice(0, 23)}…` : node.node.title;
						const width = ctx.measureText(label).width;
						const cx = node.x * scale + x;
						const top = (node.y + node.radius) * scale + y + 2;
						const box = [
							cx - width / 2 - 2,
							top - 1,
							cx + width / 2 + 2,
							top + 13
						];
						if (!important && placed.some(([l, t, r, b]) => box[0] < r && box[2] > l && box[1] < b && box[3] > t)) continue;
						placed.push(box);
						ctx.globalAlpha = important ? 1 : .85;
						ctx.fillText(label, cx, top);
					}
					ctx.globalAlpha = 1;
				};
				const s = () => sim.current;
				frame.current = requestAnimationFrame(draw);
				return () => {
					alive = false;
					cancelAnimationFrame(frame.current);
				};
			}, [running, fit]);
			const lastClick = (0, react.useRef)(void 0);
			const drag = (0, react.useRef)(null);
			const toWorld = (clientX, clientY) => {
				const rect = canvasRef.current?.getBoundingClientRect();
				const { x, y, scale } = view.current;
				return {
					x: (clientX - (rect?.left ?? 0) - x) / scale,
					y: (clientY - (rect?.top ?? 0) - y) / scale
				};
			};
			const hit = (clientX, clientY) => {
				const point = toWorld(clientX, clientY);
				const slop = 4 / view.current.scale;
				let best;
				let bestD = Infinity;
				sim.current.nodes.forEach((node, index) => {
					const d = Math.hypot(node.x - point.x, node.y - point.y);
					if (d <= node.radius + slop && d < bestD) {
						best = index;
						bestD = d;
					}
				});
				return best;
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("canvas", {
				ref: canvasRef,
				"data-okf-graph": "",
				style: {
					position: "absolute",
					inset: 0,
					display: "block",
					cursor: "grab",
					touchAction: "none",
					color: "var(--dsw-alias-label-secondary)"
				},
				onPointerDown: (event) => {
					const index = hit(event.clientX, event.clientY);
					event.currentTarget.setPointerCapture(event.pointerId);
					drag.current = {
						kind: index === void 0 ? "pan" : "node",
						...index === void 0 ? {} : { index },
						startX: event.clientX,
						startY: event.clientY,
						moved: false,
						viewX: view.current.x,
						viewY: view.current.y
					};
				},
				onPointerMove: (event) => {
					const current = drag.current;
					if (current === null) {
						const index = hit(event.clientX, event.clientY);
						const id = index === void 0 ? void 0 : sim.current.nodes[index]?.node.id;
						if (id !== hoverRef.current) {
							hoverRef.current = id;
							onHover(id);
							event.currentTarget.style.cursor = id === void 0 ? "grab" : "pointer";
							event.currentTarget.title = id === void 0 ? "" : sim.current.nodes[index ?? -1]?.node.title ?? "";
						}
						return;
					}
					if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3) current.moved = true;
					if (!current.moved) return;
					touched.current = true;
					if (current.kind === "pan") view.current = {
						...view.current,
						x: current.viewX + event.clientX - current.startX,
						y: current.viewY + event.clientY - current.startY
					};
					else if (current.index !== void 0) {
						const node = sim.current.nodes[current.index];
						if (node !== void 0) {
							const point = toWorld(event.clientX, event.clientY);
							node.x = point.x;
							node.y = point.y;
							node.fixed = true;
							sim.current.alpha = Math.max(sim.current.alpha, .3);
						}
					}
				},
				onPointerUp: () => {
					const current = drag.current;
					drag.current = null;
					if (current === null || current.moved) return;
					const node = current.index === void 0 ? void 0 : sim.current.nodes[current.index];
					const now = Date.now();
					const last = lastClick.current;
					lastClick.current = node === void 0 ? void 0 : {
						id: node.node.id,
						at: now
					};
					if (node !== void 0 && last !== void 0 && last.id === node.node.id && now - last.at < 450) {
						lastClick.current = void 0;
						onOpen(node.node);
						return;
					}
					onSelect(node?.node.id);
				},
				onPointerCancel: () => {
					drag.current = null;
				},
				onWheel: (event) => {
					const rect = event.currentTarget.getBoundingClientRect();
					const { x, y, scale } = view.current;
					const next = Math.min(6, Math.max(.05, scale * Math.exp(-event.deltaY * .0015)));
					const px = event.clientX - rect.left;
					const py = event.clientY - rect.top;
					view.current = {
						scale: next,
						x: px - (px - x) / scale * next,
						y: py - (py - y) / scale * next
					};
					touched.current = true;
				}
			});
		}
		/**
		* The guide card's glyph: three linked nodes.
		* @param props - the size the guide asks for.
		* @returns the icon.
		*/
		function GraphGlyph({ size = 16, className }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				className,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M4.5 11.5 7.6 4.6M5 12h6.2M8.6 4.4l3 7",
						fill: "none",
						stroke: "currentColor",
						strokeWidth: "1.2",
						strokeLinecap: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "3.6",
						r: "2",
						fill: "currentColor"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "3.6",
						cy: "12",
						r: "2",
						fill: "currentColor"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "12.4",
						cy: "12",
						r: "2",
						fill: "currentColor"
					})
				]
			});
		}
		//#endregion
		//#region src/client/index.ts
		/** The `main` key of the Team Wiki page and the id of its sidebar entry. */
		const PANEL_ID = "okf-team-wiki";
		/** Files DSH's right sidebar shows as documents; any other kind is downloaded. */
		const PREVIEWED = /\.(pdf|docx?|xlsx?|pptx?|csv|tsv|png|jpe?g|gif|webp|bmp|ico|svg|html?|txt|json|ya?ml|xml)$/i;
		/** Required services: the slot registry and dictionaries. */
		const inject = ["slots", "locale"];
		/**
		* Client plugin body.
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register("okf", {
				zh,
				en
			}), "okf: dictionaries");
			const t = ctx.locale.bind("okf");
			let navigation;
			let layout;
			ctx.inject(["workspaces", "uiWorkspace"], (scope) => {
				scope.effect(() => {
					navigation = {
						workspaces: scope.workspaces,
						uiWorkspace: scope.uiWorkspace
					};
					return () => {
						navigation = void 0;
					};
				}, "okf: workspace services");
			});
			ctx.inject(["layout"], (scope) => {
				scope.effect(() => {
					layout = scope.layout;
					return () => {
						layout = void 0;
					};
				}, "okf: layout service");
			});
			let sidebar;
			const files = {
				atHost: () => {
					const kind = globalThis.__DSH_DIRECTORY_PICKER_BACKEND__?.kind;
					return kind === void 0 ? void 0 : kind === "native";
				},
				preview: (path) => {
					const sessionId = sidebar?.mounted?.getSnapshot();
					if (sidebar?.openResource === void 0 || sessionId === void 0 || !PREVIEWED.test(path)) return false;
					try {
						sidebar.openResource(sessionFileAddress(sessionId, path));
						return true;
					} catch {
						return false;
					}
				},
				download: (url, name) => {
					const link = document.createElement("a");
					link.href = url;
					link.download = name;
					document.body.append(link);
					link.click();
					link.remove();
				}
			};
			const current = () => navigation === void 0 ? void 0 : {
				...navigation,
				...layout === void 0 ? {} : { layout }
			};
			ctx.effect(() => {
				const store = createOkfStore(void 0, current, files);
				const injected = () => ({ store });
				const disposeDialog = ctx.slots.inject("shell.overlay", () => ctx.slots.register({
					name: "shell.overlay",
					id: "okf-dialog",
					locale: "okf",
					inject: injected
				}, OkfDialog));
				const disposeChip = ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
					name: "conversation.session.header.utilities",
					id: "okf-bundle",
					order: -20,
					locale: "okf",
					inject: injected
				}, SessionChip));
				const disposeComposer = ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
					name: "conversation.input.right",
					id: "okf-bundle",
					order: -20,
					locale: "okf",
					inject: () => ({
						store,
						compact: true
					})
				}, SessionChip));
				const disposeTeam = [
					ctx.slots.inject("main", () => ctx.slots.register({
						name: "main",
						key: PANEL_ID,
						locale: "okf",
						inject: injected
					}, TeamWikiPage)),
					ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
						name: "sidebar.panellist",
						id: PANEL_ID,
						order: 30,
						locale: "okf",
						label: () => t("panel")
					}, TeamWikiIcon)),
					ctx.slots.inject("shell.overlay", () => ctx.slots.register({
						name: "shell.overlay",
						id: "okf-team-pr",
						locale: "okf",
						inject: injected
					}, OpenPrDialog)),
					ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
						name: "conversation.session.header.utilities",
						id: "okf-team-pr",
						order: -21,
						locale: "okf",
						inject: injected
					}, MaintainButton)),
					ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
						name: "conversation.input.right",
						id: "okf-team-pr",
						order: -21,
						locale: "okf",
						inject: () => ({
							store,
							compact: true
						})
					}, MaintainButton))
				];
				ctx.inject(["sidebarRightTabs", "sidebarRight"], (scope) => {
					scope.effect(() => {
						sidebar = scope.sidebarRight;
						return () => {
							sidebar = void 0;
						};
					}, "okf: right sidebar service");
					scope.effect(() => scope.sidebarRightTabs.register({
						id: GRAPH_ID,
						kind: GRAPH_KIND,
						priority: "extension",
						title: () => t("graph.title"),
						guide: [{
							id: "graph",
							order: 40,
							title: () => t("graph.title"),
							description: () => t("graph.guideDescription"),
							icon: GraphGlyph
						}]
					}), "okf: wiki graph tab type");
					scope.effect(() => scope.slots.inject("sidebar.right.pane.tab", () => scope.slots.register({
						name: "sidebar.right.pane.tab",
						key: GRAPH_ID,
						locale: "okf",
						inject: () => ({
							store,
							openTabs: scope.sidebarRight.openTabs
						})
					}, GraphTab)), "okf: wiki graph tab body");
				});
				return () => {
					for (const dispose of disposeTeam.reverse()) dispose();
					disposeComposer();
					disposeChip();
					disposeDialog();
					store.dispose();
				};
			}, "okf: session chip, dialog and Team Wiki page");
		}
		//#endregion
		exports.PANEL_ID = PANEL_ID;
		exports.apply = apply;
		exports.bundleFile = bundleFile;
		exports.bundleTarget = bundleTarget;
		exports.initialColoring = initialColoring;
		exports.inject = inject;
		exports.pageOfAddress = pageOfAddress;
		exports.renderMarkdown = renderMarkdown;
		exports.sessionFileAddress = sessionFileAddress;
		exports.slugify = slugify;
		exports.stageKey = stageKey;
		exports.tick = tick;
		return module.exports;
	}
});
