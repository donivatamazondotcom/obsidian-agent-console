/**
 * T9 — decideGroupReopenActivation: which tab is active after a reopen.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §2 step 4.
 */
import { describe, it, expect } from "vitest";
import { decideGroupReopenActivation } from "../group-reopen-activation";

describe("decideGroupReopenActivation", () => {
	it("a group of one activates its tab (F13 single reopen)", () => {
		expect(
			decideGroupReopenActivation({
				groupSize: 1,
				activeTabId: "k",
				openIds: ["k", "r1"],
				restoredIds: ["r1"],
			}),
		).toBe("r1");
	});

	it("a group of 2+ keeps the active tab when it is still open", () => {
		expect(
			decideGroupReopenActivation({
				groupSize: 2,
				activeTabId: "k",
				openIds: ["r1", "k", "r2"],
				restoredIds: ["r1", "r2"],
			}),
		).toBe("k");
	});

	it("a group of 2+ with no open active tab activates the lowest-position restored tab", () => {
		expect(
			decideGroupReopenActivation({
				groupSize: 2,
				activeTabId: "",
				openIds: ["r1", "r2"],
				restoredIds: ["r1", "r2"],
			}),
		).toBe("r1");
		expect(
			decideGroupReopenActivation({
				groupSize: 3,
				activeTabId: "gone",
				openIds: ["x", "r1", "r2", "r3"],
				restoredIds: ["r1", "r2", "r3"],
			}),
		).toBe("r1");
	});

	it("nothing restored leaves the active tab as it is", () => {
		expect(
			decideGroupReopenActivation({
				groupSize: 0,
				activeTabId: "k",
				openIds: ["k"],
				restoredIds: [],
			}),
		).toBe("k");
	});
});
