/**
 * Agent-Spawned Sessions slice (b), PR b1: the `acp/` edge records Kiro V3
 * session facts without changing what tabs see (T4, T5, T6, T9b, T12, T19 at
 * the edge). Shapes are the probe traces' (Kiro Session Messaging T09–T18).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { isWorking } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";

type Perm = ConstructorParameters<typeof AcpHandler>[0];

function makeHandler(opts: { v3?: boolean; current?: string; answer?: acp.RequestPermissionResponse } = {}) {
	const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ConstructorParameters<typeof AcpHandler>[4];
	const perm = {
		request: vi.fn(() => Promise.resolve(opts.answer ?? { outcome: { outcome: "selected", optionId: "allow" } })),
	} as unknown as Perm;
	let current: string | null = opts.current ?? "P";
	const handler = new AcpHandler(perm, {} as ConstructorParameters<typeof AcpHandler>[1], () => "", () => current, logger, () => "posix", () => opts.v3 ?? true);
	const received: SessionUpdate[] = [];
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, received, setCurrent: (s: string | null) => (current = s) };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update } as unknown as acp.SessionNotification);
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason = "end_turn") => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason } });
const chunk = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } };
const spawnPermission = (owner: string, toolCallId: string) =>
	({
		sessionId: owner,
		toolCall: { toolCallId, title: "Create Session" },
		options: [
			{ optionId: "allow", name: "Yes", kind: "allow_once" },
			{ optionId: "reject", name: "No", kind: "reject_once" },
		],
		_meta: { kiro: { toolId: "create_session" } },
	}) as unknown as acp.RequestPermissionRequest;
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update", toolCallId, status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

describe("acp/ edge, b1 (facts only)", () => {
	it("T4: a foreign session's updates are queued and never shown (I108 unchanged)", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("H", chunk));
		expect(received).toHaveLength(0);
		expect(handler.getPendingQueue().items.H).toHaveLength(1);
	});

	it("T5: a roster row naming an owned parent links the helper and clears its queue (b1)", async () => {
		const { handler } = makeHandler();
		await handler.sessionUpdate(upd("H", chunk));
		await handler.sessionsChanged({ upserted: [{ sessionId: "H", parentSessionId: "P" }] });
		expect(handler.getHelperRegistry().sessions.H.parentSessionId).toBe("P");
		expect(handler.getPendingQueue().items.H).toBeUndefined();
	});

	it("T5: the create_session tool output links too; a replayed one doesn't", async () => {
		const { handler } = makeHandler();
		await handler.sessionUpdate(upd("P", { ...linkOutput("c1", "R"), _meta: { kiro: { replay: true } } }));
		expect(handler.getHelperRegistry().sessions.R).toBeUndefined();
		await handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		expect(handler.getHelperRegistry().sessions.H.parentSessionId).toBe("P");
	});

	it("T9b/T19: a helper's turn_start before its link waits while the allowed spawn is open, then links with no §8", async () => {
		const { handler } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.requestPermission(spawnPermission("P", "c1"));
		expect(handler.getHelperRegistry().sessions.P.openSpawns).toHaveLength(1);
		await handler.sessionUpdate(upd("H", tstart("ht")));
		await handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		const reg = handler.getHelperRegistry();
		expect(reg.sessions.H.parentSessionId).toBe("P");
		expect(reg.sessions.P.openSpawns).toHaveLength(0);
		expect(isWorking(reg, "H", false)).toBe(true);
	});

	it("T19: a rejected spawn opens nothing; an unanswered one holds nothing", async () => {
		const rej = makeHandler({ answer: { outcome: { outcome: "selected", optionId: "reject" } } });
		await rej.handler.requestPermission(spawnPermission("P", "c1"));
		expect(rej.handler.getHelperRegistry().sessions.P).toBeUndefined();
		const cancelled = makeHandler({ answer: { outcome: { outcome: "cancelled" } } });
		await cancelled.handler.requestPermission(spawnPermission("P", "c1"));
		expect(cancelled.handler.getHelperRegistry().sessions.P).toBeUndefined();
	});

	it("T12: a wake with no prompt outstanding starts a synthetic turn for the tab's session; a prompted turn doesn't", async () => {
		const { handler } = makeHandler();
		handler.reportPromptStart("P");
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.sessionUpdate(upd("P", tend("pt")));
		handler.reportPromptSettle("P");
		expect(handler.getEngineTurnState("P").live).toBeNull();
		await handler.sessionUpdate(upd("P", tstart("wake")));
		expect(handler.getEngineTurnState("P").live?.turnId).toBe("wake");
		await handler.sessionUpdate(upd("P", tend("wake")));
		expect(handler.getEngineTurnState("P").live).toBeNull();
	});

	it("T12: markers replayed inside a load window start nothing", async () => {
		const { handler } = makeHandler();
		handler.beginReplayCount("P");
		await handler.sessionUpdate(upd("P", tstart("old")));
		handler.endReplayCount("P");
		expect(handler.getEngineTurnState("P").live).toBeNull();
		expect(handler.getEngineTurnState("P").open).toEqual([]);
	});

	it("tabs still see exactly today's updates for their own session (markers render nothing new)", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("t")));
		await handler.sessionUpdate(upd("P", chunk));
		expect(received.map((u) => u.type)).toEqual(["session_info_update", "agent_message_chunk"]);
	});

	it("non-V3 connections record nothing", async () => {
		const { handler } = makeHandler({ v3: false });
		await handler.sessionUpdate(upd("H", chunk));
		await handler.sessionUpdate(upd("P", tstart("t")));
		expect(handler.getPendingQueue().order).toEqual([]);
		expect(handler.getHelperRegistry().sessions).toEqual({});
	});

	it("process end clears registry, queue and turn state", async () => {
		const { handler } = makeHandler();
		await handler.sessionUpdate(upd("H", chunk));
		await handler.sessionUpdate(upd("P", tstart("t")));
		handler.resetKiroSessionTracking();
		expect(handler.getPendingQueue().order).toEqual([]);
		expect(handler.getHelperRegistry().sessions).toEqual({});
		expect(handler.getEngineTurnState("P").live).toBeNull();
	});

	it("a side session's markers are consumed by its tap and never tracked", async () => {
		const { handler } = makeHandler();
		handler.registerSideSession("S", () => {});
		await handler.sessionUpdate(upd("S", tstart("st")));
		expect(handler.getHelperRegistry().sessions.S).toBeUndefined();
		expect(handler.getPendingQueue().items.S).toBeUndefined();
	});
});
