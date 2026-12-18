/**
 * Where a tool result's `resource_link` goes when the user clicks it
 * (I459 C3, #386).
 *
 * - a `file://` URI or absolute path under the vault root → the note, via
 *   `workspace.openLinkText` (the sanctioned way to open a vault file)
 * - `http(s)` → the browser, via `window.open(uri, "_blank")` as the chat
 *   panel's shared links do
 * - anything else (a path outside the vault, `mcp://`, `javascript:`, …)
 *   → shown as text, never opened
 *
 * Nothing is fetched: a link is something the user may click, never
 * loaded by the plugin.
 */

import { FileSystemAdapter, type App } from "obsidian";

export type ResourceLinkTarget =
	| { kind: "note"; path: string }
	| { kind: "external"; url: string }
	| { kind: "none" };

/** Pure: classify a link URI against the vault root (null = no vault root). */
export function resolveResourceLink(
	uri: string,
	vaultRoot: string | null,
): ResourceLinkTarget {
	if (/^https?:\/\//i.test(uri)) return { kind: "external", url: uri };

	let absolute: string | null = null;
	if (/^file:\/\//i.test(uri)) {
		try {
			absolute = decodeURIComponent(new URL(uri).pathname);
		} catch {
			return { kind: "none" };
		}
		// file:///C:/x → C:/x
		if (/^\/[A-Za-z]:\//.test(absolute)) absolute = absolute.slice(1);
	} else if (uri.startsWith("/") || /^[A-Za-z]:[\\/]/.test(uri)) {
		absolute = uri;
	}
	if (absolute === null || !vaultRoot) return { kind: "none" };

	const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
	const root = norm(vaultRoot);
	const path = norm(absolute);
	// Windows drive letters and paths compare case-insensitively.
	const windows = /^[A-Za-z]:\//.test(root);
	const under = windows
		? path.toLowerCase().startsWith(root.toLowerCase() + "/")
		: path.startsWith(root + "/");
	if (!under) return { kind: "none" };
	const rel = path.slice(root.length + 1);
	if (rel.split("/").includes("..")) return { kind: "none" };
	return { kind: "note", path: rel };
}

/** The vault's root folder on disk, or null when the adapter has none. */
export function vaultRootOf(app: App): string | null {
	const adapter = app.vault.adapter;
	return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
}

/** Open a link as `resolveResourceLink` classifies it. True when it opened. */
export function openResourceLink(
	app: App,
	uri: string,
	vaultRoot: string | null = vaultRootOf(app),
): boolean {
	const target = resolveResourceLink(uri, vaultRoot);
	if (target.kind === "note") {
		void app.workspace.openLinkText(target.path, "", false);
		return true;
	}
	if (target.kind === "external") {
		window.open(target.url, "_blank");
		return true;
	}
	return false;
}
