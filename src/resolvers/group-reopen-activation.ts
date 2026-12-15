/**
 * Which tab is active after Reopen closed session tab restores a group.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §2 step 4.
 *
 * - A group of one activates its tab (F13 single reopen).
 * - A group of 2+ keeps the current active tab when it is still open, so the
 *   user stays where they were; otherwise it activates the restored tab with
 *   the lowest original position, so a panel with no active tab never shows
 *   a blank pane.
 *
 * Pure: no React, Obsidian or SDK imports. Called inside the tab manager's
 * state updater with the live active id, so it must be idempotent.
 */

export interface GroupReopenActivationInput {
	/** Number of tabs being inserted (after already-open sessions are dropped). */
	groupSize: number;
	/** The live active tab id ("" when none). */
	activeTabId: string;
	/** Tab ids open after the insert, restored ones included. */
	openIds: readonly string[];
	/** Restored tab ids, in ascending original position. */
	restoredIds: readonly string[];
}

export function decideGroupReopenActivation(
	input: GroupReopenActivationInput,
): string {
	const first = input.restoredIds[0];
	if (first === undefined) return input.activeTabId;
	if (input.groupSize === 1) return first;
	const activeOpen =
		input.activeTabId !== "" && input.openIds.includes(input.activeTabId);
	return activeOpen ? input.activeTabId : first;
}
