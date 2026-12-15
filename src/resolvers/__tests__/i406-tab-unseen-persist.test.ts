/**
 * I406 — the pure halves of persisting the unread mark
 * ([[Persist Unread Tab Mark Across Reload]] steps 1, 2, 4, 5).
 *
 * - `persistUnseen`: the write edge. Only a mark is written.
 * - `readPersistedUnseen`: the restore edge. Absent → no mark, no log; a bad
 *   value → no mark, logged once; never throws, so one bad tab can't drop the
 *   tab set.
 * - `unseenSignature`: marked tabs only, sorted, so a tab reporting no mark
 *   never changes it.
 * - `pickUnseenSeed`: the live mark wins over the startup snapshot, so a
 *   remount (TabErrorBoundary Retry) doesn't bring back a cleared mark.
 */
import { describe, expect, it, vi } from "vitest";
import {
	persistUnseen,
	pickUnseenSeed,
	readPersistedUnseen,
	unseenSignature,
} from "../tab-unseen";
import type { TabUnseen } from "../../types/tab";

describe("persistUnseen", () => {
	it("writes only a mark", () => {
		expect(persistUnseen(null)).toBeUndefined();
		expect(persistUnseen({ kind: "done" })).toBe("done");
		expect(persistUnseen({ kind: "stopped" })).toBe("stopped");
	});
});

describe("readPersistedUnseen", () => {
	it("absent reads as no mark, with no log (tabs saved before I406)", () => {
		const onInvalid = vi.fn();
		expect(readPersistedUnseen(undefined, onInvalid)).toBeNull();
		expect(onInvalid).not.toHaveBeenCalled();
	});

	it("reads both kinds", () => {
		const onInvalid = vi.fn();
		expect(readPersistedUnseen("done", onInvalid)).toEqual({ kind: "done" });
		expect(readPersistedUnseen("stopped", onInvalid)).toEqual({ kind: "stopped" });
		expect(onInvalid).not.toHaveBeenCalled();
	});

	it.each([42, "x", null, { kind: "done" }, true])(
		"a bad value (%j) reads as no mark and is logged once",
		(raw) => {
			const onInvalid = vi.fn();
			expect(readPersistedUnseen(raw, onInvalid)).toBeNull();
			expect(onInvalid).toHaveBeenCalledTimes(1);
			expect(onInvalid).toHaveBeenCalledWith(raw);
		},
	);
});

describe("unseenSignature", () => {
	it("lists marked tabs only, sorted by tab id", () => {
		const marks = new Map<string, TabUnseen>([
			["B", { kind: "stopped" }],
			["C", null],
			["A", { kind: "done" }],
		]);
		expect(unseenSignature(marks)).toBe("A:done|B:stopped");
	});

	it("is empty when nothing is marked", () => {
		expect(unseenSignature(new Map([["A", null]]))).toBe("");
		expect(unseenSignature(new Map())).toBe("");
	});
});

describe("pickUnseenSeed", () => {
	const restored: Record<string, TabUnseen> = { A: { kind: "done" } };

	it("falls back to the startup snapshot when the tab never reported", () => {
		expect(pickUnseenSeed(new Map(), restored, "A")).toEqual({ kind: "done" });
		expect(pickUnseenSeed(new Map(), restored, "Z")).toBeNull();
	});

	it("prefers the live mark, including a cleared one", () => {
		expect(pickUnseenSeed(new Map([["A", null]]), restored, "A")).toBeNull();
		expect(
			pickUnseenSeed(new Map([["A", { kind: "stopped" }]]), restored, "A"),
		).toEqual({ kind: "stopped" });
	});
});
