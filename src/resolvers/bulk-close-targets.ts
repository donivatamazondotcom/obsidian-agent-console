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
