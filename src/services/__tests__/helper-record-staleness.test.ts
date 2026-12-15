/**
 * Agent-Spawned Sessions b3, commit 2: a helper's history record.
 *
 * - `recordHelperLink` creates a record with no messages, `helperOf` and a
 *   raised `helperStale`, or raises `helperStale` on the record that holds
 *   the session (every link marks it stale).
 * - `markHelperStale` raises it again (a release, the §8 drop).
 * - A save from a tab that rendered a replay passes the `helperStale` value
 *   it noted; `helperSynced` rises to it and never falls, inside the same
 *   serialized section as the record write. A save that started before a
 *   relink and lands after it leaves the record stale (T31f store half).
 * - A save or rebind that changes `sessionId` clears the three fields.
 * - An engine title written with `keepRecency` keeps the record's place.
 * - The load edge drops invalid values with a warning, never coerces.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1
 * step 1, §2 "When the record is replaced"; T31d, T31f, T34.
 */
import { describe, expect, it } from "vitest";

import { SessionStore, type SessionStorePort } from "../session-store";
import { isHelperRecordStale, normalizeSavedSessions } from "../session-record";
import type { ChatMessage } from "../../types/chat";
import type { SavedSessionInfo } from "../../types/session";

function memoryPort(initial: SavedSessionInfo[] = []) {
	let records = [...initial];
	let gate: Promise<void> | null = null;
	const port: SessionStorePort = {
		getSavedSessions: () => records,
		saveSession: async (info) => {
			if (gate) await gate;
			records = [...records.filter((r) => r.recordId !== info.recordId), info];
		},
	};
	return {
		port,
		get records() {
			return records;
		},
		hold() {
			let release!: () => void;
			gate = new Promise<void>((r) => {
				release = r;
			});
			return () => {
				gate = null;
				release();
			};
		},
	};
}

const msg = (text: string): ChatMessage => ({
	id: text,
	role: "assistant",
	content: [{ type: "text", text }],
	timestamp: new Date(),
});

const link = (store: SessionStore, sessionId = "h1") =>
	store.recordHelperLink({
		sessionId,
		parentSessionId: "p1",
		agentId: "kiro",
		cwd: "/vault",
		title: "Helper of Refactor",
		now: "2026-12-14T10:00:00.000Z",
	});

describe("recordHelperLink", () => {
	it("creates a record with no messages, helperOf and a stale mark", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		const rec = mem.records.find((r) => r.recordId === recordId);
		expect(rec).toMatchObject({
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			title: "Helper of Refactor",
			helperOf: "p1",
			helperStale: 1,
		});
		expect(rec && isHelperRecordStale(rec)).toBe(true);
	});

	it("raises helperStale on a record that already holds the session, keeping its title and recency", async () => {
		const mem = memoryPort([
			{
				recordId: "r1",
				sessionId: "h1",
				agentId: "kiro",
				cwd: "/vault",
				title: "Renamed",
				titleIsCustom: true,
				createdAt: "2026-12-01T00:00:00.000Z",
				updatedAt: "2026-12-02T00:00:00.000Z",
				helperSynced: 3,
				helperStale: 3,
			},
		]);
		const store = new SessionStore(mem.port);
		expect(await link(store)).toBe("r1");
		const rec = mem.records[0];
		expect(rec.helperStale).toBe(4);
		expect(rec.helperOf).toBe("p1");
		expect(rec.title).toBe("Renamed");
		expect(rec.updatedAt).toBe("2026-12-02T00:00:00.000Z");
		expect(isHelperRecordStale(rec)).toBe(true);
	});
});

describe("helperSynced and the noted helperStale (T31d, T31f)", () => {
	it("a save with the noted value syncs the record and never lowers helperSynced", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		await store.recordTurnSave({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("replayed")],
			helperSyncedTo: 1,
		});
		expect(isHelperRecordStale(mem.records[0])).toBe(false);
		await store.markHelperStale("h1");
		expect(mem.records[0].helperStale).toBe(2);
		expect(isHelperRecordStale(mem.records[0])).toBe(true);
		// An older noted value never lowers helperSynced.
		await store.recordTurnSave({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("replayed")],
			helperSyncedTo: 0,
		});
		expect(mem.records[0].helperSynced).toBe(1);
	});

	it("a save without a noted value leaves the record stale", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		await store.recordTurnSave({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("live")],
		});
		expect(isHelperRecordStale(mem.records[0])).toBe(true);
	});

	it("a save that started before a relink and lands after it leaves the record stale", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store); // helperStale 1, noted by the tab
		const release = mem.hold();
		const save = store.recordTurnSave({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("replayed")],
			helperSyncedTo: 1,
		});
		const relink = link(store); // queued behind the save
		release();
		await Promise.all([save, relink]);
		expect(mem.records[0].helperStale).toBe(2);
		expect(mem.records[0].helperSynced).toBe(1);
		expect(isHelperRecordStale(mem.records[0])).toBe(true);
	});

	it("markHelperStale on a record without helperOf, or with no record, writes nothing", async () => {
		const plain: SavedSessionInfo = {
			recordId: "r1",
			sessionId: "s1",
			agentId: "kiro",
			cwd: "/vault",
			createdAt: "x",
			updatedAt: "x",
		};
		const mem = memoryPort([plain]);
		const store = new SessionStore(mem.port);
		await store.markHelperStale("s1");
		await store.markHelperStale("missing");
		expect(mem.records).toEqual([plain]);
	});
});

describe("leaving the helper (a fallback to a new session)", () => {
	it("a turn save that changes sessionId clears helperOf, helperStale and helperSynced", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		await store.recordTurnSave({
			recordId,
			sessionId: "fresh",
			agentId: "kiro",
			cwd: "/vault",
			messages: [msg("new")],
			helperSyncedTo: 1,
		});
		const rec = mem.records[0];
		expect(rec.sessionId).toBe("fresh");
		expect(rec.helperOf).toBeUndefined();
		expect(rec.helperStale).toBeUndefined();
		expect(rec.helperSynced).toBeUndefined();
	});

	it("rebindSession clears them too", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		await store.rebindSession({ recordId, sessionId: "fresh" });
		const rec = mem.records[0];
		expect(rec.helperOf).toBeUndefined();
		expect(rec.helperStale).toBeUndefined();
	});
});

describe("engine titles for a helper with no tab (T34 store half)", () => {
	it("keepRecency writes the title without moving the record in Session History", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		const before = mem.records[0].updatedAt;
		await store.applySuggestedTitle({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			suggestedTitle: "Update token tests",
			keepCustom: true,
			keepRecency: true,
			now: "2026-12-14T11:00:00.000Z",
		});
		expect(mem.records[0].title).toBe("Update token tests");
		expect(mem.records[0].updatedAt).toBe(before);
	});

	it("keepCustom leaves a renamed record's title", async () => {
		const mem = memoryPort();
		const store = new SessionStore(mem.port);
		const recordId = await link(store);
		await store.renameSession({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			title: "Mine",
			createIfMissing: false,
		});
		await store.applySuggestedTitle({
			recordId,
			sessionId: "h1",
			agentId: "kiro",
			cwd: "/vault",
			suggestedTitle: "Engine",
			keepCustom: true,
			keepRecency: true,
		});
		expect(mem.records[0].title).toBe("Mine");
	});
});

describe("load edge", () => {
	it("drops invalid helper fields with a warning and keeps the record", () => {
		const warnings: string[] = [];
		const [rec] = normalizeSavedSessions(
			[
				{
					recordId: "r1",
					sessionId: "h1",
					agentId: "kiro",
					cwd: "/v",
					createdAt: "x",
					updatedAt: "x",
					helperOf: 7,
					helperStale: "2",
					helperSynced: -1,
				},
			],
			(m) => warnings.push(m),
		);
		expect(rec.helperOf).toBeUndefined();
		expect(rec.helperStale).toBeUndefined();
		expect(rec.helperSynced).toBeUndefined();
		expect(warnings.length).toBe(3);
	});

	it("keeps valid helper fields", () => {
		const [rec] = normalizeSavedSessions(
			[
				{
					recordId: "r1",
					sessionId: "h1",
					agentId: "kiro",
					cwd: "/v",
					createdAt: "x",
					updatedAt: "x",
					helperOf: "p1",
					helperStale: 2,
					helperSynced: 1,
				},
			],
			() => {},
		);
		expect(rec).toMatchObject({ helperOf: "p1", helperStale: 2, helperSynced: 1 });
	});
});
