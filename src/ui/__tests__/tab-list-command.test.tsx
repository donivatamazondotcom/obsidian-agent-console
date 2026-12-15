/**
 * Chevron and show-tab-list wiring for the searchable tab list
 * ([[Agent Console Type to Filter Tab List]] § Entry points), plus the row
 * rendering the old Menu list pinned ([[Agent Console Show Tab List
 * Hotkey]], I278, Tab Attention States).
 *
 *   - TabBar registers a chevron getter, so the command can anchor the
 *     panel under it after revealing the view.
 *   - A chevron click opens the panel with the chevron element (no Menu).
 *   - Each panel row carries the strip's state class and Lucide icon,
 *     hidden from screen readers; the active tab's title is bold.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import * as React from "react";
import { App, setIcon } from "obsidian";
import { Menu } from "../../__test_stubs__/obsidian";

import { TabBar, stateIcon, type TabBarProps } from "../TabBar";
import { TabListModal } from "../TabListModal";
import type { TabInfo, TabState } from "../../types/tab";
import type { TabSnapshot } from "../../types/tab-search";

function tab(partial: Partial<TabInfo>): TabInfo {
	return {
		tabId: partial.tabId ?? "t1",
		agentId: partial.agentId ?? "kiro-cli",
		origin: "fresh",
		label: partial.label ?? "Tab",
		state: partial.state ?? "ready",
		createdAt: partial.createdAt ?? new Date(0),
	};
}

function baseProps(over: Partial<TabBarProps>): TabBarProps {
	return {
		tabs: [tab({ tabId: "t1", label: "A" })],
		activeTabId: "t1",
		onSelectTab: vi.fn(),
		onAddTab: vi.fn(),
		onCloseTab: vi.fn(),
		onCloseOtherTabs: vi.fn(),
		onCloseTabsToRight: vi.fn(),
		onRenameTab: vi.fn(),
		onMoveTab: vi.fn(),
		...over,
	};
}

const noSnap = (): TabSnapshot => ({
	savedTitle: null,
	lastActivityMs: null,
	cwd: "",
	isDefaultCwd: false,
	agentName: "Kiro CLI",
});

let modal: TabListModal | null = null;
function openPanel(tabs: TabInfo[], activeTabId: string): TabListModal {
	modal = new TabListModal(new App() as never, {
		anchorEl: null,
		tabs,
		activeTabId,
		describeTab: noSnap,
		sort: "tab-order",
		onSortChange: vi.fn(),
		closeTab: vi.fn(),
		chooseTab: vi.fn(),
		viewDoc: document,
		focusView: vi.fn(),
		onClosed: vi.fn(),
	});
	modal.open();
	return modal;
}

beforeEach(() => {
	Menu.instances.length = 0;
	vi.mocked(setIcon).mockClear();
});
afterEach(() => {
	modal?.close();
	modal = null;
	document.body.replaceChildren();
});

describe("show-tab-list wiring (TabBar)", () => {
	it("registers a getter for the chevron on mount", () => {
		const onRegisterTabListAnchor = vi.fn();
		const { container } = render(<TabBar {...baseProps({ onRegisterTabListAnchor })} />);
		expect(onRegisterTabListAnchor).toHaveBeenCalledTimes(1);
		const get = onRegisterTabListAnchor.mock.calls[0][0] as () => HTMLElement | null;
		expect(get()).toBe(container.querySelector(".agent-client-tab-bar-chevron"));
	});

	it("a chevron click opens the tab list with the chevron, not a Menu", () => {
		const onOpenTabList = vi.fn();
		const { container } = render(<TabBar {...baseProps({ onOpenTabList })} />);
		const chevron = container.querySelector<HTMLButtonElement>(".agent-client-tab-bar-chevron")!;
		chevron.click();
		expect(onOpenTabList).toHaveBeenCalledWith(chevron);
		expect(Menu.instances).toHaveLength(0);
	});
});

describe("tab list rows", () => {
	it("each row carries its state class, its Lucide icon, and aria-hidden", () => {
		const states: TabState[] = [
			"ready",
			"busy",
			"permission",
			"error",
			"disconnected",
			"released",
			"doneUnseen",
			"stoppedUnseen",
			"connecting",
			"failed",
		];
		const m = openPanel(
			states.map((s, i) => tab({ tabId: `t${i}`, label: s, state: s })),
			"t0",
		);
		const rows = Array.from(m.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row"));
		expect(rows).toHaveLength(states.length);
		states.forEach((s, i) => {
			const el = rows[i].querySelector<HTMLElement>(".agent-client-tab-state-icon");
			expect(el?.className).toBe(`agent-client-tab-state-icon agent-client-tab-state-${s}`);
			expect(el?.getAttribute("aria-hidden")).toBe("true");
			expect(setIcon).toHaveBeenCalledWith(el, stateIcon(s));
		});
	});

	it("the active tab's title is bold; the others are not", () => {
		const m = openPanel(
			[tab({ tabId: "a", label: "Done" }), tab({ tabId: "b", label: "Working", state: "busy" })],
			"b",
		);
		const rows = Array.from(m.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row"));
		expect(rows.map((r) => r.querySelector("strong")?.textContent ?? null)).toEqual([null, "Working"]);
	});
});
