/**
 * Types for the searchable tab list (the chevron panel).
 *
 * Spec: [[Agent Console Type to Filter Tab List]].
 */

import type { TabState } from "./tab";

/** How the panel orders its rows while the search box is empty. */
export type TabListSort =
	| "activity-desc"
	| "activity-asc"
	| "tab-order"
	| "status"
	| "title-asc"
	| "title-desc";

/** Every sort, in the order the sort menu lists them. */
export const TAB_LIST_SORTS: readonly TabListSort[] = [
	"activity-desc",
	"activity-asc",
	"tab-order",
	"status",
	"title-asc",
	"title-desc",
];

/** The default sort (Decision 6). */
export const DEFAULT_TAB_LIST_SORT: TabListSort = "activity-desc";

/** One match range: [start, end) offsets into the matched text. */
export type MatchRange = [number, number];

/**
 * A scorer's result for one field. Declared here, not imported from
 * `obsidian`, so the ranking resolver stays platform-free; the UI injects
 * `prepareFuzzySearch`, whose `SearchResult` has this shape.
 */
export interface FieldMatch {
	score: number;
	matches: MatchRange[];
}

/** Scores one field's text; null when it doesn't match. */
export type FieldScorer = (text: string) => FieldMatch | null;

/** The searchable fields, highest tier first (Ranking). */
export type TabSearchField = "label" | "title" | "folder" | "agent";

export const TAB_SEARCH_TIERS: readonly TabSearchField[] = [
	"label",
	"title",
	"folder",
	"agent",
];

/** One open tab, as the panel matches, sorts and renders it. */
export interface TabSearchCandidate {
	tabId: string;
	/** Position in the strip or rail (tab order). */
	index: number;
	label: string;
	state: TabState;
	isActive: boolean;
	/** Epoch ms of the chat's last activity, or null for no time. */
	lastActivityMs: number | null;
	/** Searchable text per field; a field left out is absent. */
	fields: Partial<Record<TabSearchField, string>>;
	/**
	 * A helper tab's parent label for the row's mark tooltip
	 * ([[Agent-Spawned Sessions]] §2 Marking); null for an ordinary tab.
	 * Not a search field.
	 */
	helperParentLabel: string | null;
}

/** A candidate after ranking. `best` is null when the query is empty. */
export interface RankedTabSearchResult {
	candidate: TabSearchCandidate;
	best: TabSearchField | null;
	hits: Partial<Record<TabSearchField, FieldMatch>>;
}

/**
 * What the opener knows about a tab from its saved record and working
 * directory, read once per tab while the panel is open.
 */
export interface TabSnapshot {
	/** Saved record title, if the tab has a record. */
	savedTitle: string | null;
	/** Last activity, epoch ms, or null when the tab has no record. */
	lastActivityMs: number | null;
	/** Working directory, "" when unknown. */
	cwd: string;
	/** True when the cwd is the agent's default. */
	isDefaultCwd: boolean;
	/** Agent display name (else its id). */
	agentName: string;
	/** A helper tab's parent: its current label while open (§2 Marking). */
	helperParentLabel?: string | null;
}
