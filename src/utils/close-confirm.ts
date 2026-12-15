/**
 * Pure decision logic for the "confirm before closing a panel with multiple
 * chats" feature.
 *
 * The Agent Console panel is a single Obsidian leaf that can host multiple
 * tabs (independent agent sessions). A focused Cmd+W tears down the whole
 * leaf — and with it every running agent — in one keystroke, with no recovery
 * path for the lost sessions. This predicate decides whether that close should
 * be gated by a confirmation modal.
 *
 * See [[ACP Confirm Close With Multiple Tabs]].
 *
 * Kept as a standalone pure function so the decision is unit-testable without
 * an Obsidian runtime (the Scope/Modal wiring around it is not).
 */

/** Tab count at or above which the close is considered "multiple chats". */
export const MULTI_TAB_THRESHOLD = 2;

/**
 * Should closing the panel be gated by a confirmation modal?
 *
 * @param tabCount - number of open tabs in the panel being closed
 * @param enabled - the `confirmCloseWithMultipleTabs` setting value
 * @returns true when the setting is on AND the panel has 2+ tabs; false
 *          otherwise (single-tab close is unambiguous; setting off opts out).
 */
export function shouldConfirmClose(tabCount: number, enabled: boolean): boolean {
	return enabled && tabCount >= MULTI_TAB_THRESHOLD;
}

/**
 * Gate for a bulk close from the tab context menu (Close others, Close to
 * the right / below). Runs `run` at once when no confirmation is needed (one
 * target, or the setting off); otherwise hands `run` to `confirm`, which
 * opens the modal and calls it on confirm. `run` closes the ids frozen at
 * click time. See [[Confirm Bulk Tab Close and Group Reopen]] §1.
 */
export function requestBulkClose(args: {
	count: number;
	enabled: boolean;
	/** Working helpers on the closing tabs' processes (b3 §7). Missing = 0. */
	workingHelpers?: number;
	/** The bulk confirm, with the helper line when `workingHelpers` > 0. */
	confirm: (run: () => void, workingHelpers: number) => void;
	/** The helper confirm alone, when the bulk confirm doesn't show. */
	confirmHelpers?: (run: () => void, workingHelpers: number) => void;
	run: () => void;
}): void {
	const plan = planCloseConfirm({
		count: args.count,
		enabled: args.enabled,
		workingHelpers: args.workingHelpers ?? 0,
	});
	switch (plan.kind) {
		case "none":
			args.run();
			return;
		case "tabs":
			args.confirm(args.run, plan.workingHelpers);
			return;
		case "helpers":
			if (args.confirmHelpers) {
				args.confirmHelpers(args.run, plan.workingHelpers);
			} else {
				args.confirm(args.run, plan.workingHelpers);
			}
			return;
	}
}

/**
 * [[Agent-Spawned Sessions]] §7 One close gate: what closing tabs asks.
 * The multi-tab or bulk confirm shows when its own rule holds, with the
 * helper line when helpers work; otherwise working helpers get their own
 * confirm (the multi-tab setting doesn't turn it off); otherwise nothing.
 */
export type CloseConfirmPlan =
	| { kind: "none" }
	| { kind: "tabs"; workingHelpers: number }
	| { kind: "helpers"; workingHelpers: number };

export function planCloseConfirm(args: {
	count: number;
	enabled: boolean;
	workingHelpers: number;
}): CloseConfirmPlan {
	if (shouldConfirmClose(args.count, args.enabled)) {
		return { kind: "tabs", workingHelpers: args.workingHelpers };
	}
	if (args.workingHelpers > 0) {
		return { kind: "helpers", workingHelpers: args.workingHelpers };
	}
	return { kind: "none" };
}

/** The client surface the close gate reads. */
export interface ClosingHelperClient {
	isAttached: () => boolean;
	countWorkingHelpers: () => number;
}

/**
 * Working helpers over the process-owning tabs being closed (§7). Attached
 * tabs are skipped: closing a helper's tab never stops it (b3 §5), so
 * closing a working helper's tab alone, or through Close others with its
 * parent left open, asks nothing.
 */
export function countClosingHelpers(
	ids: readonly string[],
	getClient: (tabId: string) => ClosingHelperClient | undefined,
): number {
	let n = 0;
	for (const id of ids) {
		const client = getClient(id);
		if (!client || client.isAttached()) continue;
		n += client.countWorkingHelpers();
	}
	return n;
}
