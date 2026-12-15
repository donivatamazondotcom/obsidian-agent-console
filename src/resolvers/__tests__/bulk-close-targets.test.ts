/**
 * T6 — deriveBulkCloseTargets: which tab ids "Close others" and
 * "Close to the right / below" close, frozen at click time.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §1.
 */
import { describe, it, expect } from "vitest";
import { deriveBulkCloseTargets } from "../bulk-close-targets";

const bar = ["a", "b", "c", "d"].map((tabId) => ({ tabId }));

describe("deriveBulkCloseTargets", () => {
	it("others: every tab except the clicked one, in bar order", () => {
		expect(deriveBulkCloseTargets(bar, "b", "others")).toEqual(["a", "c", "d"]);
		expect(deriveBulkCloseTargets(bar, "a", "others")).toEqual(["b", "c", "d"]);
		expect(deriveBulkCloseTargets(bar, "d", "others")).toEqual(["a", "b", "c"]);
	});

	it("right: only tabs after the clicked one (rail 'below' uses the same kind)", () => {
		expect(deriveBulkCloseTargets(bar, "b", "right")).toEqual(["c", "d"]);
		expect(deriveBulkCloseTargets(bar, "a", "right")).toEqual(["b", "c", "d"]);
		expect(deriveBulkCloseTargets(bar, "d", "right")).toEqual([]);
	});

	it("unknown clicked tab closes nothing", () => {
		expect(deriveBulkCloseTargets(bar, "zz", "others")).toEqual([]);
		expect(deriveBulkCloseTargets(bar, "zz", "right")).toEqual([]);
	});
});

import { deriveBulkClosePlan, deriveBulkCloseCopy } from "../bulk-close-targets";

describe("deriveBulkClosePlan (T7)", () => {
	it("plans only frozen ids still open, with confirm-time positions and kept anchors", () => {
		// Click-time targets for Close others on K: U, B, C.
		const frozen = ["U", "B", "C"];
		// A helper H opened after K while the modal was up.
		const now = ["U", "B", "K", "H", "C"].map((tabId) => ({ tabId }));
		const { closing, anchor } = deriveBulkClosePlan(now, frozen, "K");
		expect(closing.map((c) => [c.tab.tabId, c.position, c.afterTabId])).toEqual([
			["U", 0, null],
			["B", 1, null],
			["C", 4, "H"],
		]);
		expect(anchor).toBe(2);
	});

	it("skips frozen ids that closed meanwhile; anchor is 0 when the kept tab is gone", () => {
		const now = ["A", "C"].map((tabId) => ({ tabId }));
		const { closing, anchor } = deriveBulkClosePlan(now, ["A", "B"], "K");
		expect(closing.map((c) => c.tab.tabId)).toEqual(["A"]);
		expect(anchor).toBe(0);
	});
});

describe("deriveBulkCloseCopy (T8 hint, T6 wording)", () => {
	it("picks the body by kind and orientation", () => {
		expect(deriveBulkCloseCopy({ kind: "others", orientation: "vertical", reopenable: 1 }).bodyKey).toBe("modals.confirmBulkClose.bodyOthers");
		expect(deriveBulkCloseCopy({ kind: "right", orientation: "horizontal", reopenable: 1 }).bodyKey).toBe("modals.confirmBulkClose.bodyRight");
		expect(deriveBulkCloseCopy({ kind: "right", orientation: "vertical", reopenable: 1 }).bodyKey).toBe("modals.confirmBulkClose.bodyBelow");
	});

	it("shows the reopenable hint only when something can come back", () => {
		expect(deriveBulkCloseCopy({ kind: "others", orientation: "horizontal", reopenable: 0 }).hintKey).toBe("modals.confirmBulkClose.hintHistoryOnly");
		expect(deriveBulkCloseCopy({ kind: "others", orientation: "horizontal", reopenable: 3 }).hintKey).toBe("modals.confirmBulkClose.hintReopenable");
	});
});
