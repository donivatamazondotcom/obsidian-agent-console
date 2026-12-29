/**
 * I544 P5 option (a) item 5: a waiting Kiro card's line is picked from Kiro's
 * measured reason (`kiroAsk`, set by the permission manager's request row and
 * carried by message-state), and the "turn on Auto-allow" clause shows only
 * while Auto-allow is off and the card offers a one-time allow. While it is
 * on, the held lines (the agent config's own `ask`, Kiro's own config files)
 * ignore Got it. Rendered through `ToolCallBlock` with the tab facts the chat
 * panel provides.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import type * as acp from "@agentclientprotocol/sdk";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import { KiroAskHintContext } from "../kiro-ask-hint-context";
import { deriveKiroAskHintTab } from "../../resolvers/kiro-ask-hint";
import { createKiroAskHintStore, type KiroAskHintStore } from "../../services/kiro-ask-hint-store";
import type { ChatMessage, KiroAsk, MessageContent, PermissionOption } from "../../types/chat";
import { applySingleUpdate } from "../../services/message-state";
import { PermissionManager } from "../../acp/permission-handler";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

function memoryStorage() {
	const data: Record<string, unknown> = {};
	return {
		loadLocalStorage: (k: string) => data[k] ?? null,
		saveLocalStorage: (k: string, v: unknown) => {
			data[k] = v;
		},
	};
}

const pluginWith = (store: KiroAskHintStore) =>
	({
		app: { vault: { adapter: {} } },
		settings: { displaySettings: { showEmojis: true } },
		mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
		kiroAskHint: store,
	}) as unknown as AgentClientPlugin;

const ONCE: PermissionOption[] = [
	{ optionId: "a", name: "Allow", kind: "allow_once" },
	{ optionId: "c", name: "Deny", kind: "reject_once" },
];
const NO_ONCE: PermissionOption[] = [
	{ optionId: "b", name: "Always allow", kind: "allow_always" },
	{ optionId: "c", name: "Deny", kind: "reject_once" },
];

function call(kiroAsk: KiroAsk | undefined, options = ONCE): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "tc-1",
		title: "run",
		status: "pending",
		kind: "execute",
		...(kiroAsk ? { kiroAsk } : {}),
		permissionRequest: { requestId: "r1", options, isActive: true },
	} as ToolCall;
}

function card(store: KiroAskHintStore, content: ToolCall, autoAllowOn: boolean) {
	const value = deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "my-agent", autoAllowOn });
	return (
		<KiroAskHintContext.Provider value={value}>
			<ToolCallBlock content={content} plugin={pluginWith(store)} onApprovePermission={vi.fn().mockResolvedValue(undefined)} />
		</KiroAskHintContext.Provider>
	);
}

const line = (root: ParentNode) => root.querySelector(".agent-client-permission-kiro-hint")?.textContent ?? null;
const CLAUSE = "To stop asking, turn on Auto-allow permissions in Settings.";

afterEach(() => cleanup());

describe("I544 P5: card lines by Kiro's measured reason", () => {
	const cases: [KiroAsk, string][] = [
		["askRule", "Kiro asks because your Kiro agent's config says to ask for this. Auto-allow doesn't answer these."],
		["protectedPath", "Kiro asks before its own tools change its config files. Auto-allow doesn't answer these."],
		["spawn", `Kiro asks before each helper starts. ${CLAUSE}`],
		["notSaveable", `Kiro asks because it can't save a rule for this command. ${CLAUSE}`],
		["kiroOwn", `Kiro asks for this by its own rule. ${CLAUSE}`],
		["other", CLAUSE],
	];
	it.each(cases)("%s with Auto-allow off", (ask, text) => {
		const r = render(card(createKiroAskHintStore(memoryStorage()), call(ask), false));
		expect(line(r.container)).toContain(text);
		if (ask === "askRule" || ask === "protectedPath") expect(line(r.container)).not.toContain("turn on Auto-allow");
		if (ask === "notSaveable") expect(line(r.container)).not.toMatch(/allowedTools|Always allow/);
	});

	it("noRule and no reason (V2): today's stop sentence plus the Or clause", () => {
		for (const ask of ["noRule", undefined] as const) {
			const r = render(card(createKiroAskHintStore(memoryStorage()), call(ask), false));
			expect(line(r.container)).toContain(
				"Kiro asks because no rule in your Kiro agent allows this tool. To stop asking, list this tool in your Kiro agent's allowedTools. Or turn on Auto-allow permissions in Settings.",
			);
			cleanup();
		}
	});

	it("no clause while Auto-allow is on, or when no one-time allow is offered", () => {
		const on = render(card(createKiroAskHintStore(memoryStorage()), call("spawn", NO_ONCE), true));
		expect(line(on.container)).toBe(
			"Kiro asks before each helper starts. Auto-allow answers only with a one-time allow, which this request doesn't offer. How to stop prompts · Got it",
		);
		cleanup();
		const off = render(card(createKiroAskHintStore(memoryStorage()), call("spawn", NO_ONCE), false));
		expect(line(off.container)).not.toContain("turn on Auto-allow");
		expect(line(off.container)).not.toContain("one-time allow, which");
	});

	it("while Auto-allow is on, the held lines still show after Got it; with it off, Got it hides them", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const first = render(card(store, call("noRule"), false));
		fireEvent.click(first.getByText("Got it"));
		expect(line(first.container)).toBeNull();
		cleanup();
		const held = render(card(store, call("askRule"), true));
		expect(line(held.container)).toContain("Auto-allow doesn't answer these.");
		cleanup();
		const heldOff = render(card(store, call("askRule"), false));
		expect(line(heldOff.container)).toBeNull();
		cleanup();
		const other = render(card(store, call("noRule"), true));
		expect(line(other.container)).toBeNull();
	});

	it("the clause leaves a waiting card when Auto-allow turns on", () => {
		const store = createKiroAskHintStore(memoryStorage());
		const r = render(card(store, call("notSaveable"), false));
		expect(line(r.container)).toContain(CLAUSE);
		r.rerender(card(store, call("notSaveable"), true));
		expect(line(r.container)).not.toContain("turn on Auto-allow");
	});
});

describe("I544 P5: kiroAsk travels from the request row through message-state", () => {
	it("an askRule request shows the held line; a later update without it keeps it; a re-ask replaces it", async () => {
		const updates: SessionUpdate[] = [];
		// Off, so the re-ask is shown too (on would answer the noRule one).
		const m = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => false);
		const req = (consent: Record<string, unknown>) =>
			({
				sessionId: "S",
				toolCall: { toolCallId: "t1", title: "post", status: "pending" },
				options: [
					{ optionId: "a", name: "Allow", kind: "allow_once" },
					{ optionId: "c", name: "Deny", kind: "reject_once" },
				],
				_meta: { kiro: { toolId: "mcp_post", consent } },
			}) as unknown as acp.RequestPermissionRequest;
		void m.request(req({ askType: "explicit", source: "agent-profile", alwaysAllowUnavailableReason: "ask_rule" }));
		const index = new Map<string, number>();
		let messages: ChatMessage[] = [];
		for (const u of updates) messages = applySingleUpdate(messages, u, index);
		messages = applySingleUpdate(messages, { type: "tool_call_update", sessionId: "S", toolCallId: "t1", status: "pending" } as never, index);
		const find = () =>
			messages.flatMap((msg) => msg.content).find((c) => c.type === "tool_call" && c.toolCallId === "t1") as ToolCall;
		expect(find().kiroAsk).toBe("askRule");
		const r = render(card(createKiroAskHintStore(memoryStorage()), find(), true));
		expect(line(r.container)).toContain("your Kiro agent's config says to ask");
		cleanup();
		// A re-ask of the same call with another reason replaces it.
		const before = updates.length;
		void m.request(req({ askType: "implicit" }));
		for (const u of updates.slice(before)) messages = applySingleUpdate(messages, u, index);
		await act(async () => {});
		expect(find().kiroAsk).toBe("noRule");
	});
});

describe("I544 P5 code review L2 and L6", () => {
	it("while Auto-allow is on, a held line has no Got it button (it wouldn't hide the line)", () => {
		const r = render(card(createKiroAskHintStore(memoryStorage()), call("askRule"), true));
		expect(r.container.querySelector(".agent-client-permission-kiro-hint-dismiss")).toBeNull();
		expect(line(r.container)).toContain("How to stop prompts");
		cleanup();
		const off = render(card(createKiroAskHintStore(memoryStorage()), call("askRule"), false));
		expect(off.container.querySelector(".agent-client-permission-kiro-hint-dismiss")).not.toBeNull();
	});

	it("the tab facts carry Auto-allow from the chip state (ChatPanel passes autoAllowChip.show)", () => {
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "my-agent", autoAllowOn: true }).autoAllowOn).toBe(true);
		expect(deriveKiroAskHintTab({ kiroEngine: "v3", modeId: "my-agent" }).autoAllowOn).toBe(false);
	});

	it("a Kiro row with no consent record carries kiroAsk none, so it replaces an earlier reason", async () => {
		const updates: SessionUpdate[] = [];
		const m = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => false);
		void m.request({
			sessionId: "S",
			toolCall: { toolCallId: "t9", title: "x", status: "pending" },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
			_meta: { kiro: { toolId: "run_command" } },
		} as unknown as acp.RequestPermissionRequest);
		const row = updates.find((u) => u.type === "tool_call") as SessionUpdate & { kiroAsk?: string };
		expect(row.kiroAsk).toBe("none");
	});
});
