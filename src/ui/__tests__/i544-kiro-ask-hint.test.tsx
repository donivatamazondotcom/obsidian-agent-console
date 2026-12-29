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
import type { ChatMessage, MessageContent, PermissionOption } from "../../types/chat";
import { applySingleUpdate } from "../../services/message-state";
import { PermissionManager } from "../../acp/permission-handler";
import { REVIEW_ID, reviewRequest } from "../../acp/__tests__/i549-fixtures";
import type { SessionUpdate } from "../../types/session";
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
	{ optionId: "b", name: "Always allow", kind: "allow_always", scopeOffer: { workspace: true, resource: "npm test", pattern: "npm test *" } },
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

function card(store: KiroAskHintStore | undefined, content: ToolCall, tab: Tab = { kiroEngine: "v3", modeId: "my-agent" }) {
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
			"Kiro asks because no rule in your Kiro agent allows this tool. To stop asking, choose Always allow, or list this tool in your Kiro agent's allowedTools. Or turn on Auto-allow permissions in Settings.",
		);
		const link = line.querySelector("a")!;
		expect(link.textContent).toBe("How to stop prompts");
		expect(link.getAttribute("href")).toBe(
			"https://donivatamazondotcom.github.io/obsidian-agent-console/agent-setup/kiro-cli#permission-prompts",
		);
		expect(line.textContent).toContain("Got it");
		cleanup();
		const v2 = render(card(store, call(), { kiroEngine: "v2", modeId: "my-agent" }));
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

// Delta 12/28: where Always allow can only last this chat for this exact
// file (no vault sent, no pattern), the line doesn't promise it, on every
// waiting card (I546: each one shows its buttons).
describe("I544 P3: Always allow that lasts one chat", () => {
	const ask = (id: string, root?: string) => ({
		sessionId: "s1",
		toolCall: { toolCallId: id, title: `Reading /private/tmp/${id}.md`, status: "pending" },
		options: [
			{ optionId: "accept", name: "Allow", kind: "allow_once" },
			{ optionId: "always", name: "Always allow", kind: "allow_always" },
			{ optionId: "reject", name: "Deny", kind: "reject_once" },
		],
		_meta: {
			kiro: {
				consent: {
					capability: "fs_read",
					resource: `/private/tmp/${id}.md`,
					askType: "implicit",
					...(root ? { workspaceRoot: root } : {}),
				},
			},
		},
	});
	/** The last permission request the manager emitted for this tool call. */
	const latest = (updates: SessionUpdate[], id: string) => {
		const all = updates.filter(
			(x) =>
				(x.type === "tool_call" || x.type === "tool_call_update") &&
				(x as { toolCallId?: string }).toolCallId === id &&
				(x as { permissionRequest?: unknown }).permissionRequest,
		) as Extract<SessionUpdate, { type: "tool_call" }>[];
		return all[all.length - 1].permissionRequest!;
	};

	it("the second waiting card for a /private/tmp read still drops 'choose Always allow'", () => {
		const updates: SessionUpdate[] = [];
		const manager = new PermissionManager({ onSessionUpdate: (x) => updates.push(x) }, () => false);
		void manager.request(ask("a") as never);
		void manager.request(ask("b") as never);
		manager.respond(latest(updates, "a").requestId, "accept");
		const second = latest(updates, "b");
		expect(second.isActive).not.toBe(false);
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call({ toolCallId: "b" }, second.options, { requestId: second.requestId })));
		const text = hint(r.container)!.textContent!;
		expect(text).toContain("To stop asking, list this tool in your Kiro agent's allowedTools.");
		expect(text).not.toContain("Always allow");
	});

	it("a shell ask with a pattern but no workspace root drops it too (the step offers only this chat)", () => {
		const updates: SessionUpdate[] = [];
		const manager = new PermissionManager({ onSessionUpdate: (x) => updates.push(x) }, () => false);
		const shell = {
			...ask("d"),
			_meta: { kiro: { consent: { capability: "shell", resource: "npm run build", askType: "implicit" } } },
		};
		void manager.request(shell as never);
		const req = latest(updates, "d");
		expect(req.options.find((o) => o.kind === "allow_always")?.scopeOffer?.pattern).toBe("npm run *");
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call({ toolCallId: "d" }, req.options, { requestId: req.requestId })));
		expect(hint(r.container)!.textContent).not.toContain("Always allow");
	});

	it("a card whose ask names a workspace root keeps 'choose Always allow'", () => {
		const updates: SessionUpdate[] = [];
		const manager = new PermissionManager({ onSessionUpdate: (x) => updates.push(x) }, () => false);
		void manager.request(ask("c", "/vault") as never);
		const req = latest(updates, "c");
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call({ toolCallId: "c" }, req.options, { requestId: req.requestId })));
		expect(hint(r.container)!.textContent).toContain("choose Always allow");
	});
});

// Round 2 M1: the hint line sits beside the option row, so it returns focus
// to the composer itself when the card goes away while focus is on it (I545).
describe("I544 P3: focus when the card goes away from the hint line", () => {
	const COMPOSER = "textarea.agent-client-chat-input-textarea";
	function View({ store, req }: { store: KiroAskHintStore; req: Record<string, unknown> }) {
		return (
			<div className="agent-client-chat-view-container">
				{card(store, call({ toolCallId: "tc-f" }, ALWAYS, req))}
				<textarea className="agent-client-chat-input-textarea" />
			</div>
		);
	}
	const flushFrame = () =>
		act(async () => {
			await new Promise<void>((r) => window.requestAnimationFrame(() => r()));
		});

	it("answered through props while How to stop prompts has focus: the composer gets focus", async () => {
		const store = createKiroAskHintStore(memoryStorage());
		const { container, rerender } = render(<View store={store} req={{}} />);
		hint(container)!.querySelector("a")!.focus();
		rerender(<View store={store} req={{ selectedOptionId: "a", isActive: false }} />);
		await flushFrame();
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("cancelled while Got it has focus: the composer gets focus", async () => {
		const store = createKiroAskHintStore(memoryStorage());
		const { container, rerender } = render(<View store={store} req={{}} />);
		hint(container)!.querySelector<HTMLButtonElement>("button")!.focus();
		rerender(<View store={store} req={{ isCancelled: true }} />);
		await flushFrame();
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});
});

describe("deriveKiroAskHintTab", () => {
	it("is Kiro only when the tab launched kiro-cli, and flags the bundled default agent", () => {
		expect(deriveKiroAskHintTab({}).isKiro).toBe(false);
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "my-agent" })).toEqual({ isKiro: true, onDefaultAgent: false, autoAllowOn: false });
		expect(deriveKiroAskHintTab({ kiroEngine: "v2", modeId: "vibe" }).onDefaultAgent).toBe(true);
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "kiro_default" }).onDefaultAgent).toBe(true);
	});
});

// Rebase review (onto I549) M1: Kiro's end-of-turn Review changes card is
// decided by the Autopilot chip, so nothing the line says would stop it.
// Rows go through applySingleUpdate, the path the chat uses.
describe("I544 P3: no line on Kiro's Review changes card", () => {
	function rowsFor(requests: unknown[]) {
		const updates: SessionUpdate[] = [];
		const manager = new PermissionManager({ onSessionUpdate: (x) => updates.push(x) }, () => false);
		for (const r of requests) void manager.request(r as never);
		const index = new Map<string, number>();
		let messages: ChatMessage[] = [];
		for (const u of updates) messages = applySingleUpdate(messages, u, index);
		return messages.flatMap((m) => m.content).filter((c): c is ToolCall => c.type === "tool_call");
	}
	const plain = (id: string) => {
		const req = reviewRequest();
		return { ...req, toolCall: { ...req.toolCall, toolCallId: id }, _meta: { kiro: {} } };
	};

	it("the Review changes row renders without the hint line", () => {
		const [row] = rowsFor([reviewRequest()]);
		expect(row.kiroTurnApproval).toBe(true);
		const r = render(card(createKiroAskHintStore(memoryStorage()), row));
		expect(r.container.textContent).toContain("Accept changes");
		expect(hint(r.container)).toBeNull();
	});

	it("an ordinary Kiro ask keeps the line and stores false, not undefined", () => {
		const [row] = rowsFor([plain("plain")]);
		expect(row.kiroTurnApproval).toBe(false);
		const r = render(card(createKiroAskHintStore(memoryStorage()), row));
		expect(hint(r.container)).not.toBeNull();
	});

	it("a later ordinary ask on the same call replaces the flag", () => {
		const first = reviewRequest();
		const again = { ...plain(REVIEW_ID) };
		const rows = rowsFor([first, again]).filter((c) => c.toolCallId === REVIEW_ID);
		expect(rows).toHaveLength(1);
		expect(rows[0].kiroTurnApproval).toBe(false);
	});

	it("a later update without the flag keeps it", () => {
		const updates: SessionUpdate[] = [];
		const manager = new PermissionManager({ onSessionUpdate: (x) => updates.push(x) }, () => false);
		void manager.request(reviewRequest() as never);
		const index = new Map<string, number>();
		let messages: ChatMessage[] = [];
		for (const u of updates) messages = applySingleUpdate(messages, u, index);
		messages = applySingleUpdate(
			messages,
			{ type: "tool_call_update", sessionId: "s", toolCallId: REVIEW_ID, status: "in_progress" } as SessionUpdate,
			index,
		);
		const row = messages
			.flatMap((m) => m.content)
			.find((c): c is ToolCall => c.type === "tool_call" && c.toolCallId === REVIEW_ID)!;
		expect(row.kiroTurnApproval).toBe(true);
	});
});
