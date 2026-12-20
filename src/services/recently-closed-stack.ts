/**
 * Recently-closed-tab stack (F13 — Undo Close Tab).
 *
 * Pure helpers + record type for the browser-style "reopen closed tab"
 * (Cmd+Shift+T) feature. A LIFO stack of lightweight records captured when
 * a tab is closed; popping the head recreates a tab and restores its
 * conversation via the existing restore-by-sessionId path.
 *
 * In-memory only — the stack lives for the lifetime of a ChatView leaf and
 * is cleared on reload/restart (spec Decision: [[ACP Tab Persistence Across
 * Restarts]] (F01) covers tabs open at quit, the history surface covers
 * older closed sessions, so undo-close only needs current-session closes).
 *
 * No React here — these functions are unit-tested directly; useRecentlyClosedTabs
 * wraps them with a ref. See [[F13 Undo Close Tab]].
 */

import type { PerLeafTabState } from "../types/tab";
import type { UnsentDiscardDecision } from "../resolvers/unsent-discard";

/**
 * Lightweight record of a closed tab — enough to recreate the tab and drive
 * the restore-by-sessionId path. The transcript and context notes are NOT
 * stored here; they are loaded on demand from disk at reopen time (same
 * `loadSessionMessages` / `loadSessionContextNotes` calls the mount-time
 * restore uses), keeping the in-memory footprint to identifiers only.
 */
export interface ClosedTabRecord {
	/**
	 * ACP session ID of the closed tab. Always non-null — a tab that never
	 * acquired a session has nothing worth restoring and is never captured
	 * (see buildClosedTabRecord).
	 */
	sessionId: string;
	/** The history record the tab wrote to, when it had one (I269). */
	recordId?: string;
	/** Tab label at close time. */
	label: string;
	/** Whether the label was a manual rename (preserved on reopen, I56). */
	labelIsCustom: boolean;
	/** The label was still the default name (kept on reopen). Present only when true. */
	labelIsDefault?: boolean;
	/** Agent ID the closed tab was running. */
	agentId: string;
	/** Tab-bar index at close time (best-effort reinsertion on reopen). */
	position: number;
	/**
	 * Bulk closes only: the nearest preceding tab that stayed open (null =
	 * none). Reopen inserts after it, falling back to `position` when it is
	 * gone. Absent for a single close, which reopens at `position`.
	 */
	afterTabId?: string | null;
}

/** Default stack depth. Browser keeps ~25; 10 is plenty for accidental closes. */
export const RECENTLY_CLOSED_CAP = 10;

/**
 * Most records kept across every group on the per-leaf stack. Bounds the
 * chats the stack protects from saved-chat cleanup (I202) and the size of a
 * single bulk-close group. See [[Confirm Bulk Tab Close and Group Reopen]] §2.
 */
export const RECENTLY_CLOSED_RECORD_CAP = 50;

/**
 * One entry on the per-leaf stack: the tabs a single close action closed,
 * in original bar order. A single close is a group of one; a bulk close
 * (Close others, Close to the right) is one group, so one Reopen brings the
 * whole batch back. Reverses F13 Q1 (per-tab records for bulk closes).
 */
export type ClosedTabGroup = ClosedTabRecord[];

export interface ClosedGroupCaps {
	/** Most groups kept. */
	groups: number;
	/** Most records kept across all groups. */
	records: number;
}

const DEFAULT_GROUP_CAPS: ClosedGroupCaps = {
	groups: RECENTLY_CLOSED_CAP,
	records: RECENTLY_CLOSED_RECORD_CAP,
};

/**
 * Push one close action's records as a group. An empty group is not pushed.
 * A group over the record cap keeps the records whose original position is
 * nearest `anchorPosition` (the clicked tab's index; ties keep the lower
 * position), in bar order. Then whole groups are dropped from the oldest end
 * until both caps hold. Never mutates its inputs.
 */
export function pushClosedGroup(
	stack: readonly ClosedTabGroup[],
	group: readonly ClosedTabRecord[],
	anchorPosition: number,
	caps: ClosedGroupCaps = DEFAULT_GROUP_CAPS,
): ClosedTabGroup[] {
	if (group.length === 0) return [...stack];
	let kept: ClosedTabRecord[] = [...group];
	if (kept.length > caps.records) {
		kept = [...kept]
			.sort((a, b) => {
				const d =
					Math.abs(a.position - anchorPosition) -
					Math.abs(b.position - anchorPosition);
				return d !== 0 ? d : a.position - b.position;
			})
			.slice(0, caps.records);
	}
	kept.sort((a, b) => a.position - b.position);
	const next: ClosedTabGroup[] = [...stack, kept];
	let total = next.reduce((n, g) => n + g.length, 0);
	while (next.length > caps.groups || total > caps.records) {
		const dropped = next.shift();
		total -= dropped ? dropped.length : 0;
	}
	return next;
}

/**
 * How many of a bulk close's tabs the confirm modal says can come back: the
 * tabs that will be captured, capped at the record cap.
 */
export function reopenableCount(captured: number): number {
	return Math.min(captured, RECENTLY_CLOSED_RECORD_CAP);
}

/** A popped group's records in ascending original position (not mutated). */
export function planGroupReopen(
	group: readonly ClosedTabRecord[],
): ClosedTabRecord[] {
	return [...group].sort((a, b) => a.position - b.position);
}

/**
 * Push a record onto the stack (newest at the end). Caps the stack at `cap`
 * by dropping the oldest entries (front). Returns a new array — never mutates.
 */
export function pushClosedTab<T>(
	stack: readonly T[],
	record: T,
	cap: number = RECENTLY_CLOSED_CAP,
): T[] {
	const next = [...stack, record];
	// Drop oldest when over cap (keep the most-recent `cap` entries).
	return next.length > cap ? next.slice(next.length - cap) : next;
}

/**
 * Pop the most-recently-closed record (LIFO — the end of the array).
 * Returns the popped record (or null when empty) and the new stack.
 * Never mutates the input.
 */
export function popClosedTab<T>(stack: readonly T[]): {
	record: T | null;
	stack: T[];
} {
	if (stack.length === 0) {
		return { record: null, stack: [] };
	}
	const record = stack[stack.length - 1];
	return { record, stack: stack.slice(0, stack.length - 1) };
}

/** The client surface the Recently closed capture reads. */
export interface RecentlyClosedClient {
	isAttached: () => boolean;
	isAttachedAsHelper: () => boolean;
}

/**
 * Whether closing this tab skips Recently closed: only an attached helper
 * tab (b3 §5), whose tray row and "Open helper" reopen it. A tab that
 * joined another chat's process under §8 (an asleep chat, or a reopened
 * closed chat) is attached but not a helper, so it is captured (I484).
 */
export function skipsRecentlyClosed(
	client: RecentlyClosedClient | undefined,
): boolean {
	return client?.isAttached() === true && client.isAttachedAsHelper();
}

/**
 * Build a ClosedTabRecord from a tab being closed, or return null when the
 * tab never acquired a session (sessionId === null) — a never-used blank
 * lazy tab has nothing meaningful to restore, so it is not captured.
 */
export function buildClosedTabRecord(args: {
	tab: {
		agentId: string;
		label: string;
		labelIsCustom?: boolean;
		labelIsDefault?: boolean;
	};
	sessionId: string | null;
	recordId?: string;
	position: number;
	afterTabId?: string | null;
	/**
	 * b3 §5: the tab is a helper still attached to its parent's process
	 * (see skipsRecentlyClosed). Its tray row and "Open helper" reopen it,
	 * so it isn't captured.
	 */
	skipsCapture?: boolean;
}): ClosedTabRecord | null {
	if (args.sessionId === null || args.skipsCapture === true) return null;
	return {
		sessionId: args.sessionId,
		...(args.recordId ? { recordId: args.recordId } : {}),
		label: args.tab.label,
		labelIsCustom: args.tab.labelIsCustom ?? false,
		...(args.tab.labelIsDefault === true ? { labelIsDefault: true } : {}),
		agentId: args.tab.agentId,
		position: args.position,
		...(args.afterTabId !== undefined ? { afterTabId: args.afterTabId } : {}),
	};
}

/** What closing a tab reads to decide its Recently closed record (I489). */
export interface ClosingTabPorts {
	/** The tab's I259 decision, snapshotted before its client goes away. */
	snapshotUnsentDiscard: (tabId: string) => UnsentDiscardDecision;
	/** The session the tab is bound to, or null. */
	getSessionId: (tabId: string) => string | null;
	/** The history record the tab writes to. */
	getRecordId: (tabId: string) => string;
	/** The tab's client, when it has one. */
	getClient: (tabId: string) => RecentlyClosedClient | undefined;
}

/**
 * ChatView's closing ports. `getClient` is a bound arrow that reads the
 * live map on every call (a bare `Map.get` would throw). The ref type is
 * structural, so this file stays free of React.
 */
export function closingPortsFor({
	snapshotUnsentDiscard,
	getSessionId,
	getRecordId,
	clientsRef,
}: Omit<ClosingTabPorts, "getClient"> & {
	clientsRef: { readonly current: ReadonlyMap<string, RecentlyClosedClient> };
}): ClosingTabPorts {
	return {
		snapshotUnsentDiscard,
		getSessionId,
		getRecordId,
		getClient: (tabId) => clientsRef.current.get(tabId),
	};
}

/**
 * I489: what closing one tab captures for Recently closed, and its I259
 * decision. The one capture for the single close, the bulk close and the
 * bulk confirm's reopenable count, so the three can't drift apart: a §8
 * join is captured, an attached helper tab is not (I484), and a tab whose
 * never-sent session is deleted is not.
 */
export function closedRecordFor(
	args: {
		tab: Parameters<typeof buildClosedTabRecord>[0]["tab"] & { tabId: string };
		position: number;
		afterTabId?: string | null;
	},
	ports: ClosingTabPorts,
): { unsentDiscard: UnsentDiscardDecision; record: ClosedTabRecord | null } {
	const { tab, position, afterTabId } = args;
	const unsentDiscard = ports.snapshotUnsentDiscard(tab.tabId);
	const record = buildClosedTabRecord({
		tab,
		sessionId: closedTabSessionId(unsentDiscard, ports.getSessionId(tab.tabId)),
		recordId: ports.getRecordId(tab.tabId),
		position,
		...(afterTabId !== undefined ? { afterTabId } : {}),
		skipsCapture: skipsRecentlyClosed(ports.getClient(tab.tabId)),
	});
	return { unsentDiscard, record };
}

// ============================================================================
// Leaf granularity — reopen tabs on view reopen
// ([[ACP Restore Tabs on View Reopen]])
//
// The same pure LIFO helpers above serve a second, plugin-level stack whose
// records are whole-leaf snapshots. This stack must survive a ChatView leaf's
// unmount (its purpose is restoring the tab set AFTER the panel is closed), so
// it lives on the plugin — unlike F13's per-leaf ClosedTabRecord stack, which
// is held in a hook ref and dies with the leaf.
// ============================================================================

/**
 * Leaf-granularity recently-closed record: a full snapshot of a closed
 * ChatView leaf's tab set. Reuses PerLeafTabState (it already carries leafId —
 * needed to prune the orphaned data.json entry on adopt — plus tabs and
 * activeTabId).
 */
export type ClosedLeafRecord = PerLeafTabState;

/**
 * Build a ClosedLeafRecord from a leaf's just-saved PerLeafTabState, or return
 * null when the leaf has nothing worth restoring — a lone fresh tab with no
 * session and no unsent draft. Mirrors buildClosedTabRecord's skip-never-used
 * gate at leaf granularity: a multi-tab leaf, any tab with a session, or any
 * unsent draft is worth capturing.
 */
export function buildClosedLeafRecord(
	state: PerLeafTabState,
): ClosedLeafRecord | null {
	if (state.tabs.length === 0) return null;
	if (state.tabs.length > 1) return state;
	const only = state.tabs[0];
	const hasSession = only.sessionId !== null;
	const hasDraft = (only.draftText ?? "") !== "";
	return hasSession || hasDraft ? state : null;
}

/**
 * Resolve which PerLeafTabState a freshly-mounted ChatView leaf restores from.
 *
 * Restart path: Obsidian recreates the leaf with its original id, so the
 * synchronous id-match (`idMatch`) is non-null and wins — `adopt` is NOT
 * called, leaving the recently-closed stack intact (no spurious pop).
 *
 * Reopen path: a fresh leaf mints a new id that matches nothing on disk
 * (`idMatch` null), so we adopt the most-recently-closed snapshot from the
 * in-memory stack. `adopt` pops the stack, so it must run exactly once and
 * only when there is no id-match — this single chokepoint guarantees that.
 */
export function resolveRestoredLeaf(
	idMatch: PerLeafTabState | null,
	adopt: () => PerLeafTabState | null,
): PerLeafTabState | null {
	return idMatch ?? adopt();
}

/**
 * Mount-time restore source for a ChatView leaf, in order (I400):
 * 1. restart id-match (Obsidian recreated the leaf with its saved id);
 * 2. the entry a Settings toggle restore registered for exactly this leaf;
 * 3. the recently-closed stack, unless an explicit "new view" asked for a
 *    fresh panel or restore is off.
 * Each later source runs only when the earlier ones found nothing, so a
 * pending hit never consumes the force-fresh intent or pops the stack.
 */
export function resolveMountRestore(sources: {
	idMatch: PerLeafTabState | null;
	takePending: () => PerLeafTabState | null;
	consumeForceFresh: () => boolean;
	restoreEnabled: boolean;
	adoptClosed: () => PerLeafTabState | null;
}): PerLeafTabState | null {
	return resolveRestoredLeaf(
		sources.idMatch,
		() =>
			sources.takePending() ??
			(!sources.consumeForceFresh() && sources.restoreEnabled
				? sources.adoptClosed()
				: null),
	);
}

/**
 * I259: the session id a closed tab's record keeps. A session deleted on
 * close isn't kept, so reopen-closed never loads a deleted id (with no id
 * the tab isn't captured, the same as a never-used tab).
 */
export function closedTabSessionId(
	unsentDiscard: { kind: "delete"; sessionId: string } | { kind: "keep" },
	sessionId: string | null,
): string | null {
	if (unsentDiscard.kind === "delete" && unsentDiscard.sessionId === sessionId) {
		return null;
	}
	return sessionId;
}
