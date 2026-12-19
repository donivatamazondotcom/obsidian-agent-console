/**
 * I459 C3: where a tool result's `resource_link` goes when the user
 * clicks it. A `file://` URI or absolute path under the vault opens the
 * note in Obsidian; `http(s)` opens in the browser; anything else is shown
 * as text and never opened. Nothing is fetched.
 *
 * Outcome asserted: the Obsidian / window call that happens on click
 * (openLinkText with the vault-relative path, window.open with the URL),
 * or that nothing happens.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {
		getBasePath() {
			return "/Users/me/vault";
		}
	},
}));

import { FileSystemAdapter, type App } from "obsidian";
import { openResourceLink, resolveResourceLink } from "../resource-link";

function makeApp() {
	const openLinkText = vi.fn(() => Promise.resolve());
	const app = {
		vault: { adapter: new FileSystemAdapter() },
		workspace: { openLinkText },
	} as unknown as App;
	return { app, openLinkText };
}

describe("I459 C3: resolveResourceLink", () => {
	const root = "/Users/me/vault";

	it("maps a file:// URI under the vault to its vault-relative path", () => {
		expect(resolveResourceLink("file:///Users/me/vault/Notes/My%20Note.md", root)).toEqual({
			kind: "note",
			path: "Notes/My Note.md",
		});
	});

	it("maps an absolute path under the vault", () => {
		expect(resolveResourceLink("/Users/me/vault/a.md", root)).toEqual({ kind: "note", path: "a.md" });
	});

	it("maps a Windows file URI under a Windows vault", () => {
		expect(resolveResourceLink("file:///C:/Vault/Daily/x.md", "C:\\Vault")).toEqual({
			kind: "note",
			path: "Daily/x.md",
		});
	});

	it("treats http and https as external", () => {
		expect(resolveResourceLink("https://example.com/a?b=1", root)).toEqual({
			kind: "external",
			url: "https://example.com/a?b=1",
		});
		expect(resolveResourceLink("HTTP://example.com", root).kind).toBe("external");
	});

	it("shows a path outside the vault, another scheme or a prefix sibling as text", () => {
		expect(resolveResourceLink("file:///etc/passwd", root).kind).toBe("none");
		expect(resolveResourceLink("/Users/me/vault-other/a.md", root).kind).toBe("none");
		expect(resolveResourceLink("javascript:alert(1)", root).kind).toBe("none");
		expect(resolveResourceLink("mcp://server/res", root).kind).toBe("none");
		expect(resolveResourceLink("/Users/me/vault/a.md", null).kind).toBe("none");
	});
});

describe("I459 C3: openResourceLink", () => {
	afterEach(() => vi.restoreAllMocks());

	it("opens a vault path as a note", () => {
		const { app, openLinkText } = makeApp();
		const open = vi.spyOn(window, "open").mockImplementation(() => null);
		expect(openResourceLink(app, "file:///Users/me/vault/a.md")).toBe(true);
		expect(openLinkText).toHaveBeenCalledWith("a.md", "", false);
		expect(open).not.toHaveBeenCalled();
	});

	it("opens http externally", () => {
		const { app, openLinkText } = makeApp();
		const open = vi.spyOn(window, "open").mockImplementation(() => null);
		expect(openResourceLink(app, "https://example.com/")).toBe(true);
		expect(open).toHaveBeenCalledWith("https://example.com/", "_blank");
		expect(openLinkText).not.toHaveBeenCalled();
	});

	it("does nothing for other schemes", () => {
		const { app, openLinkText } = makeApp();
		const open = vi.spyOn(window, "open").mockImplementation(() => null);
		expect(openResourceLink(app, "javascript:alert(1)")).toBe(false);
		expect(open).not.toHaveBeenCalled();
		expect(openLinkText).not.toHaveBeenCalled();
	});
});
