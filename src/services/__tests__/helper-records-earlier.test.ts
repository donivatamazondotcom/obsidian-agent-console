/**
 * Agent-Spawned Sessions b3 delta-3 (earlier helpers after a restart), the
 * store half (T39, T39 turn-save move): `helperLinks` counts links on both
 * link branches, Clear stores the link count it hid at, the noted mark only
 * rises, and every move of a record to another session ID remembers the old
 * one in `priorSessionIds`. The load edge drops invalid values, never
 * coerces.
 */
import { describe, expect, it } from "vitest";

import { SessionStore, type SessionStorePort } from "../session-store";
import {
	isHelperRowHidden,
	normalizeSavedSessions,
	withoutHelperFields,
} from "../session-record";
import type { ChatMessage } from "../../types/chat";
import type { SavedSessionInfo } from "../../types/session";

function memoryPort(initial: SavedSessionInfo[] = []) {
	let records = [...initial];
	const port: SessionStorePort = {
		getSavedSessions: () => records,
		saveSession: async (info) => {
			await Promise.resolve();
			records = [...records.filter((r) => r.recordId !== info.recordId), info];
		},
	};
	return {
		port,
		get records() {
			return records;
		},
		byId(sessionId: string) {
			return records.find((r) => r.sessionId === sessionId);
		},
	};
}

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: over.sessionId ?? "r",
	sessionId: "s",
	agentId: "kiro",
	cwd: "/vault",
	title: "T",
	createdAt: "2026-12-16T10:00:00.000Z",
	updatedAt: "2026-12-16T10:00:00.000Z",
	...over,
});

const link = (store: SessionStore, sessionId = "h1") =>
	store.recordHelperLink({
		sessionId,
		parentSessionId: "p1",
		agentId: "kiro",
		cwd: "/vault",
		title: "Helper of Refactor",
		now: "2026-12-16T10:00:00.000Z",
	});

const msg = (text: string): ChatMessage => ({
	id: text,
	role: "user",
	content: [{ type: "text", text }],
	timestamp: new Date(),
});

describe("helperLinks counts links on both branches", () => {
	it("recordHelperLink sets 1 on create and raises it on an existing record", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		await link(store);
		expect(mem.byId("h1")?.helperLinks).toBe(1);
		await link(store);
		expect(mem.byId("h1")?.helperLinks).toBe(2);
	});

	it("noteHelperLinked raises it, sets a missing helperOf, keeps recency, and writes nothing with no record", async () => {
		const mem = memoryPort([rec({ sessionId: "h1", recordId: "rh" })]);
		const store = new SessionStore(mem.port);
		await store.noteHelperLinked("h1", "p1");
		expect(mem.byId("h1")).toMatchObject({ helperLinks: 1, helperOf: "p1" });
		expect(mem.byId("h1")?.updatedAt).toBe("2026-12-16T10:00:00.000Z");
		await store.noteHelperLinked("h1", "other");
		expect(mem.byId("h1")).toMatchObject({ helperLinks: 2, helperOf: "p1" });
		await store.noteHelperLinked("missing", "p1");
		expect(mem.records).toHaveLength(1);
	});

	it("a tab release (markHelperStale) doesn't touch helperLinks", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		await link(store);
		await store.markHelperStale("h1");
		expect(mem.byId("h1")?.helperLinks).toBe(1);
	});
});

describe("Clear hides a row until the next link", () => {
	it("hideHelperRow stores the current link count and keeps recency; a link shows it again", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		await link(store);
		await store.hideHelperRow("h1");
		const hidden = mem.byId("h1")!;
		expect(hidden.helperTrayHiddenAt).toBe(1);
		expect(hidden.updatedAt).toBe("2026-12-16T10:00:00.000Z");
		expect(isHelperRowHidden(hidden)).toBe(true);
		await store.noteHelperLinked("h1", "p1");
		expect(isHelperRowHidden(mem.byId("h1")!)).toBe(false);
	});

	it("a record from before this change (no helperLinks) hides at 0", async () => {
		const mem = memoryPort([rec({ sessionId: "h1", helperOf: "p1" })]);
		const store = new SessionStore(mem.port);
		await store.hideHelperRow("h1");
		expect(mem.byId("h1")?.helperTrayHiddenAt).toBe(0);
		expect(isHelperRowHidden(mem.byId("h1")!)).toBe(true);
	});

	it("skips an ID with no record", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		await store.hideHelperRow("nope");
		expect(mem.records).toHaveLength(0);
	});
});

describe("markHelperEndsNoted only rises", () => {
	it("takes the larger of the stored and the given link count", async () => {
		const mem = memoryPort([
			rec({ sessionId: "a", recordId: "a", helperOf: "p1", helperLinks: 3 }),
			rec({ sessionId: "b", recordId: "b", helperOf: "p1", helperEndNoted: 5 }),
		]);
		const store = new SessionStore(mem.port);
		await store.markHelperEndsNoted([
			{ sessionId: "a", links: 3 },
			{ sessionId: "b", links: 2 },
			{ sessionId: "gone", links: 1 },
		]);
		expect(mem.byId("a")?.helperEndNoted).toBe(3);
		expect(mem.byId("b")?.helperEndNoted).toBe(5);
		expect(mem.records).toHaveLength(2);
	});
});

describe("priorSessionIds remember every move to another session", () => {
	it("rebindSession appends the old ID, deduped, capped at 20 (oldest dropped)", async () => {
		const prior = Array.from({ length: 20 }, (_, i) => `old${i}`);
		const mem = memoryPort([
			rec({ recordId: "chat", sessionId: "cur", priorSessionIds: prior }),
		]);
		const store = new SessionStore(mem.port);
		await store.rebindSession({ recordId: "chat", sessionId: "new1" });
		const r = mem.records[0];
		expect(r.sessionId).toBe("new1");
		expect(r.priorSessionIds).toHaveLength(20);
		expect(r.priorSessionIds?.[19]).toBe("cur");
		expect(r.priorSessionIds).not.toContain("old0");
		// Back to an ID already listed: deduped, never the record's own ID.
		await store.rebindSession({ recordId: "chat", sessionId: "cur" });
		const r2 = mem.records[0];
		expect(r2.priorSessionIds).not.toContain("cur");
		expect(r2.priorSessionIds?.filter((x) => x === "new1")).toHaveLength(1);
	});

	it("the turn save's move appends the old ID too", async () => {
		const mem = memoryPort([rec({ recordId: "chat", sessionId: "cur" })]);
		const store = new SessionStore(mem.port);
		await store.recordTurnSave({
			recordId: "chat",
			sessionId: "moved",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("hi")],
			now: "2026-12-16T11:00:00.000Z",
		});
		const r = mem.records[0];
		expect(r.sessionId).toBe("moved");
		expect(r.priorSessionIds).toEqual(["cur"]);
	});
});

describe("load edge and withoutHelperFields", () => {
	it("drops invalid values and invalid prior IDs, keeping the record", () => {
		const warnings: string[] = [];
		const [r] = normalizeSavedSessions(
			[
				{
					...rec({ sessionId: "x" }),
					helperLinks: -1,
					helperTrayHiddenAt: 1.5,
					helperEndNoted: "2",
					priorSessionIds: ["a", "", 3, "a", "x", "b"],
				},
			] as unknown[],
			(m) => warnings.push(m),
		);
		expect(r.helperLinks).toBeUndefined();
		expect(r.helperTrayHiddenAt).toBeUndefined();
		expect(r.helperEndNoted).toBeUndefined();
		expect(r.priorSessionIds).toEqual(["a", "b"]);
		expect(warnings.length).toBeGreaterThanOrEqual(4);
	});

	it("a non-array priorSessionIds is dropped", () => {
		const [r] = normalizeSavedSessions(
			[{ ...rec({ sessionId: "x" }), priorSessionIds: "a" }] as unknown[],
			() => {},
		);
		expect(r.priorSessionIds).toBeUndefined();
	});

	it("withoutHelperFields drops the three helper fields and keeps priorSessionIds", () => {
		const out = withoutHelperFields(
			rec({
				helperOf: "p",
				helperStale: 1,
				helperLinks: 2,
				helperTrayHiddenAt: 2,
				helperEndNoted: 2,
				priorSessionIds: ["o"],
			}),
		);
		expect(out.helperLinks).toBeUndefined();
		expect(out.helperTrayHiddenAt).toBeUndefined();
		expect(out.helperEndNoted).toBeUndefined();
		expect(out.priorSessionIds).toEqual(["o"]);
	});
});
