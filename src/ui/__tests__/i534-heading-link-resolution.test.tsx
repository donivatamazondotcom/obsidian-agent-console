/**
 * I534 — a chat wikilink with a heading or block subpath must not be marked
 * `.is-unresolved` when its note exists.
 *
 * `MarkdownRenderer.render` puts the full linktext in `data-href`
 * (`Note#Heading`, `Note#^block`, `#Heading`), but
 * `metadataCache.getFirstLinkpathDest` takes a linkpath (the file part only).
 * The fix strips the subpath with Obsidian's `getLinkpath` before resolving,
 * while click and hover keep passing the full linktext so Obsidian scrolls to
 * the heading and Page Preview shows the section.
 */

import { describe, it, expect, vi } from "vitest";
import * as React from "react";
import { render, act } from "@testing-library/react";

import { FileSystemAdapter } from "obsidian";
import { MarkdownRenderer } from "../shared/MarkdownRenderer";
import type AgentClientPlugin from "../../plugin";

const ACTIVE_PATH = "folder/Active Note.md";

vi.mock("obsidian", () => ({
	MarkdownRenderer: {
		render: vi.fn((_app: unknown, text: string, el: HTMLElement) => {
			// One internal link per line; `data-href` is the linktext exactly as
			// the programmatic render API emits it (alias already stripped).
			for (const href of text.split("\n")) {
				const a = el.ownerDocument.createElement("a");
				a.className = "internal-link";
				a.setAttribute("data-href", href);
				a.textContent = href;
				el.appendChild(a);
			}
			return Promise.resolve();
		}),
	},
	// Obsidian boundary: linktext → linkpath (file part before `#`).
	getLinkpath: vi.fn((linktext: string) => {
		const hash = linktext.indexOf("#");
		return hash === -1 ? linktext : linktext.slice(0, hash);
	}),
	Component: class {
		load() {}
		unload() {}
	},
	FileSystemAdapter: class {
		getBasePath() {
			return "/mock/vault";
		}
	},
	Platform: { isWin: false },
	Keymap: { isModEvent: vi.fn(() => false) },
	setTooltip: vi.fn(),
}));

/**
 * The cache knows one note, "Target Note" (also by its vault path). Like Obsidian, an empty linkpath
 * resolves to the source note itself (verified live 2026-12-22:
 * `getFirstLinkpathDest("", src)` → src, `getFirstLinkpathDest("", "")` → null).
 * Anything carrying a `#` is not a linkpath and does not resolve.
 */
function makePlugin(activePath: string | null = ACTIVE_PATH) {
	const openLinkText = vi.fn();
	const trigger = vi.fn();
	// The effect reads the vault base only from a real FileSystemAdapter.
	const adapter = new (FileSystemAdapter as unknown as new () => object)();
	const plugin = {
		app: {
			vault: { adapter },
			metadataCache: {
				getFirstLinkpathDest: (lp: string, sp: string) => {
					if (lp === "Target Note" || lp === "real/Target Note.md")
						return { path: "real/Target Note.md" };
					if (lp === "" && sp) return { path: sp };
					return null;
				},
			},
			workspace: {
				openLinkText,
				trigger,
				getActiveFile: () => (activePath ? { path: activePath } : null),
			},
		},
		settings: { windowsWslMode: false },
	} as unknown as AgentClientPlugin;
	return { plugin, openLinkText, trigger };
}

async function flushMicrotasks() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

async function renderLinks(text: string, activePath: string | null = ACTIVE_PATH) {
	const ctx = makePlugin(activePath);
	const { container } = await act(async () =>
		render(<MarkdownRenderer text={text} plugin={ctx.plugin} />),
	);
	await flushMicrotasks();
	const links = Array.from(
		container.querySelectorAll<HTMLAnchorElement>("a.internal-link"),
	);
	const unresolved = (href: string) =>
		links
			.find((a) => a.getAttribute("data-href") === href)!
			.classList.contains("is-unresolved");
	return { ...ctx, links, unresolved };
}

describe("I534 — heading and block links resolve like the bare note", () => {
	it("does not mark Note#Heading, Note#^block or Note as unresolved", async () => {
		const { unresolved } = await renderLinks(
			["Target Note", "Target Note#Human judgment pass", "Target Note#^abc123"].join("\n"),
		);
		expect(unresolved("Target Note")).toBe(false);
		expect(unresolved("Target Note#Human judgment pass")).toBe(false);
		expect(unresolved("Target Note#^abc123")).toBe(false);
	});

	it("still marks a heading link to a missing note as unresolved", async () => {
		const { unresolved } = await renderLinks("Zzz Missing#Heading");
		expect(unresolved("Zzz Missing#Heading")).toBe(true);
	});

	it("resolves a bare #Heading against the active note, like reading view", async () => {
		const { unresolved } = await renderLinks("#Some heading");
		expect(unresolved("#Some heading")).toBe(false);
	});

	it("marks a bare #Heading unresolved when no note is active", async () => {
		const { unresolved } = await renderLinks("#Some heading", null);
		expect(unresolved("#Some heading")).toBe(true);
	});

	it("a link with % neither throws nor stops styling later heading links", async () => {
		const { links, unresolved, openLinkText, trigger } = await renderLinks(
			["50% rollout", "Target Note#H", "Zzz Missing"].join("\n"),
		);
		expect(unresolved("Target Note#H")).toBe(false);
		// The loop kept going past the `%` link: a later dead link is still marked.
		expect(unresolved("Zzz Missing")).toBe(true);
		expect(unresolved("50% rollout")).toBe(true);
		const pct = links[0];
		await act(async () => {
			pct.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
			pct.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(openLinkText).toHaveBeenCalledTimes(1);
		expect(openLinkText.mock.calls[0][0]).toBe("50% rollout");
		const hover = trigger.mock.calls.find((c) => c[0] === "hover-link");
		expect(hover?.[1].linktext).toBe("50% rollout");
	});

	it("an absolute vault path with a heading resolves, hovers and opens as vault linktext", async () => {
		const abs = "/mock/vault/real/Target Note.md#H";
		const { links, unresolved, openLinkText, trigger } = await renderLinks(abs);
		expect(unresolved(abs)).toBe(false);
		await act(async () => {
			links[0].dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
			links[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(openLinkText.mock.calls[0][0]).toBe("real/Target Note.md#H");
		const hover = trigger.mock.calls.find((c) => c[0] === "hover-link");
		expect(hover?.[1].linktext).toBe("real/Target Note.md#H");
	});

	it("an absolute path outside the vault is dead: unresolved, no open, no hover", async () => {
		const abs = "/elsewhere/X.md";
		const { links, unresolved, openLinkText, trigger } = await renderLinks(abs);
		expect(unresolved(abs)).toBe(true);
		await act(async () => {
			links[0].dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
			links[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(openLinkText).not.toHaveBeenCalled();
		expect(trigger.mock.calls.some((c) => c[0] === "hover-link")).toBe(false);
	});

	it("a vault-rooted path (/real/Target Note.md#H) resolves, hovers and opens like Obsidian", async () => {
		// Obsidian reads a leading `/` as the vault root when the note exists
		// (probed live 2026-12-22: getFirstLinkpathDest("/I534/I534 Target.md") → the note).
		const rooted = "/real/Target Note.md#H";
		const { links, unresolved, openLinkText, trigger } = await renderLinks(rooted);
		expect(unresolved(rooted)).toBe(false);
		await act(async () => {
			links[0].dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
			links[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(openLinkText.mock.calls[0][0]).toBe("real/Target Note.md#H");
		const hover = trigger.mock.calls.find((c) => c[0] === "hover-link");
		expect(hover?.[1].linktext).toBe("real/Target Note.md#H");
	});

	it("clicking and hovering a heading link pass the full linktext", async () => {
		const { links, openLinkText, trigger } = await renderLinks(
			"Target Note#Human judgment pass",
		);
		const link = links[0];
		await act(async () => {
			link.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
			link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(openLinkText).toHaveBeenCalledTimes(1);
		expect(openLinkText.mock.calls[0][0]).toBe("Target Note#Human judgment pass");
		expect(openLinkText.mock.calls[0][1]).toBe(ACTIVE_PATH);
		const hover = trigger.mock.calls.find((c) => c[0] === "hover-link");
		expect(hover?.[1].linktext).toBe("Target Note#Human judgment pass");
	});
});
