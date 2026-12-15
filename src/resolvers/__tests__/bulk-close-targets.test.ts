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
