/**
 * I503: the tool calls a close interrupted, when a rejoin continues the
 * turn's anchor. A running call shows no time until the plugin sees it
 * finish, then ends at that time; a finish the plugin didn't see leaves no
 * duration; a status after the turn end changes nothing (Decision 12).
 *
 * Seam (R2): the public `useAgentMessages` API, with updates fed through
 * `enqueueUpdate` as the `acp/` layer emits them and the transcript carried
 * across tabs with `setMessagesFromLocal`. Only the ACP port is faked (R4).
 * The clock is faked (Date only). Assertions are on the persisted call
 * fields and the row time `deriveToolRowTime` gives (R3); expected times are
 * the clock values the test set (R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { deriveToolRowTime } from "../../resolvers/turn-activity";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, EngineTurnEffectUpdate, SessionUpdate } from "../../types/session";
import type { ChatMessage, MessageContent } from "../../types/chat";

const T0 = Date.UTC(2026, 11, 20, 17, 0, 0);
const SEC = 1000;

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => true } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "B",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}
type Tab = ReturnType<typeof setup>;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

const at = (ms: number) => vi.setSystemTime(ms);

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feed(tab: Tab, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) tab.result.current.enqueueUpdate(u);
	});
	await flushBatch();
}

const start = (turnId: string): EngineTurnEffectUpdate => ({
	type: "engine_turn_effect",
	sessionId: "B",
	effect: "start",
	turnId,
	startedAt: T0,
});
const endTurn = (turnId: string): EngineTurnEffectUpdate => ({
	type: "engine_turn_effect",
	sessionId: "B",
	effect: "end",
	turnId,
	cause: "turn_end",
	stopKind: "endTurn",
});
const teardown = (turnId: string): EngineTurnEffectUpdate => ({
	type: "engine_turn_effect",
	sessionId: "B",
	effect: "end",
	turnId,
	cause: "teardown",
	teardownCause: "ended-by-plugin",
});
const call = (id: string, fields: Record<string, unknown>): SessionUpdate =>
	({ type: "tool_call", sessionId: "B", toolCallId: id, title: "sleep", ...fields }) as SessionUpdate;
const callUpdate = (id: string, fields: Record<string, unknown>): SessionUpdate =>
	({ type: "tool_call_update", sessionId: "B", toolCallId: id, ...fields }) as SessionUpdate;

type ToolItem = Extract<MessageContent, { type: "tool_call" }>;
function callOf(messages: ChatMessage[], id: string): ToolItem {
	for (const m of messages) {
		for (const c of m.content) if (c.type === "tool_call" && c.toolCallId === id) return c;
	}
	throw new Error(`no call ${id}`);
}
const anchors = (messages: ChatMessage[]) =>
	messages.filter((m) => m.content[0]?.type === "system_note" && m.content[0].noteKind === "engine_turn");

/** First open: the turn starts, the call runs, the tab closes (teardown). */
async function firstOpenWithCall(fields: Record<string, unknown> = {}): Promise<ChatMessage[]> {
	const tab = setup();
	act(() => tab.result.current.enqueueUpdate(start("T1")));
	at(T0 + 10 * SEC);
	await feed(tab, call("c1", { status: "in_progress", ...fields }));
	at(T0 + 60 * SEC);
	act(() => tab.result.current.enqueueUpdate(teardown("T1")));
	const saved = tab.result.current.messages;
	tab.unmount();
	return saved;
}

function rejoin(saved: ChatMessage[]): Tab {
	const tab = setup();
	act(() => tab.result.current.setMessagesFromLocal(saved));
	act(() => tab.result.current.enqueueUpdate(start("T1")));
	return tab;
}

describe("I503: calls the close interrupted, after a rejoin", () => {
	it("the close interrupts the running call (the precondition)", async () => {
		const saved = await firstOpenWithCall();
		const c1 = callOf(saved, "c1");
		expect(c1.interrupted).toBe(true);
		expect(c1.endedAt).toBe(T0 + 60 * SEC);
	});

	it("a running call shows no time while live, then ends when its finish arrives", async () => {
		const tab = rejoin(await firstOpenWithCall());
		let c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.reopened).toBe(true);
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
		at(T0 + 150 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		act(() => tab.result.current.enqueueUpdate(endTurn("T1")));
		c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.interrupted).toBeUndefined();
		expect(c1.reopened).toBeUndefined();
		expect(c1.endedAt).toBe(T0 + 150 * SEC);
		expect(deriveToolRowTime(c1, "done")).toMatchObject({ kind: "finished", durationMs: 140 * SEC });
		expect(anchors(tab.result.current.messages)).toHaveLength(1);
	});

	it("a finish delivered before the start (adopt queue) shows its status with no time", async () => {
		const saved = await firstOpenWithCall();
		const tab = setup();
		act(() => tab.result.current.setMessagesFromLocal(saved));
		at(T0 + 90 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		const c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.status).toBe("completed");
		expect(c1.interrupted).toBeUndefined();
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
	});

	it("a reopened call that never reports reads Open at turn end with no duration, and a late status changes nothing", async () => {
		const tab = rejoin(await firstOpenWithCall());
		at(T0 + 150 * SEC);
		act(() => tab.result.current.enqueueUpdate(endTurn("T1")));
		let c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.reopened).toBeUndefined();
		expect(deriveToolRowTime(c1, "done")).toEqual({
			kind: "interrupted",
			label: "openAtTurnEnd",
			durationMs: null,
		});
		at(T0 + 200 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.interrupted).toBe(true);
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "done")).toEqual({
			kind: "interrupted",
			label: "openAtTurnEnd",
			durationMs: null,
		});
	});

	it("a call waiting for approval at the close gets no end time when it finishes after the rejoin", async () => {
		const tab = rejoin(await firstOpenWithCall({ requestedAt: T0 + 20 * SEC }));
		let c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.waitMs ?? 0).toBe(0);
		at(T0 + 150 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.status).toBe("completed");
		expect(c1.interrupted).toBeUndefined();
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
	});

	it("an answer seen after the rejoin adds its wait once", async () => {
		const tab = rejoin(await firstOpenWithCall({ requestedAt: T0 + 20 * SEC }));
		at(T0 + 100 * SEC);
		await feed(tab, callUpdate("c1", { answeredAt: T0 + 100 * SEC }));
		at(T0 + 150 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		const c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.waitMs).toBe(80 * SEC);
		expect(c1.endedAt).toBe(T0 + 150 * SEC);
		expect(deriveToolRowTime(c1, "done")).toMatchObject({ kind: "finished", durationMs: 60 * SEC });
	});

	it("a close while reopened, then a third rejoin, still ends the call at its finish", async () => {
		const second = rejoin(await firstOpenWithCall());
		at(T0 + 100 * SEC);
		act(() => second.result.current.enqueueUpdate(teardown("T1")));
		const saved = second.result.current.messages;
		second.unmount();
		expect(callOf(saved, "c1").reopened).toBeUndefined();
		const third = rejoin(saved);
		at(T0 + 150 * SEC);
		await feed(third, callUpdate("c1", { status: "completed" }));
		act(() => third.result.current.enqueueUpdate(endTurn("T1")));
		const c1 = callOf(third.result.current.messages, "c1");
		expect(anchors(third.result.current.messages)).toHaveLength(1);
		expect(c1.endedAt).toBe(T0 + 150 * SEC);
		expect(deriveToolRowTime(c1, "done")).toMatchObject({ kind: "finished" });
	});

	it("a waiting call reopened twice keeps a finite wait (not reduced twice)", async () => {
		const second = rejoin(await firstOpenWithCall({ requestedAt: T0 + 20 * SEC }));
		at(T0 + 100 * SEC);
		act(() => second.result.current.enqueueUpdate(teardown("T1")));
		const saved = second.result.current.messages;
		second.unmount();
		const third = rejoin(saved);
		let c1 = callOf(third.result.current.messages, "c1");
		expect(c1.waitMs ?? 0).toBe(0);
		at(T0 + 150 * SEC);
		await feed(third, callUpdate("c1", { status: "completed" }));
		c1 = callOf(third.result.current.messages, "c1");
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
	});
});

describe("I503 review: shapes the tab-close save produces", () => {
	it("a transcript saved before the close's end landed: the running call shows no clock after the rejoin", async () => {
		const first = setup();
		act(() => first.result.current.enqueueUpdate(start("T1")));
		at(T0 + 10 * SEC);
		await feed(first, call("c1", { status: "in_progress" }));
		const saved = first.result.current.messages; // the unmount flush: the teardown never commits
		first.unmount();
		at(T0 + 90 * SEC);
		const tab = rejoin(saved);
		const c1 = callOf(tab.result.current.messages, "c1");
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
		expect(anchors(tab.result.current.messages)).toHaveLength(1);
		at(T0 + 150 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		expect(callOf(tab.result.current.messages, "c1").endedAt).toBe(T0 + 150 * SEC);
	});

	it("a transcript saved before the close's end landed, with a wait open: the finish shows its status with no time", async () => {
		const first = setup();
		act(() => first.result.current.enqueueUpdate(start("T1")));
		at(T0 + 10 * SEC);
		await feed(first, call("c1", { status: "in_progress", requestedAt: T0 + 20 * SEC }));
		const saved = first.result.current.messages; // the unmount flush: the teardown never commits
		first.unmount();
		at(T0 + 90 * SEC);
		const tab = rejoin(saved);
		let c1 = callOf(tab.result.current.messages, "c1");
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
		expect(c1.waitMs ?? 0).toBe(0);
		at(T0 + 150 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.status).toBe("completed");
		expect(c1.interrupted).toBeUndefined();
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
	});

	it("a restored transcript that still carries reopened (saved mid-turn) drops it on restore", async () => {
		const second = rejoin(await firstOpenWithCall());
		const saved = second.result.current.messages; // saved while reopened
		second.unmount();
		expect(callOf(saved, "c1").reopened).toBe(true);
		const tab = setup();
		act(() => tab.result.current.setMessagesFromLocal(saved));
		expect(callOf(tab.result.current.messages, "c1").reopened).toBeUndefined();
		at(T0 + 120 * SEC);
		await feed(tab, callUpdate("c1", { status: "completed" }));
		const c1 = callOf(tab.result.current.messages, "c1");
		expect(c1.endedAt).toBeUndefined();
		expect(c1.interrupted).toBe(true);
	});

	it("a close while reopened, then a finish in the adopt queue before the third start, shows the status with no time", async () => {
		const second = rejoin(await firstOpenWithCall());
		at(T0 + 100 * SEC);
		act(() => second.result.current.enqueueUpdate(teardown("T1")));
		const saved = second.result.current.messages;
		second.unmount();
		const third = setup();
		act(() => third.result.current.setMessagesFromLocal(saved));
		at(T0 + 120 * SEC);
		await feed(third, callUpdate("c1", { status: "completed" }));
		act(() => third.result.current.enqueueUpdate(start("T1")));
		const c1 = callOf(third.result.current.messages, "c1");
		expect(c1.status).toBe("completed");
		expect(c1.interrupted).toBeUndefined();
		expect(c1.endedAt).toBeUndefined();
		expect(deriveToolRowTime(c1, "live")).toEqual({ kind: "none" });
	});
});

describe("I503: when the anchor is not reused", () => {
	it("same tab: a kept user chunk after the anchor makes a later start write a new anchor", async () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		act(() => tab.result.current.enqueueUpdate(endTurn("T1")));
		await feed(tab, { type: "user_message_chunk", sessionId: "B", text: "next" } as SessionUpdate);
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		expect(anchors(tab.result.current.messages)).toHaveLength(2);
	});

	it("a user prompt after the anchor makes a later start write a new anchor", async () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		act(() => tab.result.current.enqueueUpdate(endTurn("T1")));
		await feed(tab, {
			type: "user_message_chunk",
			sessionId: "B",
			text: "next",
		} as SessionUpdate);
		const saved = tab.result.current.messages;
		tab.unmount();
		const again = rejoin(saved);
		expect(anchors(again.result.current.messages)).toHaveLength(2);
	});

	it("same tab: a second start for the same turn reuses the anchor without a restore", () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		act(() => tab.result.current.enqueueUpdate(teardown("T1")));
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		expect(anchors(tab.result.current.messages)).toHaveLength(1);
		expect(anchors(tab.result.current.messages)[0].turnEndKind).toBeUndefined();
	});

	it("after New chat, a start writes a fresh anchor", () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		act(() => tab.result.current.enqueueUpdate(teardown("T1")));
		act(() => tab.result.current.clearMessages());
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		expect(anchors(tab.result.current.messages)).toHaveLength(1);
	});
});

describe("I503: a held start", () => {
	it("a start held behind the user's prompt writes a new anchor after that turn ends", async () => {
		const saved = await firstOpenWithCall();
		let resolvePrompt: ((r: { stopKind: "endTurn" }) => void) | null = null;
		const agentClient = {
			sendPrompt: vi.fn(
				() =>
					new Promise((res) => {
						resolvePrompt = res;
					}),
			),
			isAttached: () => true,
		} as unknown as AcpClient;
		const settingsAccess = {
			getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
		} as unknown as ISettingsAccess;
		const session = {
			sessionId: "B",
			authMethods: [],
			promptCapabilities: { embeddedContext: true, image: false, audio: false },
		} as unknown as ChatSession;
		const tab = renderHook(() =>
			useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
		);
		act(() => tab.result.current.setMessagesFromLocal(saved));
		act(() => {
			void tab.result.current.sendMessage("go", {
				vaultBasePath: "/vault",
				contextNotes: [],
				isFirstMessage: false,
			});
		});
		await flushBatch();
		act(() => tab.result.current.enqueueUpdate(start("T1")));
		expect(anchors(tab.result.current.messages)).toHaveLength(1);
		await act(async () => {
			resolvePrompt?.({ stopKind: "endTurn" });
			await Promise.resolve();
		});
		await flushBatch();
		const msgs = tab.result.current.messages;
		expect(anchors(msgs)).toHaveLength(2);
		const userIdx = msgs.findIndex((m) => m.role === "user");
		const lastAnchorIdx = msgs.lastIndexOf(anchors(msgs)[1]);
		expect(userIdx).toBeGreaterThan(-1);
		expect(lastAnchorIdx).toBeGreaterThan(userIdx);
	});
});
