/**
 * Which tab ids a bulk close from the tab context menu closes, frozen at
 * click time so a tab that opens while the confirm modal is up is never
 * removed or orphaned. See [[Confirm Bulk Tab Close and Group Reopen]] §1.
 *
 * Pure: no React, Obsidian or SDK imports.
 */

/** "others" = Close others; "right" = Close to the right (Close below on the rail). */
export type BulkCloseKind = "others" | "right";

export function deriveBulkCloseTargets(
	tabs: ReadonlyArray<{ tabId: string }>,
	tabId: string,
	kind: BulkCloseKind,
): string[] {
	const idx = tabs.findIndex((t) => t.tabId === tabId);
	if (idx === -1) return [];
	switch (kind) {
		case "others":
			return tabs.filter((t) => t.tabId !== tabId).map((t) => t.tabId);
		case "right":
			return tabs.slice(idx + 1).map((t) => t.tabId);
	}
}

/** One tab a bulk close will close, as the bar stood at confirm time. */
export interface BulkClosePlanEntry<T extends { tabId: string }> {
	tab: T;
	/** Index in the confirm-time bar. */
	position: number;
	/**
	 * The nearest preceding tab that stays open, or null when none precedes
	 * it. Reopen inserts after this tab, so the group returns next to the
	 * tabs it was closed around even when some closed tabs don't come back.
	 */
	afterTabId: string | null;
}

/**
 * Plan a bulk close against the live bar at confirm time: the frozen `ids`
 * that are still open, each with its confirm-time position and anchor, plus
 * the kept tab's index (used to trim a group over the record cap). A tab
 * that opened after the click is not in `ids`, so it is never planned.
 */
export function deriveBulkClosePlan<T extends { tabId: string }>(
	current: readonly T[],
	ids: readonly string[],
	keptTabId: string,
): { closing: Array<BulkClosePlanEntry<T>>; anchor: number } {
	const want = new Set(ids);
	const closing: Array<BulkClosePlanEntry<T>> = [];
	let lastKept: string | null = null;
	current.forEach((tab, position) => {
		if (want.has(tab.tabId)) {
			closing.push({ tab, position, afterTabId: lastKept });
		} else {
			lastKept = tab.tabId;
		}
	});
	const anchor = Math.max(
		0,
		current.findIndex((t) => t.tabId === keptTabId),
	);
	return { closing, anchor };
}

/** Which modal strings a bulk-close confirmation uses. */
export interface BulkCloseCopy {
	bodyKey:
		| "modals.confirmBulkClose.bodyOthers"
		| "modals.confirmBulkClose.bodyRight"
		| "modals.confirmBulkClose.bodyBelow";
	hintKey:
		| "modals.confirmBulkClose.hintReopenable"
		| "modals.confirmBulkClose.hintHistoryOnly";
}

export function deriveBulkCloseCopy(args: {
	kind: BulkCloseKind;
	orientation: "horizontal" | "vertical";
	reopenable: number;
}): BulkCloseCopy {
	const hintKey =
		args.reopenable > 0
			? "modals.confirmBulkClose.hintReopenable"
			: "modals.confirmBulkClose.hintHistoryOnly";
	switch (args.kind) {
		case "others":
			return { bodyKey: "modals.confirmBulkClose.bodyOthers", hintKey };
		case "right":
			switch (args.orientation) {
				case "horizontal":
					return { bodyKey: "modals.confirmBulkClose.bodyRight", hintKey };
				case "vertical":
					return { bodyKey: "modals.confirmBulkClose.bodyBelow", hintKey };
			}
	}
}
