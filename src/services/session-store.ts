/**
 * SessionStore — the single writer of record for `savedSessions` metadata.
 *
 * I114 / [[SessionStore Single-Writer]]. The `savedSessions` snapshot was
 * written by three async writers that each did a read-modify-write on the whole
 * array: the debounced incremental save (`useDebouncedSessionSave`), the
 * turn-end save, and the AI-title write (formerly `useTitleHistorySync`).
 * Because each read a snapshot, computed a full record, and wrote it back
 * wholesale, a writer holding a STALE snapshot overwrote a concurrent writer's
 * change — last-writer-wins by timing dropped the resolved AI title back to the
 * first-message text.
 *
 * This owner serializes every metadata/title write through one async-mutex
 * queue and re-reads the latest committed snapshot INSIDE the critical section,
 * then consults the single title-precedence resolver
 * (`deriveSessionRecordTitle`). No writer can act on a stale read, so the AI
 * title survives regardless of save ordering. Same construction as
 * `queue-orchestration-reducer.ts` — fold scattered writers into one owner so
 * the wrong write is impossible by construction.
 *
 * Scope: the `savedSessions` metadata/title array only (the path the three
 * racing writers touch). Per-session message FILES (`sessions/{id}.json`) are
 * written by the caller (`useSessionHistory.saveSessionMessages`), which
 * enqueues the turn save only after the file lands, so a record never exists
 * without its transcript (I295). Fork/delete
 * are not part of the title race and remain on the existing serialized
 * `saveSession`/`deleteSession` (both already guarded by SessionStorage's
 * sessionLock).
 */

import type { ChatMessage } from "../types/chat";
import type { SavedSessionInfo } from "../types/session";
import {
	bindSystemPrompt,
	EMPTY_SYSTEM_PROMPT_STORE,
	lookupSystemPrompt,
	pruneSystemPromptStore,
	type SystemPromptStore,
	type SystemPromptText,
} from "./system-prompt-store";
import {
	deriveSessionRecordTitle,
	resolveSessionMetadataWrite,
} from "./session-metadata";
import {
	findSessionRecord,
	newRecordId,
	withoutHelperFields,
	withPriorSessionId,
} from "./session-record";

/**
 * Minimal persistence port the SessionStore owns. A subset of ISettingsAccess
 * so the owner can be unit-tested against an in-memory fake.
 *
 * - `getSavedSessions()` returns the live snapshot (synchronously reflects the
 *   most recent committed `saveSession`).
 * - `saveSession(info)` upserts one record by `recordId` (I269) and persists.
 *   It may reject a record that would break the store's invariants.
 */
export interface SessionStorePort {
	getSavedSessions(): SavedSessionInfo[];
	saveSession(info: SavedSessionInfo): Promise<void>;
	/**
	 * I459 B4: the per-session systemPrompt store (plugin data). Optional so
	 * a port without it (older fakes) reads as an empty store and writes
	 * nothing.
	 */
	getSystemPromptStore?(): SystemPromptStore;
	saveSystemPromptStore?(store: SystemPromptStore): Promise<void>;
}

/**
 * Which record a write targets (I269). `recordId` is the tab's bound record,
 * when it has one. Without one — or when the bound record no longer exists —
 * the write adopts the record whose `sessionId` matches. Only when neither
 * matches does a create path mint a record, under the bound id if there is
 * one, else a fresh id.
 */
export interface RecordTarget {
	recordId?: string | null;
	sessionId: string;
}

export class SessionStore {
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private readonly port: SessionStorePort) {}

	/**
	 * Run a write task serialized behind every prior task. Chaining on the
	 * queue guarantees each task's read-modify-write observes the previous
	 * task's committed result — no stale-snapshot clobber. The internal chain
	 * never rejects (a failed task does not stall the queue); the caller still
	 * sees its own task's rejection via the returned promise.
	 */
	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task, task);
		this.queue = run.catch(() => {});
		return run;
	}

	/**
	 * I459 B4: save the briefing `sessionId` was bound with, in the write
	 * queue, at bind (create ready, server fork, fallback rebind, a reconnect
	 * that recomposed for this device). Never touched by the turn-end save.
	 */
	bindSystemPrompt(params: {
		sessionId: string;
		agentId: string;
		value: SystemPromptText;
		now?: number;
	}): Promise<void> {
		return this.enqueue(async () => {
			await this.port.saveSystemPromptStore?.(
				bindSystemPrompt(
					this.readSystemPromptStore(),
					params.sessionId,
					params.value,
					params.agentId,
					params.now ?? Date.now(),
				),
			);
		});
	}

	/** I459 B4: the briefing saved for `sessionId`, if any. */
	getSystemPrompt(sessionId: string): SystemPromptText | undefined {
		return lookupSystemPrompt(this.readSystemPromptStore(), sessionId);
	}

	/**
	 * I459 B4 pruning at plugin start: keep entries for session ids still
	 * held by a saved record or a restored tab, then drop unused texts.
	 * Writes only when something was dropped.
	 */
	pruneSystemPrompts(keptSessionIds: ReadonlySet<string>): Promise<void> {
		return this.enqueue(async () => {
			const store = this.readSystemPromptStore();
			const next = pruneSystemPromptStore(store, keptSessionIds);
			if (next !== store) await this.port.saveSystemPromptStore?.(next);
		});
	}

	private readSystemPromptStore(): SystemPromptStore {
		return this.port.getSystemPromptStore?.() ?? EMPTY_SYSTEM_PROMPT_STORE;
	}

	/** The record a write targets, read inside the critical section. */
	private find(target: RecordTarget): SavedSessionInfo | undefined {
		const all = this.port.getSavedSessions();
		return (
			(target.recordId
				? findSessionRecord(all, { by: "recordId", id: target.recordId })
				: undefined) ??
			findSessionRecord(all, { by: "sessionId", id: target.sessionId })
		);
	}

	/**
	 * Persist the savedSessions metadata for a turn (debounced + turn-end).
	 *
	 * Reads the latest snapshot inside the serialized critical section and
	 * resolves the title via `resolveSessionMetadataWrite`: a carried
	 * `suggestedTitle` wins; otherwise the existing title is preserved; a brand
	 * new record falls back to the first-message title. Creates the entry when
	 * none exists so a transcript-on-disk session is never orphaned (I58).
	 *
	 * The turn save is one of two writers that move a record's identity
	 * (`sessionId`, `agentId`, `kiroEngine`) to the tab's current agent session
	 * (I269); the other is `rebindSession`. Resolves to the record id written.
	 */
	recordTurnSave(
		params: RecordTarget & {
			agentId: string;
			cwd: string;
			messages: ChatMessage[];
			suggestedTitle?: string | null;
			/** Agent's own title, used only when the record is created (I223). */
			seedTitle?: string | null;
			/** Engine this turn ran on (D2). Absent keeps the stored engine. */
			kiroEngine?: "v2" | "v3";
			/** The save at the end of a turn: stamps `lastTurnAt`. */
			turnEnded?: boolean;
			/** b3: the `helperStale` value the tab noted at its replay's start. */
			helperSyncedTo?: number;
			/** I459 B4: this session got systemPrompt at bind. */
			systemPromptAtBind?: boolean;
			now?: string;
		},
	): Promise<string | null> {
		return this.enqueue(async () => {
			if (
				!params.sessionId ||
				!params.agentId ||
				params.messages.length === 0
			) {
				return null;
			}
			const existing = this.find(params);
			const recordId =
				existing?.recordId ?? params.recordId ?? newRecordId();
			const write = resolveSessionMetadataWrite(existing, {
				recordId,
				sessionId: params.sessionId,
				agentId: params.agentId,
				cwd: params.cwd,
				messages: params.messages,
				now: params.now ?? new Date().toISOString(),
				suggestedTitle: params.suggestedTitle ?? null,
				seedTitle: params.seedTitle ?? null,
				kiroEngine: params.kiroEngine,
				turnEnded: params.turnEnded === true,
				helperSyncedTo: params.helperSyncedTo,
				systemPromptAtBind: params.systemPromptAtBind === true,
			});
			if (write) await this.port.saveSession(write);
			return recordId;
		});
	}

	/**
	 * Move a record to the tab's new agent session after a fallback (I269),
	 * before the tab goes ready. Never creates a record (decision a): with no
	 * bound record there is nothing to move. Resolves to the record id moved,
	 * or null.
	 */
	rebindSession(params: {
		recordId: string | null | undefined;
		sessionId: string;
		kiroEngine?: "v2" | "v3";
		now?: string;
	}): Promise<string | null> {
		return this.enqueue(async () => {
			if (!params.recordId || !params.sessionId) return null;
			const existing = findSessionRecord(this.port.getSavedSessions(), {
				by: "recordId",
				id: params.recordId,
			});
			if (!existing) return null;
			if (
				existing.sessionId === params.sessionId &&
				(!params.kiroEngine || existing.kiroEngine === params.kiroEngine)
			) {
				return existing.recordId;
			}
			await this.port.saveSession({
				// b3: a fallback to a new session is no longer that helper.
				// b3 delta-3: the old ID stays a root for its earlier helpers.
				...(existing.sessionId !== params.sessionId
					? withPriorSessionId(
							withoutHelperFields(existing),
							existing.sessionId,
							params.sessionId,
						)
					: existing),
				sessionId: params.sessionId,
				...(params.kiroEngine ? { kiroEngine: params.kiroEngine } : {}),
			});
			return existing.recordId;
		});
	}

	/**
	 * Apply a resolved AI-suggested title to the session-history record
	 * (replaces the racing `useTitleHistorySync` hook). Reads the latest
	 * snapshot inside the serialized critical section; de-dupes a no-op write.
	 * Creates the record if it doesn't exist yet so an early-resolving title is
	 * not lost when the first save hasn't landed. Changes only the title and
	 * recency of an existing record (I269).
	 */
	applySuggestedTitle(
		params: RecordTarget & {
			agentId: string;
			cwd: string;
			suggestedTitle: string;
			/**
			 * An engine title (Agent-Spawned Sessions §2 Label): write nothing
			 * when the record's title is the user's rename. Checked here, in
			 * the serialized section, so a rename queued first always wins.
			 */
			keepCustom?: boolean;
			/**
			 * b3: a title for a helper no tab shows: write it without moving
			 * the record to the top of Session History.
			 */
			keepRecency?: boolean;
			now?: string;
		},
	): Promise<string | null> {
		return this.enqueue(async () => {
			const title = params.suggestedTitle?.trim();
			if (!params.sessionId || !params.agentId || !title) return null;
			const existing = this.find(params);
			if (params.keepCustom && existing?.titleIsCustom === true) {
				return existing.recordId;
			}
			const resolved = deriveSessionRecordTitle({
				existing,
				suggestedTitle: title,
			});
			const now = params.now ?? new Date().toISOString();
			if (existing) {
				if (existing.title === resolved) return existing.recordId; // de-dupe
				await this.port.saveSession({
					...existing,
					title: resolved,
					...(params.keepRecency ? {} : { updatedAt: now }),
				});
				return existing.recordId;
			}
			const recordId = params.recordId ?? newRecordId();
			await this.port.saveSession({
				recordId,
				sessionId: params.sessionId,
				agentId: params.agentId,
				cwd: params.cwd,
				title: resolved,
				createdAt: now,
				updatedAt: now,
			});
			return recordId;
		});
	}

	/**
	 * Apply an EXPLICIT title (a user rename or a fork-branch title) to the
	 * session-history record through the single serialized writer.
	 *
	 * Unlike `recordTurnSave` / `recordFirstMessage` — where the title is a
	 * fallback that yields to an existing title — a rename/fork title is an
	 * explicit user-intent write and therefore WINS: it overwrites whatever is
	 * currently persisted. Routing it through the same queue as the turn-end /
	 * first-message / AI-title writers is what closes the stale-snapshot
	 * clobber a direct `settingsService.saveSession` caused (the I121 fork race;
	 * the history-modal and tab renames racing a concurrent turn-end save).
	 *
	 * Read-modify-write happens INSIDE the serialized critical section:
	 * - existing record → overwrite `title`, bump `updatedAt` (de-dupes a
	 *   no-op). Never touches its agent or session id (I269): a history-modal
	 *   rename can target another agent's row.
	 * - no record + `createIfMissing` → create one (history-modal rename of an
	 *   agent-side-only session; fork-branch create). Needs `agentId`/`cwd`.
	 * - no record + !createIfMissing → no-op (a tab whose session is not in
	 *   history — nothing to sync; preserves the `resolveRenamedSessionWrite`
	 *   skip-if-missing contract).
	 */
	renameSession(
		params: RecordTarget & {
			agentId: string;
			cwd: string;
			title: string;
			createIfMissing: boolean;
			now?: string;
		},
	): Promise<string | null> {
		return this.enqueue(async () => {
			const title = params.title?.trim();
			if (!params.sessionId || !title) return null;
			const now = params.now ?? new Date().toISOString();
			const existing = this.find(params);
			if (existing) {
				// De-dupe a no-op; a rename to the same text still writes the
				// mark (Agent-Spawned Sessions §2 Label).
				if (existing.title === title && existing.titleIsCustom === true) {
					return existing.recordId;
				}
				await this.port.saveSession({
					...existing,
					title,
					titleIsCustom: true,
					updatedAt: now,
				});
				return existing.recordId;
			}
			if (params.createIfMissing && params.agentId) {
				const recordId = params.recordId ?? newRecordId();
				await this.port.saveSession({
					recordId,
					sessionId: params.sessionId,
					agentId: params.agentId,
					cwd: params.cwd,
					title,
					titleIsCustom: true,
					createdAt: now,
					updatedAt: now,
				});
				return recordId;
			}
			return null;
		});
	}

	/**
	 * b3 §1 step 1: the record of a helper that linked with no tab holding
	 * it. Creates one with no messages, `helperOf` and `helperStale: 1` when
	 * no record holds the session; otherwise raises `helperStale` and sets
	 * `helperOf` when it is missing, keeping the title and recency. Every
	 * link marks the record stale. An exception to [[Session History
	 * Invariants]] invariant 1, like `applySuggestedTitle`'s early create: a
	 * record with no file loads as an empty transcript. Resolves to the
	 * record id.
	 */
	recordHelperLink(params: {
		sessionId: string;
		parentSessionId: string;
		agentId: string;
		cwd: string;
		title: string;
		now?: string;
	}): Promise<string | null> {
		return this.enqueue(async () => {
			if (!params.sessionId || !params.agentId) return null;
			const existing = this.find({ sessionId: params.sessionId });
			if (existing) {
				await this.port.saveSession({
					...existing,
					helperOf: existing.helperOf ?? params.parentSessionId,
					helperStale: (existing.helperStale ?? 0) + 1,
					helperLinks: (existing.helperLinks ?? 0) + 1,
				});
				return existing.recordId;
			}
			const now = params.now ?? new Date().toISOString();
			const recordId = newRecordId();
			await this.port.saveSession({
				recordId,
				sessionId: params.sessionId,
				agentId: params.agentId,
				cwd: params.cwd,
				title: params.title,
				createdAt: now,
				updatedAt: now,
				helperOf: params.parentSessionId,
				helperStale: 1,
				helperLinks: 1,
			});
			return recordId;
		});
	}

	/**
	 * [[Claude Code sub-agent tabs]] §2 The record at open: a sub-agent tab's
	 * record, written in the same step as the attach, so the tab is known to
	 * be read-only before its first save. Creates one with no messages,
	 * `subagentOf` and the tab label as title (`createdAt === updatedAt`), or
	 * sets a missing `subagentOf`, keeping the title and recency.
	 */
	recordSubagentOpen(params: {
		sessionId: string;
		parentSessionId: string;
		agentId: string;
		cwd: string;
		title: string;
		now?: string;
	}): Promise<string | null> {
		return this.enqueue(async () => {
			if (!params.sessionId || !params.agentId) return null;
			const existing = this.find({ sessionId: params.sessionId });
			if (existing) {
				if (existing.subagentOf) return existing.recordId;
				await this.port.saveSession({ ...existing, subagentOf: params.parentSessionId });
				return existing.recordId;
			}
			const now = params.now ?? new Date().toISOString();
			const recordId = newRecordId();
			await this.port.saveSession({
				recordId,
				sessionId: params.sessionId,
				agentId: params.agentId,
				cwd: params.cwd,
				title: params.title,
				createdAt: now,
				updatedAt: now,
				subagentOf: params.parentSessionId,
			});
			return recordId;
		});
	}

	/**
	 * b3 delta-3: a link that attached a tab in place (no `recordHelperLink`
	 * write): raise `helperLinks` and set `helperOf` when it is missing.
	 * Keeps recency. Writes nothing when no record holds the session.
	 */
	noteHelperLinked(sessionId: string, parentSessionId: string): Promise<void> {
		return this.enqueue(async () => {
			const existing = this.find({ sessionId });
			if (!existing) return;
			await this.port.saveSession({
				...existing,
				helperOf: existing.helperOf ?? (parentSessionId || undefined),
				helperLinks: (existing.helperLinks ?? 0) + 1,
			});
		});
	}

	/**
	 * b3 delta-3, Clear on an earlier helper's tray row: hide it until the
	 * next link (`helperTrayHiddenAt` = the current `helperLinks ?? 0`).
	 * Keeps recency; skips an ID with no record.
	 */
	hideHelperRow(sessionId: string): Promise<void> {
		return this.enqueue(async () => {
			const existing = this.find({ sessionId });
			if (!existing) return;
			await this.port.saveSession({
				...existing,
				helperTrayHiddenAt: existing.helperLinks ?? 0,
			});
		});
	}

	/**
	 * b3 delta-3 §14: the parent's agent was told these helpers aren't
	 * running. `helperEndNoted` rises to each given link count, never falls.
	 */
	markHelperEndsNoted(
		entries: readonly { sessionId: string; links: number }[],
	): Promise<void> {
		return this.enqueue(async () => {
			for (const entry of entries) {
				const existing = this.find({ sessionId: entry.sessionId });
				if (!existing) continue;
				const next = Math.max(existing.helperEndNoted ?? 0, entry.links);
				if (existing.helperEndNoted === next) continue;
				await this.port.saveSession({ ...existing, helperEndNoted: next });
			}
		});
	}

	/**
	 * b3: raise a helper record's `helperStale` (its tab released it, or the
	 * §8 drop let it go), so the next not-live open replays it from the
	 * engine. Writes nothing for a record without `helperOf` or no record.
	 */
	markHelperStale(sessionId: string): Promise<void> {
		return this.enqueue(async () => {
			const existing = this.find({ sessionId });
			if (!existing?.helperOf) return;
			await this.port.saveSession({
				...existing,
				helperStale: (existing.helperStale ?? 0) + 1,
			});
		});
	}

	/**
	 * Bump an existing record's recency after its first message, through the
	 * single serialized writer. The existing (AI / manual / fork) title is
	 * preserved; the first-message text is never written over it.
	 *
	 * Never creates a record (I295, [[Session History Invariants]] invariant
	 * 1): a record is created only by `recordTurnSave`, which the caller runs
	 * after the transcript file lands. A first-message save with no record
	 * (the tab closed before the message reached state, or the turn save
	 * hasn't run) writes nothing and resolves to null.
	 */
	recordFirstMessage(
		params: RecordTarget & {
			agentId: string;
			cwd: string;
			firstMessageTitle: string;
			now?: string;
		},
	): Promise<string | null> {
		return this.enqueue(async () => {
			const fallback = params.firstMessageTitle?.trim();
			if (!params.sessionId || !params.agentId || !fallback) return null;
			const now = params.now ?? new Date().toISOString();
			const existing = this.find(params);
			if (!existing) return null;
			// Preserve the existing (AI / manual / fork) title; bump only
			// recency. Never downgrade to the first-message text.
			if (existing.updatedAt === now) return existing.recordId; // de-dupe
			await this.port.saveSession({ ...existing, updatedAt: now });
			return existing.recordId;
		});
	}
}
