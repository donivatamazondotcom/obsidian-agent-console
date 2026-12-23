/**
 * I415 fix (a): "Helper ended its turn without messaging its parent" §1–2.
 *
 * A helper owes its parent a reply from a notify parent→helper until a
 * notify helper→parent. A live turn end that closes the helper's current
 * turn while it owes writes one `helper_no_reply` update for the tab that
 * shows the parent session (this tab, or the parent's route), never the
 * current tab as a fall-back.
 *
 * Seams (R2): the pure `recordHelperNotify` / `recordMarker`, and the
 * handler's public `sessionNotify` / `sessionUpdate` as AcpClient wires
 * them. Shapes are the probe traces' (Kiro Session Messaging T21–T27).
 * Literals (R5).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { PermissionManager } from "../permission-handler";
import {
	EMPTY_HELPER_REGISTRY,
	linkHelper,
	recordHelperNotify,
	recordMarker,
	KIRO_V3_TRAITS,
} from "../helper-sessions";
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

function makeHandler(current: string | null) {
	const received: SessionUpdate[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, () => true);
	handler = new AcpHandler(
		perm,
		fakeTerminals() as unknown as Terminals,
		() => "/w",
		() => current,
		logger,
		() => "posix",
		() => true,
		() => true,
		null,
		() => ({ limit: null, pendingFor: (id) => perm.hasPendingFor(id) }),
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, received };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason = "end_turn") =>
	marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason }, stopReason });
const replayed = (u: Record<string, unknown>) => ({
	...u,
	_meta: { kiro: { ...(u._meta as { kiro: Record<string, unknown> }).kiro, replay: true } },
});
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const notify = (to: string, from: string, message = "m") => ({ sessionId: to, callerSessionId: from, message });

const noReplies = (received: SessionUpdate[]) =>
	received
		.filter((u) => u.type === "helper_no_reply")
		.map((u) => {
			const n = u as Extract<SessionUpdate, { type: "helper_no_reply" }>;
			return { sessionId: n.sessionId, helper: n.helperSessionId, reason: n.stopReason };
		});

/** P spawns H: the task notify (P→H), H's turn starts, then the link. */
async function spawned(h: AcpHandler, helper = "H", parent = "P", turn = "t1") {
	await h.sessionNotify(notify(helper, parent, "task"));
	await h.sessionUpdate(upd(helper, tstart(turn)));
	await h.sessionUpdate(upd(parent, linkOutput(`c-${helper}`, helper)));
}

describe("recordHelperNotify / recordMarker (T1)", () => {
	const linked = () => linkHelper(EMPTY_HELPER_REGISTRY, "H", "P", undefined, KIRO_V3_TRAITS);
	const start = { type: "engine_turn", phase: "start", turnId: "t1" } as const;
	const end = (turnId = "t1", stopReason = "end_turn") =>
		({ type: "engine_turn", phase: "end", turnId, stopReason }) as const;

	it("a parent notify makes the helper owe; a closing turn end reports it once", () => {
		let reg = recordMarker(linked(), "H", start).registry;
		reg = recordHelperNotify(reg, "P", "H");
		const r = recordMarker(reg, "H", end(), 1);
		expect(r.endedOwing).toEqual({ parentSessionId: "P", reason: "end_turn" });
		const again = recordMarker(recordMarker(r.registry, "H", { ...start, turnId: "t2" }).registry, "H", end("t2"), 2);
		expect(again.endedOwing).toBeNull();
	});

	it("a reply to the parent clears it; a message to someone else doesn't", () => {
		let reg = recordHelperNotify(recordMarker(linked(), "H", start).registry, "P", "H");
		expect(recordMarker(recordHelperNotify(reg, "H", "P"), "H", end(), 1).endedOwing).toBeNull();
		reg = recordHelperNotify(reg, "H", "S");
		expect(recordMarker(reg, "H", end(), 1).endedOwing).toEqual({ parentSessionId: "P", reason: "end_turn" });
	});

	it("a notify and a reply before the link both count", () => {
		let reg = recordHelperNotify(EMPTY_HELPER_REGISTRY, "P", "H");
		reg = recordMarker(reg, "H", start).registry;
		reg = linkHelper(reg, "H", "P", undefined, KIRO_V3_TRAITS);
		expect(recordMarker(reg, "H", end(), 1).endedOwing).not.toBeNull();
		let reg2 = recordHelperNotify(EMPTY_HELPER_REGISTRY, "P", "H");
		reg2 = recordHelperNotify(recordMarker(reg2, "H", start).registry, "H", "P");
		reg2 = linkHelper(reg2, "H", "P", undefined, KIRO_V3_TRAITS);
		expect(recordMarker(reg2, "H", end(), 1).endedOwing).toBeNull();
	});

	it("a sibling's notify after the parent's keeps the parent owed", () => {
		let reg = recordHelperNotify(recordMarker(linked(), "H", start).registry, "P", "H");
		reg = recordHelperNotify(reg, "S", "H");
		expect(recordMarker(reg, "H", end(), 1).endedOwing).not.toBeNull();
	});

	it("a late turn end for a replaced turn reports nothing", () => {
		let reg = recordHelperNotify(recordMarker(linked(), "H", start).registry, "P", "H");
		reg = recordMarker(reg, "H", { ...start, turnId: "t2" }).registry;
		expect(recordMarker(reg, "H", end("t1"), 1).endedOwing).toBeNull();
	});

	it("an unlinked session's turn end reports nothing", () => {
		let reg = recordMarker(EMPTY_HELPER_REGISTRY, "H", start).registry;
		reg = recordHelperNotify(reg, "P", "H");
		expect(recordMarker(reg, "H", end(), 1).endedOwing).toBeNull();
	});
});

describe("helper_no_reply from the handler (T2–T6, T9–T11, T13–T14)", () => {
	it("T2: a helper that replies writes no row; one that ends silent writes one for the parent", async () => {
		const a = makeHandler("P");
		await spawned(a.handler);
		await a.handler.sessionNotify(notify("P", "H", "RESULT"));
		await a.handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(a.received)).toEqual([]);

		const b = makeHandler("P");
		await spawned(b.handler);
		await b.handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(b.received)).toEqual([{ sessionId: "P", helper: "H", reason: "end_turn" }]);
	});

	it("T3: a helper that messages only a sibling still gets the row", async () => {
		const h = makeHandler("P");
		await spawned(h.handler);
		await h.handler.sessionNotify(notify("S", "H"));
		await h.handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(h.received)).toHaveLength(1);
	});

	it("T4: an idle helper woken by the parent that ends silent gets a row; T4b: a mid-turn message answered in that turn doesn't", async () => {
		const h = makeHandler("P");
		await spawned(h.handler);
		await h.handler.sessionNotify(notify("P", "H", "RESULT"));
		await h.handler.sessionUpdate(upd("H", tend("t1")));
		await h.handler.sessionNotify(notify("H", "P", "status?"));
		await h.handler.sessionUpdate(upd("H", tstart("t2")));
		await h.handler.sessionUpdate(upd("H", tend("t2")));
		expect(noReplies(h.received)).toEqual([{ sessionId: "P", helper: "H", reason: "end_turn" }]);

		const b = makeHandler("P");
		await spawned(b.handler);
		await b.handler.sessionNotify(notify("H", "P", "also this"));
		await b.handler.sessionNotify(notify("P", "H", "RESULT"));
		await b.handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(b.received)).toEqual([]);
	});

	it("T5: stop and limit endings each write a row with their reason", async () => {
		for (const reason of ["cancelled", "max_tokens", "max_turn_requests", "refusal"]) {
			const h = makeHandler("P");
			await spawned(h.handler);
			await h.handler.sessionUpdate(upd("H", tend("t1", reason)));
			expect(noReplies(h.received)).toEqual([{ sessionId: "P", helper: "H", reason }]);
		}
	});

	it("Delta 1: an unknown stop reason keeps its raw value on the row and is logged; a known one isn't", async () => {
		const tagged = () =>
			vi.mocked(logger.log).mock.calls.filter((c) => c[0] === "helperNoReplyUnknownReason:");
		vi.mocked(logger.log).mockClear();
		const h = makeHandler("P");
		await spawned(h.handler);
		await h.handler.sessionUpdate(upd("H", tend("t1", "weird")));
		expect(noReplies(h.received)).toEqual([{ sessionId: "P", helper: "H", reason: "weird" }]);
		expect(tagged()).toEqual([["helperNoReplyUnknownReason:", { helperId: "H", reason: "weird" }]]);

		vi.mocked(logger.log).mockClear();
		const k = makeHandler("P");
		await spawned(k.handler);
		await k.handler.sessionUpdate(upd("H", tend("t1", "max_tokens")));
		expect(noReplies(k.received)).toEqual([{ sessionId: "P", helper: "H", reason: "max_tokens" }]);
		expect(tagged()).toEqual([]);

		vi.mocked(logger.log).mockClear();
		const e = makeHandler("P");
		await spawned(e.handler);
		await e.handler.sessionUpdate(upd("H", tend("t1", "error")));
		expect(noReplies(e.received)).toEqual([{ sessionId: "P", helper: "H", reason: "error" }]);
		expect(tagged()).toEqual([]);
	});

	it("T5b: a teardown before any turn end writes nothing", async () => {
		const h = makeHandler("P");
		await spawned(h.handler);
		h.handler.resetProcessTracking();
		await h.handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(h.received)).toEqual([]);
	});

	it("T6: replayed markers write nothing", async () => {
		const h = makeHandler("P");
		await h.handler.sessionUpdate(upd("P", linkOutput("c-H", "H")));
		await h.handler.sessionNotify(notify("H", "P", "task"));
		await h.handler.sessionUpdate(upd("H", replayed(tstart("old"))));
		await h.handler.sessionUpdate(upd("H", replayed(tend("old"))));
		expect(noReplies(h.received)).toEqual([]);
	});

	it("T9: a parent shown by a route gets the row through the route", async () => {
		const top = makeHandler("P");
		const mid = makeHandler("M");
		await spawned(top.handler, "M", "P", "tm");
		top.handler.addRoute("M", mid.handler);
		await spawned(top.handler, "G", "M", "tg");
		await top.handler.sessionUpdate(upd("G", tend("tg")));
		expect(noReplies(mid.received)).toEqual([{ sessionId: "M", helper: "G", reason: "end_turn" }]);
		expect(noReplies(top.received)).toEqual([]);
	});

	it("T9b: a parent helper with no tab gets no row anywhere", async () => {
		const top = makeHandler("P");
		await spawned(top.handler, "M", "P", "tm");
		await spawned(top.handler, "G", "M", "tg");
		await top.handler.sessionUpdate(upd("G", tend("tg")));
		expect(noReplies(top.received)).toEqual([]);
	});

	it("T9c: a helper of a session this tab no longer shows gets no row", async () => {
		const state = { current: "P" as string | null };
		const received: SessionUpdate[] = [];
		const perm = new PermissionManager({ onSessionUpdate: () => {} }, () => true);
		const handler = new AcpHandler(
			perm,
			fakeTerminals() as unknown as Terminals,
			() => "/w",
			() => state.current,
			logger,
			() => "posix",
			() => true,
			() => true,
			null,
			() => ({ limit: null, pendingFor: () => false }),
		);
		handler.onSessionUpdate((u) => received.push(u));
		await spawned(handler);
		state.current = "P2";
		await handler.sessionUpdate(upd("H", tend("t1")));
		expect(noReplies(received)).toEqual([]);
	});

	it("T10/T11: turns the parent didn't start (a prompt in the helper's tab, a sibling's wake) write nothing", async () => {
		const h = makeHandler("P");
		await spawned(h.handler);
		await h.handler.sessionNotify(notify("P", "H", "RESULT"));
		await h.handler.sessionUpdate(upd("H", tend("t1")));
		await h.handler.sessionUpdate(upd("H", tstart("user-turn")));
		await h.handler.sessionUpdate(upd("H", tend("user-turn")));
		await h.handler.sessionNotify(notify("H", "S", "ping"));
		await h.handler.sessionUpdate(upd("H", tstart("sib")));
		await h.handler.sessionUpdate(upd("H", tend("sib")));
		expect(noReplies(h.received)).toEqual([]);
	});

	it("T13/T14: a later turn with no notify that replies, or stays silent, adds no second row", async () => {
		const h = makeHandler("P");
		await spawned(h.handler);
		await h.handler.sessionUpdate(upd("H", tend("t1")));
		await h.handler.sessionUpdate(upd("H", tstart("rewake")));
		await h.handler.sessionUpdate(upd("H", tend("rewake")));
		await h.handler.sessionUpdate(upd("H", tstart("rewake2")));
		await h.handler.sessionNotify(notify("P", "H", "late"));
		await h.handler.sessionUpdate(upd("H", tend("rewake2")));
		expect(noReplies(h.received)).toHaveLength(1);
	});
});
