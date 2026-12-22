/**
 * I422: the folded helper-result row (pure and total, no React or Obsidian).
 *
 * - `deriveNotifyExcerpt`: the folded row's one-line excerpt, and whether the
 *   message has more than one line to open.
 * - `findFoldedAnchors`: which "Kiro started a turn" anchors fold into the
 *   notify row right before them.
 * - `resolveSessionToken`: the helper name a session ID in a code span shows.
 *
 * Spec: [[I422 spec – helper results in the parent chat]] §1, §2, §3.
 */
import type { ChatMessage, SystemNoteKind } from "../types/chat";
import { isTurnPrompt } from "./turn-prompt";
import { shortSessionId } from "./helper-tab";

export interface NotifyExcerpt {
	/** The first content line, markers removed; empty when none. */
	excerpt: string;
	/** The message has more than that line to open. */
	hasMore: boolean;
}

const FENCE = /^\s*(```|~~~)/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

function stripLine(line: string): string {
	let s = line.trim();
	// Leading quote, heading, list and number markers (repeatable: "> - x").
	for (;;) {
		const next = s
			.replace(/^>\s?/, "")
			.replace(/^#{1,6}\s+/, "")
			.replace(/^[-*+]\s+/, "")
			.replace(/^\d+[.)]\s+/, "");
		if (next === s) break;
		s = next.trim();
	}
	return s
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\*\*|__|\*|`/g, "")
		.trim();
}

/**
 * §1 excerpt: the first non-empty line that isn't a code fence or a table
 * row, with its markdown markers removed. `hasMore` when the text has a
 * second non-empty line, or when no line qualifies.
 */
export function deriveNotifyExcerpt(text: string): NotifyExcerpt {
	const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
	if (lines.length === 0) return { excerpt: "", hasMore: false };
	const first = lines.find((l) => !FENCE.test(l) && !TABLE_ROW.test(l));
	if (first === undefined) return { excerpt: "", hasMore: true };
	return { excerpt: stripLine(first), hasMore: lines.length > 1 };
}

function isNotifyRow(message: ChatMessage): boolean {
	return (
		message.role === "system" &&
		message.content.length === 1 &&
		message.content[0]?.type === "session_notification"
	);
}

/**
 * I429: whether a system row arrives from outside the agent's turn (another
 * session's message, a helper's no-reply or limit row, a session working in
 * this tab's process), so the agent's open text block may continue past it.
 * Every other row marks a turn or connection boundary and is never passed.
 * The switch has no default: a new `SystemNoteKind` must be classed here.
 */
export function isPassThroughRow(message: ChatMessage): boolean {
	if (message.role !== "system" || message.content.length !== 1) return false;
	const item = message.content[0];
	if (item?.type === "session_notification") return true;
	if (item?.type !== "system_note") return false;
	return passesThrough(item.noteKind);
}

function passesThrough(kind: SystemNoteKind): boolean {
	switch (kind) {
		case "helper_no_reply":
		case "helper_limit_rejected":
		case "helper_unasked":
		case "session_working_here":
		case "session_working_ended":
			return true;
		case "engine_turn":
		case "detached":
		case "loaded_again":
		case "queue_dropped":
		case "action_stopped":
		case "attach_failed":
		case "now_runs_in":
		case "helpers_stopped":
		case "process_ended":
		case "subagent_continued":
			return false;
	}
}

/**
 * I429: the index of the message the agent's reply is streaming into: the
 * last message, or the assistant message right before trailing pass-through
 * rows. -1 when that message isn't an assistant message.
 */
export function findStreamingMessageIndex(messages: readonly ChatMessage[]): number {
	let i = messages.length - 1;
	while (i >= 0 && isPassThroughRow(messages[i])) i--;
	return i >= 0 && messages[i].role === "assistant" ? i : -1;
}

/**
 * §2: each anchor of an engine-started turn whose message right before it
 * (adjacent in the array) is a notify row. Returns notify index → anchor.
 */
export function findFoldedAnchors(
	messages: readonly ChatMessage[],
	/**
	 * [[Claude Code sub-agent tabs]] §4: false in a mirror tab, whose turn
	 * anchors are rows of their own. Default true.
	 */
	opts: { foldEngineAnchors?: boolean } = {},
): Map<number, ChatMessage> {
	const folded = new Map<number, ChatMessage>();
	if (opts.foldEngineAnchors === false) return folded;
	for (let i = 0; i + 1 < messages.length; i++) {
		const next = messages[i + 1];
		if (
			isNotifyRow(messages[i]) &&
			next.role === "system" &&
			isTurnPrompt(next) &&
			// Only an engine-turn note folds, never another message row.
			next.content[0]?.type === "system_note"
		) {
			folded.set(i, next);
		}
	}
	return folded;
}

/** A full session ID or its `sess_` + 8-hex prefix. */
const SESSION_TOKEN = /^sess_[0-9a-f]{8}(-[0-9a-f-]+)?$/;

/**
 * §3: the session a code-span token names, and the name it shows. The token
 * resolves when it is a full ID among `knownIds`, or a prefix of exactly one.
 * `nameOf` returns the naming sources in order (holder tab label, the title
 * rule, a notify row's sender label); the first that is non-empty and isn't
 * the session's short ID or the ID itself wins. Null keeps the raw code.
 */
export function resolveSessionToken(
	token: string,
	knownIds: readonly string[],
	nameOf: (id: string) => ReadonlyArray<string | null | undefined>,
): { id: string; name: string } | null {
	if (!SESSION_TOKEN.test(token)) return null;
	const unique = [...new Set(knownIds)];
	const id =
		unique.find((k) => k === token) ??
		(() => {
			const matches = unique.filter((k) => k.startsWith(token));
			return matches.length === 1 ? matches[0] : undefined;
		})();
	if (id === undefined) return null;
	const short = shortSessionId(id);
	for (const candidate of nameOf(id)) {
		const name = candidate?.trim();
		if (name && name !== short && name !== id) return { id, name };
	}
	return null;
}

/** What a tab's session-name pass reads, at call time. */
export interface SessionNameSources {
	/** The helpers linked on the tab's connection. */
	linkedHelperIds(): readonly string[];
	/** The tab's transcript (for its notify rows' caller IDs and labels). */
	messages(): readonly ChatMessage[];
	/** The label of the tab holding the session (the §1 holder lookup). */
	tabLabel(id: string): string | null;
	/** The chat title rule (deriveChatName). */
	titleRule(id: string): string | null;
}

/**
 * §3: a tab's `resolveSessionName`. Known IDs are the linked helpers plus the
 * caller of every notify row in the transcript; names follow the helper
 * naming order, then the newest notify row's sender label from that session,
 * which is saved with the chat and so still names it after a restart.
 */
export function createSessionNameResolver(
	sources: SessionNameSources,
): (token: string) => { id: string; name: string } | null {
	// One-entry cache: a message with several IDs scans the transcript once.
	let lastMessages: readonly ChatMessage[] | null = null;
	let lastLabels = new Map<string, string>();
	return (token) => {
		if (!SESSION_TOKEN.test(token)) return null;
		const messages = sources.messages();
		if (messages !== lastMessages) {
			lastLabels = new Map<string, string>();
			for (const m of messages) {
				if (!isNotifyRow(m)) continue;
				const item = m.content[0];
				if (item?.type === "session_notification" && item.callerSessionId) {
					lastLabels.set(item.callerSessionId, item.senderLabel);
				}
			}
			lastMessages = messages;
		}
		const labels = lastLabels;
		const known = [...sources.linkedHelperIds(), ...labels.keys()];
		return resolveSessionToken(token, known, (id) => [
			sources.tabLabel(id),
			sources.titleRule(id),
			labels.get(id),
		]);
	};
}
