/**
 * I400 — restore chat panels after a Settings plugin toggle.
 * Pure record and plan helpers. See [[I400 Turning the plugin off and on in
 * Settings loses chat panels]] § 1–2.
 */
import { describe, expect, it } from "vitest";
import {
	mergeSnapshot,
	parseOpenPanelsRecord,
	planToggleRestore,
	withoutRetryId,
} from "../toggle-restore";
import type { PerLeafTabState } from "../../types/tab";

function leaf(
	leafId: string,
	tabs: Array<{ sessionId: string | null; draftText?: string }> = [
		{ sessionId: `sess-${leafId}` },
	],
): PerLeafTabState {
	return {
		leafId,
		activeTabId: `${leafId}-t0`,
		tabs: tabs.map((t, i) => ({
			tabId: `${leafId}-t${i}`,
			agentId: "kiro-cli",
			label: `Tab ${i}`,
			sessionId: t.sessionId,
			...(t.draftText !== undefined ? { draftText: t.draftText } : {}),
		})) as PerLeafTabState["tabs"],
	};
}

describe("parseOpenPanelsRecord", () => {
	it("reads a valid record", () => {
		expect(
			parseOpenPanelsRecord({ leafIds: ["a"], retryLeafIds: ["b"], savedAt: 1 }),
		).toEqual({ leafIds: ["a"], retryLeafIds: ["b"] });
	});
	it("treats malformed values as empty", () => {
		for (const raw of [null, undefined, 7, "x", [], { leafIds: "a" }]) {
			expect(parseOpenPanelsRecord(raw)).toEqual({ leafIds: [], retryLeafIds: [] });
		}
	});
	it("drops non-string ids", () => {
		expect(
			parseOpenPanelsRecord({ leafIds: ["a", 3, null], retryLeafIds: [{}, "b"] }),
		).toEqual({ leafIds: ["a"], retryLeafIds: ["b"] });
	});
});

describe("mergeSnapshot", () => {
	it("lists open leaves in order", () => {
		expect(mergeSnapshot(["a", "b"], null)).toEqual({ leafIds: ["a", "b"], retryLeafIds: [] });
	});
	it("never carries the stored record's leafIds (user-closed panels stay closed)", () => {
		// Quit with A and B open, restart, user closes B, then disables.
		const stored = { leafIds: ["A", "B"], retryLeafIds: [] };
		expect(mergeSnapshot(["A"], stored)).toEqual({ leafIds: ["A"], retryLeafIds: [] });
	});
	it("keeps stored retry ids that are not open now, once", () => {
		const stored = { leafIds: [], retryLeafIds: ["old2", "A", "old2"] };
		expect(mergeSnapshot(["A"], stored)).toEqual({ leafIds: ["A"], retryLeafIds: ["old2"] });
	});
	it("treats a malformed stored record as empty", () => {
		expect(mergeSnapshot(["A"], "junk")).toEqual({ leafIds: ["A"], retryLeafIds: [] });
	});
});

describe("withoutRetryId", () => {
	it("removes one id from retryLeafIds and keeps leafIds", () => {
		expect(
			withoutRetryId({ leafIds: ["x"], retryLeafIds: ["a", "b"] }, "a"),
		).toEqual({ leafIds: ["x"], retryLeafIds: ["b"] });
	});
});

describe("planToggleRestore", () => {
	it("keeps record order (leafIds then retry ids)", () => {
		const saved = [leaf("b"), leaf("a"), leaf("r")];
		const plan = planToggleRestore({ leafIds: ["a", "b"], retryLeafIds: ["r"] }, saved, []);
		expect(plan.map((e) => e.leafId)).toEqual(["a", "b", "r"]);
	});
	it("skips ids with no saved entry", () => {
		const plan = planToggleRestore({ leafIds: ["a", "gone"], retryLeafIds: [] }, [leaf("a")], []);
		expect(plan.map((e) => e.leafId)).toEqual(["a"]);
	});
	it("skips ids that are already open", () => {
		const plan = planToggleRestore({ leafIds: ["a", "b"], retryLeafIds: [] }, [leaf("a"), leaf("b")], ["b"]);
		expect(plan.map((e) => e.leafId)).toEqual(["a"]);
	});
	it("skips a lone idle tab with no session and no draft", () => {
		const plan = planToggleRestore(
			{ leafIds: ["idle", "draft"], retryLeafIds: [] },
			[leaf("idle", [{ sessionId: null }]), leaf("draft", [{ sessionId: null, draftText: "hi" }])],
			[],
		);
		expect(plan.map((e) => e.leafId)).toEqual(["draft"]);
	});
	it("skips invalid saved entries", () => {
		const bad = { leafId: "bad", activeTabId: 3, tabs: [] } as unknown as PerLeafTabState;
		const plan = planToggleRestore({ leafIds: ["bad"], retryLeafIds: [] }, [bad], []);
		expect(plan).toEqual([]);
	});
	it("does not plan an id twice", () => {
		const plan = planToggleRestore({ leafIds: ["a"], retryLeafIds: ["a"] }, [leaf("a")], []);
		expect(plan).toHaveLength(1);
	});
	it("handles a missing saved list", () => {
		expect(planToggleRestore({ leafIds: ["a"], retryLeafIds: [] }, undefined, [])).toEqual([]);
	});
});
