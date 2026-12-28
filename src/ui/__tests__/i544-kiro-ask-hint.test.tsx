/**
 * I544 P3 (variant A): a waiting Kiro approval card says why Kiro asks and
 * how to stop it, until the user clicks Got it. Rendered through
 * `ToolCallBlock` (the card the chat shows), with the tab facts the chat
 * panel provides and a plugin-level store over stubbed local storage.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import { KiroAskHintContext } from "../kiro-ask-hint-context";
import { deriveKiroAskHintTab } from "../../resolvers/kiro-ask-hint";
import {
	KIRO_ASK_HINT_KEY,
	createKiroAskHintStore,
	type KiroAskHintStore,
} from "../../services/kiro-ask-hint-store";
import type { MessageContent, PermissionOption } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

function memoryStorage(initial: Record<string, unknown> = {}) {
	const data: Record<string, unknown> = { ...initial };
	return {
		data,
		loadLocalStorage: (k: string) => data[k] ?? null,
		saveLocalStorage: (k: string, v: unknown) => {
			data[k] = v;
		},
	};
}

const pluginWith = (store: KiroAskHintStore | undefined) =>
	({
		app: { vault: { adapter: {} } },
		settings: { displaySettings: { showEmojis: true } },
		mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
		kiroAskHint: store,
	}) as unknown as AgentClientPlugin;

const ALWAYS: PermissionOption[] = [
	{ optionId: "a", name: "Allow", kind: "allow_once" },
	{ optionId: "b", name: "Always allow", kind: "allow_always", scopeOffer: { workspace: true, resource: "npm test", pattern: "npm *" } },
	{ optionId: "c", name: "Deny", kind: "reject_once" },
];
const ONCE: PermissionOption[] = [
	{ optionId: "a", name: "Allow", kind: "allow_once" },
	{ optionId: "c", name: "Deny", kind: "reject_once" },
];

function call(over: Partial<ToolCall> = {}, options = ALWAYS, req: Record<string, unknown> = {}): ToolCall {
	return {
		type: "tool_call",
		toolCallId: `tc-${Math.random()}`,
		title: "npm test",
		status: "pending",
		kind: "execute",
		permissionRequest: { requestId: "r1", options, isActive: true, ...req },
		...over,
	} as ToolCall;
}

type Tab = { kiroEngine?: "v2" | "v3"; modeId?: string };

function card(store: KiroAskHintStore | undefined, content: ToolCall, tab: Tab = { kiroEngine: "v3", modeId: "auto-sa" }) {
	const value = deriveKiroAskHintTab(tab);
	return (
		<KiroAskHintContext.Provider value={value}>
			<ToolCallBlock content={content} plugin={pluginWith(store)} onApprovePermission={vi.fn().mockResolvedValue(undefined)} />
		</KiroAskHintContext.Provider>
	);
}

const hint = (root: ParentNode) => root.querySelector(".agent-client-permission-kiro-hint");

afterEach(() => cleanup());

describe("I544 P3: why Kiro asks", () => {
	it("shows on a waiting Kiro V3 card and a V2 card, with the docs link and Got it", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const v3 = render(card(store, call()));
		const line = hint(v3.container)!;
		expect(line.textContent).toContain(
			"Kiro asks because Auto-allow doesn't cover Kiro. To stop asking, choose Always allow, or list this tool in your Kiro agent's allowedTools.",
		);
		const link = line.querySelector("a")!;
		expect(link.textContent).toBe("How to stop prompts");
		expect(link.getAttribute("href")).toBe(
			"https://donivatamazondotcom.github.io/obsidian-agent-console/agent-setup/kiro-cli#permission-prompts",
		);
		expect(line.textContent).toContain("Got it");
		cleanup();
		const v2 = render(card(store, call(), { kiroEngine: "v2", modeId: "auto-sa" }));
		expect(hint(v2.container)).not.toBeNull();
	});

	it("isn't on the scope step, an answered or cancelled card, or another agent's card", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const step = render(card(store, call()));
		fireEvent.click(step.getByText("Always allow"));
		expect(hint(step.container)).toBeNull();
		cleanup();
		const answered = render(card(store, call({}, ALWAYS, { selectedOptionId: "a" })));
		expect(hint(answered.container)).toBeNull();
		cleanup();
		const cancelled = render(card(store, call({}, ALWAYS, { isCancelled: true })));
		expect(hint(cancelled.container)).toBeNull();
		cleanup();
		const claude = render(card(store, call(), { modeId: "default" }));
		expect(hint(claude.container)).toBeNull();
		cleanup();
		const claudeSub = render(card(store, call({ askedBy: "sub-1" }), {}));
		expect(hint(claudeSub.container)).toBeNull();
	});

	it("drops 'choose Always allow, or' when no option is allow_always", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call({ title: "Create local session" }, ONCE)));
		const text = hint(r.container)!.textContent!;
		expect(text).toContain("To stop asking, list this tool in your Kiro agent's allowedTools.");
		expect(text).not.toContain("Always allow");
	});

	it("names the helper's agent on a helper's ask", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call({ askedBy: "helper-1" })));
		expect(hint(r.container)!.textContent).toContain(
			"To stop asking, choose Always allow, or list this tool in the Kiro agent this helper runs.",
		);
	});

	it("says to create an agent on a tab running Kiro's default agent", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call(), { kiroEngine: "v3", modeId: "kiro_default" }));
		expect(hint(r.container)!.textContent).toContain(
			"To stop asking, choose Always allow, or create your own Kiro agent and list this tool in its allowedTools.",
		);
	});

	it("Got it hides the line on every card in two tabs and focuses that card's first option", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const tabA = render(card(store, call()));
		const tabB = render(card(store, call({ title: "Writing Draft.md", kind: "edit" })));
		expect(hint(tabA.container)).not.toBeNull();
		expect(hint(tabB.container)).not.toBeNull();
		const gotIt = Array.from(hint(tabB.container)!.querySelectorAll("button")).find((b) => b.textContent === "Got it")!;
		act(() => {
			fireEvent.click(gotIt);
		});
		expect(hint(tabA.container)).toBeNull();
		expect(hint(tabB.container)).toBeNull();
		const first = tabB.container.querySelector(".agent-client-permission-option");
		expect(document.activeElement).toBe(first);
		expect(first?.textContent).toBe("Allow");
	});

	it("stays hidden after a remount (local storage keeps the flag)", () => {
		const storage = memoryStorage();
		act(() => createKiroAskHintStore(storage).dismiss());
		expect(storage.data[KIRO_ASK_HINT_KEY]).toBe(true);
		const r = render(card(createKiroAskHintStore(storage), call()));
		expect(hint(r.container)).toBeNull();
	});

	it("a storage event from another window hides it", () => {
		const storage = memoryStorage();
		const store = createKiroAskHintStore(storage);
		const r = render(card(store, call()));
		expect(hint(r.container)).not.toBeNull();
		storage.data[KIRO_ASK_HINT_KEY] = true;
		act(() => store.onStorage(`app-id-${KIRO_ASK_HINT_KEY}`));
		expect(hint(r.container)).toBeNull();
	});
});

describe("deriveKiroAskHintTab", () => {
	it("is Kiro only when the tab launched kiro-cli, and flags the bundled default agent", () => {
		expect(deriveKiroAskHintTab({}).isKiro).toBe(false);
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "auto-sa" })).toEqual({ isKiro: true, onDefaultAgent: false });
		expect(deriveKiroAskHintTab({ kiroEngine: "v2", modeId: "vibe" }).onDefaultAgent).toBe(true);
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "kiro_default" }).onDefaultAgent).toBe(true);
	});
});
