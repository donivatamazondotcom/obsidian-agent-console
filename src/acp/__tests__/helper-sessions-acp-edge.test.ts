/**
 * Agent-Spawned Sessions slice (b), PR b1: the `acp/` edge records Kiro V3
 * session facts without changing what tabs see (T4, T5, T6, T9b, T12, T19 at
 * the edge). Shapes are the probe traces' (Kiro Session Messaging T09–T18).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { registerClientHandlers } from "../acp-client";
import { KIRO_SESSION_NOTIFY_METHOD, KIRO_SESSIONS_CHANGED_METHOD } from "../kiro-session-parsers";
import { isWorking } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";

type Perm = ConstructorParameters<typeof AcpHandler>[0];

function makeHandler(opts: { v3?: boolean; current?: string; answer?: acp.RequestPermissionResponse } = {}) {
	const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ConstructorParameters<typeof AcpHandler>[4];
	const perm = {
		request: vi.fn(() => Promise.resolve(opts.answer ?? { outcome: { outcome: "selected", optionId: "allow" } })),
		cancelForSession: vi.fn(),
	} as unknown as Perm;
	let current: string | null = opts.current ?? "P";
	const handler = new AcpHandler(perm, {} as ConstructorParameters<typeof AcpHandler>[1], () => "", () => current, logger, () => "posix", () => opts.v3 ?? true, () => opts.v3 ?? true);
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

	it("T5: a roster row naming an owned parent links the helper; with no tab taking it, its queue is discarded (b3 §1)", async () => {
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
		const settle = handler.reportPromptStart("P");
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.sessionUpdate(upd("P", tend("pt")));
		settle();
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

	it("a tab's own session sees today's updates plus the turn resolver's effects (b2)", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("t")));
		await handler.sessionUpdate(upd("P", chunk));
		expect(received.map((u) => u.type)).toEqual(["engine_turn_effect", "session_info_update", "agent_message_chunk"]);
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
		handler.resetProcessTracking();
		expect(handler.getPendingQueue().order).toEqual([]);
		expect(handler.getHelperRegistry().sessions).toEqual({});
		expect(handler.getEngineTurnState("P").live).toBeNull();
	});

	it("M1: a prompt from a killed process settling late can't start a false engine turn in the new process", async () => {
		const { handler } = makeHandler();
		const oldSettle = handler.reportPromptStart("P");
		handler.resetProcessTracking(); // process killed
		const newSettle = handler.reportPromptStart("P");
		oldSettle(); // the old request rejects after the kill
		await handler.sessionUpdate(upd("P", tstart("prompted")));
		expect(handler.getEngineTurnState("P").live).toBeNull();
		newSettle();
		newSettle(); // a second call is a no-op
		expect(handler.getEngineTurnState("P").promptsOutstanding).toBe(0);
	});

	it("M1: a spawn approval answered after the process was reset opens nothing", async () => {
		let resolve!: (r: acp.RequestPermissionResponse) => void;
		const { handler } = makeHandler();
		(handler as unknown as { permissionManager: { request: () => Promise<acp.RequestPermissionResponse> } }).permissionManager.request =
			() => new Promise((r) => (resolve = r));
		const pending = handler.requestPermission(spawnPermission("P", "c1"));
		handler.resetProcessTracking();
		resolve({ outcome: { outcome: "selected", optionId: "allow" } });
		await pending;
		expect(handler.getHelperRegistry().sessions.P).toBeUndefined();
	});

	it("M2: a spawn opened before any recorded turn closes on the owner's next turn_start", async () => {
		const { handler } = makeHandler();
		await handler.requestPermission(spawnPermission("P", "c1"));
		expect(handler.getHelperRegistry().sessions.P.openSpawns[0].turnId).toBeNull();
		await handler.sessionUpdate(upd("P", tstart("next")));
		expect(handler.getHelperRegistry().sessions.P.openSpawns).toEqual([]);
	});

	it("an allow_always answer opens the spawn too", async () => {
		const { handler } = makeHandler({ answer: { outcome: { outcome: "selected", optionId: "always" } } });
		const req = spawnPermission("P", "c1");
		(req.options as acp.PermissionOption[]).push({ optionId: "always", name: "Always", kind: "allow_always" });
		await handler.requestPermission(req);
		expect(handler.getHelperRegistry().sessions.P.openSpawns).toHaveLength(1);
	});

	it("rule 3 at the edge: a failed prompt with a wake still open starts the synthetic turn when it settles", async () => {
		const { handler } = makeHandler();
		const settle = handler.reportPromptStart("P");
		await handler.sessionUpdate(upd("P", tstart("wake")));
		settle(); // the request rejected before any turn_end
		expect(handler.getEngineTurnState("P").live?.turnId).toBe("wake");
	});

	it("L1: helper traffic doesn't count toward the tab's empty-response check; its own does", async () => {
		const { handler } = makeHandler();
		handler.resetUpdateCount();
		await handler.sessionUpdate(upd("H", chunk));
		expect(handler.hasReceivedUpdates()).toBe(false);
		await handler.sessionUpdate(upd("P", chunk));
		expect(handler.hasReceivedUpdates()).toBe(true);
	});

	it("L5: overlapping loads of one session keep the load window open until the last settles", async () => {
		const { handler } = makeHandler();
		handler.beginReplayCount("P");
		handler.beginReplayCount("P");
		handler.endReplayCount("P");
		await handler.sessionUpdate(upd("P", tstart("replayed")));
		expect(handler.getEngineTurnState("P").live).toBeNull();
		handler.endReplayCount("P");
		await handler.sessionUpdate(upd("P", tstart("live")));
		expect(handler.getEngineTurnState("P").live?.turnId).toBe("live");
	});

	it("N1: a held helper turn_start is released when the owner's next turn_start closes the spawn", async () => {
		const { handler } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.requestPermission(spawnPermission("P", "c1"));
		await handler.sessionUpdate(upd("X", tstart("xt"))); // unowned, held
		const held = (handler as unknown as { heldTurnStarts: Set<string> }).heldTurnStarts;
		expect(held.has("X")).toBe(true);
		const log = (handler as unknown as { logger: { log: ReturnType<typeof vi.fn> } }).logger.log;
		log.mockClear();
		await handler.sessionUpdate(upd("P", tstart("pt2"))); // closes the spawn
		expect(held.size).toBe(0);
		expect(log).toHaveBeenCalledWith("unownedSessionWorking:", { id: "X" });
	});

	it("N2: a linked helper's traffic doesn't count toward the tab's empty-response check", async () => {
		const { handler } = makeHandler();
		await handler.sessionsChanged({ upserted: [{ sessionId: "H", parentSessionId: "P" }] });
		handler.resetUpdateCount();
		await handler.sessionUpdate(upd("H", chunk));
		expect(handler.hasReceivedUpdates()).toBe(false);
	});

	it("N3: a load from a killed process ending late leaves the new load's window open", async () => {
		const { handler } = makeHandler();
		const oldGen = handler.beginReplayCount("P");
		handler.resetProcessTracking();
		const newGen = handler.beginReplayCount("P");
		expect(handler.endReplayCount("P", oldGen)).toBe(0);
		await handler.sessionUpdate(upd("P", chunk)); // replayed conversation update
		await handler.sessionUpdate(upd("P", tstart("replayed")));
		expect(handler.getEngineTurnState("P").live).toBeNull();
		expect(handler.endReplayCount("P", newGen)).toBe(1); // I264 count intact
		await handler.sessionUpdate(upd("P", tstart("live")));
		expect(handler.getEngineTurnState("P").live?.turnId).toBe("live");
	});

	it.each([true, false])("a killed process's load ending late leaves no replay tag on later live updates (v3=%s)", async (v3) => {
		const { handler, received } = makeHandler({ v3 });
		const oldGen = handler.beginReplayCount("P");
		handler.resetProcessTracking();
		handler.endReplayCount("P", oldGen);
		await handler.sessionUpdate(upd("P", chunk));
		expect(received).toHaveLength(1);
		expect((received[0] as { replayed?: boolean }).replayed).toBeUndefined();
	});

	it("a side session's markers are consumed by its tap and never tracked", async () => {
		const { handler } = makeHandler();
		handler.registerSideSession("S", () => {});
		await handler.sessionUpdate(upd("S", tstart("st")));
		expect(handler.getHelperRegistry().sessions.S).toBeUndefined();
		expect(handler.getPendingQueue().items.S).toBeUndefined();
	});
});

// b3 commit 13 (§8, T19): the working row the handler writes after a held
// turn_start, with the spawn answered by the fake manager (open spawn).
describe("§8 working row while a spawn is open", () => {
	const rowsFor = (received: SessionUpdate[]) =>
		received.flatMap((u) => (u.type === "session_working_here" ? [u.workingSessionId] : []));
	const spawnFailed = (toolCallId: string) => ({ sessionUpdate: "tool_call_update", toolCallId, status: "failed" });

	it("links with no row when the call completes with that ID", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.requestPermission(spawnPermission("P", "c1"));
		expect(handler.getHelperRegistry().sessions.P.openSpawns).toHaveLength(1);
		await handler.sessionUpdate(upd("X", tstart("xt")));
		expect(rowsFor(received)).toEqual([]);
		await handler.sessionUpdate(upd("P", linkOutput("c1", "X")));
		expect(rowsFor(received)).toEqual([]);
	});

	it("shows the row when the call fails and the turn is still open", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.requestPermission(spawnPermission("P", "c1"));
		await handler.sessionUpdate(upd("X", tstart("xt")));
		expect(rowsFor(received)).toEqual([]);
		await handler.sessionUpdate(upd("P", spawnFailed("c1")));
		expect(rowsFor(received)).toEqual(["X"]);
	});

	it("a held turn_start whose turn ended before the spawn closed shows nothing", async () => {
		const { handler, received } = makeHandler();
		await handler.sessionUpdate(upd("P", tstart("pt")));
		await handler.requestPermission(spawnPermission("P", "c1"));
		await handler.sessionUpdate(upd("X", tstart("xt")));
		await handler.sessionUpdate(upd("X", tend("xt")));
		await handler.sessionUpdate(upd("P", spawnFailed("c1")));
		expect(rowsFor(received)).toEqual([]);
	});
});

describe("registerClientHandlers: Kiro session-tool notifications", () => {
	it("routes _kiro/sessions/changed and _kiro/session/notify to the handler", async () => {
		const { handler } = makeHandler({ current: "P" });
		let agentSide: acp.AgentContext | undefined;
		const agentApp = acp.agent().onConnect((c) => {
			agentSide = c.client;
		});
		registerClientHandlers(acp.client({ name: "agent-console" }), handler).connect(agentApp);
		await vi.waitFor(() => expect(agentSide).toBeDefined());
		await agentSide!.notify(KIRO_SESSIONS_CHANGED_METHOD, {
			upserted: [{ sessionId: "H", sessionRelationships: { parent: "P" }, title: "Helper" }],
		});
		await agentSide!.notify(KIRO_SESSION_NOTIFY_METHOD, { sessionId: "X", message: "ping" });
		await vi.waitFor(() => expect(handler.getHelperRegistry().sessions.H?.parentSessionId).toBe("P"));
		await vi.waitFor(() => expect(handler.getPendingQueue().items.X).toHaveLength(1));
	});
});
