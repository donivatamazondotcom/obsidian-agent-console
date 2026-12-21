/**
 * I512: a chat has two IDs. Its chat ID (`recordId`, in chat links and
 * exported notes) is the one users see; Kiro's session tools take its Kiro
 * session ID (`sessionId`, `sess_…`). These resolvers tell the agent the
 * mapping when a prompt names a chat by chat ID (§1), and say what a refused
 * `send_message` target was (§2). Pure and total. See [[I512 fix plan – spec]].
 */

import type { MessageContent } from "../types/chat";
import type { SavedSessionInfo } from "../types/session";
import { CHAT_LINK_ACTION } from "../utils/chat-uri";
import { findChatRecordForSessionId } from "../utils/session-record-key";

/** At most this many chats are mapped in one prompt. */
export const CHAT_ID_MENTION_MAX = 10;

export interface ChatIdMention {
	chatId: string;
	sessionId: string;
	title: string;
}

/** The send-time port the panel builds from its saved records. */
export interface ChatIdMentionPort {
	find(text: string): ChatIdMention[];
}

/** Kiro V3's canonical session ID form (`isCanonicalSessionId` in the engine). */
const KIRO_SESSION_PREFIX = "sess_";

/**
 * A record whose chat ID needs mapping: the chat ID differs from its session
 * ID (a legacy chat's ID is its first session ID) and the session is Kiro
 * V3's, the only agent whose session tools take session IDs.
 */
function isMappable(r: SavedSessionInfo): boolean {
	return r.recordId !== r.sessionId && r.sessionId.startsWith(KIRO_SESSION_PREFIX);
}

const TOKEN_SPLIT = /[^A-Za-z0-9_-]+/;
const CHAT_LINK_RE = new RegExp(`obsidian://${CHAT_LINK_ACTION}\\?[^\\s)\\]>"]*`, "g");

/** The `id` param of every chat link in `text`; a malformed link is skipped. */
function chatLinkIds(text: string): string[] {
	const ids: string[] = [];
	for (const m of text.matchAll(CHAT_LINK_RE)) {
		const query = m[0].slice(m[0].indexOf("?") + 1);
		try {
			const id = new URLSearchParams(query).get("id");
			if (id) ids.push(id);
		} catch {
			// Not a parseable query: not a link we can read.
		}
	}
	return ids;
}

/**
 * §1: the saved Kiro V3 chats `text` names by chat ID (a whole token) or by
 * chat link, in first-mention order, deduped, capped at CHAT_ID_MENTION_MAX.
 * One tokenization of the text and one pass over the records.
 */
export function findChatIdMentions(
	text: string,
	records: readonly SavedSessionInfo[],
): ChatIdMention[] {
	if (!text) return [];
	const order = new Map<string, number>();
	let i = 0;
	const note = (token: string) => {
		if (token && !order.has(token)) order.set(token, i++);
	};
	for (const id of chatLinkIds(text)) note(id);
	for (const token of text.split(TOKEN_SPLIT)) note(token);
	if (order.size === 0) return [];
	const found: { at: number; m: ChatIdMention }[] = [];
	const seen = new Set<string>();
	for (const r of records) {
		const at = order.get(r.recordId);
		if (at === undefined || seen.has(r.recordId) || !isMappable(r)) continue;
		seen.add(r.recordId);
		found.push({
			at,
			m: { chatId: r.recordId, sessionId: r.sessionId, title: r.title ?? "" },
		});
	}
	return found
		.sort((a, b) => a.at - b.at)
		.slice(0, CHAT_ID_MENTION_MAX)
		.map((f) => f.m);
}

type ToolCall = Pick<
	Extract<MessageContent, { type: "tool_call" }>,
	"status" | "rawInput" | "rawOutput" | "content"
>;

/** Kiro echoes a target in its refusal cut to 80 characters plus "…". */
function kiroEcho(id: string): string {
	return id.length > 80 ? `${id.slice(0, 80)}\u2026` : id;
}

/**
 * §2 pre-check, no records read: the single `sessionId` a failed call was
 * refused for with Kiro's "Not authorized to target session" text, else null.
 * Only Kiro's `send_message` produces that text.
 */
export function readSendRefusalTarget(call: ToolCall): string | null {
	if (call.status !== "failed") return null;
	const id = call.rawInput?.sessionId;
	if (typeof id !== "string" || id === "" || id === "parent") return null;
	const needle = `Not authorized to target session '${kiroEcho(id)}'`;
	const out = call.rawOutput?.message;
	if (typeof out === "string" && out.includes(needle)) return id;
	for (const item of call.content ?? []) {
		if (
			item.type === "content" &&
			item.content.type === "text" &&
			item.content.text.includes(needle)
		) {
			return id;
		}
	}
	return null;
}

export type SendTargetHint =
	| { kind: "chat-id"; chatId: string; sessionId: string; title: string }
	| { kind: "unknown"; id: string }
	| { kind: "none" };

/**
 * §2: what Agent Console knows about a refused target. A known session (a
 * record's current or prior session, or one a tab holds) is a real refusal
 * and gets nothing; a mappable chat's chat ID names its session; a chat ID
 * of a chat Kiro can't message gets nothing; any other ID is unknown.
 */
export function deriveSendTargetHint(
	call: ToolCall,
	records: readonly SavedSessionInfo[],
	isHeldByTab: (id: string) => boolean,
): SendTargetHint {
	const id = readSendRefusalTarget(call);
	if (id === null) return { kind: "none" };
	if (findChatRecordForSessionId(records, id) || isHeldByTab(id)) {
		return { kind: "none" };
	}
	const chat = records.find((r) => r.recordId === id);
	if (chat) {
		return isMappable(chat)
			? { kind: "chat-id", chatId: chat.recordId, sessionId: chat.sessionId, title: chat.title ?? "" }
			: { kind: "none" };
	}
	return { kind: "unknown", id };
}

/**
 * §2: a hint as one string, for a `useSyncExternalStore` snapshot (a new
 * object each call would re-render forever). JSON, so any title survives.
 */
export function sendTargetHintKey(h: SendTargetHint): string {
	return JSON.stringify(h);
}

/** The inverse of `sendTargetHintKey`; anything unreadable is `none`. */
export function parseSendTargetHintKey(key: string): SendTargetHint {
	try {
		const h = JSON.parse(key) as SendTargetHint;
		if (h && (h.kind === "chat-id" || h.kind === "unknown")) return h;
	} catch {
		// Not a key we wrote.
	}
	return { kind: "none" };
}
