/**
 * The unseen-result flag for a tab — [[Tab Attention States]] § Unseen flag.
 *
 * A turn that ends while the user isn't looking at the tab marks it, so the
 * strip can show "finished" (tick) or "stopped early". Looking at the tab, or
 * starting another send, clears the mark. A cancelled turn never marks it:
 * the user stopped it on purpose. A turn the engine started never clears a
 * mark ([[Agent-Spawned Sessions]] §3).
 *
 * Pure — no React, no Obsidian. ChatPanel owns the state and feeds events in.
 * "Being viewed" is one function too, because VS Code's unread marks broke
 * every time two code paths disagreed about whether a chat was visible.
 */
import type { TabUnseen } from "../types/tab";
import type { TurnStopKind } from "../types/session";

export type TabUnseenEvent =
	| {
			type: "turnEnded";
			outcome: TurnStopKind | "failed";
			viewed: boolean;
			/** An engine-started turn: it never clears a mark (§3). */
			synthetic?: boolean;
	  }
	| { type: "viewed" }
	| { type: "sendStarted" };

export function nextTabUnseen(
	prev: TabUnseen,
	event: TabUnseenEvent,
): TabUnseen {
	switch (event.type) {
		case "viewed":
		case "sendStarted":
			return null;
		case "turnEnded": {
			if (event.viewed) return null;
			// [[Agent-Spawned Sessions]] §3 The unseen mark across a wake: an
			// engine-started end that gives no mark keeps the mark there, and a
			// "finished" one leaves a "stopped early" mark in place.
			if (event.synthetic) {
				if (event.outcome === "cancelled") return prev;
				if (
					(event.outcome === "endTurn" || event.outcome === "unknown") &&
					prev?.kind === "stopped"
				) {
					return prev;
				}
			}
			switch (event.outcome) {
				case "cancelled":
					return null;
				case "maxTokens":
				case "maxRequests":
				case "refusal":
				case "failed":
					return { kind: "stopped" };
				case "endTurn":
				case "unknown":
					// An unrecognized stop reason still means "something finished".
					return { kind: "done" };
			}
		}
	}
}

export interface ViewedInput {
	/** This tab is the selected tab in its leaf. */
	isActiveTab: boolean;
	/** The leaf's container is rendered (not a background leaf / collapsed sidebar). */
	isLeafShown: boolean;
	visibilityState: DocumentVisibilityState;
	/** The window that owns the leaf has focus. */
	hasFocus: boolean;
}

/** The user can see this tab right now. All four signals must hold. */
export function isBeingViewed(input: ViewedInput): boolean {
	return (
		input.isActiveTab &&
		input.isLeafShown &&
		input.visibilityState === "visible" &&
		input.hasFocus
	);
}

// ============================================================================
// Persistence (I406, [[Persist Unread Tab Mark Across Reload]])
// ============================================================================

/** The saved form of a mark: the kind only, so `data.json` stays flat. */
export type PersistedUnseen = "done" | "stopped";

/** The write edge: only a mark is written (undefined means omit the key). */
export function persistUnseen(unseen: TabUnseen): PersistedUnseen | undefined {
	return unseen ? unseen.kind : undefined;
}

/**
 * The restore edge. Absent (tabs saved before I406) is no mark, with no log;
 * any other value that isn't a saved kind is reported through `onInvalid` and
 * read as no mark. Never throws, so one bad tab can't drop the tab set.
 */
export function readPersistedUnseen(
	raw: unknown,
	onInvalid: (raw: unknown) => void,
): TabUnseen {
	if (raw === undefined) return null;
	if (raw === "done" || raw === "stopped") return { kind: raw };
	onInvalid(raw);
	return null;
}

/**
 * The save trigger's signature: the marked tabs only, as sorted
 * `tabId:kind` pairs. A tab with no mark never changes it, so a new tab
 * reporting `null` doesn't cause a save.
 */
export function unseenSignature(marks: ReadonlyMap<string, TabUnseen>): string {
	return Array.from(marks.entries())
		.filter((e): e is [string, NonNullable<TabUnseen>] => e[1] !== null)
		.map(([id, u]) => `${id}:${u.kind}`)
		.sort()
		.join("|");
}

/**
 * The mark a tab starts from when its panel mounts. The live mark wins once
 * the tab has reported, so a remount of the same tab (TabErrorBoundary Retry)
 * doesn't bring back a mark the user already cleared; before that, the
 * startup snapshot.
 */
export function pickUnseenSeed(
	live: ReadonlyMap<string, TabUnseen>,
	restored: Readonly<Record<string, TabUnseen>>,
	tabId: string,
): TabUnseen {
	if (live.has(tabId)) return live.get(tabId) ?? null;
	return restored[tabId] ?? null;
}

/**
 * The restore edge for a whole saved leaf: each tab's saved mark, keyed by
 * tab id. Tabs without a mark, or with a bad value (reported through
 * `onInvalid`), are left out.
 */
export function buildRestoredUnseenByTabId(
	tabs: readonly { tabId: string }[],
	onInvalid: (raw: unknown) => void,
): Record<string, TabUnseen> {
	const map: Record<string, TabUnseen> = {};
	for (const t of tabs) {
		const raw: unknown = (t as Record<string, unknown>).unseen;
		const mark = readPersistedUnseen(raw, onInvalid);
		if (mark) map[t.tabId] = mark;
	}
	return map;
}
