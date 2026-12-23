/**
 * Agent-Spawned Sessions slice (b), PR b2, build step 1: the rest of the
 * `acp/` edge. Routes by session ID to a helper's handler, the queue moving
 * to the helper on link, queued approvals with arrival times, turn-end
 * settling against every manager and the queue, unknown-ID approvals in the
 * parent, terminal routing, engine-turn effects with stop reason and cause,
 * notify rows, the `linked` helper event, and retired connections.
 * Shapes are the probe traces' (Kiro Session Messaging T09–T18).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler, type HelperEvent } from "../acp-handler";
import { gateClientCallbacks, registerClientHandlers } from "../acp-client";
import { PermissionManager } from "../permission-handler";
import { reduceEngineTurn, INITIAL_ENGINE_TURN_STATE } from "../engine-turn";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];

const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function fakeTerminals() {
	return {
		createTerminal: vi.fn(() => "term-1"),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
	};
}

/** A handler with a real PermissionManager, as AcpClient wires it. */
function makeClientHandler(current: string | null, opts: { autoAllow?: boolean } = {}) {
	let cur = current;
	const received: SessionUpdate[] = [];
	const terminals = fakeTerminals();
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager(
		{ onSessionUpdate: (u) => handler.emitSessionUpdate(u) },
		() => opts.autoAllow ?? false,
	);
	handler = new AcpHandler(perm, terminals as unknown as Terminals, () => "/w", () => cur, logger, () => "posix", () => true, () => true);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received, terminals, setCurrent: (s: string | null) => (cur = s) };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update } as unknown as acp.SessionNotification);
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason = "end_turn") => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason } });
const chunk = (text = "hi") => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const ask = (sessionId: string, toolCallId: string, extra: Record<string, unknown> = {}) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Run ls" },
		options: [
			{ optionId: "allow", name: "Yes", kind: "allow_once" },
			{ optionId: "reject", name: "No", kind: "reject_once" },
		],
		...extra,
	}) as unknown as acp.RequestPermissionRequest;
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update", toolCallId, status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Parent P with a linked helper H whose handler is routed, queueing for adopt. */
async function parentWithHelper(opts: { attaching?: boolean } = {}) {
	const parent = makeClientHandler("P");
	const helper = makeClientHandler(null);
	parent.handler.onHelperEvent((ev) => {
		if (ev.kind !== "linked") return;
		helper.handler.beginAdoptQueue(ev.helperId, { attaching: opts.attaching ?? false });
		parent.handler.addRoute(ev.helperId, helper.handler);
	});
	await parent.handler.sessionUpdate(upd("P", tstart("pt")));
	await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
	return { parent, helper };
}

describe("b2 acp/ edge: routes, queue and adopt", () => {
	it("items queued before the link move to the helper's route in order, with their arrival times, and reach its tab only at adopt", async () => {
		const parent = makeClientHandler("P");
		const helper = makeClientHandler(null);
		const now = vi.spyOn(Date, "now");
		now.mockReturnValue(1000);
		await parent.handler.sessionUpdate(upd("H", chunk("a")));
		now.mockReturnValue(2000);
		await parent.handler.sessionUpdate(upd("H", chunk("b")));
		parent.handler.onHelperEvent((ev) => {
			if (ev.kind !== "linked") return;
			helper.handler.beginAdoptQueue(ev.helperId, { attaching: false });
			parent.handler.addRoute(ev.helperId, helper.handler);
		});
		now.mockReturnValue(3000);
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		now.mockReturnValue(4000);
		await parent.handler.sessionUpdate(upd("H", chunk("c")));
		now.mockRestore();

		expect(parent.received.filter((u) => u.sessionId === "H")).toHaveLength(0);
		expect(helper.received).toHaveLength(0);
		expect(parent.handler.getPendingQueue().items.H).toBeUndefined();

		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		const texts = helper.received.filter((u) => u.type === "agent_message_chunk");
		expect(texts.map((u) => (u as { text: string }).text)).toEqual(["a", "b", "c"]);
		expect(texts.map((u) => u.arrivedAt)).toEqual([1000, 2000, 4000]);

		// After adopt, live items go straight through, with no arrival tag.
		await parent.handler.sessionUpdate(upd("H", chunk("d")));
		const last = helper.received[helper.received.length - 1];
		expect(last).toMatchObject({ type: "agent_message_chunk", text: "d" });
		expect(last.arrivedAt).toBeUndefined();
	});

	it("b3: a linked ID whose attach is in progress keeps its items in the pending queue until the route is added", async () => {
		const parent = makeClientHandler("P");
		parent.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") parent.handler.expectRoute(ev.helperId);
		});
		await parent.handler.sessionUpdate(upd("H", chunk("a")));
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await parent.handler.sessionUpdate(upd("H", chunk("b")));
		expect(parent.handler.getPendingQueue().items.H).toHaveLength(2);
		const helper = makeClientHandler("H");
		parent.handler.addRoute("H", helper.handler);
		expect(parent.handler.getPendingQueue().items.H).toBeUndefined();
		expect(helper.received.map((u) => (u as { text?: string }).text)).toEqual(["a", "b"]);
	});

	it("b3: a linked ID with no route and no attach in progress is tab-less: its queue is discarded at link (b3 §1)", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionUpdate(upd("H", chunk("a")));
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await parent.handler.sessionUpdate(upd("H", chunk("b")));
		expect(parent.handler.getPendingQueue().items.H).toBeUndefined();
		expect(parent.received.some((u) => u.type === "agent_message_chunk")).toBe(false);
	});

	it("the queue keeps each item's full payload (_meta included) (b1 review L2)", async () => {
		const parent = makeClientHandler("P");
		const raw = upd("H", { ...chunk("a"), _meta: { kiro: { x: 1 } } });
		await parent.handler.sessionUpdate(raw);
		const item = parent.handler.getPendingQueue().items.H?.[0];
		expect(item?.payload).toMatchObject({ params: raw });
		expect(typeof (item?.payload as { arrivedAt: number }).arrivedAt).toBe("number");
	});

	it("T24: routed updates count for the helper's handler, never the parent's", async () => {
		const { parent, helper } = await parentWithHelper();
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		parent.handler.resetUpdateCount();
		helper.handler.resetUpdateCount();
		await parent.handler.sessionUpdate(upd("H", chunk()));
		expect(helper.handler.hasReceivedUpdates()).toBe(true);
		expect(parent.handler.hasReceivedUpdates()).toBe(false);
	});

	it("rows the helper's own manager emits before adopt join the queue in order", async () => {
		const { parent, helper } = await parentWithHelper();
		await parent.handler.sessionUpdate(upd("H", chunk("before")));
		void parent.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(helper.received).toHaveLength(0);
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		expect(helper.received.map((u) => u.type)).toEqual(["agent_message_chunk", "tool_call"]);
		expect(helper.received[1]).toMatchObject({ toolCallId: "t1", permissionRequest: { isActive: true } });
	});

	it("removeRoute removes only the route the given handler owns", async () => {
		const { parent, helper } = await parentWithHelper();
		const other = makeClientHandler("H");
		parent.handler.removeRoute("H", other.handler);
		expect(parent.handler.hasRoute("H")).toBe(true);
		parent.handler.removeRoute("H", helper.handler);
		expect(parent.handler.hasRoute("H")).toBe(false);
	});

	it("a dropped adopt queue answers its waiting approvals cancelled and delivers nothing", async () => {
		const { parent, helper } = await parentWithHelper({ attaching: true });
		const answer = parent.handler.requestPermission(ask("H", "t1"));
		helper.handler.dropAdoptQueue();
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		expect(helper.received).toHaveLength(0);
	});
});

describe("b2 acp/ edge: the linked event", () => {
	it("fires once per link with the title and whether the first roster row named the parent", async () => {
		const parent = makeClientHandler("P");
		const events: HelperEvent[] = [];
		parent.handler.onHelperEvent((e) => events.push(e));
		await parent.handler.sessionsChanged({ upserted: [{ sessionId: "H", parentSessionId: "P", title: "Lint" }] });
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		expect(events).toEqual([
			{ kind: "linked", helperId: "H", parentSessionId: "P", title: "Lint", firstRowNamedParent: true },
		]);
		const s = parent.handler.getHelperRegistry().sessions.H;
		expect(typeof s.linkedAt).toBe("number");
		expect(s.tabId).toBeNull();
	});

	it("a tool-output link before any roster row reports firstRowNamedParent false", async () => {
		const parent = makeClientHandler("P");
		const events: HelperEvent[] = [];
		parent.handler.onHelperEvent((e) => events.push(e));
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await parent.handler.sessionsChanged({ upserted: [{ sessionId: "H", parentSessionId: "P" }] });
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ firstRowNamedParent: false });
	});

	it("setHelperTab records the tab holding the helper", async () => {
		const { parent } = await parentWithHelper();
		parent.handler.setHelperTab("H", "tab-9");
		expect(parent.handler.getHelperRegistry().sessions.H.tabId).toBe("tab-9");
		parent.handler.setHelperTab("H", null);
		expect(parent.handler.getHelperRegistry().sessions.H.tabId).toBeNull();
	});
});

describe("b2 acp/ edge: approvals", () => {
	it("T10: an approval for an unknown ID is shown in the parent tab, keyed by (session, toolCallId), and parent Stop cancels it", async () => {
		const parent = makeClientHandler("P");
		const answer = parent.handler.requestPermission(ask("X1234567-aaaa", "t1"));
		await flush();
		const row = parent.received.find((u) => u.type === "tool_call");
		expect(row).toMatchObject({ sessionId: "P", toolCallId: "X1234567-aaaa:t1" });
		expect((row as { title?: string }).title).toContain("X1234567");
		expect((row as { title?: string }).title).toContain("Run ls");
		parent.perm.cancelAll();
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});

	it("an approval for a routed, attached helper goes to the helper's own manager at once", async () => {
		const { parent, helper } = await parentWithHelper();
		void parent.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(helper.perm.hasPendingFor("H")).toBe(true);
		expect(parent.perm.hasPendingFor("H")).toBe(false);
	});

	it("while an attach is in progress the approval waits in the queue; adopt hands it to the manager just before its row", async () => {
		const { parent, helper } = await parentWithHelper({ attaching: true });
		const answer = parent.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(helper.perm.hasPendingFor("H")).toBe(false);
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		expect(helper.perm.hasPendingFor("H")).toBe(true);
		expect(helper.received.find((u) => u.type === "tool_call")).toMatchObject({ toolCallId: "t1" });
		const reqId = (helper.received.find((u) => u.type === "tool_call") as { permissionRequest: { requestId: string } }).permissionRequest.requestId;
		helper.perm.respond(reqId, "allow");
		await expect(answer).resolves.toMatchObject({ outcome: { outcome: "selected", optionId: "allow" } });
	});

	it("T12: a turn_end settles the session's approvals in every manager and in the queues, and leaves others active", async () => {
		const parent = makeClientHandler("P");
		const helper = makeClientHandler(null);
		// The helper's approval before its link sits in the parent's manager.
		const early = parent.handler.requestPermission(ask("H", "t0"));
		const own = parent.handler.requestPermission(ask("P", "p1"));
		await parent.handler.sessionUpdate(upd("H", tstart("ht")));
		parent.handler.onHelperEvent((ev) => {
			helper.handler.beginAdoptQueue(ev.helperId, { attaching: true });
			parent.handler.addRoute(ev.helperId, helper.handler);
		});
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		const queued = parent.handler.requestPermission(ask("H", "t2"));
		await flush();
		await parent.handler.sessionUpdate(upd("H", tend("ht")));
		await expect(early).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		await expect(queued).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(parent.perm.hasPendingFor("P")).toBe(true);
		void own;
		// The settled queued approval renders once at adopt, cancelled, never asked.
		helper.setCurrent("H");
		const request = vi.spyOn(helper.perm, "request");
		helper.handler.deliverAdoptQueue();
		expect(request).not.toHaveBeenCalled();
		expect(helper.received.find((u) => u.type === "tool_call")).toMatchObject({
			toolCallId: "t2",
			permissionRequest: { isCancelled: true, isActive: false },
		});
	});

	it("an approval still in the parent's pending queue (linked, attach in progress) is answered cancelled at its turn_end", async () => {
		const parent = makeClientHandler("P");
		parent.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") parent.handler.expectRoute(ev.helperId);
		});
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await parent.handler.sessionUpdate(upd("H", tstart("ht")));
		const answer = parent.handler.requestPermission(ask("H", "t1"));
		await flush();
		await parent.handler.sessionUpdate(upd("H", tend("ht")));
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		const helper = makeClientHandler("H");
		parent.handler.addRoute("H", helper.handler);
		expect(helper.received.find((u) => u.type === "tool_call")).toMatchObject({
			permissionRequest: { isCancelled: true },
		});
	});

	it("a turn_end for the tab's own session clears a stale approval row in an ordinary V3 tab", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionUpdate(upd("P", tstart("pt")));
		const answer = parent.handler.requestPermission(ask("P", "p1"));
		await flush();
		await parent.handler.sessionUpdate(upd("P", tend("pt")));
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});

	it("a nested spawn's allow answer, given by the helper's manager, opens the spawn in the parent's registry", async () => {
		const parent = makeClientHandler("P");
		const helper = makeClientHandler("H", { autoAllow: true });
		parent.handler.onHelperEvent((ev) => parent.handler.addRoute(ev.helperId, helper.handler));
		await parent.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await parent.handler.sessionUpdate(upd("H", tstart("ht")));
		await parent.handler.requestPermission(ask("H", "c2", { _meta: { kiro: { toolId: "create_session" } } }));
		expect(parent.handler.getHelperRegistry().sessions.H.openSpawns).toHaveLength(1);
	});
});

describe("b2 acp/ edge: terminals and notify", () => {
	it("terminal/* for a routed helper go to the helper's terminal manager", async () => {
		const { parent, helper } = await parentWithHelper();
		await parent.handler.createTerminal({ sessionId: "H", command: "ls" } as acp.CreateTerminalRequest);
		await parent.handler.terminalOutput({ sessionId: "H", terminalId: "term-1" } as acp.TerminalOutputRequest);
		expect(helper.terminals.createTerminal).toHaveBeenCalled();
		expect(helper.terminals.getOutput).toHaveBeenCalledWith("term-1");
		expect(parent.terminals.createTerminal).not.toHaveBeenCalled();
	});

	it("a notify for the tab's own session is delivered as a session_notification update", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionNotify({ sessionId: "P", callerSessionId: "H", severity: "info", message: "done", notifyId: "n1" });
		expect(parent.received).toContainEqual(
			expect.objectContaining({ type: "session_notification", sessionId: "P", callerSessionId: "H", severity: "info", message: "done", notifyId: "n1" }),
		);
	});

	it("a notify for a routed helper reaches the helper's tab at adopt", async () => {
		const { parent, helper } = await parentWithHelper();
		await parent.handler.sessionNotify({ sessionId: "H", callerSessionId: "P", message: "task" });
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		expect(helper.received).toContainEqual(
			expect.objectContaining({ type: "session_notification", sessionId: "H", callerSessionId: "P", message: "task", notifyId: null, severity: null }),
		);
	});
});

describe("b2 acp/ edge: engine-turn effects reach the tab", () => {
	it("a wake emits start then end with the normalized stop reason under the session's ID", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionUpdate(upd("P", tstart("w1")));
		await parent.handler.sessionUpdate(upd("P", tend("w1", "error")));
		const effects = parent.received.filter((u) => u.type === "engine_turn_effect");
		expect(effects).toEqual([
			expect.objectContaining({ sessionId: "P", effect: "start", turnId: "w1" }),
			expect.objectContaining({ sessionId: "P", effect: "end", turnId: "w1", cause: "turn_end", stopKind: "error" }),
			expect.objectContaining({ sessionId: "P", effect: "settle", turnId: "w1" }),
		]);
	});

	it("process reset carries its cause on the end effect", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionUpdate(upd("P", tstart("w1")));
		parent.handler.resetProcessTracking("exited");
		expect(parent.received.find((u) => u.type === "engine_turn_effect" && u.effect === "end")).toMatchObject({
			cause: "teardown",
			teardownCause: "exited",
		});
	});

	it("reportStop ends the live synthetic turn; reportTeardown ends it with the cause", async () => {
		const parent = makeClientHandler("P");
		await parent.handler.sessionUpdate(upd("P", tstart("w1")));
		parent.handler.reportStop("P");
		expect(parent.received.filter((u) => u.type === "engine_turn_effect").at(-1)).toMatchObject({ effect: "end", cause: "stop" });
		await parent.handler.sessionUpdate(upd("P", tstart("w2")));
		parent.handler.reportTeardown("P", "ended-by-plugin");
		expect(parent.received.filter((u) => u.type === "engine_turn_effect" && u.effect === "end").at(-1)).toMatchObject({
			turnId: "w2",
			cause: "teardown",
			teardownCause: "ended-by-plugin",
		});
	});

	it("the routed helper's handler runs its own turn resolver (the parent's doesn't)", async () => {
		const { parent, helper } = await parentWithHelper();
		helper.setCurrent("H");
		helper.handler.deliverAdoptQueue();
		await parent.handler.sessionUpdate(upd("H", tstart("ht")));
		expect(helper.received).toContainEqual(expect.objectContaining({ type: "engine_turn_effect", effect: "start", turnId: "ht" }));
		expect(parent.handler.getEngineTurnState("H")).toEqual(INITIAL_ENGINE_TURN_STATE);
		// The parent still records the registry fact.
		expect(parent.handler.getHelperRegistry().sessions.H.currentTurnId).toBe("ht");
	});

	it("engine-turn resolver: turn_end carries the stop kind, teardown carries the cause", () => {
		let r = reduceEngineTurn(INITIAL_ENGINE_TURN_STATE, { kind: "turn_start", turnId: "a" });
		r = reduceEngineTurn(r.state, { kind: "turn_end", turnId: "a", stopKind: "cancelled" });
		expect(r.effects[0]).toEqual({ kind: "end", turnId: "a", cause: "turn_end", stopKind: "cancelled" });
		r = reduceEngineTurn(r.state, { kind: "turn_start", turnId: "b" });
		r = reduceEngineTurn(r.state, { kind: "teardown", cause: "exited" });
		expect(r.effects[0]).toEqual({ kind: "end", turnId: "b", cause: "teardown", teardownCause: "exited" });
	});
});

describe("b2 acp/ edge: retired connections (b1 review N4)", () => {
	it("a retired connection's callbacks never reach the handler; a late approval is answered cancelled", async () => {
		const handler = { sessionUpdate: vi.fn(() => Promise.resolve()), sessionNotify: vi.fn(() => Promise.resolve()), requestPermission: vi.fn() } as unknown as AcpHandler;
		let live = true;
		const gated = gateClientCallbacks(handler, () => live);
		await gated.sessionUpdate(upd("P", chunk()));
		expect(handler.sessionUpdate).toHaveBeenCalledTimes(1);
		live = false;
		await gated.sessionUpdate(upd("P", chunk()));
		await gated.sessionNotify({ sessionId: "P", message: "x" });
		await expect(gated.requestPermission(ask("P", "t1"))).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(handler.sessionUpdate).toHaveBeenCalledTimes(1);
		expect(handler.sessionNotify).not.toHaveBeenCalled();
		expect(handler.requestPermission).not.toHaveBeenCalled();
		// registerClientHandlers accepts the same gate.
		expect(() => registerClientHandlers(acp.client({ name: "t" }), handler, () => live)).not.toThrow();
	});
});
