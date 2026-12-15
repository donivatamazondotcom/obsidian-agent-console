/**
 * useRecentlyClosedTabs — per-leaf recently-closed-tab stack (F13).
 *
 * Thin React wrapper over the pure recently-closed-stack helpers. Holds the
 * LIFO stack of groups (one per close action) in a ref (no render depends on it — the reopen command reads it
 * imperatively and surfaces an empty state via Notice), so capturing or
 * reopening a tab never triggers a re-render of the chat view.
 *
 * In-memory only, scoped to the hosting ChatView leaf: the stack is created
 * when the leaf mounts and discarded when it unmounts (browser-like; cleared
 * on reload/restart). See [[F13 Undo Close Tab]].
 */

import { useCallback, useMemo, useRef } from "react";
import {
	type ClosedGroupCaps,
	type ClosedTabGroup,
	type ClosedTabRecord,
	popClosedTab,
	pushClosedGroup,
} from "../services/recently-closed-stack";

export interface UseRecentlyClosedTabsReturn {
	/**
	 * Capture a single closed tab as a group of one. A null record (a
	 * never-used tab with no session) is ignored, so callers can pass
	 * buildClosedTabRecord(...) directly.
	 */
	capture: (record: ClosedTabRecord | null) => void;
	/**
	 * Capture one bulk close (Close others / Close to the right) as a single
	 * group, so one Reopen brings the whole batch back. `anchorPosition` is
	 * the clicked tab's index, used when the group is over the record cap.
	 * An empty group is ignored.
	 */
	captureGroup: (
		records: readonly ClosedTabRecord[],
		anchorPosition: number,
	) => void;
	/**
	 * Pop and return the most-recently-closed group, or null when the stack
	 * is empty. The caller recreates its tabs and restores their conversations.
	 */
	reopenLast: () => ClosedTabGroup | null;
	/** Number of groups currently on the stack (for tests / diagnostics). */
	count: () => number;
	/**
	 * Session ids still reopenable from this stack, across every group. Their
	 * chats must not be evicted or cleaned up while they can come back (I202).
	 */
	sessionIds: () => string[];
	/** History record ids of the closed tabs that had one (I269). */
	recordIds: () => string[];
}

export function useRecentlyClosedTabs(
	caps?: ClosedGroupCaps,
): UseRecentlyClosedTabsReturn {
	const stackRef = useRef<ClosedTabGroup[]>([]);
	const capsRef = useRef(caps);
	capsRef.current = caps;

	const captureGroup = useCallback(
		(records: readonly ClosedTabRecord[], anchorPosition: number) => {
			stackRef.current = pushClosedGroup(
				stackRef.current,
				records,
				anchorPosition,
				capsRef.current,
			);
		},
		[],
	);

	const capture = useCallback(
		(record: ClosedTabRecord | null) => {
			if (!record) return; // never-used tab — nothing to restore
			captureGroup([record], record.position);
		},
		[captureGroup],
	);

	const reopenLast = useCallback((): ClosedTabGroup | null => {
		const { record, stack } = popClosedTab(stackRef.current);
		stackRef.current = stack;
		return record;
	}, []);

	const count = useCallback(() => stackRef.current.length, []);

	const sessionIds = useCallback(
		() => stackRef.current.flatMap((g) => g.map((r) => r.sessionId)),
		[],
	);

	const recordIds = useCallback(
		() =>
			stackRef.current.flatMap((g) =>
				g.flatMap((r) => (r.recordId ? [r.recordId] : [])),
			),
		[],
	);

	return useMemo(
		() => ({ capture, captureGroup, reopenLast, count, sessionIds, recordIds }),
		[capture, captureGroup, reopenLast, count, sessionIds, recordIds],
	);
}
