/**
 * Searchable tab list T12 and T13: closing tabs from the open panel.
 *
 * ChatView in miniature: the real useTabManager, the real useTabListPanel,
 * a close handler rebuilt every render (as ChatView's `handleCloseTab` is,
 * through `tabManager.removeTab`, which closes over `activeTabId`), and a
 * real InputArea per tab (inactive panels hidden), with real timers.
 *
 * T12: the panel outlives the render it opened in. Holding that render's
 *   close handler left no active tab after closing the active tab and then
 *   its successor (stale `removeTab`).
 * T13: closing the active tab activates its neighbor, whose composer
 *   focuses itself (InputArea's I19 effect). Focus must stay in the panel's
 *   search box, so typing keeps filtering.
 *
 * Spec: [[Agent Console Type to Filter Tab List]] § Closing a tab from the list.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, cleanup, act, fireEvent } from "@testing-library/react";
import * as React from "react";

vi.mock("../keyboard-focus", () => ({ isKeyboardFocus: () => false }));

import { App } from "obsidian";
import { useTabManager } from "../../hooks/useTabManager";
import { useTabListPanel } from "../useTabListPanel";
import { clearActivationRefocusHold } from "../composer-focus";
import { InputArea, type InputAreaProps } from "../InputArea";
import type { TabListModal } from "../TabListModal";
import type AgentClientPlugin from "../../plugin";
import type { IChatViewHost } from "../view-host";
import type { UseSuggestionsReturn } from "../../hooks/useSuggestions";
import type { TabInfo } from "../../types/tab";
import type { TabSnapshot } from "../../types/tab-search";

const hidden = (el: Element | null): boolean => {
	for (let e = el as HTMLElement | null; e; e = e.parentElement)
		if (e.style?.display === "none") return true;
	return false;
};
beforeAll(() => {
	class IO {
		private dead = false;
		constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
		observe(el: Element) {
			window.setTimeout(() => {
				if (!this.dead) this.cb([{ isIntersecting: !hidden(el) }]);
			}, 5);
		}
		unobserve() {}
		disconnect() {
			this.dead = true;
		}
	}
	(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = IO;
});

const settingsSnapshot = { sendMessageShortcut: "enter" };
const plugin = {
	settings: { displaySettings: { showEmojis: false } },
	settingsService: { subscribe: () => () => {}, getSnapshot: () => settingsSnapshot },
	app: { vault: { getConfig: () => true } },
} as unknown as AgentClientPlugin;
const closed = {
	isOpen: false,
	suggestions: [] as unknown[],
	selectedIndex: 0,
	createRow: null,
	updateSuggestions: () => undefined,
	close: () => undefined,
	selectSuggestion: (v: string) => ({ newText: v, newCursorPos: v.length }),
};
const suggestions = {
	mentions: closed,
	commands: closed,
	quickPrompts: closed,
	activePicker: null,
} as unknown as UseSuggestionsReturn;

function composerProps(isActive: boolean): InputAreaProps {
	return {
		isSending: false,
		isSessionReady: true,
		lazyState: "ready",
		isRestoringSession: false,
		agentLabel: "Kiro",
		availableCommands: [],
		restoredMessage: null,
		suggestions,
		plugin,
		view: {} as IChatViewHost,
		onSendMessage: vi.fn(async () => undefined),
		onStopGeneration: vi.fn(async () => undefined),
		onRestoredMessageConsumed: () => undefined,
		supportsImages: false,
		imageCapabilityKnown: true,
		agentId: "kiro-cli",
		inputValue: "",
		onInputChange: () => undefined,
		attachedFiles: [],
		onAttachedFilesChange: () => undefined,
		errorInfo: null,
		onClearError: () => undefined,
		agentUpdateNotification: null,
		onClearAgentUpdate: () => undefined,
		messages: [],
		isActive,
	} as InputAreaProps;
}

const tab = (id: string): TabInfo => ({
	tabId: id,
	agentId: "kiro-cli",
	origin: "fresh",
	label: `Chat ${id}`,
	state: "ready",
	createdAt: new Date(0),
});
const noSnap = (): TabSnapshot => ({
	savedTitle: null,
	lastActivityMs: null,
	cwd: "",
	isDefaultCwd: false,
	agentName: "Kiro CLI",
});

const ctl: {
	modal: TabListModal | null;
	open: ((el: HTMLElement | null) => void) | null;
	state: { tabs: TabInfo[]; activeTabId: string };
} = { modal: null, open: null, state: { tabs: [], activeTabId: "" } };

function View({ ids = ["a", "b", "c"], active = "b" }: { ids?: string[]; active?: string }) {
	const tm = useTabManager("kiro-cli", ids.map(tab), active);
	// Rebuilt every render, like ChatView's handleCloseTab.
	const closeTab = (id: string) => {
		tm.removeTab(id);
	};
	const panel = useTabListPanel({
		app: new App() as never,
		tabs: tm.tabs,
		activeTabId: tm.activeTabId,
		closeTab,
		chooseTab: tm.setActiveTab,
		createSnapshotSource: () => noSnap,
		getSort: () => "tab-order",
		setSort: () => undefined,
		getViewDoc: () => document,
		focusView: () => undefined,
		onModalChange: (m) => {
			ctl.modal = m;
		},
	});
	ctl.open = panel.open;
	ctl.state = { tabs: tm.tabs, activeTabId: tm.activeTabId };
	return (
		<div>
			{tm.tabs.map((t) => (
				<div
					key={t.tabId}
					data-panel={t.tabId}
					style={{ display: t.tabId === tm.activeTabId ? undefined : "none" }}
				>
					<InputArea {...composerProps(t.tabId === tm.activeTabId)} />
				</div>
			))}
		</div>
	);
}

const settle = () =>
	act(async () => {
		await new Promise((r) => window.setTimeout(r, 30));
	});

function rowClose(tabId: string): HTMLButtonElement {
	const el = ctl.modal?.resultContainerEl.querySelector<HTMLButtonElement>(
		`.agent-client-tab-list-row[data-tab-id="${tabId}"] .agent-client-tab-list-row-close`,
	);
	if (!el) throw new Error(`no row ✕ for ${tabId}`);
	return el;
}

afterEach(() => {
	act(() => ctl.modal?.close());
	clearActivationRefocusHold(document);
	cleanup();
	document.body.replaceChildren();
	ctl.modal = null;
});

describe("T12 the panel closes tabs through the latest close handler", () => {
	it("closing the active tab, then the tab that became active, still leaves an active tab", async () => {
		const { container } = render(<View />);
		await settle();
		act(() => ctl.open?.(null));
		expect(ctl.modal).not.toBeNull();

		act(() => fireEvent.click(rowClose("b")));
		await settle();
		expect(ctl.state.tabs.map((t) => t.tabId)).toEqual(["a", "c"]);
		expect(ctl.state.activeTabId).toBe("c");

		act(() => fireEvent.click(rowClose("c")));
		await settle();
		expect(ctl.state.tabs.map((t) => t.tabId)).toEqual(["a"]);
		expect(ctl.state.activeTabId).toBe("a");
		const panel = container.querySelector<HTMLElement>('[data-panel="a"]');
		expect(hidden(panel)).toBe(false);
	});
});

describe("T13 focus stays in the panel after closing the active tab", () => {
	it("typed characters go to the search box, not the neighbor's composer", async () => {
		const { container } = render(<View />);
		await settle();
		act(() => ctl.open?.(null));
		const input = ctl.modal!.inputEl;
		expect(document.activeElement).toBe(input);

		act(() => fireEvent.click(rowClose("b")));
		await settle();
		expect(ctl.state.activeTabId).toBe("c");
		const neighbor = container.querySelector('[data-panel="c"] textarea');
		expect(document.activeElement).not.toBe(neighbor);
		expect(document.activeElement).toBe(input);

		// Typing keeps filtering the list.
		input.value = "chat a";
		act(() => input.dispatchEvent(new Event("input")));
		const rows = Array.from(
			ctl.modal!.resultContainerEl.querySelectorAll<HTMLElement>(".agent-client-tab-list-row"),
		).map((r) => r.dataset.tabId);
		expect(rows).toEqual(["a"]);
	});
});

describe("the panel with no tabs", () => {
	it("doesn't open when the view has no tabs", async () => {
		render(<View ids={[]} active="" />);
		await settle();
		act(() => ctl.open?.(null));
		expect(ctl.modal).toBeNull();
		expect(document.querySelector(".agent-client-tab-list")).toBeNull();
	});

	it("reopens after something removed the panel from the DOM without closing it", async () => {
		render(<View />);
		await settle();
		act(() => ctl.open?.(null));
		const first = ctl.modal;
		const firstClose = vi.spyOn(first!, "close");
		first?.containerEl.remove();
		act(() => ctl.open?.(null));
		// The orphan is closed (its key scope popped), not just dropped.
		expect(firstClose).toHaveBeenCalledTimes(1);
		expect(ctl.modal).not.toBe(first);
		expect(ctl.modal?.containerEl.isConnected).toBe(true);
	});
});
