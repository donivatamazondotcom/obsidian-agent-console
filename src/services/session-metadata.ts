/**
 * Pure helpers for saved-session metadata writes.
 *
 * Extracted from useSessionHistory so the turn-end metadata-write decision can
 * be unit-tested without mounting the hook (I58).
 */

import type { ChatMessage } from "../types/chat";
import { withoutHelperFields, withPriorSessionId } from "./session-record";
import { UNTITLED_SESSION_TITLE, type SavedSessionInfo } from "../types/session";
import { parseSessionEngine } from "../resolvers/session-engine";
import { getLogger } from "../utils/logger";
import {
	resolveSessionTitle,
	resolvedTitleText,
} from "../resolvers/session-title";

/**
 * Derive a session title (<=50 chars) from the first user message.
 * Falls back to "Session" when no user text is present.
 */
export function deriveSessionTitle(messages: ChatMessage[]): string {
	const firstUser = messages.find((m) => m.role === "user");
	let text = "";
	if (firstUser) {
		for (const block of firstUser.content) {
			if (
				(block.type === "text" ||
					block.type === "text_with_context") &&
				typeof block.text === "string"
			) {
				text = block.text;
				break;
			}
		}
	}
	text = text.trim();
	if (!text) return UNTITLED_SESSION_TITLE;
	return text.length > 50 ? text.substring(0, 50) + "..." : text;
}

/**
 * Resolve the title-of-record for a savedSessions entry (I114).
 *
 * Single precedence resolver consulted by the SessionStore single-writer so
 * every writer agrees on the title regardless of save ordering:
 *
 *   AI-suggested  >  existing persisted title  >  agent title (create only)
 *     >  first-message-derived
 *
 * - An explicit `suggestedTitle` (the F03 `<title>` marker resolved from the
 *   reply head) always wins — top precedence.
 * - Otherwise the existing persisted title is preserved. This single branch
 *   covers BOTH a prior AI title AND a manual rename (history-modal
 *   `updateSessionTitle`): a messages-only save must never downgrade either to
 *   the crude first-message text. Provenance is intentionally NOT persisted —
 *   "preserve what's there" yields the spec precedence (AI > manual >
 *   first-message) for every real write ordering without a schema migration,
 *   because the only writer that supplies a fresh higher-priority title is the
 *   AI path, and a manual rename is the most recent existing title until then.
 * - With no AI suggestion and no existing title, fall back to the
 *   first-message-derived title (the create-path default).
 *
 * Pure and total; never throws.
 */
export function deriveSessionRecordTitle(inputs: {
	existing?: SavedSessionInfo;
	suggestedTitle?: string | null;
	/**
	 * The agent's own title for the session (from `session/list`), used only
	 * when the record is CREATED — e.g. the first save after restoring a
	 * session the agent lists but this plugin has no record of (I223). It
	 * ranks below an existing title so it can never undo a rename or an AI
	 * title. A placeholder title (the head of an injected block, as Kiro V3
	 * reports for an untitled session) is ignored.
	 */
	seedTitle?: string | null;
	messages?: ChatMessage[];
}): string {
	const ai = inputs.suggestedTitle?.trim();
	if (ai) return ai;
	// Existing local title > agent's title (create-only seed) — the shared
	// session-title resolver (I224), so the record, the history row and the
	// restored tab apply one precedence.
	return (
		resolvedTitleText(
			resolveSessionTitle({
				localTitle: inputs.existing?.title,
				agentTitle: inputs.seedTitle,
			}),
		) ?? deriveSessionTitle(inputs.messages ?? [])
	);
}

/**
 * Resolve the savedSessions metadata write performed when a session's
 * transcript is persisted at turn end.
 *
 * I58: a session with a transcript on disk must always have a history entry,
 * otherwise it silently disappears from the Session History modal. When an
 * entry already exists we bump `updatedAt` (last-used ordering). When none
 * exists we MUST create one here so the session is never orphaned. This is
 * the only path that creates a record with messages (I295): the caller runs it
 * after the transcript lands, and the first-message save never creates.
 *
 * I114: the title is resolved via `deriveSessionRecordTitle`, so a write that
 * carries the AI-suggested title sets it (create OR existing path), while a
 * plain messages-only write preserves the existing title (never downgrades a
 * prior AI title or manual rename to the first-message text). Combined with
 * the SessionStore single-writer re-reading the latest snapshot inside its
 * serialized critical section, this removes the stale-snapshot clobber that
 * dropped the AI title from the history record.
 */
export function resolveSessionMetadataWrite(
	existing: SavedSessionInfo | undefined,
	params: {
		/** The record's id (I269): the existing one, else the id to create. */
		recordId: string;
		sessionId: string;
		agentId: string;
		cwd: string;
		messages: ChatMessage[];
		now: string;
		suggestedTitle?: string | null;
		seedTitle?: string | null;
		/**
		 * Engine this turn ran on (D2). Validated here (the write edge); an
		 * absent or invalid value keeps the stored one, never coerces.
		 */
		kiroEngine?: unknown;
		/**
		 * True only for the save at the end of a turn (completed, cancelled
		 * or failed). Sets `lastTurnAt` to `now`; every other save keeps it.
		 */
		turnEnded?: boolean;
		/**
		 * b3: the `helperStale` value the saving tab noted when it started a
		 * replay of this session. `helperSynced` rises to it and never
		 * falls; ignored when the save moves the record to another session.
		 */
		helperSyncedTo?: number;
		/** I459 B4: this turn's session got systemPrompt at bind. */
		systemPromptAtBind?: boolean;
	},
): SavedSessionInfo | null {
	const title = deriveSessionRecordTitle({
		existing,
		suggestedTitle: params.suggestedTitle,
		seedTitle: params.seedTitle,
		messages: params.messages,
	});
	const kiroEngine = parseSessionEngine(params.kiroEngine, (raw) =>
		getLogger().warn("[SessionStore] Dropped invalid Kiro engine:", raw),
	);
	if (existing) {
		// b3: a save that moves the record to another session means the chat
		// is no longer that helper.
		const base =
			existing.sessionId !== params.sessionId
				? // b3 delta-3: the old ID stays a root for its earlier helpers.
					withPriorSessionId(
						withoutHelperFields(existing),
						existing.sessionId,
						params.sessionId,
					)
				: params.helperSyncedTo !== undefined
					? {
							...existing,
							helperSynced: Math.max(
								existing.helperSynced ?? 0,
								params.helperSyncedTo,
							),
						}
					: existing;
		// I459 B4: kept while the session stays; set when this session got
		// systemPrompt; dropped when the record moves to one that didn't.
		const { systemPromptSessionId: priorMarker, ...rest } = base;
		const systemPromptSessionId = params.systemPromptAtBind
			? params.sessionId
			: priorMarker === params.sessionId
				? priorMarker
				: undefined;
		// I269: the turn save moves the record to the tab's current agent
		// session; the record id never changes.
		return {
			...rest,
			...(systemPromptSessionId ? { systemPromptSessionId } : {}),
			sessionId: params.sessionId,
			agentId: params.agentId,
			title,
			updatedAt: params.now,
			...(params.turnEnded ? { lastTurnAt: params.now } : {}),
			...(kiroEngine ? { kiroEngine } : {}),
		};
	}
	return {
		recordId: params.recordId,
		sessionId: params.sessionId,
		agentId: params.agentId,
		cwd: params.cwd,
		title,
		createdAt: params.now,
		updatedAt: params.now,
		...(params.turnEnded ? { lastTurnAt: params.now } : {}),
		...(kiroEngine ? { kiroEngine } : {}),
		...(params.systemPromptAtBind
			? { systemPromptSessionId: params.sessionId }
			: {}),
	};
}
