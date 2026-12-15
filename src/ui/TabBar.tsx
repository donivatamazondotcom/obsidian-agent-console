/**
 * Tab bar component for multi-session support.
 *
 * Follows Obsidian's native tab bar conventions:
 * - Close button visible on active tab, hover-to-reveal on others
 * - `+` button at the end of the tab strip
 * - `˅` chevron for overflow tab list
 * - Right-click context menu (Close, Close others, Close to the right)
 * - Active tab background blends with content area
 * - Drag to reorder (no tear-off)
 */

import * as React from "react";
const { useRef, useEffect, useCallback } = React;
import { setIcon, setTooltip } from "obsidian";
import type { TabInfo } from "../types/tab";
import { HelperMark, TabStateIcon, helperParentLabelOf } from "./tab-state-icon";
import { showTabContextMenu } from "./tab-menus";

// Shared state-icon helpers live in a leaf module (no TabBar ↔ tab-menus
// cycle); re-exported so existing imports from "./TabBar" keep working.
export {
	stateIcon,
	stateIconClass,
	stateLabel,
	TabStateIcon,
} from "./tab-state-icon";
import {
	deriveActiveTabLabelMax,
	TAB_CHROME_WIDTH,
	TAB_NEIGHBOR_PEEK,
	ACTIVE_LABEL_FLOOR,
} from "../resolvers/tab-label-width";
import { deriveTabScrollLeft } from "../resolvers/tab-scroll";
import { deriveTabKeyTarget } from "../resolvers/tab-keyboard-nav";
import { t } from "../i18n";
import type { AiRenameAffordance } from "../resolvers/ai-rename-affordance";

// ============================================================================
// Props
// ============================================================================

export interface TabBarProps {
	tabs: TabInfo[];
	activeTabId: string;
	onSelectTab: (tabId: string) => void;
	onAddTab: () => void;
	onCloseTab: (tabId: string) => void;
	onCloseOtherTabs: (tabId: string) => void;
	onCloseTabsToRight: (tabId: string) => void;
	onRenameTab: (tabId: string) => void;
	/** F15 — "Rename with AI" from the tab's right-click menu. */
	onAiRenameTab?: (tabId: string) => void;
	/** F15 — tabs with an AI rename in flight (shows a working indicator). */
	aiRenamingTabIds?: ReadonlySet<string>;
	/**
	 * A helper tab's parent label for its mark ([[Agent-Spawned Sessions]]
	 * §2 Marking): the parent's current label while open. Defaults to the
	 * label at link time.
	 */
	helperParentLabel?: (tab: TabInfo) => string;
	/** I210 — whether Rename with AI can run on a tab (read when the menu opens). */
	getAiRenameAffordance?: (tabId: string) => AiRenameAffordance;
	/** Copy a link to the tab's chat, from its right-click menu (Chat ID). */
	onCopyChatLink?: (tabId: string) => void;
	onMoveTab: (fromIndex: number, toIndex: number) => void;
	/** Right-click on + button — show agent picker */
	onAddTabWithAgent?: (e: React.MouseEvent) => void;
	/**
	 * Open the searchable tab list anchored under the chevron
	 * ([[Agent Console Type to Filter Tab List]]).
	 */
	onOpenTabList?: (anchorEl: HTMLElement) => void;
	/**
	 * Register a getter for the chevron element, so the `show-tab-list`
	 * command can anchor the panel under it once the view is revealed.
	 */
	onRegisterTabListAnchor?: (getAnchor: () => HTMLElement | null) => void;
}

// ============================================================================
// Single Tab Component
// ============================================================================

interface TabItemProps {
	tab: TabInfo;
	isActive: boolean;
	/** Roving tabindex: the one tab in the strip that is a Tab stop. */
	isTabStop: boolean;
	onSelect: () => void;
	/** Arrow/Home/End on the tab itself (TS-I08). */
	onNavKey: (e: React.KeyboardEvent) => void;
	onClose: () => void;
	onContextMenu: (e: React.MouseEvent) => void;
	onMiddleClick: () => void;
	onDragStart: (e: React.DragEvent) => void;
	onDragOver: (e: React.DragEvent) => void;
	onDrop: (e: React.DragEvent) => void;
	/** F15 — an AI rename is in flight for this tab. */
	aiRenaming?: boolean;
	/** A helper tab's parent label; null for an ordinary tab. */
	helperParent?: string | null;
}

function TabItem({
	tab,
	isActive,
	isTabStop,
	onSelect,
	onNavKey,
	onClose,
	onContextMenu,
	onMiddleClick,
	onDragStart,
	onDragOver,
	onDrop,
	aiRenaming = false,
	helperParent = null,
}: TabItemProps) {
	const tabRef = useRef<HTMLDivElement>(null);
	const closeRef = useRef<HTMLDivElement>(null);
	const aiRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (aiRenaming && aiRef.current) setIcon(aiRef.current, "sparkles");
	}, [aiRenaming]);

	useEffect(() => {
		if (closeRef.current) {
			setIcon(closeRef.current, "x");
		}
	}, []);

	// Full label as a hover tooltip. The label is CSS-truncated
	// (text-overflow: ellipsis; max-width), so a long note title shows as
	// "Long note titl…" with no way to read it. Obsidian's native leaf tabs
	// reveal the full title on hover; mirror that with setTooltip (themed,
	// consistent with ChatHeader/SettingsTab) rather than the raw `title`
	// attribute. Re-runs when the label changes (e.g. AI rename) so the
	// tooltip never goes stale.
	useEffect(() => {
		if (tabRef.current) {
			setTooltip(tabRef.current, tab.label);
		}
	}, [tab.label]);

	const handleMouseDown = useCallback(
		(e: React.MouseEvent) => {
			// Middle-click to close
			if (e.button === 1) {
				e.preventDefault();
				onMiddleClick();
			}
		},
		[onMiddleClick],
	);

	return (
		<div
			ref={tabRef}
			className={`agent-client-tab${isActive ? " agent-client-tab-active" : ""}`}
			role="tab"
			tabIndex={isTabStop ? 0 : -1}
			aria-selected={isActive}
			onClick={onSelect}
			onKeyDown={(e) => {
				// Keys pressed on the nested close button bubble here; only
				// handle keys aimed at the tab itself.
				if (e.target !== e.currentTarget) return;
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onSelect();
					return;
				}
				onNavKey(e);
			}}
			onContextMenu={onContextMenu}
			onMouseDown={handleMouseDown}
			draggable
			onDragStart={onDragStart}
			onDragOver={onDragOver}
			onDrop={onDrop}
		>
			<TabStateIcon state={tab.state} />
			{helperParent !== null && <HelperMark parentLabel={helperParent} />}
			<span className="agent-client-tab-label">{tab.label}</span>
			{aiRenaming && (
				<span
					ref={aiRef}
					className="agent-client-tab-ai-renaming"
					role="status"
					aria-label={t("chat.tabBar.renamingWithAi")}
				/>
			)}
			<div
				ref={closeRef}
				className="agent-client-tab-close clickable-icon"
				role="button"
				tabIndex={0}
				onClick={(e) => {
					e.stopPropagation();
					onClose();
				}}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						e.stopPropagation();
						onClose();
					}
				}}
				aria-label={t("chat.tabBar.closeTab")}
			/>
		</div>
	);
}

// ============================================================================
// Tab Bar Component
// ============================================================================

export function TabBar({
	tabs,
	activeTabId,
	onSelectTab,
	onAddTab,
	onCloseTab,
	onCloseOtherTabs,
	onCloseTabsToRight,
	onRenameTab,
	onAiRenameTab,
	aiRenamingTabIds,
	getAiRenameAffordance,
	onCopyChatLink,
	onMoveTab,
	onAddTabWithAgent,
	onOpenTabList,
	onRegisterTabListAnchor,
	helperParentLabel,
}: TabBarProps) {
	const addBtnRef = useRef<HTMLButtonElement>(null);
	const chevronRef = useRef<HTMLButtonElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const dragIndexRef = useRef<number>(-1);

	// I-S10 round-4 note: a round-3 attempt wrapped tab-selection
	// setState in `useTransition` to keep the click handler snappy. That
	// turned out to introduce a perception-time regression — the
	// post-commit markdown rendering inside MessageBubble's useEffect
	// became visible as a scrollbar-pill flicker. The synchronous path
	// (which is what the keyboard hotkey uses, via plugin command →
	// ChatView.nextTab() → tabManager.setActiveTabId) blocks the main
	// thread end-to-end during activation but produces only one final
	// paint with no flicker, which the user prefers. The mechanism is
	// proven in src/ui/__tests__/post-commit-effect-mechanism.test.tsx.
	// See [[ACP Scroll Architecture Rework]] § I-S10 § Round-3 verification.

	useEffect(() => {
		if (addBtnRef.current) setIcon(addBtnRef.current, "plus");
		if (chevronRef.current) setIcon(chevronRef.current, "chevron-down");
	}, []);

	// Expose the chevron to the show-tab-list command, which anchors the
	// panel under it after revealing the view.
	const getChevron = useCallback(() => chevronRef.current, []);
	useEffect(() => {
		onRegisterTabListAnchor?.(getChevron);
	}, [onRegisterTabListAnchor, getChevron]);

	// Keep the active tab fully in view — on activation AND on any strip resize
	// (dragging the sidebar narrower must not push the active tab off the right
	// edge, TS-I07). rAF so the active class / new label width are applied
	// before measuring. Scroll math is the pure `deriveTabScrollLeft` resolver,
	// shared with the ResizeObserver below so the two can't drift.
	const scrollActiveIntoView = useCallback(() => {
		window.requestAnimationFrame(() => {
			const container = scrollRef.current;
			if (!container) return;
			const activeEl = container.querySelector(
				".agent-client-tab-active",
			);
			if (!activeEl) return;

			const c = container.getBoundingClientRect();
			const tr = activeEl.getBoundingClientRect();
			container.scrollLeft = deriveTabScrollLeft({
				containerLeft: c.left,
				containerRight: c.right,
				tabLeft: tr.left,
				tabRight: tr.right,
				scrollLeft: container.scrollLeft,
			});
		});
	}, []);

	useEffect(() => {
		scrollActiveIntoView();
	}, [activeTabId, scrollActiveIntoView]);

	// Greedy active tab: size the active tab's label so its full title shows
	// while the whole active tab (glyph + label + close + padding) still fits
	// inside the visible strip. Cap = container width − tab chrome − a small
	// neighbor peek, floored for readability but clamped so label + chrome never
	// exceeds the strip (close button always visible, TS-I06). Written as a CSS
	// custom property the active-tab label rule consumes — `--…` keys are exempt
	// from obsidianmd/no-static-styles-assignment. On resize the ResizeObserver
	// re-applies the cap AND re-runs scroll-into-view so the active tab stays in
	// view (TS-I07). See [[Greedy active tab label]].
	useEffect(() => {
		const container = scrollRef.current;
		if (!container || typeof ResizeObserver === "undefined") return;

		const applyMax = () => {
			const max = deriveActiveTabLabelMax({
				containerWidth: container.clientWidth,
				chromeWidth: TAB_CHROME_WIDTH,
				peek: TAB_NEIGHBOR_PEEK,
				floor: ACTIVE_LABEL_FLOOR,
			});
			container.style.setProperty("--ac-active-label-max", `${max}px`);
		};

		applyMax();
		// On resize, re-apply the label cap AND keep the active tab in view
		// (TS-I07) — dragging the sidebar narrower must not strand the active
		// tab off the right edge.
		const observer = new ResizeObserver(() => {
			applyMax();
			scrollActiveIntoView();
		});
		observer.observe(container);
		return () => observer.disconnect();
	}, [scrollActiveIntoView]);

	// Right-click context menu on a tab — shared with the vertical tab rail
	// (tab-menus.ts), so both surfaces offer the same actions.
	const handleTabContextMenu = useCallback(
		(e: React.MouseEvent, tab: TabInfo) => {
			showTabContextMenu(e, tab, {
				tabs,
				onCloseTab,
				onCloseOtherTabs,
				onCloseTabsToRight,
				onRenameTab,
				onAiRenameTab,
				aiRenamingTabIds,
				getAiRenameAffordance,
				onCopyChatLink,
				orientation: "horizontal",
			});
		},
		[
			tabs,
			onCloseTab,
			onCloseOtherTabs,
			onCloseTabsToRight,
			onRenameTab,
			onAiRenameTab,
			aiRenamingTabIds,
			getAiRenameAffordance,
			onCopyChatLink,
		],
	);

	// Chevron — the searchable tab list (shared with the vertical tab rail).
	const handleChevronClick = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			onOpenTabList?.(e.currentTarget);
		},
		[onOpenTabList],
	);

	// Drag handlers
	const handleDragStart = useCallback(
		(index: number) => (e: React.DragEvent) => {
			dragIndexRef.current = index;
			e.dataTransfer.effectAllowed = "move";
		},
		[],
	);

	const handleDragOver = useCallback((e: React.DragEvent) => {
		e.preventDefault();
		e.dataTransfer.dropEffect = "move";
	}, []);

	const handleDrop = useCallback(
		(toIndex: number) => (e: React.DragEvent) => {
			e.preventDefault();
			const fromIndex = dragIndexRef.current;
			if (fromIndex !== -1 && fromIndex !== toIndex) {
				onMoveTab(fromIndex, toIndex);
			}
			dragIndexRef.current = -1;
		},
		[onMoveTab],
	);

	// Keyboard navigation across the strip (TS-I08) — WAI-ARIA tabs pattern,
	// manual activation: arrows/Home/End move focus only; Enter/Space selects.
	// The target index comes from the pure deriveTabKeyTarget resolver.
	const handleTabNavKey = useCallback(
		(index: number) => (e: React.KeyboardEvent) => {
			const target = deriveTabKeyTarget({
				key: e.key,
				index,
				count: tabs.length,
			});
			if (target.kind !== "focus") return;
			e.preventDefault();
			const tabEls =
				scrollRef.current?.querySelectorAll<HTMLElement>(
					'[role="tab"]',
				);
			tabEls?.[target.index]?.focus();
		},
		[tabs.length],
	);

	// Roving tabindex: the active tab is the strip's single Tab stop. If no tab
	// is active (transient), fall back to the first so the strip stays reachable.
	const hasActiveTab = tabs.some((t) => t.tabId === activeTabId);

	// Horizontal scroll on wheel
	const handleWheel = useCallback((e: React.WheelEvent) => {
		if (scrollRef.current) {
			scrollRef.current.scrollLeft += e.deltaY;
		}
	}, []);

	return (
		<div className="agent-client-tab-bar">
			<div
				className="agent-client-tab-bar-scroll"
				ref={scrollRef}
				role="tablist"
				aria-label={t("chat.tabBar.tabList")}
				onWheel={handleWheel}
			>
				{tabs.map((tab, index) => (
					<TabItem
						key={tab.tabId}
						tab={tab}
						isActive={tab.tabId === activeTabId}
						isTabStop={
							tab.tabId === activeTabId ||
							(!hasActiveTab && index === 0)
						}
						onSelect={() => onSelectTab(tab.tabId)}
						onNavKey={handleTabNavKey(index)}
						onClose={() => onCloseTab(tab.tabId)}
						onContextMenu={(e) => handleTabContextMenu(e, tab)}
						onMiddleClick={() => onCloseTab(tab.tabId)}
						onDragStart={handleDragStart(index)}
						onDragOver={handleDragOver}
						onDrop={handleDrop(index)}
						aiRenaming={aiRenamingTabIds?.has(tab.tabId) ?? false}
						helperParent={helperParentLabelOf(tab, helperParentLabel)}
					/>
				))}
			</div>
			<button
				ref={addBtnRef}
				type="button"
				className="clickable-icon agent-client-tab-bar-add"
				aria-label={t("chat.tabBar.newSessionTab")}
				onClick={onAddTab}
				onContextMenu={onAddTabWithAgent}
			/>
			<button
				ref={chevronRef}
				type="button"
				className="clickable-icon agent-client-tab-bar-chevron"
				aria-label={t("chat.tabBar.tabList")}
				onClick={handleChevronClick}
			/>
		</div>
	);
}
