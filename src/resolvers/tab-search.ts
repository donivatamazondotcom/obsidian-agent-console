/**
 * Pure core of the searchable tab list: build each tab's searchable fields,
 * rank them while typing, sort them while the box is empty, format the short
 * last-activity time, and place the panel under the chevron.
 *
 * No React, no Obsidian: the fuzzy scorer and the clock are injected.
 * Spec: [[Agent Console Type to Filter Tab List]].
 */

import type { SavedSessionInfo } from "../types/session";
import type { TabInfo, TabState } from "../types/tab";
import {
	TAB_SEARCH_TIERS,
	type FieldScorer,
	type MatchRange,
	type RankedTabSearchResult,
	type TabListSort,
	type TabSearchCandidate,
	type TabSearchField,
	type TabSnapshot,
} from "../types/tab-search";

// ---------------------------------------------------------------- records

export interface SessionRecordIndex {
	byRecordId: ReadonlyMap<string, SavedSessionInfo>;
	bySessionId: ReadonlyMap<string, SavedSessionInfo>;
}

/** Index saved records once per panel open. */
export function indexSessionRecords(
	records: readonly SavedSessionInfo[],
): SessionRecordIndex {
	const byRecordId = new Map<string, SavedSessionInfo>();
	const bySessionId = new Map<string, SavedSessionInfo>();
	for (const r of records) {
		if (r.recordId && !byRecordId.has(r.recordId)) byRecordId.set(r.recordId, r);
		if (r.sessionId && !bySessionId.has(r.sessionId))
			bySessionId.set(r.sessionId, r);
	}
	return { byRecordId, bySessionId };
}

/**
 * A tab's record, with `findSessionRecord` semantics: its record id first,
 * then its session id. A session id is never compared against `recordId`.
 */
export function findTabRecord(
	index: SessionRecordIndex,
	ids: { recordId?: string | null; sessionId?: string | null },
): SavedSessionInfo | undefined {
	return (
		(ids.recordId ? index.byRecordId.get(ids.recordId) : undefined) ??
		(ids.sessionId ? index.bySessionId.get(ids.sessionId) : undefined)
	);
}

function parseTime(iso: string | undefined | null): number | null {
	if (typeof iso !== "string" || iso === "") return null;
	const ms = new Date(iso).getTime();
	return Number.isNaN(ms) ? null : ms;
}

/**
 * Last activity of a record: its last saved turn, else (older records, or
 * an unparseable value) its `updatedAt`. Null when neither parses.
 */
export function lastActivityOf(
	record: Pick<SavedSessionInfo, "updatedAt" | "lastTurnAt"> | undefined,
): number | null {
	if (!record) return null;
	return parseTime(record.lastTurnAt) ?? parseTime(record.updatedAt);
}

/** Last non-empty segment of a POSIX or Windows path; "" for none. */
export function folderSegment(cwd: string): string {
	const parts = cwd.split(/[\\/]/).filter((p) => p !== "");
	return parts.length > 0 ? parts[parts.length - 1] : "";
}

// ------------------------------------------------------------- candidates

/** One candidate per tab, in tab order, with its searchable fields. */
export function buildTabSearchCandidates(
	tabs: readonly TabInfo[],
	activeTabId: string,
	snapshotFor: (tab: TabInfo) => TabSnapshot,
): TabSearchCandidate[] {
	return tabs.map((tab, index) => {
		const snap = snapshotFor(tab);
		const fields: Partial<Record<TabSearchField, string>> = {
			label: tab.label,
			agent: snap.agentName,
		};
		const title = snap.savedTitle?.trim();
		if (title && title.toLowerCase() !== tab.label.trim().toLowerCase()) {
			fields.title = snap.savedTitle ?? undefined;
		}
		const folder = snap.isDefaultCwd ? "" : folderSegment(snap.cwd);
		if (folder) fields.folder = folder;
		return {
			tabId: tab.tabId,
			index,
			label: tab.label,
			state: tab.state,
			isActive: tab.tabId === activeTabId,
			lastActivityMs: snap.lastActivityMs,
			fields,
			helperParentLabel: tab.spawnedBy
				? (snap.helperParentLabel ?? tab.spawnedBy.label)
				: null,
		};
	});
}

// ---------------------------------------------------------------- ranking

/**
 * Rank candidates for a non-empty query. Best field is the highest tier
 * that matched; sort by tier, then score, then tab order (D8).
 */
export function rankTabSearch(
	candidates: readonly TabSearchCandidate[],
	scorer: FieldScorer,
): RankedTabSearchResult[] {
	const out: Array<RankedTabSearchResult & { tier: number }> = [];
	for (const candidate of candidates) {
		const hits: RankedTabSearchResult["hits"] = {};
		let tier = -1;
		TAB_SEARCH_TIERS.forEach((field, i) => {
			const text = candidate.fields[field];
			if (!text) return;
			const hit = scorer(text);
			if (!hit) return;
			hits[field] = hit;
			if (tier === -1) tier = i;
		});
		if (tier === -1) continue;
		out.push({ candidate, best: TAB_SEARCH_TIERS[tier], hits, tier });
	}
	out.sort((a, b) => {
		if (a.tier !== b.tier) return a.tier - b.tier;
		const sa = a.best ? (a.hits[a.best]?.score ?? 0) : 0;
		const sb = b.best ? (b.hits[b.best]?.score ?? 0) : 0;
		if (sa !== sb) return sb - sa;
		return a.candidate.index - b.candidate.index;
	});
	return out.map(({ candidate, best, hits }) => ({ candidate, best, hits }));
}

// ------------------------------------------------------------------- sort

/** Status groups, needs-you first (matches `tab-state.ts` precedence). */
export function tabStatusGroup(state: TabState): number {
	switch (state) {
		case "permission":
		case "failed":
		case "error":
		case "stoppedUnseen":
			return 1;
		case "doneUnseen":
			return 2;
		case "busy":
		case "connecting":
		case "helpersWorking":
			return 3;
		case "ready":
		case "disconnected":
			return 4;
		case "released":
			return 5;
	}
}

const titleCollator = new Intl.Collator(undefined, {
	sensitivity: "base",
	numeric: true,
});

/** Newest first; tabs with no time last. */
function byActivityDesc(a: TabSearchCandidate, b: TabSearchCandidate): number {
	if (a.lastActivityMs === b.lastActivityMs) return a.index - b.index;
	if (a.lastActivityMs === null) return 1;
	if (b.lastActivityMs === null) return -1;
	return b.lastActivityMs - a.lastActivityMs;
}

/** Oldest first; tabs with no time still last. */
function byActivityAsc(a: TabSearchCandidate, b: TabSearchCandidate): number {
	if (a.lastActivityMs === b.lastActivityMs) return a.index - b.index;
	if (a.lastActivityMs === null) return 1;
	if (b.lastActivityMs === null) return -1;
	return a.lastActivityMs - b.lastActivityMs;
}

function comparatorFor(
	sort: TabListSort,
): (a: TabSearchCandidate, b: TabSearchCandidate) => number {
	switch (sort) {
		case "activity-desc":
			return byActivityDesc;
		case "activity-asc":
			return byActivityAsc;
		case "tab-order":
			return (a, b) => a.index - b.index;
		case "status":
			return (a, b) =>
				tabStatusGroup(a.state) - tabStatusGroup(b.state) ||
				byActivityDesc(a, b);
		case "title-asc":
			return (a, b) =>
				titleCollator.compare(a.label, b.label) || a.index - b.index;
		case "title-desc":
			return (a, b) =>
				titleCollator.compare(b.label, a.label) || a.index - b.index;
	}
}

/** Order candidates for an empty search box. Returns a new array. */
export function sortTabList(
	candidates: readonly TabSearchCandidate[],
	sort: TabListSort,
): TabSearchCandidate[] {
	return [...candidates].sort(comparatorFor(sort));
}

/**
 * The rows for a query: the chosen sort when the box is empty, else ranked
 * by match quality.
 */
export function deriveTabListRows(input: {
	candidates: readonly TabSearchCandidate[];
	query: string;
	sort: TabListSort;
	makeScorer: (query: string) => FieldScorer;
}): RankedTabSearchResult[] {
	const query = input.query.trim();
	if (query === "") {
		return sortTabList(input.candidates, input.sort).map((candidate) => ({
			candidate,
			best: null,
			hits: {},
		}));
	}
	return rankTabSearch(input.candidates, input.makeScorer(query));
}

/**
 * Which text the right side of a row shows: the matched saved title or
 * folder when the match is only there, else the time.
 */
export function rowSideField(
	result: RankedTabSearchResult,
): "title" | "folder" | null {
	return result.best === "title" || result.best === "folder"
		? result.best
		: null;
}

// ------------------------------------------------------------------- time

export type ShortAgoUnit = "m" | "h" | "d" | "w" | "mo";
export type ShortAgo = { kind: "now" } | { kind: "ago"; n: number; unit: ShortAgoUnit };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Short last-activity time, floor rounding: "now", Nm, Nh, Nd, Nw, Nmo.
 * A future time reads "now"; a non-finite time reads nothing (null).
 */
export function formatShortAgo(thenMs: number | null, nowMs: number): ShortAgo | null {
	if (thenMs === null || !Number.isFinite(thenMs) || !Number.isFinite(nowMs))
		return null;
	const d = nowMs - thenMs;
	if (d < MINUTE) return { kind: "now" };
	if (d < HOUR) return { kind: "ago", n: Math.floor(d / MINUTE), unit: "m" };
	if (d < DAY) return { kind: "ago", n: Math.floor(d / HOUR), unit: "h" };
	const days = Math.floor(d / DAY);
	if (days < 7) return { kind: "ago", n: days, unit: "d" };
	if (days < 30) return { kind: "ago", n: Math.floor(days / 7), unit: "w" };
	return { kind: "ago", n: Math.floor(days / 30), unit: "mo" };
}

// ---------------------------------------------------------- match display

/**
 * Truncate a matched value to `max` characters (ellipsis included) and clip
 * its highlight ranges so none points past the cut.
 */
export function clipMatchValue(
	text: string,
	matches: readonly MatchRange[],
	max: number,
): { text: string; matches: MatchRange[] } {
	if (text.length <= max) return { text, matches: matches.map(([s, e]) => [s, e]) };
	const cut = Math.max(0, max - 1);
	return {
		text: text.slice(0, cut) + "…",
		matches: matches
			.filter(([s]) => s < cut)
			.map(([s, e]): MatchRange => [s, Math.min(e, cut)]),
	};
}

// -------------------------------------------------------------- placement

export interface AnchorRect {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
}

/**
 * Where the anchored panel goes: right edge on the chevron's right edge,
 * `gap` px below it, kept `margin` px inside the window. Null (centered
 * layout) when the chevron has no size.
 */
export function deriveTabListAnchor(input: {
	rect: AnchorRect | null;
	viewportWidth: number;
	viewportHeight: number;
	panelWidth: number;
	gap?: number;
	margin?: number;
}): { left: number; top: number } | null {
	const { rect, viewportWidth, viewportHeight, panelWidth } = input;
	const gap = input.gap ?? 4;
	const margin = input.margin ?? 8;
	if (!rect || rect.width <= 0 || rect.height <= 0) return null;
	const maxLeft = Math.max(margin, viewportWidth - panelWidth - margin);
	const left = Math.min(Math.max(rect.right - panelWidth, margin), maxLeft);
	const top = Math.min(
		Math.max(rect.bottom + gap, margin),
		Math.max(margin, viewportHeight - margin),
	);
	return { left: Math.round(left), top: Math.round(top) };
}

/**
 * Command path: wait for the chevron to settle after the view is revealed.
 * Anchored once the rect is non-zero and unchanged across two frames;
 * centered once `timeoutMs` passes first.
 */
export function decideAnchorWait(input: {
	previous: AnchorRect | null;
	current: AnchorRect | null;
	elapsedMs: number;
	timeoutMs: number;
}): "wait" | "anchored" | "centered" {
	const { previous: p, current: c } = input;
	const settled =
		!!p &&
		!!c &&
		c.width > 0 &&
		c.height > 0 &&
		p.left === c.left &&
		p.top === c.top &&
		p.width === c.width &&
		p.height === c.height;
	if (settled) return "anchored";
	return input.elapsedMs >= input.timeoutMs ? "centered" : "wait";
}
