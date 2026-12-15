/**
 * T5 / T12 — removeTabs(ids, keepActiveId) and insertRestoredTabs(specs).
 * See [[Confirm Bulk Tab Close and Group Reopen]] §1 and §2.
 */
import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTabManager } from "../useTabManager";
import type { RestoredTabSpec } from "../useTabManager";

function setup(labels: string[]) {
	const hook = renderHook(() => useTabManager("test-agent"));
	act(() => {
		hook.result.current.setTabLabel(hook.result.current.tabs[0].tabId, labels[0], true);
		for (const l of labels.slice(1)) hook.result.current.addTab("test-agent", l, false);
	});
	return hook;
}
const labelsOf = (h: ReturnType<typeof setup>) =>
	h.result.current.tabs.map((t) => t.label);
const idOf = (h: ReturnType<typeof setup>, label: string) =>
	h.result.current.tabs.find((t) => t.label === label)!.tabId;
const spec = (label: string, position: number): RestoredTabSpec => ({
	agentId: "test-agent",
	label,
	labelIsCustom: true,
	position,
});

describe("removeTabs (T12)", () => {
	it("removes exactly the given ids and activates the kept tab when the active one closes", () => {
		const h = setup(["A", "B", "C", "D"]);
		act(() => h.result.current.setActiveTab(idOf(h, "D")));
		act(() => h.result.current.removeTabs([idOf(h, "A"), idOf(h, "C"), idOf(h, "D")], idOf(h, "B")));
		expect(labelsOf(h)).toEqual(["B"]);
		expect(h.result.current.activeTab!.label).toBe("B");
	});

	it("a tab not in the list survives (arrived while the modal was open)", () => {
		const h = setup(["A", "B", "C"]);
		const targets = [idOf(h, "A"), idOf(h, "C")];
		act(() => {
			h.result.current.addTab("test-agent", "NEW", false);
		});
		act(() => h.result.current.removeTabs(targets, idOf(h, "B")));
		expect(labelsOf(h)).toEqual(["B", "NEW"]);
	});

	it("a tab activated before run stays active", () => {
		const h = setup(["A", "B", "C"]);
		const targets = [idOf(h, "A")];
		act(() => h.result.current.setActiveTab(idOf(h, "C")));
		act(() => h.result.current.removeTabs(targets, idOf(h, "B")));
		expect(h.result.current.activeTab!.label).toBe("C");
	});

	it("when the kept tab is gone too, the nearest remaining tab is active, or none", () => {
		const h = setup(["A", "B", "C", "D"]);
		act(() => h.result.current.setActiveTab(idOf(h, "B")));
		act(() => h.result.current.removeTabs([idOf(h, "A"), idOf(h, "B")], idOf(h, "B")));
		expect(h.result.current.activeTab!.label).toBe("C");
		act(() => h.result.current.removeTabs([idOf(h, "C"), idOf(h, "D")], "gone"));
		expect(h.result.current.tabs).toEqual([]);
		expect(h.result.current.activeTabId).toBe("");
	});
});

describe("insertRestoredTabs (T5)", () => {
	it("restores a group to its original positions around a kept middle tab", () => {
		// original bar A B K C D; Close others on K left [K]
		const h = setup(["K"]);
		let ids: string[] = [];
		act(() => {
			ids = h.result.current.insertRestoredTabs([
				spec("D", 4),
				spec("A", 0),
				spec("C", 3),
				spec("B", 1),
			]);
		});
		expect(labelsOf(h)).toEqual(["A", "B", "K", "C", "D"]);
		expect(ids).toHaveLength(4);
		// group of 2+ keeps the active (kept) tab
		expect(h.result.current.activeTab!.label).toBe("K");
	});

	it("a tab that arrived after the close keeps its place; the group still lands in order", () => {
		const h = setup(["A", "K"]);
		act(() => {
			h.result.current.addTab("test-agent", "NEW", false);
		});
		act(() => {
			h.result.current.insertRestoredTabs([spec("B", 1), spec("C", 2)]);
		});
		// B and C go back to positions 1 and 2; K and NEW shift right
		expect(labelsOf(h)).toEqual(["A", "B", "C", "K", "NEW"]);
	});

	it("anchored: a never-used tab that didn't come back doesn't move the group across the kept tab (M1)", () => {
		// Bar was [U, B, K, C]; U never used, so only B (no kept tab before it)
		// and C (after K) were captured. Close others on K left [K].
		const h = setup(["K"]);
		const k = idOf(h, "K");
		act(() => {
			h.result.current.insertRestoredTabs([
				{ ...spec("B", 1), afterTabId: null },
				{ ...spec("C", 3), afterTabId: k },
			]);
		});
		expect(labelsOf(h)).toEqual(["B", "K", "C"]);
	});

	it("anchored: a run after the same kept tab keeps its order; a gone anchor falls back to position", () => {
		const h = setup(["A", "K"]);
		const k = idOf(h, "K");
		act(() => {
			h.result.current.insertRestoredTabs([
				{ ...spec("X", 2), afterTabId: k },
				{ ...spec("Y", 3), afterTabId: k },
				{ ...spec("Z", 1), afterTabId: "gone" },
			]);
		});
		expect(labelsOf(h)).toEqual(["A", "Z", "K", "X", "Y"]);
	});

	it("a group of one activates its tab", () => {
		const h = setup(["K"]);
		let ids: string[] = [];
		act(() => {
			ids = h.result.current.insertRestoredTabs([spec("R", 0)]);
		});
		expect(h.result.current.activeTabId).toBe(ids[0]);
	});

	it("from zero tabs, the lowest-position restored tab becomes active and is in tabs", () => {
		const h = setup(["K"]);
		act(() => {
			h.result.current.removeTab(h.result.current.tabs[0].tabId);
		});
		expect(h.result.current.activeTabId).toBe("");
		let ids: string[] = [];
		act(() => {
			ids = h.result.current.insertRestoredTabs([spec("Y", 2), spec("X", 1)]);
		});
		expect(labelsOf(h)).toEqual(["X", "Y"]);
		expect(h.result.current.activeTabId).toBe(ids[0]);
		expect(h.result.current.tabs.some((t) => t.tabId === h.result.current.activeTabId)).toBe(true);
	});

	it("keeps a custom label, and a default-named tab stays default-named", () => {
		const h = setup(["K"]);
		act(() => {
			h.result.current.insertRestoredTabs([
				{ agentId: "test-agent", label: "Renamed", labelIsCustom: true, position: 1 },
				{ agentId: "test-agent", label: "test-agent 10:00", labelIsCustom: false, labelIsDefault: true, position: 2 },
			]);
		});
		const [, r1, r2] = h.result.current.tabs;
		expect(r1.labelIsCustom).toBe(true);
		expect(r2.labelIsDefault).toBe(true);
		expect(r1.origin).toBe("restored");
	});
});
