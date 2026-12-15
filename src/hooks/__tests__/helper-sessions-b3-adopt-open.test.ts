/**
 * Agent-Spawned Sessions b3, commit 4: an on-demand helper tab's open turn
 * (T28c, the tab half). A load that ends inside the helper's open turn
 * starts the synthetic turn with the replayed prompt's message ID: no
 * anchor, the clock from the turn's `turn_start`, and the end stamp on the
 * replayed user message. Seam and fakes as in the b2 synthetic-turn tests.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §2
 * step 5.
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


const replayedUser = (text: string, messageId: string): SessionUpdate =>
	({ type: "user_message_chunk", sessionId: "s1", text, messageId, replayed: true }) as SessionUpdate;

describe("T28c: an adopted open turn takes the replayed prompt", () => {
	it("a replayed user chunk's message ID becomes the user message's ID", async () => {
		const { result } = setup();
		await feed(result, replayedUser("first", "m-1"), replayedUser(" part", "m-1"));
		const users = result.current.messages.filter((m) => m.role === "user");
		expect(users).toHaveLength(1);
		expect(users[0].id).toBe("m-1");
	});

	it("a start with promptId writes no anchor, runs from startedAt, and its end stamps the replayed prompt once", async () => {
		const { result } = setup();
		await feed(result, replayedUser("second", "m-2"), chunk("partial"));
		await feed(result, start("t2", { promptId: "m-2", startedAt: T0 - 30 * SEC } as Partial<SessionUpdate>));
		expect(anchors(result.current.messages)).toHaveLength(0);
		expect(result.current.isSending).toBe(true);
		expect(result.current.getLiveTurnClock()).toMatchObject({ promptId: "m-2" });
		vi.setSystemTime(T0 + 5 * SEC);
		await feed(result, endTurn("t2", "endTurn"), settle("t2"));
		const prompt = result.current.messages.find((m) => m.id === "m-2");
		expect(prompt?.turnEndedAt).toBe(T0 + 5 * SEC);
		expect(result.current.isSending).toBe(false);
		expect(result.current.messages.filter((m) => m.turnEndedAt != null)).toHaveLength(1);
	});

	it("a start with startedAt and no promptId writes the anchor at startedAt", async () => {
		const { result } = setup();
		await feed(result, start("t2", { startedAt: T0 - 10 * SEC } as Partial<SessionUpdate>));
		expect(anchors(result.current.messages)).toHaveLength(1);
		expect(anchors(result.current.messages)[0].sentAt).toBe(T0 - 10 * SEC);
	});
});
