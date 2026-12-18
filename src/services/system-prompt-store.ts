/**
 * I459 B4: the Obsidian briefing each agent session was given as
 * `systemPrompt`, so load, resume and server fork resend exactly what the
 * session was created with.
 *
 * Two maps in plugin data, deduplicated by content:
 * - `systemPromptTexts[hash] = { text, cwd, vaultRoot }`, keyed by SHA-256 of
 *   cwd, vaultRoot and text joined with NUL (hex). Each text keeps the paths
 *   it was composed for, so another device can tell it states the wrong
 *   working directory.
 * - `sessionSystemPrompts[sessionId] = { hash, agentId, savedAt }`.
 *
 * Keyed by agent session id, not record id: a fallback that starts a new
 * session under the same record gets its own entry, and the turn-end
 * transcript rewrite never touches it. All functions are pure; the store is
 * written through `SessionStore` (serialized) and validated here at the
 * deserialize edge.
 */
import { createHash } from "crypto";

import type { SystemPromptText } from "../types/session";
export type { SystemPromptText };

export interface SessionSystemPromptEntry {
	hash: string;
	agentId: string;
	/** Epoch ms. */
	savedAt: number;
}

export interface SystemPromptStore {
	systemPromptTexts: Record<string, SystemPromptText>;
	sessionSystemPrompts: Record<string, SessionSystemPromptEntry>;
}

/** Most entries kept after a prune, newest `savedAt` first. */
export const SYSTEM_PROMPT_ENTRY_CAP = 500;

export const EMPTY_SYSTEM_PROMPT_STORE: SystemPromptStore = {
	systemPromptTexts: {},
	sessionSystemPrompts: {},
};

export function systemPromptHash(value: SystemPromptText): string {
	return createHash("sha256")
		.update([value.cwd, value.vaultRoot, value.text].join("\0"))
		.digest("hex");
}

/** Write (or replace) the entry for `sessionId`. Returns a new store. */
export function bindSystemPrompt(
	store: SystemPromptStore,
	sessionId: string,
	value: SystemPromptText,
	agentId: string,
	now: number,
): SystemPromptStore {
	const hash = systemPromptHash(value);
	return {
		systemPromptTexts: {
			...store.systemPromptTexts,
			[hash]: { text: value.text, cwd: value.cwd, vaultRoot: value.vaultRoot },
		},
		sessionSystemPrompts: {
			...store.sessionSystemPrompts,
			[sessionId]: { hash, agentId, savedAt: now },
		},
	};
}

/** The text saved for `sessionId`, with the paths it was composed for. */
export function lookupSystemPrompt(
	store: SystemPromptStore,
	sessionId: string,
): SystemPromptText | undefined {
	const entry = store.sessionSystemPrompts[sessionId];
	if (!entry) return undefined;
	return store.systemPromptTexts[entry.hash];
}

/**
 * B4 pruning at plugin start: drop entries whose session id is not kept by
 * any saved record or restored tab, keep at most `cap` by `savedAt`, then
 * drop texts no entry references. Returns the same object when nothing
 * changed, so the caller can skip the write.
 */
export function pruneSystemPromptStore(
	store: SystemPromptStore,
	keptSessionIds: ReadonlySet<string>,
	cap: number = SYSTEM_PROMPT_ENTRY_CAP,
): SystemPromptStore {
	const kept = Object.entries(store.sessionSystemPrompts)
		.filter(([id]) => keptSessionIds.has(id))
		.sort((a, b) => b[1].savedAt - a[1].savedAt)
		.slice(0, cap);
	const used = new Set(kept.map(([, e]) => e.hash));
	const texts = Object.entries(store.systemPromptTexts).filter(([h]) =>
		used.has(h),
	);
	if (
		kept.length === Object.keys(store.sessionSystemPrompts).length &&
		texts.length === Object.keys(store.systemPromptTexts).length
	) {
		return store;
	}
	return {
		systemPromptTexts: Object.fromEntries(texts),
		sessionSystemPrompts: Object.fromEntries(kept),
	};
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);

/**
 * Validate the two persisted maps (trust boundary). A malformed entry is
 * dropped and reported, never coerced; an entry whose text is missing is
 * dropped too, because it could only be resent as nothing.
 */
export function normalizeSystemPromptStore(
	rawTexts: unknown,
	rawSessions: unknown,
	warn: (message: string) => void = () => {},
): SystemPromptStore {
	const texts: Record<string, SystemPromptText> = {};
	if (isRecord(rawTexts)) {
		for (const [hash, v] of Object.entries(rawTexts)) {
			if (
				isRecord(v) &&
				typeof v.text === "string" &&
				typeof v.cwd === "string" &&
				typeof v.vaultRoot === "string"
			) {
				texts[hash] = { text: v.text, cwd: v.cwd, vaultRoot: v.vaultRoot };
			} else {
				warn(`[I459] Dropped invalid systemPromptTexts entry ${hash}`);
			}
		}
	}
	const sessions: Record<string, SessionSystemPromptEntry> = {};
	if (isRecord(rawSessions)) {
		for (const [id, v] of Object.entries(rawSessions)) {
			if (
				isRecord(v) &&
				typeof v.hash === "string" &&
				typeof v.agentId === "string" &&
				typeof v.savedAt === "number" &&
				Number.isFinite(v.savedAt) &&
				texts[v.hash] !== undefined
			) {
				sessions[id] = { hash: v.hash, agentId: v.agentId, savedAt: v.savedAt };
			} else {
				warn(`[I459] Dropped invalid sessionSystemPrompts entry ${id}`);
			}
		}
	}
	return { systemPromptTexts: texts, sessionSystemPrompts: sessions };
}
