/**
 * Owns a chat view's searchable tab list panel ([[Agent Console Type to
 * Filter Tab List]]): opens it, keeps it fed with the live tab list, and
 * routes its close and choose actions through the view's LATEST handlers.
 *
 * The panel lives longer than the render it opened in. Holding that
 * render's `handleCloseTab` would close over a stale `activeTabId`, so
 * closing the active tab and then its successor left no active tab (T12).
 * Every action therefore reads a ref updated on each render.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { App } from "obsidian";
import type { TabInfo } from "../types/tab";
import type { TabListSort, TabSnapshot } from "../types/tab-search";
import { TabListModal } from "./TabListModal";

export interface UseTabListPanelInput {
	app: App;
	tabs: TabInfo[];
	activeTabId: string;
	/** The view's close path (captures recently-closed, removes the client). */
	closeTab: (tabId: string) => void;
	/** Switch to a tab and focus it (no-op when the view is gone). */
	chooseTab: (tabId: string) => void;
	/** Build the per-open snapshot source (reads saved records once). */
	createSnapshotSource: () => (tab: TabInfo) => TabSnapshot;
	getSort: () => TabListSort;
	setSort: (sort: TabListSort) => void;
	getViewDoc: () => Document;
	focusView: () => void;
	/** Told when the panel opens or closes, so the view can close it first. */
	onModalChange?: (modal: TabListModal | null) => void;
}

export interface UseTabListPanelReturn {
	/** Open the panel under `anchorEl` (null: centered). Ignored when open. */
	open: (anchorEl: HTMLElement | null) => void;
	close: () => void;
	isOpen: () => boolean;
}

export function useTabListPanel(
	input: UseTabListPanelInput,
): UseTabListPanelReturn {
	const latest = useRef(input);
	latest.current = input;
	const modalRef = useRef<TabListModal | null>(null);

	const open = useCallback((anchorEl: HTMLElement | null) => {
		const prior = modalRef.current;
		if (prior && !prior.isGone()) return;
		// Removed from the DOM without closing (the screenshot runner's
		// stray-modal cleanup): close it so its key scope is popped too.
		if (prior) prior.close();
		modalRef.current = null;
		const cur = latest.current;
		// Nothing to list: the view shows its zero-tab landing.
		if (cur.tabs.length === 0) return;
		const modal: TabListModal = new TabListModal(cur.app, {
			anchorEl,
			tabs: cur.tabs,
			activeTabId: cur.activeTabId,
			describeTab: cur.createSnapshotSource(),
			sort: cur.getSort(),
			onSortChange: (sort) => latest.current.setSort(sort),
			closeTab: (tabId) => latest.current.closeTab(tabId),
			chooseTab: (tabId) => latest.current.chooseTab(tabId),
			viewDoc: cur.getViewDoc(),
			focusView: () => latest.current.focusView(),
			onClosed: () => {
				if (modalRef.current === modal) {
					modalRef.current = null;
					latest.current.onModalChange?.(null);
				}
			},
		});
		modalRef.current = modal;
		cur.onModalChange?.(modal);
		modal.open();
	}, []);

	const close = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const isOpen = useCallback(
		() => !!modalRef.current && !modalRef.current.isGone(),
		[],
	);

	// Push every tab-list change into the open panel.
	const { tabs, activeTabId } = input;
	useEffect(() => {
		modalRef.current?.setTabs(tabs, activeTabId);
	}, [tabs, activeTabId]);

	// The view's React tree unmounting closes the panel too.
	useEffect(() => () => modalRef.current?.close(), []);

	// Stable, so a consumer can list it as an effect dependency.
	return useMemo(() => ({ open, close, isOpen }), [open, close, isOpen]);
}
