/**
 * Tab menus shared by the tab strip (TabBar) and the vertical tab rail
 * (TabRail): the right-click context menu. One implementation so both
 * surfaces offer the same actions (the chevron opens TabListModal)
 * ([[Agent Console Vertical Tab Rail]] § Reusing the strip's code).
 */

import type * as React from "react";
import { Menu, type MenuItem } from "obsidian";
import { registerOpenMenu, showMenuAtEvent } from "../utils/menu-registry";
import type { TabInfo } from "../types/tab";
import { t } from "../i18n";
import type { AiRenameAffordance } from "../resolvers/ai-rename-affordance";

/**
 * I210 — the "Rename with AI" menu title. When the tab's agent can't close
 * the side session, the disabled item carries a muted second line saying so,
 * since a native menu item has no tooltip.
 */
function aiRenameMenuTitle(
	affordance: AiRenameAffordance,
): string | DocumentFragment {
	const label = t("chat.tabBar.renameWithAi");
	if (
		affordance.kind !== "disabled" ||
		affordance.reason !== "agent-cannot-close"
	) {
		return label;
	}
	return createFragment((frag) => {
		frag.createDiv({ text: label });
		frag.createDiv({
			text: t("chat.tabBar.renameWithAiUnavailable"),
			cls: "agent-client-menu-item-note",
		});
	});
}

export interface TabContextMenuContext {
	tabs: TabInfo[];
	onCloseTab: (tabId: string) => void;
	/** Orientation lets the confirm say "below" on the rail. */
	onCloseOtherTabs: (
		tabId: string,
		orientation: "horizontal" | "vertical",
	) => void;
	onCloseTabsToRight: (
		tabId: string,
		orientation: "horizontal" | "vertical",
	) => void;
	onRenameTab: (tabId: string) => void;
	onAiRenameTab?: (tabId: string) => void;
	aiRenamingTabIds?: ReadonlySet<string>;
	getAiRenameAffordance?: (tabId: string) => AiRenameAffordance;
	/** Copy a link to this tab's chat ([[Agent Console Chat ID]]). */
	onCopyChatLink?: (tabId: string) => void;
	/**
	 * The rail lists tabs top to bottom, so "Close to the right" reads
	 * "Close below" there. Same action either way.
	 */
	orientation: "horizontal" | "vertical";
}

/** Right-click (or keyboard context-menu) menu for one tab. */
export function showTabContextMenu(
	e: React.MouseEvent,
	tab: TabInfo,
	ctx: TabContextMenuContext,
): void {
	const {
		tabs,
		onCloseTab,
		onCloseOtherTabs,
		onCloseTabsToRight,
		onRenameTab,
		onAiRenameTab,
		aiRenamingTabIds,
		getAiRenameAffordance,
		onCopyChatLink,
	} = ctx;
	e.preventDefault();
	const menu = new Menu();
	registerOpenMenu(menu);

	menu.addItem((item: MenuItem) => {
		item.setTitle(t("chat.tabBar.rename"))
			.setIcon("pencil")
			.onClick(() => {
				onRenameTab(tab.tabId);
			});
	});

	const affordance: AiRenameAffordance | null = onAiRenameTab
		? (getAiRenameAffordance?.(tab.tabId) ??
			(aiRenamingTabIds?.has(tab.tabId)
				? { kind: "disabled", reason: "in-flight" }
				: { kind: "enabled" }))
		: null;
	// An attached (helper) tab hides it ([[Agent-Spawned Sessions]] §2).
	if (onAiRenameTab && affordance && affordance.kind !== "hidden") {
		menu.addItem((item: MenuItem) => {
			item.setTitle(aiRenameMenuTitle(affordance))
				.setIcon("sparkles")
				.setDisabled(affordance.kind === "disabled")
				.onClick(() => {
					onAiRenameTab(tab.tabId);
				});
		});
	}

	if (onCopyChatLink) {
		menu.addItem((item: MenuItem) => {
			item.setTitle(t("chat.tabBar.copyChatLink"))
				.setIcon("link")
				.onClick(() => {
					onCopyChatLink(tab.tabId);
				});
		});
	}

	menu.addSeparator();

	// Close is always available — closing the last tab lands on the
	// zero-tab landing screen (reverses T06/T41/I23 for this path).
	menu.addItem((item: MenuItem) => {
		item.setTitle(t("chat.tabBar.close"))
			.setIcon("x")
			.onClick(() => {
				onCloseTab(tab.tabId);
			});
	});

	// "Close others" / "Close to the right" only apply with >1 tab.
	if (tabs.length > 1) {
		menu.addItem((item: MenuItem) => {
			item.setTitle(t("chat.tabBar.closeOthers")).onClick(() => {
				onCloseOtherTabs(tab.tabId, ctx.orientation);
			});
		});

		const tabIdx = tabs.findIndex((t) => t.tabId === tab.tabId);
		if (tabIdx < tabs.length - 1) {
			menu.addItem((item: MenuItem) => {
				item.setTitle(
					ctx.orientation === "vertical"
						? t("chat.tabBar.closeBelow")
						: t("chat.tabBar.closeToRight"),
				).onClick(() => {
					onCloseTabsToRight(tab.tabId, ctx.orientation);
				});
			});
		}
	}

	showMenuAtEvent(menu, e);
}
