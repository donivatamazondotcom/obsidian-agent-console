/**
 * T6 — wikilink note references at the send seam
 * ([[Wikilink Note References in the Composer]]).
 *
 * Part 1 drives the real `useChatActions.handleSendMessage`: which references
 * become pills, which paths reach `agent.sendMessage` as `mentionPaths`, the
 * budget notice, and button sends that attach nothing. Part 2 drives the real
 * `useAgentMessages.sendMessage` → `preparePrompt` and asserts on the blocks
 * the agent receives.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Notice as ObsidianNotice } from "obsidian";

/** The test stub records every Notice it constructs. */
const Notice = ObsidianNotice as unknown as {
	instances: Array<{ message: unknown }>;
};

import { useAgentMessages, type SendMessageOptions } from "../useAgentMessages";
import { useChatActions } from "../useChatActions";
import type { PromptContent } from "../../types/chat";
import type { ContextNote } from "../../types/context";

// ── Part 1: useChatActions ────────────────────────────────────────────────

type CAParams = Parameters<typeof useChatActions>;

function deepMock(overrides: Record<string, unknown> = {}): unknown {
	const cache: Record<string, unknown> = { ...overrides };
	return new Proxy(function () {}, {
		get(_t, p: string | symbol) {
			if (typeof p === "symbol") return undefined;
			if (!(p in cache)) cache[p] = deepMock();
			return cache[p];
		},
		apply: () => undefined,
	});
}

/** A tiny vault: linkpath → file. `f/A` and `A` are the same note. */
const VAULT: Record<string, { path: string; extension: string }> = {
	A: { path: "f/A.md", extension: "md" },
	"f/A": { path: "f/A.md", extension: "md" },
	B: { path: "B.md", extension: "md" },
	Active: { path: "Active.md", extension: "md" },
	"diagram.png": { path: "diagram.png", extension: "png" },
};
for (let i = 0; i < 12; i++) VAULT[`N${i}`] = { path: `N${i}.md`, extension: "md" };

function mountActions(opts: {
	pinned?: string[];
	activeNote?: string | null;
	autoDefault?: boolean;
} = {}) {
	const sendMessage = vi.fn(
		(_content: string, _options: SendMessageOptions) => Promise.resolve(),
	);
	const getFirstLinkpathDest = vi.fn(
		(linkpath: string, _source: string) => VAULT[linkpath] ?? null,
	);
	const plugin = deepMock({
		app: deepMock({ metadataCache: deepMock({ getFirstLinkpathDest }) }),
		settings: { hasCompletedSetup: true },
	}) as CAParams[0];
	const agent = deepMock({ clearError: vi.fn(), sendMessage }) as CAParams[1];
	const sessionHistory = deepMock({ saveSessionLocally: vi.fn() }) as CAParams[2];
	const suggestions = deepMock() as CAParams[3];
	const session = { sessionId: "s1", agentId: "kiro-cli" } as unknown as CAParams[4];
	const settings = {
		activeNoteAsDefaultContext: opts.autoDefault ?? false,
	} as unknown as CAParams[6];
	const notes: ContextNote[] = (opts.pinned ?? []).map((path) => ({
		path,
		source: "user",
		seen: false,
		hydrated: false,
	}));
	const add = vi.fn((path: string, _source: string) => {
		if (notes.length >= 8 || notes.some((n) => n.path === path)) return false;
		notes.push({ path, source: "mention", seen: false, hydrated: false });
		return true;
	});
	const contextNotes = { notes: [...notes], add } as unknown as CAParams[8];

	const { result } = renderHook(() =>
		useChatActions(
			plugin,
			agent,
			sessionHistory,
			suggestions,
			session,
			[],
			settings,
			"",
			contextNotes,
			null,
			opts.activeNote ?? null,
			false,
			{ current: null } as CAParams[12],
		),
	);
	const pinnedBy = (source: string) =>
		add.mock.calls.filter((c) => c[1] === source).map((c) => c[0]);
	return { result, sendMessage, add, pinnedBy, getFirstLinkpathDest };
}

const lastOptions = (m: ReturnType<typeof mountActions>) =>
	m.sendMessage.mock.calls.at(-1)![1];

beforeEach(() => {
	Notice.instances = [];
});

describe("T6 send seam — useChatActions", () => {
	it("a bare [[A]] attaches A as a mention and reaches the agent", async () => {
		const m = mountActions();
		await act(() => m.result.current.handleSendMessage("look at [[A]]"));
		expect(m.pinnedBy("mention")).toEqual(["f/A.md"]);
		expect(lastOptions(m).mentionPaths).toEqual(["f/A.md"]);
	});

	it("resolves every reference with an empty source path", async () => {
		const m = mountActions();
		await act(() => m.result.current.handleSendMessage("[[A]] @[[B]]"));
		for (const call of m.getFirstLinkpathDest.mock.calls) {
			expect(call[1]).toBe("");
		}
	});

	it("dedupes [[A]] and [[f/A]] and skips non-markdown and unresolved links", async () => {
		const m = mountActions();
		await act(() =>
			m.result.current.handleSendMessage("[[A]] [[f/A]] [[diagram.png]] [[Nope]]"),
		);
		expect(lastOptions(m).mentionPaths).toEqual(["f/A.md"]);
		expect(Notice.instances).toHaveLength(0);
	});

	it("ignores references inside code", async () => {
		const m = mountActions();
		await act(() => m.result.current.handleSendMessage("run `[[A]]` and\n```\n@[[B]]\n```"));
		expect(m.add).not.toHaveBeenCalled();
		expect(lastOptions(m).mentionPaths).toEqual([]);
	});

	it("caps at the strip's free slots, inlines only what is pinned, and says so", async () => {
		const m = mountActions();
		const text = Array.from({ length: 10 }, (_, i) => `[[N${i}]]`).join(" ");
		await act(() => m.result.current.handleSendMessage(text));
		const paths = lastOptions(m).mentionPaths!;
		expect(paths).toHaveLength(8);
		expect(m.pinnedBy("mention")).toEqual(paths);
		expect(Notice.instances).toHaveLength(1);
		const message = String(Notice.instances[0].message);
		expect(message).toContain("8");
		expect(message).toContain("10");
	});

	it("keeps the auto-default note on a first message full of references", async () => {
		const m = mountActions({ activeNote: "Active.md", autoDefault: true });
		const text = Array.from({ length: 8 }, (_, i) => `[[N${i}]]`).join(" ");
		await act(() => m.result.current.handleSendMessage(text));
		expect(lastOptions(m).mentionPaths).toHaveLength(7);
		expect(m.pinnedBy("auto-default")).toEqual(["Active.md"]);
	});

	it("still inlines a referenced note that is already pinned", async () => {
		const m = mountActions({ pinned: ["B.md"] });
		await act(() => m.result.current.handleSendMessage("again [[B]]"));
		expect(lastOptions(m).mentionPaths).toEqual(["B.md"]);
	});

	it("a button send attaches nothing in either form", async () => {
		const m = mountActions();
		await act(() =>
			m.result.current.handleSendMessage("Selected: [[A]] @[[B]]", undefined, {
				attachReferences: false,
			}),
		);
		expect(m.add).not.toHaveBeenCalled();
		expect(lastOptions(m).mentionPaths).toEqual([]);
		expect(Notice.instances).toHaveLength(0);
	});
});

// ── Part 2: what the agent receives ─────────────────────────────────────────

type AMParams = Parameters<typeof useAgentMessages>;

function mountAgent() {
	const sent: PromptContent[][] = [];
	const agentClient = {
		sendPrompt: vi.fn(async (_sid: string, content: PromptContent[]) => {
			sent.push(content);
		}),
	} as unknown as AMParams[0];
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "off", windowsWslMode: false }),
	} as unknown as AMParams[1];
	const files = [
		{ path: "f/A.md", basename: "A", extension: "md", stat: { mtime: 0 } },
		{ path: "B.md", basename: "B", extension: "md", stat: { mtime: 0 } },
	];
	const vaultAccess = {
		getAllFiles: () => files,
		readNote: vi.fn(async (path: string) => `body of ${path}`),
	} as unknown as AMParams[2];
	const session = {
		sessionId: "s1",
		promptCapabilities: { embeddedContext: false },
		authMethods: [],
	} as unknown as AMParams[3];
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	return { hook, sent };
}

const mentioned = (content: PromptContent[]) =>
	content.flatMap((b) =>
		b.type === "text" && b.text.startsWith("<obsidian_mentioned_note")
			? [b.text]
			: [],
	);

async function sendWith(text: string, mentionPaths?: readonly string[]) {
	const { hook, sent } = mountAgent();
	await act(async () => {
		await hook.result.current.sendMessage(text, {
			vaultBasePath: "/v",
			contextNotes: [],
			mentionPaths,
		});
	});
	return mentioned(sent[0]);
}

describe("T6 what the agent receives — Channel 3", () => {
	it("inlines exactly the given mentionPaths, bare form included", async () => {
		const blocks = await sendWith("see [[A]]", ["f/A.md"]);
		expect(blocks).toHaveLength(1);
		expect(blocks[0]).toContain("body of f/A.md");
	});

	it("inlines nothing for an empty mentionPaths", async () => {
		expect(await sendWith("Selected: @[[B]]", [])).toEqual([]);
	});

	it("skips a path whose file no longer exists", async () => {
		expect(await sendWith("x", ["Gone.md"])).toEqual([]);
	});

	it("falls back to at-form parsing when mentionPaths is unset", async () => {
		const blocks = await sendWith("@[[B]] and [[A]]");
		expect(blocks).toHaveLength(1);
		expect(blocks[0]).toContain("body of B.md");
	});
});
