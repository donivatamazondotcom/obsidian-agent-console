/**
 * [[Agent-Spawned Sessions]] b2 step 4a: opening a helper tab and the
 * holder lookup (§1 One tab per helper, §2 Opening, Label, Marking).
 *
 * Enters at the public seams the view uses: `useTabManager` (addTab with
 * insert-after and spawnedBy), `ChatViewRegistry.findSessionHolder` (the
 * cross-view holder lookup) and `planHelperLink` (the view's link decision).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { helperInsertIndex, useTabManager } from "../useTabManager";
import {
	ChatViewRegistry,
	type IChatViewContainer,
	type SessionHolder,
} from "../../services/view-registry";
import { planHelperLink } from "../../ui/ChatView";
import type { SpawnedBy, TabInfo } from "../../types/tab";

const parentSpawn = (tabId: string): SpawnedBy => ({
	tabId,
	sessionId: `sess-${tabId}`,
	label: `Label ${tabId}`,
});

describe("useTabManager.addTab — helper tabs open after the parent (§2 Opening)", () => {
	it("inserts directly after the parent, in the background, with spawnedBy", () => {
		const { result } = renderHook(() => useTabManager("kiro-cli"));
		const first = result.current.tabs[0].tabId;
		let other = "";
		act(() => {
			other = result.current.addTab("kiro-cli", "Other");
		});
		act(() => result.current.setActiveTab(first));
		let helper = "";
		act(() => {
			helper = result.current.addTab(
				"kiro-cli",
				"Helper of Parent",
				false,
				"fresh",
				false,
				{ insertAfter: first, spawnedBy: parentSpawn(first) },
			);
		});
		const ids = result.current.tabs.map((t) => t.tabId);
		expect(ids).toEqual([first, helper, other]);
		expect(result.current.activeTabId).toBe(first);
		const tab = result.current.tabs.find((t) => t.tabId === helper)!;
		expect(tab.spawnedBy).toEqual(parentSpawn(first));
		expect(tab.label).toBe("Helper of Parent");
		expect(tab.labelIsCustom).toBe(false);
		expect(tab.labelIsDefault).toBe(false);
	});

	it("a second helper lands after the parent's existing helper tabs", () => {
		const { result } = renderHook(() => useTabManager("kiro-cli"));
		const parent = result.current.tabs[0].tabId;
		let other = "";
		act(() => {
			other = result.current.addTab("kiro-cli", "Other");
		});
		const opts = { insertAfter: parent, spawnedBy: parentSpawn(parent) };
		let h1 = "";
		let h2 = "";
		act(() => {
			h1 = result.current.addTab("kiro-cli", "H1", false, "fresh", false, opts);
		});
		act(() => {
			h2 = result.current.addTab("kiro-cli", "H2", false, "fresh", false, opts);
		});
		expect(result.current.tabs.map((t) => t.tabId)).toEqual([
			parent,
			h1,
			h2,
			other,
		]);
	});

	it("an unknown insertAfter appends, as addTab always did", () => {
		const { result } = renderHook(() => useTabManager("kiro-cli"));
		const first = result.current.tabs[0].tabId;
		let added = "";
		act(() => {
			added = result.current.addTab("kiro-cli", "X", false, "fresh", false, {
				insertAfter: "gone",
			});
		});
		expect(result.current.tabs.map((t) => t.tabId)).toEqual([first, added]);
	});

	it("setSpawnedBy marks and clears a tab", () => {
		const { result } = renderHook(() => useTabManager("kiro-cli"));
		const id = result.current.tabs[0].tabId;
		act(() => result.current.setSpawnedBy(id, parentSpawn("p")));
		expect(result.current.tabs[0].spawnedBy).toEqual(parentSpawn("p"));
		act(() => result.current.setSpawnedBy(id, null));
		expect(result.current.tabs[0].spawnedBy).toBeUndefined();
	});
});

describe("helperInsertIndex", () => {
	const tab = (tabId: string, spawnedBy?: SpawnedBy): Pick<TabInfo, "tabId" | "spawnedBy"> => ({
		tabId,
		spawnedBy,
	});

	it("counts only the parent's own helpers, which sit right after it", () => {
		const tabs = [
			tab("a"),
			tab("a1", parentSpawn("a")),
			tab("b"),
			tab("b1", parentSpawn("b")),
		];
		expect(helperInsertIndex(tabs, "a")).toBe(2);
		expect(helperInsertIndex(tabs, "b")).toBe(4);
	});

	it("returns null when the parent isn't in the list", () => {
		expect(helperInsertIndex([tab("a")], "z")).toBeNull();
	});
});

function viewStub(
	viewId: string,
	holders: Record<string, SessionHolder>,
): IChatViewContainer {
	const noop = () => {};
	return {
		viewId,
		viewType: "sidebar",
		getDisplayName: () => viewId,
		onActivate: noop,
		onDeactivate: noop,
		focus: noop,
		hasFocus: () => false,
		expand: noop,
		collapse: noop,
		getInputState: () => null,
		setInputState: noop,
		canSend: () => false,
		sendMessage: async () => false,
		cancelOperation: async () => {},
		getTabHandles: () => [],
		getActiveTabId: () => viewId,
		runQuickPrompt: noop,
		startQuickPromptSearch: noop,
		saveComposerAsQuickPrompt: noop,
		pasteAndSend: noop,
		getContainerEl: () => document.createElement("div"),
		findSessionHolder: (sid: string) => holders[sid] ?? null,
	};
}

function holder(viewId: string, tabId: string): SessionHolder {
	return {
		viewId,
		tabId,
		label: tabId,
		reveal: vi.fn(),
		attachHelper: vi.fn(),
	};
}

describe("ChatViewRegistry.findSessionHolder — §1 holder lookup across views", () => {
	it("finds the tab in whichever view holds the session", () => {
		const reg = new ChatViewRegistry();
		const h = holder("v2", "t9");
		reg.register(viewStub("v1", {}));
		reg.register(viewStub("v2", { helper: h }));
		expect(reg.findSessionHolder("helper")).toBe(h);
	});

	it("returns null when no view holds it, and skips views without the method", () => {
		const reg = new ChatViewRegistry();
		const bare = viewStub("v0", {});
		delete (bare as Partial<IChatViewContainer>).findSessionHolder;
		reg.register(bare);
		reg.register(viewStub("v1", {}));
		expect(reg.findSessionHolder("helper")).toBeNull();
	});
});

describe("planHelperLink — the view's link decision (§1, §2)", () => {
	const parent = { tabId: "p", label: "Parent chat", sessionId: "sess-p" };

	it("a holder anywhere is attached in place and no tab is added", () => {
		const h = holder("v2", "t9");
		expect(
			planHelperLink({ holder: h, parent, title: null }),
		).toEqual({
			kind: "attach-in-place",
			holder: h,
			spawnedBy: { tabId: "p", sessionId: "sess-p", label: "Parent chat" },
			renamedTitle: null,
		});
	});

	it("no holder opens a tab after the parent, labelled with the engine title", () => {
		expect(
			planHelperLink({ holder: null, parent, title: "Review the tests" }),
		).toEqual({
			kind: "open-tab",
			insertAfter: "p",
			label: "Review the tests",
			labelIsCustom: false,
			spawnedBy: { tabId: "p", sessionId: "sess-p", label: "Parent chat" },
		});
	});

	it("before a title arrives the label is \"Helper of ‹parent tab label›\"", () => {
		const plan = planHelperLink({ holder: null, parent, title: null });
		expect(plan.kind === "open-tab" && plan.label).toBe("Helper of Parent chat");
		const blank = planHelperLink({ holder: null, parent, title: "  " });
		expect(blank.kind === "open-tab" && blank.label).toBe("Helper of Parent chat");
	});
});

describe("step 4c: a renamed helper keeps its title, and the registry finds a tab (§2 Label, Marking)", () => {
	const parent = { tabId: "p", label: "Parent chat", sessionId: "sess-p" };

	it("a new tab for a record the user renamed takes that title as a custom label", () => {
		const plan = planHelperLink({ holder: null, parent, title: "Engine title", renamedTitle: "My rename" });
		expect(plan).toMatchObject({ kind: "open-tab", label: "My rename", labelIsCustom: true });
	});

	it("without a rename the engine title is a non-custom label", () => {
		const plan = planHelperLink({ holder: null, parent, title: "Engine title", renamedTitle: null });
		expect(plan).toMatchObject({ kind: "open-tab", label: "Engine title", labelIsCustom: false });
	});

	it("an attach in place carries the renamed title for the tab it marks", () => {
		const h = holder("v1", "t1");
		const plan = planHelperLink({ holder: h, parent, title: null, renamedTitle: "My rename" });
		expect(plan).toMatchObject({ kind: "attach-in-place", renamedTitle: "My rename" });
	});

	it("findTab finds a tab by ID in whichever view holds it", () => {
		const registry = new ChatViewRegistry();
		const found = holder("v2", "P");
		const a = { ...viewStub("v1", {}), findTab: () => null };
		const b = { ...viewStub("v2", {}), findTab: (id: string) => (id === "P" ? found : null) };
		registry.register(a);
		registry.register(b);
		expect(registry.findTab("P")).toBe(found);
		expect(registry.findTab("gone")).toBeNull();
	});
});
