/**
 * I428: INV-3 run end to end over a fake `cdp.evaluate` that executes the
 * real page script against a stubbed `window.app`. A helper record created
 * by `recordHelperLink` (no tab ever saved it) has no transcript file by
 * design (b3 §1 step 1), so INV-3 must pass on it.
 */
import { describe, expect, it } from "vitest";
import { invariants } from "../lib/invariants";
import { fakeCdp } from "./inv3-fake-page";

function inv3() {
	const inv = invariants.find((i) => i.id === "INV-3");
	if (!inv) throw new Error("INV-3 missing");
	return inv;
}

describe("INV-3 run (I428)", () => {
	it("passes on a tab-less helper record with no transcript file", async () => {
		const cdp = fakeCdp({
			savedSessions: [
				{
					recordId: "rec-parent",
					sessionId: "s-parent",
					agentId: "kiro",
					lastTurnAt: "2026-12-16T10:00:00Z",
				},
				{
					recordId: "rec-helper",
					sessionId: "s-helper",
					agentId: "kiro",
					helperOf: "s-parent",
					helperStale: 1,
					helperLinks: 1,
				},
			],
			files: ["rec-parent.json"],
		});
		const result = await inv3().run(cdp);
		expect(result.detail).not.toContain("index entries without disk file");
		expect(result.status).toBe("pass");
	});

	it("still fails on an ordinary record with no transcript file", async () => {
		const cdp = fakeCdp({
			savedSessions: [{ recordId: "rec-a", sessionId: "s-a", agentId: "kiro" }],
			files: [],
		});
		const result = await inv3().run(cdp);
		expect(result.status).toBe("fail");
		expect(result.detail).toContain("index entries without disk file: rec-a");
	});

	// Page-body collection (review L2): the page script must hand the helper
	// fields through, or a lost transcript would read as tab-less.
	it("collects helperSynced, so a synced helper record with no file fails", async () => {
		const cdp = fakeCdp({
			savedSessions: [
				{ recordId: "rec-h", sessionId: "s-h", agentId: "kiro", helperOf: "s-p", helperSynced: 1 },
			],
			files: [],
		});
		const result = await inv3().run(cdp);
		expect(result.status).toBe("fail");
		expect(result.detail).toContain("index entries without disk file: rec-h");
	});

	it("collects lastTurnAt, so a helper record with a finished turn and no file fails", async () => {
		const cdp = fakeCdp({
			savedSessions: [
				{ recordId: "rec-h", sessionId: "s-h", agentId: "kiro", helperOf: "s-p", lastTurnAt: "2026-12-16T10:00:00Z" },
			],
			files: [],
		});
		const result = await inv3().run(cdp);
		expect(result.status).toBe("fail");
	});

	it("collects tab slices", async () => {
		const cdp = fakeCdp({
			savedSessions: [],
			files: [],
			perLeafTabStates: [{ tabs: [{ sessionId: "s-x", recordId: "rec-x" }, { sessionId: null }] }],
		});
		const result = await inv3().run(cdp);
		expect(result.detail).toBe("tab slices referencing unknown sessions: rec-x");
	});
});
