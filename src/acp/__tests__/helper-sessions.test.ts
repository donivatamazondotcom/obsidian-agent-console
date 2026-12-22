import { describe, expect, it } from "vitest";
import {
	closeSpawn,
	decideUnownedTurnStart,
	EMPTY_HELPER_REGISTRY,
	EMPTY_PENDING_QUEUE,
	enqueuePending,
	hasOpenSpawn,
	isLinked,
	isWorking,
	linkHelper,
	oldestOpenedAt,
	openSpawn,
	PENDING_QUEUE_MAX_IDS,
	PENDING_QUEUE_MAX_ITEMS,
	recordMarker,
	recordRosterRow,
	releaseHeldTurnStarts,
	settlePendingApprovals,
	takePending,
	type HelperRegistry,
	type PendingItem,
	type PendingQueue,
	KIRO_V3_TRAITS,
} from "../helper-sessions";
import type { EngineInteractionEvent, EngineTurnEvent } from "../../types/session";

const start = (turnId: string): EngineTurnEvent => ({ type: "engine_turn", phase: "start", turnId });
const end = (turnId: string, stopReason = "end_turn"): EngineTurnEvent => ({ type: "engine_turn", phase: "end", turnId, stopReason });
const iopen = (toolCallId: string): EngineInteractionEvent => ({ type: "engine_interaction", phase: "open", toolCallId });
const ires = (toolCallId: string): EngineInteractionEvent => ({ type: "engine_interaction", phase: "resolved", toolCallId });

function apply(reg: HelperRegistry, id: string, evs: Array<EngineTurnEvent | EngineInteractionEvent>) {
	let settles = 0;
	for (const ev of evs) {
		const r = recordMarker(reg, id, ev);
		reg = r.registry;
		if (r.settleApprovals) settles++;
	}
	return { reg, settles };
}

describe("helper registry: Working predicate (Agent-Spawned Sessions §1, T12/T17/T18)", () => {
	it("an open turn or an open interaction is working; a pending approval is working; nothing else", () => {
		let { reg } = apply(EMPTY_HELPER_REGISTRY, "h", [start("t1")]);
		expect(isWorking(reg, "h", false)).toBe(true);
		reg = apply(reg, "h", [end("t1")]).reg;
		expect(isWorking(reg, "h", false)).toBe(false);
		expect(isWorking(reg, "h", true)).toBe(true);
		reg = apply(reg, "h", [iopen("c")]).reg;
		expect(isWorking(reg, "h", false)).toBe(true);
		reg = apply(reg, "h", [ires("c")]).reg;
		expect(isWorking(reg, "h", false)).toBe(false);
	});

	it("T17 order: a model-set roster status never makes a session working or idle", () => {
		let reg = recordRosterRow(EMPTY_HELPER_REGISTRY, { sessionId: "h", status: "waiting_on_user" });
		expect(isWorking(reg, "h", false)).toBe(false);
		reg = apply(reg, "h", [start("t1")]).reg;
		reg = recordRosterRow(reg, { sessionId: "h", status: "completed" });
		expect(isWorking(reg, "h", false)).toBe(true);
		reg = apply(reg, "h", [end("t1")]).reg;
		reg = recordRosterRow(reg, { sessionId: "h", status: "waiting_on_user" });
		expect(isWorking(reg, "h", false)).toBe(false);
		expect(reg.sessions.h.reportedStatus).toBe("waiting_on_user");
	});

	it("T18 orders: a reject or a cancel during an approval leaves the session not working after its turn_end, and settles approvals", () => {
		for (const stop of ["end_turn", "cancelled", "error"]) {
			const { reg, settles } = apply(EMPTY_HELPER_REGISTRY, "h", [start("t"), iopen("c"), ires("c"), end("t", stop)]);
			expect(isWorking(reg, "h", false)).toBe(false);
			expect(settles).toBe(1);
		}
	});

	it("a turn_end closes an interaction that never resolved", () => {
		const { reg } = apply(EMPTY_HELPER_REGISTRY, "h", [start("t"), iopen("c"), end("t")]);
		expect(reg.sessions.h.openInteractions).toEqual([]);
	});

	it("a new turnId closes the replaced turn (and settles approvals); a late turn_end for the old turn closes nothing", () => {
		let r = apply(EMPTY_HELPER_REGISTRY, "h", [start("old"), iopen("c1"), start("new")]);
		expect(r.settles).toBe(1);
		expect(r.reg.sessions.h.currentTurnId).toBe("new");
		expect(r.reg.sessions.h.openInteractions).toEqual([]);
		r = apply(r.reg, "h", [iopen("c2"), end("old")]);
		expect(r.settles).toBe(0);
		expect(isWorking(r.reg, "h", false)).toBe(true);
		expect(r.reg.sessions.h.openInteractions).toEqual(["c2"]);
	});

	it("M2: a new turn_start closes spawns and interactions even when no current turn was recorded", () => {
		let reg = openSpawn(EMPTY_HELPER_REGISTRY, "p", "c1");
		reg = apply(reg, "p", [iopen("x")]).reg;
		const r = apply(reg, "p", [start("t")]);
		expect(r.reg.sessions.p.openSpawns).toEqual([]);
		expect(r.reg.sessions.p.openInteractions).toEqual([]);
		expect(r.settles).toBe(1);
		expect(hasOpenSpawn(r.reg)).toBe(false);
	});

	it("a repeat turn_start for the current turn changes nothing", () => {
		const r = apply(EMPTY_HELPER_REGISTRY, "h", [start("t"), start("t")]);
		expect(r.settles).toBe(0);
	});

	it("a turn_end for a session with no recorded current turn still settles its approvals", () => {
		const r = recordMarker(EMPTY_HELPER_REGISTRY, "lost", end("t"));
		expect(r.settleApprovals).toBe(true);
	});
});

describe("helper registry: links and spawns (§1, §6, §8; T5, T19)", () => {
	it("link marks a helper once; roster title is recorded", () => {
		let reg = linkHelper(EMPTY_HELPER_REGISTRY, "h", "p", undefined, KIRO_V3_TRAITS);
		expect(isLinked(reg, "h")).toBe(true);
		expect(linkHelper(reg, "h", "p", undefined, KIRO_V3_TRAITS)).toBe(reg);
		reg = recordRosterRow(reg, { sessionId: "h", title: "Run tests" });
		expect(reg.sessions.h.title).toBe("Run tests");
		expect(isLinked(reg, "x")).toBe(false);
	});

	it("a spawn opens on allow, closes on its failed/completed tool call", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, "p", [start("pt")]).reg;
		reg = openSpawn(reg, "p", "c1");
		expect(hasOpenSpawn(reg)).toBe(true);
		reg = closeSpawn(reg, "c1");
		expect(hasOpenSpawn(reg)).toBe(false);
	});

	it("the owning turn's turn_end closes its spawn (T18 cancel mid-spawn); a new turnId does too", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, "p", [start("pt")]).reg;
		reg = openSpawn(reg, "p", "c1");
		expect(hasOpenSpawn(apply(reg, "p", [end("pt", "cancelled")]).reg)).toBe(false);
		expect(hasOpenSpawn(apply(reg, "p", [start("pt2")]).reg)).toBe(false);
		// a late turn_end of another turn doesn't
		expect(hasOpenSpawn(apply(reg, "p", [end("zz")]).reg)).toBe(true);
	});

	it("§8 decision: side session ignored, owned/linked not §8, held while a spawn is open, else shown", () => {
		const base = { owned: false, sideSession: false, linked: false, spawnOpen: false };
		expect(decideUnownedTurnStart({ ...base, sideSession: true, spawnOpen: true })).toEqual({ kind: "ignore" });
		expect(decideUnownedTurnStart({ ...base, owned: true })).toEqual({ kind: "owned" });
		expect(decideUnownedTurnStart({ ...base, linked: true, spawnOpen: true })).toEqual({ kind: "owned" });
		expect(decideUnownedTurnStart({ ...base, spawnOpen: true })).toEqual({ kind: "hold" });
		expect(decideUnownedTurnStart(base)).toEqual({ kind: "show" });
	});

	it("T9b/T19: a turn_start held during a spawn links with no row when the spawn completes with that ID", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, "p", [start("pt")]).reg;
		reg = openSpawn(reg, "p", "c1");
		reg = apply(reg, "h", [start("ht")]).reg; // helper turn_start before its link
		reg = linkHelper(reg, "h", "p", undefined, KIRO_V3_TRAITS);
		reg = closeSpawn(reg, "c1");
		expect(releaseHeldTurnStarts(reg, ["h"])).toEqual([]);
	});

	it("T19: when the spawn fails, a held, still-open, unlinked turn gets §8; one whose turn ended doesn't", () => {
		let reg = apply(EMPTY_HELPER_REGISTRY, "p", [start("pt")]).reg;
		reg = openSpawn(reg, "p", "c1");
		reg = apply(reg, "x", [start("xt")]).reg;
		reg = apply(reg, "y", [start("yt"), end("yt")]).reg;
		expect(releaseHeldTurnStarts(reg, ["x", "y"])).toEqual([]); // still open
		reg = closeSpawn(reg, "c1");
		expect(releaseHeldTurnStarts(reg, ["x", "y"])).toEqual(["x"]);
	});
});

describe("pending queue (§1; T6)", () => {
	const upd = (n: number): PendingItem<number> => ({ kind: "update", payload: n });
	const appr = (n: number): PendingItem<number> => ({ kind: "approval", payload: n });

	function fill(q: PendingQueue<number>, id: string, items: PendingItem<number>[]) {
		const cancelled: PendingItem<number>[] = [];
		for (const it of items) {
			const r = enqueuePending(q, id, it);
			q = r.queue;
			cancelled.push(...r.cancelApprovals);
		}
		return { q, cancelled };
	}

	it("keeps arrival order per ID and hands it over on take", () => {
		const { q } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", [upd(1), appr(2), upd(3)]);
		const t = takePending(q, "h");
		expect(t.items.map((i) => i.payload)).toEqual([1, 2, 3]);
		expect(t.queue.order).toEqual([]);
		expect(t.dropped).toBe(0);
	});

	it("the 9th ID evicts the oldest, and its waiting approvals are returned to cancel", () => {
		let q = EMPTY_PENDING_QUEUE as PendingQueue<number>;
		q = fill(q, "id0", [appr(0)]).q;
		for (let i = 1; i < PENDING_QUEUE_MAX_IDS; i++) q = fill(q, `id${i}`, [upd(i)]).q;
		const r = enqueuePending(q, "id8", upd(8));
		expect(r.queue.order).not.toContain("id0");
		expect(r.queue.order).toHaveLength(PENDING_QUEUE_MAX_IDS);
		expect(r.cancelApprovals.map((a) => a.payload)).toEqual([0]);
	});

	it("the 201st item drops that ID's oldest non-approval and counts it; approvals are never dropped", () => {
		const items = [appr(-1), ...Array.from({ length: PENDING_QUEUE_MAX_ITEMS }, (_, i) => upd(i))];
		const { q, cancelled } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", items);
		const list = q.items.h;
		expect(list).toHaveLength(PENDING_QUEUE_MAX_ITEMS);
		expect(list[0].payload).toBe(-1);
		expect(list[1].payload).toBe(1);
		expect(q.dropped.h).toBe(1);
		expect(cancelled).toEqual([]);
	});

	it("past the cap the newest notify and the open turn's turn_start are kept (I420 part 1 §1 pinning)", () => {
		const note = (n: number): PendingItem<number> => ({ kind: "notify", payload: n });
		const ts = (n: number): PendingItem<number> => ({ kind: "update", payload: n, turnMarker: "start" });
		const items = [note(-2), ts(-1), ...Array.from({ length: PENDING_QUEUE_MAX_ITEMS + 5 }, (_, i) => upd(i))];
		const { q } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", items);
		const list = q.items.h;
		expect(list).toHaveLength(PENDING_QUEUE_MAX_ITEMS);
		expect(list.slice(0, 2).map((i) => i.payload)).toEqual([-2, -1]);
		expect(list[2].payload).toBe(7);
		expect(q.dropped.h).toBe(7);
	});

	it("only the newest notify and the open turn's turn_start are pinned; an ended turn's markers and older notifies drop (I420 part 1 §1)", () => {
		const note = (n: number): PendingItem<number> => ({ kind: "notify", payload: n });
		const ts = (n: number): PendingItem<number> => ({ kind: "update", payload: n, turnMarker: "start" });
		const te = (n: number): PendingItem<number> => ({ kind: "update", payload: n, turnMarker: "end" });
		const head = [note(-4), ts(-3), te(-2), note(-1), ts(0)];
		const tail = Array.from({ length: PENDING_QUEUE_MAX_ITEMS }, (_, i) => upd(i + 1));
		const { q } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", [...head, ...tail]);
		const list = q.items.h.map((i) => i.payload);
		expect(list).toHaveLength(PENDING_QUEUE_MAX_ITEMS);
		expect(list.slice(0, 3)).toEqual([-1, 0, 3]);
		expect(q.dropped.h).toBe(5);
	});

	it("a stale turn_end for an older turn queued after the open turn's start doesn't unpin it (I420 review L5)", () => {
		const note = (n: number): PendingItem<number> => ({ kind: "notify", payload: n });
		const ts = (n: number, turnId: string): PendingItem<number> => ({ kind: "update", payload: n, turnMarker: "start", turnId });
		const te = (n: number, turnId: string): PendingItem<number> => ({ kind: "update", payload: n, turnMarker: "end", turnId });
		const head = [note(-3), ts(-2, "new"), te(-1, "old")];
		const tail = Array.from({ length: PENDING_QUEUE_MAX_ITEMS }, (_, i) => upd(i + 1));
		const { q } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", [...head, ...tail]);
		const list = q.items.h.map((i) => i.payload);
		expect(list.slice(0, 2)).toEqual([-3, -2]);
	});

	it("when only approvals remain, the cap settles the oldest one instead of dropping it", () => {
		const items = Array.from({ length: PENDING_QUEUE_MAX_ITEMS + 1 }, (_, i) => appr(i));
		const { q, cancelled } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", items);
		expect(q.items.h).toHaveLength(PENDING_QUEUE_MAX_ITEMS + 1);
		expect(cancelled.map((c) => c.payload)).toEqual([0]);
		expect(q.items.h[0].settled).toBe(true);
	});

	it("a turn_end while approvals wait settles each once, rows kept", () => {
		let { q } = fill(EMPTY_PENDING_QUEUE as PendingQueue<number>, "h", [appr(1), upd(2), appr(3)]);
		let r = settlePendingApprovals(q, "h");
		expect(r.cancelApprovals.map((a) => a.payload)).toEqual([1, 3]);
		q = r.queue;
		expect(q.items.h).toHaveLength(3);
		r = settlePendingApprovals(q, "h");
		expect(r.cancelApprovals).toEqual([]);
		expect(settlePendingApprovals(q, "none").cancelApprovals).toEqual([]);
	});
});

describe("I497: open times of engine interactions", () => {
	function at(reg: HelperRegistry, id: string, ev: EngineTurnEvent | EngineInteractionEvent, now?: number) {
		return recordMarker(reg, id, ev, now).registry;
	}

	it("records each open's arrival, keeps the first on a duplicate open, and drops it on resolve", () => {
		let reg = at(EMPTY_HELPER_REGISTRY, "H", start("t"), 1);
		reg = at(reg, "H", iopen("c1"), 100);
		reg = at(reg, "H", iopen("c2"), 250);
		reg = at(reg, "H", iopen("c1"), 400);
		expect(reg.sessions.H.interactionOpenedAt).toEqual({ c1: 100, c2: 250 });
		expect(oldestOpenedAt(reg.sessions.H)).toBe(100);
		reg = at(reg, "H", ires("c1"), 450);
		expect(reg.sessions.H.interactionOpenedAt).toEqual({ c2: 250 });
		expect(oldestOpenedAt(reg.sessions.H)).toBe(250);
		reg = at(reg, "H", ires("c2"), 500);
		expect(reg.sessions.H.interactionOpenedAt).toBeUndefined();
		expect(oldestOpenedAt(reg.sessions.H)).toBeNull();
	});

	it("a turn end and a replacing turn start clear the open times with the interactions", () => {
		let reg = at(EMPTY_HELPER_REGISTRY, "H", start("t1"), 1);
		reg = at(reg, "H", iopen("c1"), 100);
		reg = at(at(reg, "H", end("t1"), 200), "H", start("t2"), 300);
		expect(reg.sessions.H.openInteractions).toEqual([]);
		expect(reg.sessions.H.interactionOpenedAt).toBeUndefined();
		reg = at(reg, "H", iopen("c2"), 400);
		reg = at(reg, "H", start("t3"), 500);
		expect(reg.sessions.H.openInteractions).toEqual([]);
		expect(reg.sessions.H.interactionOpenedAt).toBeUndefined();
	});

	it("an open with no arrival time leaves its age unknown (null), so the tray shows it at once", () => {
		let reg = at(EMPTY_HELPER_REGISTRY, "H", iopen("c1"), 100);
		reg = at(reg, "H", iopen("c2"));
		expect(reg.sessions.H.openInteractions).toEqual(["c1", "c2"]);
		expect(oldestOpenedAt(reg.sessions.H)).toBeNull();
	});
});
