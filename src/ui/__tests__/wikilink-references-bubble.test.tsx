/**
 * T7 — the user bubble renders both reference forms
 * ([[Wikilink Note References in the Composer]]). Harness copied from the
 * I94 test below.
 *
 * I94 (part C) — a `@[[mention]]` whose basename is ambiguous (two notes share
 * the name) must resolve via `metadataCache.getFirstLinkpathDest(name,
 * sourcePath)` — Obsidian's sanctioned resolver — not `getMarkdownFiles()
 * .find(basename === name)`, which returns an arbitrary first match.
 */

import { describe, it, expect, vi } from "vitest";
import * as React from "react";
import { render, act } from "@testing-library/react";

import { MessageBubble } from "../MessageBubble";
import type { ChatMessage } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

const ACTIVE_PATH = "src/Active.md";
const CORRECT = "correct/Dup.md";
const WRONG = "wrong/Dup.md";

vi.mock("obsidian", () => ({
	MarkdownRenderer: { render: vi.fn() },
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
	Notice: class {
		constructor(_m: string) {}
	},
	setIcon: vi.fn(),
}));

function makePlugin(openLinkText: ReturnType<typeof vi.fn>) {
	return {
		app: {
			vault: {
				adapter: { getBasePath: () => "/mock/vault" },
				// First match is the WRONG one — the old .find() path would pick it.
				getMarkdownFiles: () => [
					{ basename: "Dup", path: WRONG },
					{ basename: "Dup", path: CORRECT },
				],
			},
			metadataCache: {
				getFirstLinkpathDest: (_lp: string, _sp: string) => ({
					path: CORRECT,
					extension: "md",
				}),
			},
			workspace: {
				openLinkText,
				getActiveFile: () => ({ path: ACTIVE_PATH }),
			},
		},
		settings: {
			windowsWslMode: false,
			displaySettings: { showEmojis: false },
		},
	} as unknown as AgentClientPlugin;
}

function userMessage(text: string): ChatMessage {
	return {
		id: "m1",
		role: "user",
		content: [{ type: "text", text }],
		timestamp: new Date(),
	};
}


function pluginWith(resolve: (lp: string, sp: string) => unknown) {
	const plugin = makePlugin(vi.fn()) as unknown as {
		app: { metadataCache: { getFirstLinkpathDest: unknown } };
	};
	plugin.app.metadataCache.getFirstLinkpathDest = vi.fn(resolve);
	return plugin as unknown as AgentClientPlugin;
}

const NOTES: Record<string, { path: string; extension: string }> = {
	A: { path: "A.md", extension: "md" },
};

async function renderText(text: string, plugin = pluginWith((lp) => NOTES[lp] ?? null)) {
	const { container } = await act(async () =>
		render(<MessageBubble message={userMessage(text)} plugin={plugin} />),
	);
	return {
		chips: Array.from(container.querySelectorAll(".agent-client-text-mention")).map(
			(el) => el.textContent,
		),
		text: container.querySelector(".agent-client-text-with-mentions")?.textContent,
		plugin,
	};
}

describe("T7 TextWithMentions — both forms", () => {
	it("renders a resolved bare link as a chip without @", async () => {
		const out = await renderText("see [[A]] now");
		expect(out.chips).toEqual(["A"]);
		expect(out.text).toBe("see A now");
	});

	it("shows the alias of [[A|B]]", async () => {
		expect((await renderText("[[A|Bee]]")).chips).toEqual(["Bee"]);
	});

	it("keeps the at-form chip as @A", async () => {
		expect((await renderText("@[[A]]")).chips).toEqual(["@A"]);
	});

	it("keeps the ! of an embed as text", async () => {
		const out = await renderText("![[A]]");
		expect(out.chips).toEqual(["A"]);
		expect(out.text).toBe("!A");
	});

	it("renders an unresolved bare link exactly as typed", async () => {
		const out = await renderText("see [[Nope]]");
		expect(out.chips).toEqual([]);
		expect(out.text).toBe("see [[Nope]]");
	});

	it("keeps everything inside an unresolved at-form, as before", async () => {
		const out = await renderText("@[[Missing#H|x]]");
		expect(out.chips).toEqual([]);
		expect(out.text).toBe("@Missing#H|x");
	});

	it("renders references in code as text", async () => {
		const out = await renderText("run `[[A]]`");
		expect(out.chips).toEqual([]);
		expect(out.text).toBe("run `[[A]]`");
	});

	it("resolves with an empty source path", async () => {
		const resolve = vi.fn((lp: string, _sp: string) => NOTES[lp] ?? null);
		await renderText("[[A]] @[[A]]", pluginWith(resolve));
		expect(resolve.mock.calls.every((c) => c[1] === "")).toBe(true);
	});
});
