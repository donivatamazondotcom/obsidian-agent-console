/**
 * T3 — useRecentlyClosedTabs stores groups: a single close is a group of
 * one, a bulk close is one group; reopenLast pops a whole group.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §2.
 */
import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRecentlyClosedTabs } from "../useRecentlyClosedTabs";
import type {
	ClosedTabGroup,
	ClosedTabRecord,
} from "../../services/recently-closed-stack";

function rec(sessionId: string, position: number, recordId?: string): ClosedTabRecord {
	return {
		sessionId,
		...(recordId ? { recordId } : {}),
		label: sessionId,
		labelIsCustom: false,
		agentId: "test-agent",
		position,
	};
}

describe("useRecentlyClosedTabs — groups", () => {
	it("a bulk close reopens as one group with one press", () => {
		const { result } = renderHook(() => useRecentlyClosedTabs());
		act(() => {
			result.current.capture(rec("single", 0));
			result.current.captureGroup([rec("x", 1), rec("y", 2), rec("z", 3)], 0);
		});
		expect(result.current.count()).toBe(2);
		let g: ClosedTabGroup | null = null;
		act(() => {
			g = result.current.reopenLast();
		});
		expect(g!.map((r) => r.sessionId)).toEqual(["x", "y", "z"]);
		act(() => {
			g = result.current.reopenLast();
		});
		expect(g!.map((r) => r.sessionId)).toEqual(["single"]);
	});

	it("a null single record and an empty group push nothing", () => {
		const { result } = renderHook(() => useRecentlyClosedTabs());
		act(() => {
			result.current.capture(null);
			result.current.captureGroup([], 0);
		});
		expect(result.current.count()).toBe(0);
	});

	it("sessionIds / recordIds include every record in every group", () => {
		const { result } = renderHook(() => useRecentlyClosedTabs());
		act(() => {
			result.current.capture(rec("s", 0, "rs"));
			result.current.captureGroup([rec("x", 1, "rx"), rec("y", 2)], 0);
		});
		expect(result.current.sessionIds().sort()).toEqual(["s", "x", "y"]);
		expect(result.current.recordIds().sort()).toEqual(["rs", "rx"]);
	});
});
