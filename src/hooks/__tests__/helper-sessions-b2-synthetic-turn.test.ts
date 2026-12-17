/**
 * Agent-Spawned Sessions b2, step 3b — the synthetic-turn slot in message
 * state (§3 One slot per kind of turn, Turn anchor, How an engine-started
 * turn's end is recorded; §4 notify rows; §11 Writing a row).
 *
 * Seam (R2): the public `useAgentMessages` API. Only the ACP port is faked
 * (R4): `sendPrompt` is a promise the test answers, `isAttached` is a flag,
 * and resolver effects and notifies are fed in as `acp/` emits them through
 * `useAgent.handleSessionUpdate` (`enqueueUpdate`). Real message-sender and
 * message-state run. Assertions are on persisted message fields (R3).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type {
	ChatSession,
	EngineStopKind,
	SessionUpdate,
	TeardownCause,
	TurnStopKind,
} from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const T0 = Date.UTC(2026, 11, 13, 18, 0, 0);
const SEC = 1000;

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

type Prompt = {
	resolve: (r: { stopKind: TurnStopKind }) => void;
	reject: (e: unknown) => void;
};

function setup(opts: { attached?: boolean } = {}) {
	const prompts: Prompt[] = [];
	const sendPrompt = vi.fn(
		() =>
			new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => {
				prompts.push({ resolve, reject });
			}),
	);
	const state = { attached: opts.attached ?? false };
	const agentClient = {
		sendPrompt,
		isAttached: () => state.attached,
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const sendingHistory: boolean[] = [];
	const hook = renderHook(() => {
		const r = useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn());
		sendingHistory.push(r.isSending);
		return r;
	});
	return { ...hook, prompts, sendPrompt, sendingHistory, state };
}

type Result = { current: ReturnType<typeof useAgentMessages> };

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feed(result: Result, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) result.current.enqueueUpdate(u);
	});
	await flushBatch();
}

function send(result: Result, text = "go", extra: Record<string, unknown> = {}) {
	let p!: Promise<void>;
	act(() => {
		p = result.current.sendMessage(text, {
			vaultBasePath: "/vault",
			contextNotes: [],
			...extra,
		});
	});
	return p;
}

async function answer(prompts: Prompt[], stopKind: TurnStopKind = "endTurn") {
	await act(async () => {
		prompts[prompts.length - 1].resolve({ stopKind });
		await Promise.resolve();
	});
	await flushBatch();
}

const start = (turnId: string, extra: Partial<SessionUpdate> = {}): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "start", turnId, ...extra }) as SessionUpdate;
const endTurn = (turnId: string, stopKind?: EngineStopKind): SessionUpdate =>
	({
		type: "engine_turn_effect",
		sessionId: "s1",
		effect: "end",
		turnId,
		cause: "turn_end",
		...(stopKind ? { stopKind } : {}),
	}) as SessionUpdate;
const endBy = (turnId: string, cause: "stop" | "superseded"): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "end", turnId, cause }) as SessionUpdate;
const endTeardown = (turnId: string, teardownCause: TeardownCause): SessionUpdate =>
	({
		type: "engine_turn_effect",
		sessionId: "s1",
		effect: "end",
		turnId,
		cause: "teardown",
		teardownCause,
	}) as SessionUpdate;
const settle = (turnId: string): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "settle", turnId }) as SessionUpdate;
const chunk = (text: string): SessionUpdate => ({
	type: "agent_message_chunk",
	sessionId: "s1",
	text,
});
const tool = (id: string, status: string): SessionUpdate =>
	({ type: "tool_call", sessionId: "s1", toolCallId: id, title: id, status }) as SessionUpdate;
const notify = (
	message: string,
	notifyId: string | null,
	callerSessionId: string | null = "helper-123456789",
): SessionUpdate =>
	({
		type: "session_notification",
		sessionId: "s1",
		callerSessionId,
		severity: "info",
		message,
		notifyId,
	}) as SessionUpdate;

const anchors = (ms: ChatMessage[]) =>
	ms.filter(
		(m) =>
			m.role === "system" &&
			m.content[0]?.type === "system_note" &&
			m.content[0].noteKind === "engine_turn",
	);
const notes = (ms: ChatMessage[], kind: string) =>
	ms.filter(
		(m) => m.content[0]?.type === "system_note" && m.content[0].noteKind === kind,
	);
const toolItem = (ms: ChatMessage[], id: string) =>
	ms
		.flatMap((m) => m.content)
		.find((c) => c.type === "tool_call" && c.toolCallId === id) as
		| { status: string; interrupted?: boolean }
		| undefined;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("synthetic turn: anchor and slot", () => {
	it("a start writes one engine_turn anchor, isSending goes true, and text after it starts a new assistant message", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		const ms = result.current.messages;
		expect(anchors(ms)).toHaveLength(1);
		expect(anchors(ms)[0].sentAt).toBe(T0);
		expect(result.current.isSending).toBe(true);
		await feed(result, chunk("hello"));
		const after = result.current.messages;
		expect(after[after.length - 1].role).toBe("assistant");
		expect(after[after.length - 2].role).toBe("system");
	});

	it("the anchor's sentAt is the update's arrivedAt when it has one", async () => {
		const { result } = setup();
		await feed(result, start("t1", { arrivedAt: T0 - 5 * SEC }));
		expect(anchors(result.current.messages)[0].sentAt).toBe(T0 - 5 * SEC);
	});

	it("an end or settle for a turn the tab doesn't hold changes nothing, also twice", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		await feed(result, endTurn("other", "endTurn"), settle("other"));
		expect(result.current.isSending).toBe(true);
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		const stamped = anchors(result.current.messages)[0];
		const seq = result.current.lastTurnEnd?.seq;
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		expect(anchors(result.current.messages)[0]).toEqual(stamped);
		expect(result.current.lastTurnEnd?.seq).toBe(seq);
	});

	it("a start clears lastUserMessage, so Stop restores nothing", async () => {
		const { result, prompts } = setup();
		const p = send(result, "first");
		await flushBatch();
		await act(async () => {
			prompts[0].reject(new Error("boom"));
			await p;
		});
		expect(result.current.lastUserMessage).toBe("first");
		await feed(result, start("t1"));
		expect(result.current.lastUserMessage).toBeNull();
	});

	it("gap stamps and the ticker clock run during a synthetic turn", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		const clock = result.current.getLiveTurnClock();
		expect(clock?.promptId).toBe(anchors(result.current.messages)[0].id);
		expect(clock?.sentAt).toBe(T0);
		vi.setSystemTime(T0 + 61 * SEC);
		await feed(result, chunk("late"));
		const text = result.current.messages.at(-1)?.content[0] as { gapBefore?: boolean };
		expect(text.gapBefore).toBe(true);
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		expect(result.current.getLiveTurnClock()).toBeNull();
		expect(anchors(result.current.messages)[0].turnMs).toBe(61 * SEC);
	});

	it("clearPendingUpdates leaves isSending true while a synthetic turn is live", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => result.current.clearPendingUpdates());
		expect(result.current.isSending).toBe(true);
	});
});

describe("synthetic turn: the end table", () => {
	const rows: Array<[string, EngineStopKind | undefined, string, string]> = [
		["end_turn", "endTurn", "done", "endTurn"],
		["cancelled", "cancelled", "stopped", "cancelled"],
		["error", "error", "failed", "failed"],
		["max_tokens", "maxTokens", "done", "maxTokens"],
		["max_turn_requests", "maxRequests", "done", "maxRequests"],
		["refusal", "refusal", "done", "refusal"],
		["other value", "unknown", "done", "unknown"],
		["no stop reason", undefined, "done", "unknown"],
	];
	for (const [name, stopKind, kind, outcome] of rows) {
		it(`turn_end ${name} stamps ${kind} and records ${outcome}`, async () => {
			const { result } = setup();
			await feed(result, start("t1"));
			await feed(result, endTurn("t1", stopKind), settle("t1"));
			expect(anchors(result.current.messages)[0].turnEndKind).toBe(kind);
			expect(result.current.lastTurnEnd?.outcome).toBe(outcome);
			expect(result.current.lastTurnEnd?.errorInfo).toBeUndefined();
			expect(result.current.isSending).toBe(false);
		});
	}

	it("Stop stamps stopped, records cancelled and drops the batch", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => {
			result.current.enqueueUpdate(chunk("trailing"));
			result.current.discardPendingTurn();
		});
		await flushBatch();
		expect(anchors(result.current.messages)[0].turnEndKind).toBe("stopped");
		expect(result.current.lastTurnEnd?.outcome).toBe("cancelled");
		expect(result.current.isSending).toBe(false);
		expect(result.current.messages.some((m) => m.role === "assistant")).toBe(false);
		// The resolver's own stop end afterwards changes nothing.
		const seq = result.current.lastTurnEnd?.seq;
		await feed(result, endBy("t1", "stop"));
		expect(result.current.lastTurnEnd?.seq).toBe(seq);
	});

	it("a process exit stamps failed, records failed with no banner, and writes process_ended once", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		await feed(result, endTeardown("t1", "exited"), settle("t1"));
		expect(anchors(result.current.messages)[0].turnEndKind).toBe("failed");
		expect(result.current.lastTurnEnd?.outcome).toBe("failed");
		expect(result.current.lastTurnEnd?.errorInfo).toBeUndefined();
		expect(notes(result.current.messages, "process_ended")).toHaveLength(1);
		await feed(result, endTeardown("t1", "exited"), settle("t1"));
		expect(notes(result.current.messages, "process_ended")).toHaveLength(1);
	});

	it("an attached helper tab writes no process_ended row (its detach row says it)", async () => {
		const { result } = setup({ attached: true });
		await feed(result, start("t1"));
		await feed(result, endTeardown("t1", "exited"), settle("t1"));
		expect(anchors(result.current.messages)[0].turnEndKind).toBe("failed");
		expect(notes(result.current.messages, "process_ended")).toHaveLength(0);
	});

	it("a plugin-ended turn stamps stopped and records cancelled", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		await feed(result, endTeardown("t1", "ended-by-plugin"), settle("t1"));
		expect(anchors(result.current.messages)[0].turnEndKind).toBe("stopped");
		expect(result.current.lastTurnEnd?.outcome).toBe("cancelled");
		expect(notes(result.current.messages, "process_ended")).toHaveLength(0);
	});

	it("a replaced turn gets no stamp, its tool calls close, and isSending never drops", async () => {
		const { result, sendingHistory } = setup();
		await feed(result, start("t1"), tool("c1", "in_progress"));
		const before = sendingHistory.length;
		await feed(result, endBy("t1", "superseded"), settle("t1"), start("t2"));
		const [a1, a2] = anchors(result.current.messages);
		expect(a1.turnEndKind).toBeUndefined();
		expect(a1.turnEndedAt).toBeUndefined();
		expect(toolItem(result.current.messages, "c1")?.interrupted).toBe(true);
		expect(a2).toBeDefined();
		expect(sendingHistory.slice(before).every(Boolean)).toBe(true);
	});

	it("a completed update and the turn_end in one frame leave the call completed", async () => {
		const { result } = setup();
		await feed(result, start("t1"), tool("c1", "in_progress"));
		await feed(result, tool("c1", "completed"), endTurn("t1", "endTurn"), settle("t1"));
		const c = toolItem(result.current.messages, "c1");
		expect(c?.status).toBe("completed");
		expect(c?.interrupted).toBeUndefined();
	});

	it("a completed update and a process exit in one frame leave the call completed", async () => {
		const { result } = setup();
		await feed(result, start("t1"), tool("c1", "in_progress"));
		await feed(result, tool("c1", "completed"), endTeardown("t1", "exited"), settle("t1"));
		expect(toolItem(result.current.messages, "c1")?.interrupted).toBeUndefined();
	});
});

describe("synthetic turn: held start and resets", () => {
	it("rule 3: a start during the prompted turn is held; the prompt keeps its own stamp, then one anchor, and isSending stays true", async () => {
		const { result, prompts, sendingHistory } = setup();
		void send(result);
		await flushBatch();
		await feed(result, start("t9"));
		expect(anchors(result.current.messages)).toHaveLength(0);
		const from = sendingHistory.length;
		await answer(prompts, "endTurn");
		const ms = result.current.messages;
		const user = ms.find((m) => m.role === "user");
		expect(user?.turnEndKind).toBe("done");
		expect(anchors(ms)).toHaveLength(1);
		expect(ms.indexOf(anchors(ms)[0])).toBeGreaterThan(ms.indexOf(user!));
		expect(sendingHistory.slice(from).every(Boolean)).toBe(true);
		await feed(result, endTurn("t9", "endTurn"), settle("t9"));
		expect(result.current.isSending).toBe(false);
		expect(anchors(result.current.messages)[0].turnEndKind).toBe("done");
	});

	it("a synthetic end never stamps the user prompt or clears isSending for a prompted turn", async () => {
		const { result } = setup();
		void send(result);
		await flushBatch();
		await feed(result, endTurn("t9", "endTurn"), settle("t9"));
		expect(result.current.isSending).toBe(true);
		expect(result.current.messages.find((m) => m.role === "user")?.turnEndKind).toBeUndefined();
	});

	it("an end for a held start drops it: a wake cut short by a send leaves no anchor", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		await feed(result, start("t9"), endTurn("t9", "cancelled"), settle("t9"));
		await answer(prompts, "endTurn");
		expect(anchors(result.current.messages)).toHaveLength(0);
		expect(result.current.isSending).toBe(false);
	});

	it("New chat with a held start drops it, and no anchor appears after a later turn", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		await feed(result, start("t9"));
		act(() => result.current.clearMessages());
		await answer(prompts, "endTurn");
		expect(anchors(result.current.messages)).toHaveLength(0);
		expect(result.current.isSending).toBe(false);
	});

	it("clearMessages and setMessagesFromLocal clear a live synthetic slot", async () => {
		const a = setup();
		await feed(a.result, start("t1"));
		act(() => a.result.current.clearMessages());
		expect(a.result.current.isSending).toBe(false);
		expect(a.result.current.getLiveTurnClock()).toBeNull();

		const b = setup();
		await feed(b.result, start("t1"));
		act(() => b.result.current.setMessagesFromLocal([]));
		expect(b.result.current.isSending).toBe(false);
		await feed(b.result, endTurn("t1", "endTurn"), settle("t1"));
		expect(b.result.current.lastTurnEnd).toBeNull();
	});

	it("a start during the suppression window leaves no turn, and its end changes nothing", async () => {
		const { result } = setup();
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, start("t1"));
		act(() => result.current.setIgnoreUpdates(false));
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		expect(anchors(result.current.messages)).toHaveLength(0);
		expect(result.current.isSending).toBe(false);
		expect(result.current.lastTurnEnd).toBeNull();
	});
});

describe("sendMessage waits for a live synthetic turn", () => {
	it("a send made during a wake goes out after the wake's turn_end", async () => {
		const { result, sendPrompt } = setup();
		await feed(result, start("t1"));
		const p = send(result, "after");
		await flushBatch();
		expect(sendPrompt).not.toHaveBeenCalled();
		expect(result.current.messages.some((m) => m.role === "user")).toBe(false);
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		await flushBatch();
		expect(sendPrompt).toHaveBeenCalledTimes(1);
		const ms = result.current.messages;
		expect(ms.findIndex((m) => m.role === "user")).toBeGreaterThan(ms.indexOf(anchors(ms)[0]));
		void p;
	});

	it("a send in preparation when a wake starts goes out after the wake's turn_end", async () => {
		const { result, sendPrompt } = setup();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		(vaultAccess as unknown as { readNote: () => Promise<string> }).readNote = async () => {
			await gate;
			return "x\ny";
		};
		void send(result, "prep", { selection: { path: "a.md", fromLine: 0, toLine: 0 } });
		await flushBatch();
		await feed(result, start("t1"));
		await act(async () => {
			release();
			await Promise.resolve();
		});
		await flushBatch();
		expect(sendPrompt).not.toHaveBeenCalled();
		await feed(result, endTurn("t1", "endTurn"), settle("t1"));
		await flushBatch();
		expect(sendPrompt).toHaveBeenCalledTimes(1);
		(vaultAccess as unknown as { readNote: () => Promise<string> }).readNote = async () => "";
	});

	it("Stop during a send's wait: the send waits for the I203 gate, is sent once, and its turn ends", async () => {
		const { result, sendPrompt, prompts } = setup();
		await feed(result, start("t1"));
		void send(result, "after");
		await flushBatch();
		act(() => result.current.discardPendingTurn());
		await flushBatch();
		expect(sendPrompt).not.toHaveBeenCalled();
		await feed(result, endTurn("t1", "cancelled"), settle("t1"));
		await flushBatch();
		expect(sendPrompt).toHaveBeenCalledTimes(1);
		await answer(prompts, "endTurn");
		expect(result.current.messages.find((m) => m.role === "user")?.turnEndKind).toBe("done");
		expect(result.current.isSending).toBe(false);
	});

	it("Stop builds the I203 gate from the settle promise: trailing chunks are dropped until the turn_end", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => result.current.discardPendingTurn());
		await feed(result, chunk("late"));
		expect(result.current.messages.some((m) => m.role === "assistant")).toBe(false);
		await feed(result, endTurn("t1", "cancelled"), settle("t1"));
		await flushBatch();
		await feed(result, chunk("next"));
		expect(result.current.messages.some((m) => m.role === "assistant")).toBe(true);
	});

	it("a replacing turn_start after Stop releases the gate", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => result.current.discardPendingTurn());
		await feed(result, settle("t1"), start("t2"));
		await flushBatch();
		await feed(result, chunk("t2 text"));
		expect(result.current.messages.at(-1)?.role).toBe("assistant");
	});

	it("New chat during a send's wait drops the send and leaves no turn live", async () => {
		const { result, sendPrompt } = setup();
		await feed(result, start("t1"));
		const p = send(result, "after");
		await flushBatch();
		act(() => result.current.clearMessages());
		await act(async () => {
			await p;
		});
		expect(sendPrompt).not.toHaveBeenCalled();
		expect(result.current.messages).toHaveLength(0);
		expect(result.current.isSending).toBe(false);
	});

	it("a local restore during a send's wait drops the send", async () => {
		const { result, sendPrompt } = setup();
		await feed(result, start("t1"));
		const p = send(result, "after");
		await flushBatch();
		act(() => result.current.setMessagesFromLocal([]));
		await act(async () => {
			await p;
		});
		expect(sendPrompt).not.toHaveBeenCalled();
		expect(result.current.isSending).toBe(false);
	});

	it("a process loss during the wait returns the text to the composer and sends nothing", async () => {
		const { result, sendPrompt } = setup();
		const onDraftReturned = vi.fn();
		await feed(result, start("t1"));
		const p = send(result, "keep me", { onDraftReturned });
		await flushBatch();
		await feed(result, endTeardown("t1", "exited"), settle("t1"));
		await act(async () => {
			await p;
		});
		expect(sendPrompt).not.toHaveBeenCalled();
		expect(onDraftReturned).toHaveBeenCalledWith("keep me");
		expect(result.current.messages.some((m) => m.role === "user")).toBe(false);
	});
});

describe("notify rows", () => {
	it("one row per notify, deduped by notifyId, never deduped without one", async () => {
		const { result } = setup();
		await feed(result, notify("task A", "n1"), notify("task A", "n1"));
		await feed(result, notify("ping", null), notify("ping", null));
		const rows = result.current.messages.filter(
			(m) => m.content[0]?.type === "session_notification",
		);
		expect(rows).toHaveLength(3);
		const first = rows[0].content[0] as {
			text: string;
			callerSessionId: string | null;
			senderLabel: string;
			severity: string | null;
			notifyId: string | null;
		};
		expect(first).toMatchObject({
			text: "task A",
			callerSessionId: "helper-123456789",
			severity: "info",
			notifyId: "n1",
		});
		expect(first.senderLabel.length).toBeGreaterThan(0);
	});

	it("a notify without callerSessionId reads \"another session\" as its sender", async () => {
		const { result } = setup();
		await feed(result, notify("hi", "n1", null));
		const row = result.current.messages[0].content[0] as { senderLabel: string; callerSessionId: string | null };
		expect(row.callerSessionId).toBeNull();
		expect(row.senderLabel).toBe("another session");
	});

	it("the sender label comes from the panel's resolver: tab label, else engine title, else short ID", async () => {
		const { result } = setup();
		act(() =>
			result.current.setSenderLabelResolver({
				tabLabel: (id) => (id === "tab-holder" ? "Helper tab" : id === "titled" ? "  " : null),
				engineTitle: (id) => (id === "titled" ? "Roster title" : id === "tab-holder" ? "unused" : null),
			}),
		);
		await feed(
			result,
			notify("a", "n1", "tab-holder"),
			notify("b", "n2", "titled"),
			notify("c", "n3", "abcdef1234567"),
		);
		const labels = result.current.messages.map(
			(m) => (m.content[0] as { senderLabel: string }).senderLabel,
		);
		expect(labels).toEqual(["Helper tab", "Roster title", "abcdef12"]);
	});

	it("I429: text the agent keeps writing continues its block above a notify row", async () => {
		const { result } = setup();
		await feed(result, start("t1"), chunk("before"));
		await feed(result, notify("hi", "n1"), chunk(" after"));
		const roles = result.current.messages.map((m) => m.role);
		expect(roles).toEqual(["system", "assistant", "system"]);
		expect(result.current.messages[1].content).toMatchObject([{ type: "text", text: "before after" }]);
	});

	it("a notify row ends the assistant message once something other than text follows it", async () => {
		const { result } = setup();
		await feed(result, start("t1"), chunk("before"));
		await feed(result, notify("hi", "n1"), tool("c1", "in_progress"), chunk("after"));
		const roles = result.current.messages.map((m) => m.role);
		expect(roles).toEqual(["system", "assistant", "system", "assistant"]);
	});

	it("a notify keeps its place after updates already batched", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => {
			result.current.enqueueUpdate(chunk("first"));
			result.current.enqueueUpdate(notify("hi", "n1"));
		});
		await flushBatch();
		const roles = result.current.messages.map((m) => m.role);
		expect(roles).toEqual(["system", "assistant", "system"]);
	});

	it("notify rows are dropped in the suppression window", async () => {
		const { result } = setup();
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, notify("hi", "n1"));
		expect(result.current.messages).toHaveLength(0);
	});
});
