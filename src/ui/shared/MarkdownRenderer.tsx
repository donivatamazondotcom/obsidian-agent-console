import * as React from "react";
const { useRef, useEffect } = React;
import {
	Component,
	FileSystemAdapter,
	getLinkpath,
	MarkdownRenderer as ObsidianMarkdownRenderer,
	Platform,
	setTooltip,
} from "obsidian";
import { convertWslPathToWindows } from "../../utils/platform";
import { isAbsolutePath } from "../../utils/paths";
import { deriveNewLeaf, HOVER_LINK_SOURCE } from "../../utils/link-leaf";
import type AgentClientPlugin from "../../plugin";
import { revealSessionTab } from "../helper-link-ports";

/**
 * I534: `data-href` holds raw linktext, so `decodeURIComponent` throws on a
 * bare `%` (`[[50% rollout]]`). Fall back to the raw text instead of letting
 * the throw stop the dead-link loop or swallow a click.
 */
function safeDecode(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/** I422 §3: the helper a session-ID code span names, or null to keep it. */
export type ResolveSessionName = (token: string) => { id: string; name: string } | null;

/**
 * I422 §3: replace each inline `code` (not `pre code`) that names a session
 * the tab knows with an inline link showing the helper's name. Runs on the
 * staged element before the swap; skipped when the text has no `sess_`.
 */
function applySessionNames(
	staging: HTMLElement,
	text: string,
	resolve: ResolveSessionName,
	plugin: AgentClientPlugin,
	openRef?: { current: ((sessionId: string) => void) | undefined },
): void {
	if (!text.includes("sess_")) return;
	staging.querySelectorAll("code").forEach((code) => {
		if (code.closest("pre, a")) return;
		const hit = resolve((code.textContent ?? "").trim());
		if (!hit) return;
		const link = createEl("a", { cls: "agent-client-session-ref", text: hit.name });
		link.setAttribute("href", "#");
		// The raw ID stays reachable in the tooltip (I199: no `title` attribute).
		setTooltip(link, `${hit.name} (${hit.id})`);
		link.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			// I420 part 1 §4: open a closed chat too, when the panel offers it.
			const open = openRef?.current;
			if (open) open(hit.id);
			else revealSessionTab(plugin, hit.id);
		});
		// A middle click would open `#`; the target is a chat tab, not a URL.
		link.addEventListener("auxclick", (e) => {
			e.preventDefault();
			e.stopPropagation();
		});
		code.replaceWith(link);
	});
}

interface MarkdownRendererProps {
	text: string;
	plugin: AgentClientPlugin;
	/**
	 * I422 §3: session IDs in code spans render as helper names. Read
	 * through a ref when the markdown renders, so a new identity never
	 * re-renders the message (names freeze until its text changes).
	 */
	resolveSessionName?: ResolveSessionName;
	/** I422 §1: runs synchronously right after the rendered content is swapped in. */
	onRendered?: (el: HTMLElement) => void;
	/**
	 * I420 part 1 §4: a session-name link's click reveals or opens that chat.
	 * Kept in a ref and read inside the click handler (bound once per render
	 * of the text); without it the link only reveals an open tab.
	 */
	revealOrOpenSession?: (sessionId: string) => void;
}

export function MarkdownRenderer({
	text,
	plugin,
	resolveSessionName,
	onRendered,
	revealOrOpenSession,
}: MarkdownRendererProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const resolveRef = useRef(resolveSessionName);
	resolveRef.current = resolveSessionName;
	const onRenderedRef = useRef(onRendered);
	onRenderedRef.current = onRendered;
	const openRef = useRef(revealOrOpenSession);
	openRef.current = revealOrOpenSession;

	useEffect(() => {
		const el = containerRef.current;
		if (!el) return;

		// Create a temporary component for the markdown renderer lifecycle
		const component = new Component();
		component.load();

		// Resolve links relative to the active file so an ambiguous basename
		// resolves the same way it would from that note (C). Chat has no
		// backing file of its own; the active file is the natural source.
		const sourcePath = plugin.app.workspace.getActiveFile()?.path ?? "";

		const vaultBasePath =
			plugin.app.vault.adapter instanceof FileSystemAdapter
				? plugin.app.vault.adapter.getBasePath()
				: null;

		// Prepare normalized vault base path for comparison (forward slashes)
		const isWslMode = Platform.isWin && plugin.settings.windowsWslMode;
		const normalizedVaultBase = vaultBasePath
			? vaultBasePath.replace(/\\/g, "/").replace(/\/+$/, "")
			: null;

		// I534: one conversion from `data-href` to the vault linktext that
		// openLinkText, hover-link and the dead-link marker all use. Agents
		// also write absolute file paths (WSL `/mnt/…` on Windows); a path in
		// the vault becomes vault-relative, a path outside it returns null.
		const toVaultLinktext = (raw: string): string | null => {
			let href = safeDecode(raw);
			if (isWslMode && href.startsWith("/mnt/")) {
				href = convertWslPathToWindows(href);
			}
			const normalized = href.replace(/\\/g, "/");
			if (
				normalizedVaultBase &&
				normalized.startsWith(normalizedVaultBase + "/")
			) {
				return normalized.slice(normalizedVaultBase.length + 1);
			}
			if (!isAbsolutePath(href)) return href;
			// Obsidian reads a leading `/` as the vault root
			// (`[x](/Folder/Note.md)`), so keep that reading when the vault
			// has the note; any other absolute path is outside the vault.
			if (normalized.startsWith("/")) {
				const rooted = normalized.slice(1);
				const linkpath = getLinkpath(rooted);
				const dest = plugin.app.metadataCache?.getFirstLinkpathDest?.(
					linkpath,
					"",
				);
				// Keep the file the vault-root lookup found, plus the subpath,
				// so the active note can't redirect the click or the marker.
				if (dest) return dest.path + rooted.slice(linkpath.length);
			}
			return null;
		};

		// Render into a detached staging element, then swap atomically once
		// the async render completes (I176 / #251). Emptying `el` up front and
		// rendering into it directly collapses the container height to ~0
		// between clear and render completion; during streaming that feeds the
		// ResizeObserver in use-auto-scroll-pin a rapid shrink→grow oscillation
		// and the pin logic fights itself (violent jumping between the top of
		// the response and the bottom). With the staging swap, the live
		// container's height only ever grows or stays the same mid-stream.
		//
		// Note: `MarkdownRenderer.render` does NOT run the reading-view
		// post-processor that marks dead links `.is-unresolved` (verified: the
		// programmatic API leaves them as plain `a.internal-link`). So after
		// the swap, resolve each internal link against the metadata cache and
		// add `.is-unresolved` ourselves to restore native styling. Click
		// behavior is left entirely to Obsidian (openLinkText creates a
		// missing note, exactly like reading view).
		const staging = createDiv({ cls: "markdown-rendered" });

		let cancelled = false;
		void ObsidianMarkdownRenderer.render(
			plugin.app,
			text,
			staging,
			sourcePath,
			component,
		).then(() => {
			if (cancelled) return;
			const resolve = resolveRef.current;
			if (resolve) applySessionNames(staging, text, resolve, plugin, openRef);
			// Atomic swap in one mutation: standard DOM `replaceChildren`
			// avoids both the Obsidian-only `empty()` dependency and any
			// empty-container intermediate state.
			el.classList.add("markdown-rendered");
			el.replaceChildren(...Array.from(staging.childNodes));
			onRenderedRef.current?.(el);
			// Best-effort styling only — skip if the resolver isn't available
			// rather than risk throwing or marking everything unresolved.
			const cache = plugin.app.metadataCache;
			if (!cache || typeof cache.getFirstLinkpathDest !== "function")
				return;
			el.querySelectorAll("a.internal-link").forEach((a) => {
				const href = a.getAttribute("data-href");
				if (!href) return;
				// A path outside the vault opens nothing, so it is dead.
				const linktext = toVaultLinktext(href);
				// I534: the cache resolves a linkpath, not linktext
				// (`Note#Heading`, `#Heading`), so strip the subpath first.
				// An empty linkpath resolves to `sourcePath`, like reading view.
				const dest =
					linktext === null
						? null
						: cache.getFirstLinkpathDest(getLinkpath(linktext), sourcePath);
				if (!dest) a.classList.add("is-unresolved");
			});
		});

		const handleInternalLinkClick = (e: MouseEvent) => {
			// Only act on left-click (0) and middle-click (1). Right-click (2)
			// arrives via `auxclick`; leave it untouched so the default context
			// menu still appears (custom link context menu is out of scope here).
			if (e.button !== 0 && e.button !== 1) return;
			const target = e.target as HTMLElement;
			const link = target.closest("a.internal-link");
			if (link) {
				e.preventDefault();
				const rawHref = link.getAttribute("data-href");
				const linktext = rawHref ? toVaultLinktext(rawHref) : null;
				// Absolute path outside the vault — ignore.
				if (linktext !== null) {
					// Modifier/middle-click → target pane; plain click → false
					// (honors the global alwaysOpenInNewTab setting).
					void plugin.app.workspace.openLinkText(
						linktext,
						sourcePath,
						deriveNewLeaf(e),
					);
				}
			}
		};
		// Page Preview integration (A): dispatch `hover-link` so the core
		// Page Preview plugin shows the file popover (and the "hold Mod to
		// open" hint) for chat links, matching native editor behavior. The
		// view registers as a hover source under HOVER_LINK_SOURCE in
		// plugin.ts; the `source` here must match that id.
		const handleInternalLinkHover = (e: MouseEvent) => {
			const target = e.target as HTMLElement;
			const link = target.closest("a.internal-link");
			if (!link) return;
			const raw = link.getAttribute("data-href");
			const linktext = raw ? toVaultLinktext(raw) : null;
			if (linktext === null) return;
			plugin.app.workspace.trigger("hover-link", {
				event: e,
				source: HOVER_LINK_SOURCE,
				hoverParent: { hoverPopover: null },
				targetEl: link,
				linktext,
				sourcePath,
			});
		};

		el.addEventListener("click", handleInternalLinkClick);
		// `auxclick` carries middle-click (and right-click, which the handler
		// ignores). Required because `click` never fires for the middle button.
		el.addEventListener("auxclick", handleInternalLinkClick);
		el.addEventListener("mouseover", handleInternalLinkHover);

		return () => {
			cancelled = true;
			el.removeEventListener("click", handleInternalLinkClick);
			el.removeEventListener("auxclick", handleInternalLinkClick);
			el.removeEventListener("mouseover", handleInternalLinkHover);
			component.unload();
		};
	}, [text, plugin]);

	return (
		<div
			ref={containerRef}
			className="agent-client-markdown-text-renderer"
		/>
	);
}
