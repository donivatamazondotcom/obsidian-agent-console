/**
 * Reopen closed session tab, for one leaf: pop the newest group, skip chats
 * already open elsewhere, load transcripts 4 at a time, then insert the
 * whole group in one update. Single-flight: a press while a group loads is
 * ignored, and the flag clears on every exit.
 *
 * No React here so the flow is unit-tested directly; ChatView supplies the
 * deps. See [[Confirm Bulk Tab Close and Group Reopen]] §2.
 */

import type { ClosedTabGroup, ClosedTabRecord } from "./recently-closed-stack";
import { planGroupReopen } from "./recently-closed-stack";

/** Records loaded per batch. */
export const REOPEN_LOAD_BATCH = 4;

export interface GroupReopenDeps<L> {
	/** Pop the newest group, or null when the stack is empty. */
	pop: () => ClosedTabGroup | null;
	/** Put a popped group back when the panel closed while it loaded. Today the stack is per-leaf and discarded on unmount, so this only matters if the stack ever outlives the panel; the real effect of the check is that nothing is inserted. */
	pushBack: (group: ClosedTabGroup) => void;
	/** True when some open tab in any panel already holds this session. */
	isHeld: (sessionId: string) => boolean;
	/**
	 * Agent-Spawned Sessions b3 §5: open a helper that is live again through
	 * its parent (§2) and return true, so it is never loaded in a second
	 * process. Returns false for anything else.
	 */
	openLive?: (sessionId: string) => boolean;
	/** Switch to the tab that holds this session. */
	reveal: (sessionId: string) => void;
	/** Load one record's transcript and context notes. Must not reject. */
	load: (record: ClosedTabRecord) => Promise<L>;
	/** False once the panel has unmounted. */
	isAlive: () => boolean;
	/** Insert the records (ascending position) with their loaded data. */
	insert: (records: ClosedTabRecord[], loaded: L[]) => void;
	/** Tell the user there was nothing to reopen. */
	notifyEmpty: () => void;
}

export function createGroupReopener<L>(
	getDeps: () => GroupReopenDeps<L>,
): () => Promise<void> {
	let inFlight = false;
	return async () => {
		if (inFlight) return;
		inFlight = true;
		try {
			const deps = getDeps();
			const group = deps.pop();
			if (!group) {
				deps.notifyEmpty();
				return;
			}
			const ordered = planGroupReopen(group);
			const fresh: ClosedTabRecord[] = [];
			let openedLive = false;
			for (const r of ordered) {
				if (deps.isHeld(r.sessionId)) continue;
				if (deps.openLive?.(r.sessionId) === true) {
					openedLive = true;
					continue;
				}
				fresh.push(r);
			}
			if (fresh.length === 0) {
				if (!openedLive) deps.reveal(ordered[0].sessionId);
				return;
			}
			const loaded: L[] = [];
			for (let i = 0; i < fresh.length; i += REOPEN_LOAD_BATCH) {
				loaded.push(
					...(await Promise.all(
						fresh.slice(i, i + REOPEN_LOAD_BATCH).map((r) => deps.load(r)),
					)),
				);
			}
			if (!deps.isAlive()) {
				deps.pushBack(group);
				return;
			}
			deps.insert(fresh, loaded);
		} finally {
			inFlight = false;
		}
	};
}
