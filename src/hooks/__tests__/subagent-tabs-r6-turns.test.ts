/**
 * [[Claude Code sub-agent tabs]] R6 (rendered half): a mirror tab's turns
 * through the public `useAgentMessages` API, fed the effects and rows the
 * tab's handler emits (see subagent-tabs-mirror.test.ts for the handler
 * half). Asserts persisted message fields and stamp carriers (R3).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import { findTurnStampCarriers } from "../../resolvers/turn-prompt";

const C = "child-1";
const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup() {
	const agentClient = {
		sendPrompt: vi.fn(() => new Promise(() => {})),
		isAttached: () => true,
		hasPendingFor: () => false,
		holdsRequest: () => false,
		beginRetire: vi.fn(),
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: C,
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() => useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()));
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

const eff = (effect: "start" | "end" | "settle" | "anchor", extra: Record<string, unknown> = {}): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: C, effect, turnId: "acp:1", ...extra }) as SessionUpdate;
const row = (messageId: string, extra: Record<string, unknown> = {}): SessionUpdate =>
	({ type: "session_message", sessionId: C, messageId, direction: "from", peerSessionId: "P", text: "Run ls", ...extra }) as SessionUpdate;
const toolCall = (id: string): SessionUpdate =>
	({ type: "tool_call", sessionId: C, toolCallId: id, title: "Bash", status: "in_progress" }) as SessionUpdate;
const agentText = (t: string): SessionUpdate => ({ type: "agent_message_chunk", sessionId: C, text: t }) as SessionUpdate;

const texts = (m: ChatMessage[]) => JSON.stringify(m);
const stampOn = (m: ChatMessage[]) =>
	[...findTurnStampCarriers(m).entries()].map(([i, p]) => [m[i].role, p.turnEndKind ?? null, typeof p.turnMs === "number"]);

describe("R6 a mirror tab's turns", () => {
	it("start with no anchor, a late incoming row anchors, then Done under the last agent message with a duration; no Kiro row", async () => {
		const { result } = setup();
		await feed(result, eff("start", { startedAt: 1000, noAnchor: true }));
		await feed(result, row("m1", { promptsTurn: true, sentAt: 1000 }), eff("anchor", { promptId: "msg:m1" }));
		await feed(result, toolCall("t1"), agentText("12"));
		await feed(result, eff("end", { cause: "turn_end", stopKind: "endTurn" }), eff("settle"));
		const m = result.current.messages;
		expect(texts(m)).not.toContain("Kiro started a turn");
		const prompt = m.find((x) => x.id === "msg:m1")!;
		expect(prompt.turnEndKind).toBe("done");
		expect(typeof prompt.turnMs).toBe("number");
		expect(stampOn(m)).toEqual([["assistant", "done", true]]);
	});

	it("a run with no incoming row writes Sub-agent started a turn before its first item", async () => {
		const { result } = setup();
		await feed(result, eff("start", { startedAt: 1000, noAnchor: true }));
		await feed(result, eff("anchor", { noteSentAt: 1000 }), toolCall("t1"));
		await feed(result, eff("end", { cause: "turn_end", stopKind: "endTurn" }), eff("settle"));
		const m = result.current.messages;
		const noteIdx = m.findIndex((x) => texts([x]).includes("Sub-agent started a turn"));
		const callIdx = m.findIndex((x) => x.content.some((c) => c.type === "tool_call"));
		expect(noteIdx).toBeGreaterThanOrEqual(0);
		expect(noteIdx).toBeLessThan(callIdx);
		expect(m[noteIdx].turnEndKind).toBe("done");
	});

	it("an unobserved end shows no stamp; with no anchor the open calls still close", async () => {
		const { result } = setup();
		await feed(result, eff("start", { startedAt: 1000, noAnchor: true }), toolCall("t1"));
		await feed(result, eff("end", { cause: "turn_end", unobserved: true }), eff("settle"));
		const m = result.current.messages;
		expect(m.some((x) => x.turnEndKind)).toBe(false);
		const call = m.flatMap((x) => x.content).find((c) => c.type === "tool_call") as { interrupted?: boolean };
		expect(call.interrupted).toBe(true);
		expect(result.current.isSending).toBe(false);
	});

	it("a Stop mid-turn marks the first call interrupted and stamps Stopped", async () => {
		const { result } = setup();
		await feed(result, eff("start", { startedAt: 1000, noAnchor: true }), eff("anchor", { noteSentAt: 1000 }), toolCall("t1"));
		await feed(result, eff("end", { cause: "stop" }));
		const m = result.current.messages;
		const call = m.flatMap((x) => x.content).find((c) => c.type === "tool_call") as { interrupted?: boolean };
		expect(call.interrupted).toBe(true);
		expect(m.some((x) => x.turnEndKind === "stopped")).toBe(true);
	});

	it("history_dropped writes the weren't-kept row at index 0", async () => {
		const { result } = setup();
		await feed(result, toolCall("t0"));
		await feed(result, { type: "history_dropped", sessionId: C, count: 7 } as SessionUpdate);
		expect(texts([result.current.messages[0]])).toContain("7 earlier updates from this helper weren't kept.");
	});
});
