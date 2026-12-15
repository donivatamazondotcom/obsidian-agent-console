/**
 * useTabUnseen — the runtime half of [[Tab Attention States]].
 *
 * Feeds turn ends, sends, and "the user may have started looking" events into
 * the pure `nextTabUnseen` reducer, using one `isBeingViewed` check for every
 * decision. Returns the current flag for `deriveTabState`.
 *
 * Events that can start the user looking: this tab becoming active, the
 * owning window gaining focus, the document becoming visible, and a click or
 * focus inside the panel (e.g. after revealing a collapsed sidebar).
 */
import * as React from "react";
import {
	isBeingViewed,
	nextTabUnseen,
	pickUnseenSeed,
	unseenSignature,
} from "../resolvers/tab-unseen";
import type { TabUnseen } from "../types/tab";
import type { TurnEnd } from "../types/session";

const { useCallback, useEffect, useReducer, useRef, useState } = React;

export interface UseTabUnseenInput {
	lastTurnEnd: TurnEnd | null;
	/**
	 * The user's own send is in flight. Not the combined `isSending`: a turn
	 * the engine started doesn't mean the user saw the tab
	 * ([[Agent-Spawned Sessions]] §3).
	 */
	isUserSending: boolean;
	isActive: boolean;
	containerRef: React.RefObject<HTMLElement | null>;
	/**
	 * The mark this tab starts with: its saved mark after a reload or restart,
	 * or its live mark when the same tab remounts (I406). Read once, at mount.
	 */
	initialUnseen?: TabUnseen;
	/**
	 * Called with the mark on mount and whenever it changes, so ChatView can
	 * save it (I406). Read through a ref; a new closure each render is fine.
	 */
	onUnseenChange?: (unseen: TabUnseen) => void;
}

export function useTabUnseen(input: UseTabUnseenInput): TabUnseen {
	const {
		lastTurnEnd,
		isUserSending,
		isActive,
		containerRef,
		initialUnseen,
		onUnseenChange,
	} = input;
	const [unseen, dispatch] = useReducer(nextTabUnseen, initialUnseen ?? null);

	const onUnseenChangeRef = useRef(onUnseenChange);
	onUnseenChangeRef.current = onUnseenChange;
	useEffect(() => {
		onUnseenChangeRef.current?.(unseen);
	}, [unseen]);

	const isActiveRef = useRef(isActive);
	isActiveRef.current = isActive;

	const viewedNow = useCallback((): boolean => {
		const container = containerRef.current;
		const doc = container?.ownerDocument ?? activeDocument;
		return isBeingViewed({
			isActiveTab: isActiveRef.current,
			// Obsidian's HTMLElement.isShown(); absent in jsdom, so assume shown.
			isLeafShown:
				container && typeof container.isShown === "function"
					? container.isShown()
					: true,
			visibilityState: doc.visibilityState,
			hasFocus: doc.hasFocus(),
		});
	}, [containerRef]);

	useEffect(() => {
		if (!lastTurnEnd) return;
		dispatch({
			type: "turnEnded",
			outcome: lastTurnEnd.outcome,
			viewed: viewedNow(),
			synthetic: lastTurnEnd.synthetic === true,
		});
	}, [lastTurnEnd, viewedNow]);

	useEffect(() => {
		if (isUserSending) dispatch({ type: "sendStarted" });
	}, [isUserSending]);

	useEffect(() => {
		const markIfViewed = () => {
			if (viewedNow()) dispatch({ type: "viewed" });
		};
		markIfViewed();
		const container = containerRef.current;
		const doc = container?.ownerDocument ?? activeDocument;
		const win = doc.defaultView ?? activeWindow;
		win.addEventListener("focus", markIfViewed);
		doc.addEventListener("visibilitychange", markIfViewed);
		container?.addEventListener("focusin", markIfViewed);
		container?.addEventListener("pointerdown", markIfViewed);
		return () => {
			win.removeEventListener("focus", markIfViewed);
			doc.removeEventListener("visibilitychange", markIfViewed);
			container?.removeEventListener("focusin", markIfViewed);
			container?.removeEventListener("pointerdown", markIfViewed);
		};
	}, [isActive, viewedNow, containerRef]);

	return unseen;
}

// ============================================================================
// useUnseenPersistence — ChatView's half of I406
// ============================================================================

/**
 * Delay between a mark changing and the save it triggers. Same value and
 * pattern as the draft save (`DRAFT_SAVE_DEBOUNCE_MS` in ChatView): several
 * background tabs finishing together share one save, and the clear that
 * follows switching to a marked tab is saved outside the switch itself.
 */
export const UNSEEN_SAVE_DEBOUNCE_MS = 800;

export interface UseUnseenPersistenceInput {
	/** Marks read from the saved tab state at mount, keyed by tab id. */
	restoredUnseenByTabId: Readonly<Record<string, TabUnseen>>;
	/** The leaf's current tab ids, in any order. */
	tabIds: readonly string[];
}

export interface UseUnseenPersistenceReturn {
	/** A tab's panel reports its current mark (from `useTabUnseen`). */
	report: (tabId: string, unseen: TabUnseen) => void;
	/** The mark to save for a tab: live once reported, else the saved one. */
	getUnseen: (tabId: string) => TabUnseen;
	/** The mark a tab's panel starts from when it mounts. */
	seedFor: (tabId: string) => TabUnseen;
	/**
	 * Save trigger for `useTabPersistence`: an opaque value that changes,
	 * after the debounce, each time the marked tabs differ from the last
	 * computed set. A counter rather than the set itself, so a save is never
	 * skipped when the set returns to a value the trigger last showed.
	 */
	signature: string;
}

/**
 * Keeps the leaf's live unread marks, and turns their changes into a
 * debounced save trigger ([[Persist Unread Tab Mark Across Reload]] steps 4–6).
 *
 * - A tab's entry lives as long as the tab is in `tabIds`, whichever path
 *   removes it. It survives the panel unmounting, so a Retry remount seeds
 *   from it.
 * - A restored tab that hasn't reported yet (for example one that crashed on
 *   its first render) keeps its saved mark on the next save.
 * - The startup signature is built from the saved marks, so restored tabs
 *   re-reporting them don't cause a save.
 */
export function useUnseenPersistence(
	input: UseUnseenPersistenceInput,
): UseUnseenPersistenceReturn {
	const { restoredUnseenByTabId, tabIds } = input;
	const liveRef = useRef(new Map<string, TabUnseen>());
	const restoredRef = useRef(restoredUnseenByTabId);
	restoredRef.current = restoredUnseenByTabId;
	const tabIdsRef = useRef(tabIds);
	tabIdsRef.current = tabIds;

	const marksNow = useCallback((): Map<string, TabUnseen> => {
		const marks = new Map<string, TabUnseen>();
		for (const id of tabIdsRef.current) {
			marks.set(id, pickUnseenSeed(liveRef.current, restoredRef.current, id));
		}
		return marks;
	}, []);

	// The trigger is a counter (review M1): the cleanup below moves
	// `lastSigRef` without a save, so a string state could already hold the
	// next value and React would drop the update.
	const [saveTick, setSaveTick] = useState(0);
	const lastSigRef = useRef<string | null>(null);
	if (lastSigRef.current === null) lastSigRef.current = unseenSignature(marksNow());
	const timerRef = useRef<number | null>(null);

	const report = useCallback(
		(tabId: string, unseen: TabUnseen) => {
			liveRef.current.set(tabId, unseen);
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
			timerRef.current = window.setTimeout(() => {
				timerRef.current = null;
				const next = unseenSignature(marksNow());
				if (next === lastSigRef.current) return;
				lastSigRef.current = next;
				setSaveTick((n) => n + 1);
			}, UNSEEN_SAVE_DEBOUNCE_MS);
		},
		[marksNow],
	);

	const getUnseen = useCallback(
		(tabId: string) =>
			pickUnseenSeed(liveRef.current, restoredRef.current, tabId),
		[],
	);

	// Drop entries for tabs that left the leaf. Keyed on the joined ids so
	// tab icon flips (which replace the `tabs` array) don't re-run it. No
	// state is set: the tab-list change already saved.
	const tabIdsKey = tabIds.join("\u0000");
	useEffect(() => {
		const present = new Set(tabIdsRef.current);
		for (const id of Array.from(liveRef.current.keys())) {
			if (!present.has(id)) liveRef.current.delete(id);
		}
		lastSigRef.current = unseenSignature(marksNow());
	}, [tabIdsKey, marksNow]);

	useEffect(() => {
		return () => {
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		};
	}, []);

	return { report, getUnseen, seedFor: getUnseen, signature: String(saveTick) };
}
