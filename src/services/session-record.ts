/**
 * Record identity for `savedSessions` (I269).
 *
 * A history record has a plugin-owned `recordId` that never changes, and the
 * agent session id it currently runs as (`sessionId`), which a fallback
 * changes. These pure helpers are the one place that decides which record an
 * id refers to, what a valid record looks like, and how pre-I269 data is
 * migrated. See [[I269 A fallback leaves two history entries for one chat]]
 * and [[Session History Invariants]] invariant 1.
 */

import type { SavedSessionInfo } from "../types/session";

// The lookup lives in utils/ so pure resolvers can use it (Chat ID).
export {
	findSessionRecord,
	type SessionRecordKey,
} from "../utils/session-record-key";

/** A fresh plugin-owned record id. */
export function newRecordId(): string {
	return crypto.randomUUID();
}

/**
 * Violations of one record against the other records (the write-edge check).
 * Checking only the incoming record keeps one bad stored entry from blocking
 * every later write.
 */
export function validateSavedSession(
	record: SavedSessionInfo,
	others: readonly SavedSessionInfo[],
): string[] {
	const out: string[] = [];
	if (!record.recordId) out.push("missing recordId");
	if (!record.sessionId) out.push("missing sessionId");
	if (!record.agentId) out.push("missing agentId");
	if (record.recordId && others.some((o) => o.recordId === record.recordId)) {
		out.push(`duplicate recordId ${record.recordId}`);
	}
	if (
		record.sessionId &&
		others.some((o) => o.sessionId === record.sessionId)
	) {
		out.push(`duplicate sessionId ${record.sessionId}`);
	}
	return out;
}

/** Every violation in a whole array (the restore check and the test oracle). */
export function validateSavedSessions(
	records: readonly SavedSessionInfo[],
): string[] {
	const out: string[] = [];
	records.forEach((r, i) => {
		for (const v of validateSavedSession(r, records.slice(0, i))) {
			if (!out.includes(v)) out.push(v);
		}
	});
	return out;
}

function isNonEmptyString(v: unknown): v is string {
	return typeof v === "string" && v !== "";
}

/**
 * Parse `savedSessions` at the deserialize edge, and run the one-time I269
 * migration. A record without `recordId` gets `recordId = sessionId` (its
 * message file is already named after it, so nothing moves). Idempotent.
 * Writes nothing: the next save persists the result in one `data.json` write.
 *
 * Corrupt entries are dropped and reported through `warn`, never coerced. For
 * a duplicate `recordId` or `sessionId`, the most recently updated record is
 * kept. Message files are never touched.
 */
export function normalizeSavedSessions(
	raw: unknown,
	warn: (message: string, entry: unknown) => void,
): SavedSessionInfo[] {
	if (!Array.isArray(raw)) return [];
	const parsed: SavedSessionInfo[] = [];
	for (const entry of raw as unknown[]) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			warn("[SessionRecord] Dropped a non-object saved session", entry);
			continue;
		}
		const e = entry as Record<string, unknown>;
		if (!isNonEmptyString(e.sessionId) || !isNonEmptyString(e.agentId)) {
			warn("[SessionRecord] Dropped a saved session without ids", entry);
			continue;
		}
		if (e.recordId !== undefined && !isNonEmptyString(e.recordId)) {
			warn("[SessionRecord] Dropped a saved session with a bad recordId", entry);
			continue;
		}
		const record: SavedSessionInfo = {
			...(e as unknown as SavedSessionInfo),
			recordId: isNonEmptyString(e.recordId) ? e.recordId : e.sessionId,
		};
		dropInvalidHelperFields(record, e, warn);
		parsed.push(record);
	}
	// Duplicates: keep the most recently updated, preserving input order.
	const time = (r: SavedSessionInfo) => {
		const t = new Date(r.updatedAt).getTime();
		return Number.isNaN(t) ? 0 : t;
	};
	const winners = new Set<SavedSessionInfo>(parsed);
	for (const key of ["recordId", "sessionId"] as const) {
		const best = new Map<string, SavedSessionInfo>();
		for (const r of parsed) {
			if (!winners.has(r)) continue;
			const prev = best.get(r[key]);
			if (!prev) {
				best.set(r[key], r);
				continue;
			}
			const [keep, drop] = time(r) > time(prev) ? [r, prev] : [prev, r];
			best.set(r[key], keep);
			winners.delete(drop);
			warn(`[SessionRecord] Dropped a duplicate ${key} ${r[key]}`, drop);
		}
	}
	return parsed.filter((r) => winners.has(r));
}

/**
 * b3: the helper fields of a saved record are checked at the load edge. An
 * invalid value is dropped with a warning and the record kept; nothing is
 * coerced ([[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §2).
 */
function dropInvalidHelperFields(
	record: SavedSessionInfo,
	raw: Record<string, unknown>,
	warn: (message: string, entry: unknown) => void,
): void {
	if (
		raw.systemPromptSessionId !== undefined &&
		!isNonEmptyString(raw.systemPromptSessionId)
	) {
		warn("[SessionRecord] Dropped an invalid systemPromptSessionId", raw);
		delete record.systemPromptSessionId;
	}
	if (raw.helperOf !== undefined && !isNonEmptyString(raw.helperOf)) {
		warn("[SessionRecord] Dropped an invalid helperOf", raw);
		delete record.helperOf;
	}
	// [[Claude Code sub-agent tabs]] §5: validated at the edge as helperOf is.
	if (raw.subagentOf !== undefined && !isNonEmptyString(raw.subagentOf)) {
		warn("[SessionRecord] Dropped an invalid subagentOf", raw);
		delete record.subagentOf;
	}
	for (const key of [
		"helperStale",
		"helperSynced",
		"helperLinks",
		"helperTrayHiddenAt",
		"helperEndNoted",
	] as const) {
		const v = raw[key];
		if (v === undefined) continue;
		if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
			warn(`[SessionRecord] Dropped an invalid ${key}`, raw);
			delete record[key];
		}
	}
	const prior = raw.priorSessionIds;
	if (prior !== undefined) {
		if (!Array.isArray(prior)) {
			warn("[SessionRecord] Dropped an invalid priorSessionIds", raw);
			delete record.priorSessionIds;
		} else {
			const own = typeof raw.sessionId === "string" ? raw.sessionId : "";
			const clean = cleanPriorSessionIds(prior, own);
			if (clean.length !== prior.length) {
				for (let i = 0; i < prior.length - clean.length; i++) {
					warn("[SessionRecord] Dropped an invalid prior session ID", raw);
				}
			}
			if (clean.length === 0) delete record.priorSessionIds;
			else record.priorSessionIds = clean;
		}
	}
}

/** b3 delta-3: at most this many prior session IDs are kept per record. */
export const MAX_PRIOR_SESSION_IDS = 20;

/**
 * b3 delta-3: a record's prior session IDs, valid entries only (non-empty
 * strings, no duplicates, never its own `sessionId`), the newest
 * `MAX_PRIOR_SESSION_IDS` kept.
 */
function cleanPriorSessionIds(ids: readonly unknown[], own: string): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const id of ids) {
		if (!isNonEmptyString(id) || id === own || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out.slice(-MAX_PRIOR_SESSION_IDS);
}

/**
 * b3 delta-3: the record moved from `oldSessionId` to `nextSessionId`; the
 * old ID joins `priorSessionIds` (deduped, newest last, capped).
 */
export function withPriorSessionId(
	record: SavedSessionInfo,
	oldSessionId: string,
	nextSessionId: string,
): SavedSessionInfo {
	const prior = cleanPriorSessionIds(
		[...(record.priorSessionIds ?? []).filter((id) => id !== oldSessionId), oldSessionId],
		nextSessionId,
	);
	return { ...record, priorSessionIds: prior };
}

/**
 * b3 delta-3: Clear hid this helper's tray row, and no link happened since.
 */
export function isHelperRowHidden(
	record: Pick<SavedSessionInfo, "helperLinks" | "helperTrayHiddenAt">,
): boolean {
	return (
		record.helperTrayHiddenAt !== undefined &&
		record.helperTrayHiddenAt === (record.helperLinks ?? 0)
	);
}

/**
 * b3: a helper's record is stale while a link or a release happened that no
 * save has caught up with (`helperStale > helperSynced`, absent means 0).
 */
export function isHelperRecordStale(
	record: Pick<SavedSessionInfo, "helperStale" | "helperSynced">,
): boolean {
	return (record.helperStale ?? 0) > (record.helperSynced ?? 0);
}

/** The record without its helper fields (it no longer is that helper). */
export function withoutHelperFields(record: SavedSessionInfo): SavedSessionInfo {
	const next = { ...record };
	delete next.helperOf;
	delete next.subagentOf;
	delete next.helperStale;
	delete next.helperSynced;
	delete next.helperLinks;
	delete next.helperTrayHiddenAt;
	delete next.helperEndNoted;
	return next;
}
