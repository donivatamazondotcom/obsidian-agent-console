/**
 * b4 — the pure decisions behind a helper tab's mark across a restart
 * ([[Agent-Spawned Sessions – b4 delta, helper tab mark across restart]]).
 *
 * - `parseSpawnedBy`: the one validator for a saved `spawnedBy`, used before
 *   the write and at the restore edge (T20 parser truth table).
 * - `restoredHelperId`: the `helperIdRef` seed that makes a restored marked
 *   tab a detached helper tab (T18 restore fallback).
 * - `decideReloadEntry`: the reload wrapper's entry (T18 hard reload, D6
 *   extended, Decision 27).
 *
 * Literal expected values (R5); no mocks (R4).
 */
import { describe, expect, it, vi } from "vitest";

import {
	decideReloadEntry,
	parseSpawnedBy,
	restoredHelperId,
} from "../helper-tab";

const valid = { tabId: "parent-tab", sessionId: "parent-sid", label: "Plan the trip" };

describe("parseSpawnedBy (T20 parser)", () => {
	it("keeps a valid value as a fresh object with exactly the three fields", () => {
		const onInvalid = vi.fn();
		const raw = { ...valid, extra: "dropped" };
		const parsed = parseSpawnedBy(raw, onInvalid);
		expect(parsed).toEqual(valid);
		expect(parsed).not.toBe(raw);
		expect(Object.keys(parsed ?? {}).sort()).toEqual(["label", "sessionId", "tabId"]);
		expect(onInvalid).not.toHaveBeenCalled();
	});

	it("keeps an empty sessionId (a parent with no session at link time)", () => {
		expect(parseSpawnedBy({ ...valid, sessionId: "" }, vi.fn())).toEqual({
			tabId: "parent-tab",
			sessionId: "",
			label: "Plan the trip",
		});
	});

	it("keeps an empty label", () => {
		expect(parseSpawnedBy({ ...valid, label: "" }, vi.fn())?.label).toBe("");
	});

	it("absent is no mark and no log", () => {
		const onInvalid = vi.fn();
		expect(parseSpawnedBy(undefined, onInvalid)).toBeUndefined();
		expect(onInvalid).not.toHaveBeenCalled();
	});

	it.each([
		["null", null],
		["a string", "parent-tab"],
		["a number", 7],
		["an array", [valid]],
		["missing tabId", { sessionId: "s", label: "l" }],
		["empty tabId", { ...valid, tabId: "" }],
		["non-string sessionId", { ...valid, sessionId: 3 }],
		["missing sessionId", { tabId: "t", label: "l" }],
		["non-string label", { ...valid, label: null }],
	])("drops %s with one log", (_name, raw) => {
		const onInvalid = vi.fn();
		expect(parseSpawnedBy(raw, onInvalid)).toBeUndefined();
		expect(onInvalid).toHaveBeenCalledTimes(1);
		expect(onInvalid).toHaveBeenCalledWith(raw);
	});
});

describe("restoredHelperId (T18 seed)", () => {
	it("a marked tab with a restored session seeds that session", () => {
		expect(
			restoredHelperId({ spawnedBy: valid, restoredSessionId: "helper-1" }),
		).toBe("helper-1");
	});

	it("an unmarked tab seeds nothing", () => {
		expect(
			restoredHelperId({ spawnedBy: null, restoredSessionId: "helper-1" }),
		).toBeNull();
		expect(
			restoredHelperId({ spawnedBy: undefined, restoredSessionId: "helper-1" }),
		).toBeNull();
	});

	it("a marked tab with a null or empty session seeds nothing", () => {
		expect(restoredHelperId({ spawnedBy: valid, restoredSessionId: null })).toBeNull();
		expect(restoredHelperId({ spawnedBy: valid, restoredSessionId: "" })).toBeNull();
		expect(
			restoredHelperId({ spawnedBy: valid, restoredSessionId: undefined }),
		).toBeNull();
	});
});

describe("decideReloadEntry (T18 hard reload, Decision 27)", () => {
	it.each([
		// hard, attached, helperTab → kind
		[true, true, true, "refuse"],
		[true, true, false, "refuse"],
		[false, true, true, "readopt"],
		[false, true, false, "readopt"],
		[true, false, true, "open_new_tab"],
		[true, false, false, "continue"],
		[false, false, true, "continue"],
		[false, false, false, "continue"],
	] as const)(
		"hard=%s attached=%s helperTab=%s → %s",
		(hard, attached, helperTab, kind) => {
			expect(decideReloadEntry({ hard, attached, helperTab })).toBe(kind);
		},
	);
});
