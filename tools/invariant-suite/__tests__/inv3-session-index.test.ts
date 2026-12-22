/**
 * I428: INV-3's pure checks. A helper record with no transcript file is
 * exempt only while no save has caught up with it (no `helperSynced`, no
 * `lastTurnAt`).
 */
import { describe, expect, it } from "vitest";
import {
	checkSessionIndex,
	isTablessHelperRecord,
	sessionIndexResult,
	type IndexRecord,
} from "../lib/invariants";

const rec = (id: string, extra: Partial<IndexRecord> = {}): IndexRecord => ({
	recordId: id,
	sessionId: `s-${id}`,
	agentId: "kiro",
	...extra,
});

const check = (sessions: IndexRecord[], files: string[] = [], tabs: { sessionId?: unknown; recordId?: unknown }[] = []) =>
	checkSessionIndex({ sessions, files, tabs });

describe("isTablessHelperRecord", () => {
	it("is true for a record recordHelperLink created", () => {
		expect(isTablessHelperRecord(rec("h", { helperOf: "s-p", helperSynced: undefined }))).toBe(true);
		expect(isTablessHelperRecord(rec("h", { helperOf: "s-p", helperSynced: 0 }))).toBe(true);
	});
	it("is false once a replay save or a turn-end save landed", () => {
		expect(isTablessHelperRecord(rec("h", { helperOf: "s-p", helperSynced: 1 }))).toBe(false);
		expect(isTablessHelperRecord(rec("h", { helperOf: "s-p", lastTurnAt: "2026-12-16T10:00:00Z" }))).toBe(false);
	});
	it("sub-agent tabs: is true for a subagentOf record no save has reached, false after a save or a rename", () => {
		const t = "2026-12-21T10:00:00Z";
		expect(isTablessHelperRecord(rec("c", { subagentOf: "s-p", createdAt: t, updatedAt: t }))).toBe(true);
		expect(isTablessHelperRecord(rec("c", { subagentOf: "s-p", createdAt: t, updatedAt: "2026-12-21T10:00:05Z" }))).toBe(false);
		expect(isTablessHelperRecord(rec("c", { createdAt: t, updatedAt: t }))).toBe(false);
	});
	it("is false for a record that isn't a helper", () => {
		expect(isTablessHelperRecord(rec("a"))).toBe(false);
		expect(isTablessHelperRecord(rec("a", { helperOf: "" }))).toBe(false);
	});
});

describe("checkSessionIndex", () => {
	it("exempts a tab-less helper record with no file and counts it", () => {
		const r = check([rec("p", { lastTurnAt: "t" }), rec("h", { helperOf: "s-p" })], ["p.json"]);
		expect(r.missingFiles).toEqual([]);
		expect(r.tablessHelpers).toEqual(["h"]);
		expect(sessionIndexResult(r)).toEqual({
			status: "pass",
			detail: "2 index entries all have disk artifacts (1 tab-less helper record without a transcript, by design); all tab slices resolve",
		});
	});

	it("doesn't count a tab-less helper record that has its file", () => {
		const r = check([rec("h", { helperOf: "s-p" })], ["h.json"]);
		expect(r.tablessHelpers).toEqual([]);
		expect(sessionIndexResult(r).detail).toBe("1 index entries all have disk artifacts; all tab slices resolve");
	});

	it("flags a synced helper record with no file", () => {
		const r = check([rec("h", { helperOf: "s-p", helperSynced: 2 })]);
		expect(r.missingFiles).toEqual(["h"]);
		expect(sessionIndexResult(r).status).toBe("fail");
	});

	it("flags an in-place-attached helper record with a finished turn and no file", () => {
		const r = check([rec("h", { helperOf: "s-p", lastTurnAt: "2026-12-16T10:00:00Z" })]);
		expect(r.missingFiles).toEqual(["h"]);
	});

	it("flags an ordinary record with no file", () => {
		const r = check([rec("a")]);
		expect(r.missingFiles).toEqual(["a"]);
		expect(sessionIndexResult(r).detail).toBe("index entries without disk file: a");
	});

	it("falls back to the session ID when a record has no record ID", () => {
		const r = check([{ sessionId: "legacy", agentId: "kiro" }], ["legacy.json"]);
		expect(r.missingFiles).toEqual([]);
		expect(r.invalidEntries).toBe(1);
	});

	it("matches escaped file names for records and for tab slices", () => {
		const r = check(
			[rec("a:b/c")],
			["a_b_c.json", "x_y.json"],
			[{ sessionId: "s-z", recordId: "x.y" }],
		);
		expect(r.missingFiles).toEqual([]);
		expect(r.orphanSlices).toEqual([]);
	});

	it("keeps the other checks", () => {
		const r = check(
			[rec("a"), rec("a"), { recordId: "b", sessionId: "s-a", agentId: "" }],
			["a.json", "b.json"],
			[{ sessionId: "s-a" }, { sessionId: "s-gone" }, { sessionId: "s-q", recordId: "rec-gone" }, { sessionId: "" }],
		);
		expect(r.invalidEntries).toBe(1);
		expect(r.duplicateRecordIds).toEqual(["a"]);
		expect(r.duplicateSessionIds).toEqual(["s-a", "s-a"]);
		expect(r.orphanSlices).toEqual(["s-gone", "rec-gone"]);
		expect(sessionIndexResult(r).detail).toBe(
			"1 index entries missing recordId/sessionId/agentId; duplicate recordIds: a; two records for one agent session (I269): s-a, s-a; tab slices referencing unknown sessions: s-gone, rec-gone",
		);
	});
});
