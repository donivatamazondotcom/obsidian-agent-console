/**
 * I400 — restore chat panels after a Settings plugin toggle.
 *
 * Pure helpers over the device-local "open chat panels" record:
 * - `leafIds`: chat leaves open at the last plugin unload.
 * - `retryLeafIds`: saved panels a restore planned but has not reopened yet.
 *   Written only by the restore, so a panel the user closed on purpose is never
 *   carried forward (closing a panel keeps its saved entry in data.json).
 *
 * See [[I400 Turning the plugin off and on in Settings loses chat panels]].
 */
import type { PerLeafTabState } from "../types/tab";

export interface OpenPanelsRecord {
	leafIds: string[];
	retryLeafIds: string[];
}

function stringIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((v): v is string => typeof v === "string");
}

function unique(ids: readonly string[]): string[] {
	return [...new Set(ids)];
}

/** Read a stored record; anything malformed reads as empty. */
export function parseOpenPanelsRecord(raw: unknown): OpenPanelsRecord {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return { leafIds: [], retryLeafIds: [] };
	}
	const r = raw as Record<string, unknown>;
	return { leafIds: stringIds(r.leafIds), retryLeafIds: stringIds(r.retryLeafIds) };
}

/**
 * Record to write at unload: the open chat leaves, plus the stored retry ids
 * that are not open now. The stored `leafIds` are never carried.
 */
export function mergeSnapshot(
	openLeafIds: readonly string[],
	stored: unknown,
): OpenPanelsRecord {
	const leafIds = unique(openLeafIds);
	const open = new Set(leafIds);
	const retryLeafIds = unique(
		parseOpenPanelsRecord(stored).retryLeafIds.filter((id) => !open.has(id)),
	);
	return { leafIds, retryLeafIds };
}

/** The record with one id removed from `retryLeafIds`. */
export function withoutRetryId(
	record: OpenPanelsRecord,
	leafId: string,
): OpenPanelsRecord {
	return {
		leafIds: record.leafIds,
		retryLeafIds: record.retryLeafIds.filter((id) => id !== leafId),
	};
}

/** Same shape check as ChatView's readPersistedLeafState. */
function isValidLeafState(entry: unknown): entry is PerLeafTabState {
	if (typeof entry !== "object" || entry === null) return false;
	const e = entry as Record<string, unknown>;
	if (typeof e.leafId !== "string") return false;
	if (!Array.isArray(e.tabs) || typeof e.activeTabId !== "string") return false;
	return e.tabs.every((t: unknown) => {
		const tab = t as Record<string, unknown> | null;
		return (
			typeof tab?.tabId === "string" &&
			typeof tab?.agentId === "string" &&
			typeof tab?.label === "string"
		);
	});
}

/** Same gate as buildClosedLeafRecord: skip a lone tab with no session and no draft. */
function isWorthRestoring(entry: PerLeafTabState): boolean {
	if (entry.tabs.length === 0) return false;
	if (entry.tabs.length > 1) return true;
	const only = entry.tabs[0];
	return only.sessionId !== null || (only.draftText ?? "") !== "";
}

/**
 * Saved panels to reopen, in record order (`leafIds` then `retryLeafIds`):
 * each has a valid saved entry worth restoring and is not an open chat leaf.
 */
export function planToggleRestore(
	record: OpenPanelsRecord,
	saved: readonly PerLeafTabState[] | undefined,
	openLeafIds: readonly string[],
): PerLeafTabState[] {
	const byId = new Map<string, PerLeafTabState>();
	for (const entry of saved ?? []) {
		if (isValidLeafState(entry) && !byId.has(entry.leafId)) {
			byId.set(entry.leafId, entry);
		}
	}
	const open = new Set(openLeafIds);
	const plan: PerLeafTabState[] = [];
	for (const id of unique([...record.leafIds, ...record.retryLeafIds])) {
		const entry = byId.get(id);
		if (!entry || open.has(id) || !isWorthRestoring(entry)) continue;
		plan.push(entry);
	}
	return plan;
}
