/**
 * Searchable tab list panel — TabListModal against the shared SuggestModal
 * fake, which copies the bundle behaviors the panel depends on: a rebuild
 * resets the selection to row 0, Enter is handled at the modal scope
 * wherever focus is (skipped when there are no rows), `limit` cuts the list.
 *
 * T5b, T14, T14b, T14c, T14d of [[Agent Console Type to Filter Tab List]].
 * The view is played by the test: `closeTab` records the call, and the test
 * pushes the new tab list the way ChatView's `[tabs]` effect does.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent } from "@testing-library/react";
import { App } from "obsidian";
import { Menu } from "../../__test_stubs__/obsidian";
import { TabListModal, createTabSnapshotSource, waitForTabListAnchor } from "../TabListModal";
import { clearActivationRefocusHold, isActivationRefocusHeld } from "../composer-focus";
import type { TabInfo, TabState } from "../../types/tab";
import type { TabListSort, TabSnapshot } from "../../types/tab-search";
import type { SavedSessionInfo } from "../../types/session";

const tab = (tabId: string, label = `Chat ${tabId}`, state: TabState = "ready"): TabInfo => ({
	tabId,
	agentId: "kiro-cli",
	origin: "fresh",
	label,
	state,
	createdAt: new Date(0),
});

const noSnap = (): TabSnapshot => ({
	savedTitle: null,
	lastActivityMs: null,
	cwd: "",
	isDefaultCwd: false,
	agentName: "Kiro CLI",
});

interface Harness {
	modal: TabListModal;
	closeTab: ReturnType<typeof vi.fn>;
	chooseTab: ReturnType<typeof vi.fn>;
	focusView: ReturnType<typeof vi.fn>;
	push: (tabs: TabInfo[], active?: string) => void;
	rowIds: () => string[];
	selectedTabId: () => string | undefined;
	select: (index: number) => void;
	chooser: () => { selectedItem: number; setSelectedItem?: unknown };
}

const open: TabListModal[] = [];

function harness(tabs: TabInfo[], opts: { sort?: TabListSort; active?: string } = {}): Harness {
	const closeTab = vi.fn();
	const chooseTab = vi.fn();
	const focusView = vi.fn();
	const modal = new TabListModal(new App() as never, {
		anchorEl: null,
		tabs,
		activeTabId: opts.active ?? tabs[0]?.tabId ?? "",
		describeTab: noSnap,
		sort: opts.sort ?? "tab-order",
		onSortChange: vi.fn(),
		closeTab,
		chooseTab,
		viewDoc: document,
		focusView,
		onClosed: vi.fn(),
	});
	modal.open();
	open.push(modal);
	const m = modal as unknown as {
		chooser: { selectedItem: number; setSelectedItem?: (i: number) => void };
		resultContainerEl: HTMLElement;
	};
	const rowIds = () =>
		Array.from(m.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row")).map(
			(r) => r.dataset.tabId ?? "",
		);
	return {
		modal,
		closeTab,
		chooseTab,
		focusView,
		push: (next, active) => modal.setTabs(next, active ?? next[0]?.tabId ?? ""),
		rowIds,
		selectedTabId: () => rowIds()[m.chooser.selectedItem],
		select: (i) => m.chooser.setSelectedItem?.(i),
		chooser: () => m.chooser,
	};
}

const shiftDelete = (init: KeyboardEventInit = {}) =>
	fireEvent.keyDown(document.activeElement ?? document.body, {
		key: "Delete",
		shiftKey: true,
		...init,
	});
const enter = (target: Element) => fireEvent.keyDown(target, { key: "Enter" });
const type = (h: Harness, q: string) => {
	h.modal.inputEl.value = q;
	h.modal.inputEl.dispatchEvent(new Event("input"));
};

afterEach(() => {
	for (const m of open.splice(0)) m.close();
	clearActivationRefocusHold(document);
	Menu.instances.length = 0;
	document.body.replaceChildren();
});

describe("T5b opener snapshot source", () => {
	it("reads saved records once, however many tabs are described", () => {
		const records: SavedSessionInfo[] = [
			{
				recordId: "r1",
				sessionId: "s1",
				agentId: "kiro-cli",
				cwd: "/x",
				title: "Saved",
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-02T00:00:00.000Z",
			},
		];
		const getSavedSessions = vi.fn(() => records);
		const defaultCwdFor = vi.fn(() => "/vault");
		const describe = createTabSnapshotSource({
			getSavedSessions,
			getRecordId: (id) => (id === "a" ? "r1" : null),
			getSessionId: () => null,
			getCwd: (id) => (id === "a" ? "/x/proj" : "/vault"),
			agentName: () => "Kiro CLI",
			defaultCwdFor,
			isSameDirectory: (a, b) => a === b,
		});
		const a = describe(tab("a"));
		const b = describe(tab("b"));
		describe(tab("a"));
		describe(tab("c"));
		expect(getSavedSessions).toHaveBeenCalledTimes(1);
		expect(defaultCwdFor).toHaveBeenCalledTimes(1); // once per agent
		expect(a.savedTitle).toBe("Saved");
		expect(a.lastActivityMs).toBe(Date.UTC(2026, 0, 2));
		expect(a.isDefaultCwd).toBe(false);
		expect(b.savedTitle).toBeNull();
		expect(b.isDefaultCwd).toBe(true);
	});
});

describe("T14 Shift+Delete closes the selected tab", () => {
	it("selection moves to the row at the closed row's index, clamped for the last row", () => {
		const h = harness(["a", "b", "c", "d"].map((id) => tab(id)));
		h.select(2);
		shiftDelete();
		expect(h.closeTab).toHaveBeenCalledWith("c");
		// The I301 hold keeps the neighbor's composer from taking focus.
		expect(isActivationRefocusHeld(document)).toBe(true);
		h.push(["a", "b", "d"].map((id) => tab(id)));
		expect(h.rowIds()).toEqual(["a", "b", "d"]);
		expect(h.selectedTabId()).toBe("d");
		expect(document.activeElement).toBe(h.modal.inputEl);

		shiftDelete();
		expect(h.closeTab).toHaveBeenLastCalledWith("d");
		h.push(["a", "b"].map((id) => tab(id)));
		expect(h.selectedTabId()).toBe("b");
	});

	it("does nothing when the chooser's setSelectedItem is missing", () => {
		const h = harness(["a", "b", "c"].map((id) => tab(id)));
		h.select(1);
		delete (h.chooser() as { setSelectedItem?: unknown }).setSelectedItem;
		shiftDelete();
		expect(h.closeTab).not.toHaveBeenCalled();
	});

	it("a held (repeat) Shift+Delete closes one tab", () => {
		const h = harness(["a", "b", "c"].map((id) => tab(id)));
		h.select(0);
		shiftDelete();
		shiftDelete({ repeat: true });
		shiftDelete({ repeat: true });
		// A second non-repeat press before the closed tab leaves the list.
		shiftDelete();
		expect(h.closeTab).toHaveBeenCalledTimes(1);
		expect(h.closeTab).toHaveBeenCalledWith("a");
	});

	it("closing the last tab closes the panel and focuses the view", () => {
		const h = harness([tab("a")]);
		shiftDelete();
		h.push([]);
		expect(h.modal.containerEl.isConnected).toBe(false);
		expect(h.focusView).toHaveBeenCalledTimes(1);
	});

	it("the row ✕ closes that tab without choosing the row", () => {
		const h = harness(["a", "b", "c"].map((id) => tab(id)));
		const x = h.modal.resultContainerEl.querySelectorAll<HTMLButtonElement>(
			".agent-client-tab-list-row-close",
		)[1];
		expect(x.tabIndex).toBe(-1);
		fireEvent.mouseDown(x);
		fireEvent.click(x);
		expect(h.closeTab).toHaveBeenCalledWith("b");
		expect(h.chooseTab).not.toHaveBeenCalled();
		expect(h.modal.containerEl.isConnected).toBe(true);
	});
});

describe("T14b live updates keep the selection and the query", () => {
	it("a state change and a rename don't rebuild; the selected tab stays selected", () => {
		const tabs = ["a", "b", "c", "d", "e"].map((id) => tab(id));
		const h = harness(tabs);
		type(h, "chat");
		h.select(3);
		expect(h.selectedTabId()).toBe("d");
		const next = tabs.map((t) =>
			t.tabId === "a" ? { ...t, state: "doneUnseen" as TabState } : t.tabId === "b" ? { ...t, label: "Chat bee" } : t,
		);
		h.push(next);
		expect(h.selectedTabId()).toBe("d");
		expect(h.modal.inputEl.value).toBe("chat");
	});

	it("without the selection shim, a state change still can't move the selection (no rebuild)", () => {
		const tabs = ["a", "b", "c", "d"].map((id) => tab(id));
		const h = harness(tabs);
		h.select(2);
		const rowBefore = h.modal.resultContainerEl.querySelectorAll(".suggestion-item")[2];
		delete (h.chooser() as { setSelectedItem?: unknown }).setSelectedItem;
		h.push(tabs.map((t) => (t.tabId === "a" ? { ...t, state: "busy" as TabState } : t)));
		expect(h.selectedTabId()).toBe("c");
		expect(h.modal.resultContainerEl.querySelectorAll(".suggestion-item")[2]).toBe(rowBefore);
	});

	it("a reorder while open rebuilds and keeps the selection on the same tab", () => {
		const tabs = ["a", "b", "c", "d"].map((id) => tab(id));
		const h = harness(tabs);
		h.select(1);
		expect(h.selectedTabId()).toBe("b");
		h.push([tabs[2], tabs[3], tabs[0], tabs[1]]);
		expect(h.rowIds()).toEqual(["c", "d", "a", "b"]);
		expect(h.selectedTabId()).toBe("b");
	});

	it("a tab added while open rebuilds and keeps the selection on the same tab", () => {
		const tabs = [tab("b", "Bravo"), tab("c", "Charlie"), tab("d", "Delta")];
		const h = harness(tabs, { sort: "title-asc" });
		h.select(1);
		expect(h.selectedTabId()).toBe("c");
		h.push([...tabs, tab("a", "Alpha")]);
		expect(h.rowIds()).toEqual(["a", "b", "c", "d"]);
		expect(h.selectedTabId()).toBe("c");
	});
});

describe("T14c Enter on the top-row buttons", () => {
	const sortBtn = (h: Harness) =>
		h.modal.modalEl.querySelector<HTMLButtonElement>(".agent-client-tab-list-sort")!;
	const closeBtn = (h: Harness) =>
		h.modal.modalEl.querySelector<HTMLButtonElement>(".agent-client-tab-list-close")!;

	it("on the sort button opens the menu, on the ✕ closes the panel, in the box chooses the row", () => {
		const h = harness(["a", "b"].map((id) => tab(id)));
		sortBtn(h).focus();
		enter(sortBtn(h));
		expect(Menu.instances.filter((m) => m.shown)).toHaveLength(1);
		expect(h.chooseTab).not.toHaveBeenCalled();
		expect(h.modal.containerEl.isConnected).toBe(true);

		Menu.instances[0].hide();
		expect(document.activeElement).toBe(h.modal.inputEl);
		h.select(1);
		enter(h.modal.inputEl);
		expect(h.chooseTab).toHaveBeenCalledWith("b");

		const h2 = harness(["a"].map((id) => tab(id)));
		closeBtn(h2).focus();
		enter(closeBtn(h2));
		expect(h2.modal.containerEl.isConnected).toBe(false);
		expect(h2.chooseTab).not.toHaveBeenCalled();
	});

	it("with no matching rows, Enter on the buttons does nothing; a click (Space) still works", () => {
		const h = harness(["a"].map((id) => tab(id)));
		type(h, "zzz");
		expect(h.rowIds()).toEqual([]);
		sortBtn(h).focus();
		enter(sortBtn(h));
		expect(Menu.instances).toHaveLength(0);
		// Space activates a native button as a click.
		sortBtn(h).click();
		expect(Menu.instances.filter((m) => m.shown)).toHaveLength(1);
	});

	it("a chosen sort re-sorts and reports the choice", () => {
		const tabs = [tab("a", "Zed"), tab("b", "Ann")];
		const h = harness(tabs);
		expect(h.rowIds()).toEqual(["a", "b"]);
		sortBtn(h).click();
		const menu = Menu.instances[0];
		const item = menu.items.find((i) => i !== "separator" && i.title === "Title (A to Z)");
		expect(item && item !== "separator" && item.checked).toBe(false);
		if (item && item !== "separator") item.click?.(new MouseEvent("click"));
		expect(h.rowIds()).toEqual(["b", "a"]);
		expect(sortBtn(h).getAttribute("aria-label")).toBe("Sort: title, A to Z");
	});
});

describe("T14d renames and re-enabling Shift+Delete", () => {
	it("a tab renamed while open is found by its new name on the next keystroke", () => {
		const tabs = [tab("a", "Alpha"), tab("b", "Bravo")];
		const h = harness(tabs);
		h.push([tab("a", "Alpha"), tab("b", "Kumquat")]);
		type(h, "kumq");
		expect(h.rowIds()).toEqual(["b"]);
		const hl = h.modal.resultContainerEl.querySelector(".suggestion-highlight");
		expect(hl?.textContent).toBe("Kumq");
	});

	it("Shift+Delete re-enables after the closed tab leaves the list", () => {
		const h = harness(["a", "b", "c"].map((id) => tab(id)));
		h.select(0);
		shiftDelete();
		shiftDelete();
		expect(h.closeTab).toHaveBeenCalledTimes(1);
		h.push(["b", "c"].map((id) => tab(id)));
		shiftDelete();
		expect(h.closeTab).toHaveBeenCalledTimes(2);
		expect(h.closeTab).toHaveBeenLastCalledWith("b");
	});
});

describe("show-tab-list anchor wait (waitForTabListAnchor)", () => {
	const rect = (w: number) =>
		({ left: 10, top: 10, width: w, height: 24, right: 10 + w, bottom: 34, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;

	function fakeWin() {
		const frames: Array<() => void> = [];
		const timers: Array<{ fn: () => void; id: number; cleared: boolean }> = [];
		const win = {
			requestAnimationFrame: (fn: () => void) => {
				frames.push(fn);
				return frames.length;
			},
			setTimeout: (fn: () => void) => {
				const t = { fn, id: timers.length + 1, cleared: false };
				timers.push(t);
				return t.id;
			},
			clearTimeout: (id: number) => {
				const t = timers.find((x) => x.id === id);
				if (t) t.cleared = true;
			},
		} as unknown as Window;
		return {
			win,
			frame: () => frames.shift()?.(),
			fireTimers: () => timers.filter((t) => !t.cleared).forEach((t) => t.fn()),
		};
	}

	it("opens anchored once the chevron's rect is stable across two frames", () => {
		const f = fakeWin();
		const el = document.createElement("button");
		const widths = [0, 20, 24, 24];
		vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => rect(widths.shift() ?? 24));
		const onReady = vi.fn();
		waitForTabListAnchor({ getAnchor: () => el, isCurrent: () => true, win: f.win, onReady });
		for (let i = 0; i < 3; i++) f.frame();
		expect(onReady).not.toHaveBeenCalled();
		f.frame();
		expect(onReady).toHaveBeenCalledWith(el);
		f.fireTimers();
		expect(onReady).toHaveBeenCalledTimes(1);
	});

	it("opens centered from the timer when the window paints no frames", () => {
		const f = fakeWin();
		const onReady = vi.fn();
		waitForTabListAnchor({ getAnchor: () => null, isCurrent: () => true, win: f.win, onReady });
		f.fireTimers();
		expect(onReady).toHaveBeenCalledWith(null);
	});

	it("a superseded request or a closed view never opens", () => {
		const f = fakeWin();
		const onReady = vi.fn();
		let current = true;
		waitForTabListAnchor({ getAnchor: () => null, isCurrent: () => current, win: f.win, onReady });
		current = false;
		f.frame();
		f.fireTimers();
		expect(onReady).not.toHaveBeenCalled();
	});
});

describe("search box name", () => {
	it("is named by a hidden label, not aria-label (which Obsidian shows as a tooltip)", () => {
		const h = harness([tab("a")]);
		const id = h.modal.inputEl.getAttribute("aria-labelledby");
		expect(id).toBeTruthy();
		expect(h.modal.inputEl.hasAttribute("aria-label")).toBe(false);
		expect(document.getElementById(id!)?.textContent).toBe("Search tabs");
	});
});

describe("a panel removed from the DOM without closing", () => {
	it("reports itself gone", () => {
		const h = harness([tab("a")]);
		expect(h.modal.isGone()).toBe(false);
		h.modal.containerEl.remove();
		expect(h.modal.isGone()).toBe(true);
	});
});

describe("helper mark on a row ([[Agent-Spawned Sessions]] §2 Marking)", () => {
	it("a helper row shows the bot mark after its state icon, named for its parent", () => {
		const helper: TabInfo = { ...tab("h", "Lint"), spawnedBy: { tabId: "a", sessionId: "sa", label: "Chat a" } };
		const h = harness([tab("a"), helper]);
		const m = h.modal as unknown as { resultContainerEl: HTMLElement };
		const rows = m.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row");
		expect(rows[0].querySelector(".agent-client-helper-mark")).toBeNull();
		const mark = rows[1].querySelector(".agent-client-helper-mark");
		expect(mark?.getAttribute("aria-label")).toBe("Started by Chat a");
		expect(mark?.previousElementSibling?.className).toContain("agent-client-tab-state-icon");
	});
});

describe("DOM order of the top row and of a row", () => {
	const classes = (el: Element) => Array.from(el.children).map((c) => c.className);

	it("the top row is: search icon, search box, hidden label, sort button, close button", () => {
		const h = harness([tab("a")]);
		const row = h.modal.inputEl.parentElement!;
		const order = classes(row);
		expect(order[0]).toBe("agent-client-tab-list-search-icon");
		expect(order.indexOf("prompt-input")).toBeGreaterThan(0);
		expect(order.slice(-3)).toEqual([
			"agent-client-visually-hidden",
			"clickable-icon agent-client-tab-list-sort",
			"clickable-icon agent-client-tab-list-close",
		]);
		const buttons = Array.from(row.querySelectorAll("button"));
		expect(buttons.map((b) => b.getAttribute("type"))).toEqual(["button", "button"]);
	});

	it("a helper row is: state icon, helper mark, title, side, close; the active row's title is bold", () => {
		const helper: TabInfo = { ...tab("h", "Lint"), spawnedBy: { tabId: "a", sessionId: "sa", label: "Chat a" } };
		const h = harness([tab("a"), helper], { active: "a" });
		const m = h.modal as unknown as { resultContainerEl: HTMLElement };
		const rows = m.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row");
		const helperRow = classes(rows[1]);
		expect(helperRow[0]).toContain("agent-client-tab-state-icon");
		expect(helperRow.slice(1)).toEqual([
			"agent-client-helper-mark",
			"agent-client-tab-list-row-title",
			"agent-client-tab-list-row-side",
			"clickable-icon agent-client-tab-list-row-close",
		]);
		const close = rows[1].querySelector("button")!;
		expect(close.getAttribute("type")).toBe("button");
		expect(close.tabIndex).toBe(-1);
		expect(rows[0].querySelector(".agent-client-tab-list-row-title")?.tagName).toBe("STRONG");
		expect(rows[1].querySelector(".agent-client-tab-list-row-title")?.tagName).toBe("SPAN");
		expect(classes(rows[0]).slice(1)).toEqual([
			"agent-client-tab-list-row-title",
			"agent-client-tab-list-row-side",
			"clickable-icon agent-client-tab-list-row-close",
		]);
	});
});
