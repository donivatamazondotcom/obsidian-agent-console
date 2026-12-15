/**
 * Paste and send — pure decisions ([[Agent Console Paste and Go]]).
 *
 * The command pastes the clipboard text into the composer and then runs the
 * same action a fresh plain Enter press would (`decideComposerEnterAction`).
 * These helpers decide whether the paste may happen at all, where the text
 * lands, which surface of a chat view receives it, and which notice reports
 * the outcome. No React, no Obsidian.
 */

/**
 * The composer's Enter actions (mirrors `ComposerEnterAction` in
 * `services/message-queue-logic.ts`; restated here because resolvers sit below
 * services and may not import them — the call site checks the two agree).
 */
export type PasteSubmitAction =
	| "send"
	| "queue"
	| "steer"
	| "sendQueuedNow"
	| "none";

export type PasteAndSendDecision =
	| { kind: "insert" }
	| { kind: "locked" }
	| { kind: "setup" };

/**
 * Whether the composer may take the paste. `setupNeeded` wins: on a tab that
 * shows the first-run card a held message is handed straight back to the
 * composer, so queueing would silently do nothing. A composer locked by a
 * held message refuses the paste, the same way its `readOnly` textarea does.
 */
export function decidePasteAndSend(input: {
	isQueued: boolean;
	setupNeeded: boolean;
}): PasteAndSendDecision {
	if (input.setupNeeded) return { kind: "setup" };
	if (input.isQueued) return { kind: "locked" };
	return { kind: "insert" };
}

/**
 * The draft after pasting `text` over the selection `[start, end)`, the way a
 * native paste would. Missing selection info (no textarea) → end of draft.
 * Offsets are clamped and ordered so a stale selection can't throw.
 */
export function insertAtSelection(
	value: string,
	start: number | null,
	end: number | null,
	text: string,
): string {
	const len = value.length;
	const clamp = (n: number) => Math.max(0, Math.min(len, n));
	const a = start === null ? len : clamp(start);
	const b = end === null ? a : clamp(end);
	const lo = Math.min(a, b);
	const hi = Math.max(a, b);
	return value.slice(0, lo) + text + value.slice(hi);
}

/** One command run, numbered so each is handled exactly once. */
export interface PasteAndSendRequest {
	seq: number;
	text: string;
}

/** Most runs a request list keeps (older ones are long handled). */
export const PASTE_AND_SEND_REQUEST_CAP = 8;

/**
 * Append a run to a request list. Runs that resolve in the same React batch
 * all reach the composer this way, instead of the later one overwriting the
 * earlier one.
 */
export function appendPasteAndSendRequest(
	prev: readonly PasteAndSendRequest[] | undefined,
	text: string,
): PasteAndSendRequest[] {
	const list = prev ?? [];
	const seq = (list.length > 0 ? list[list.length - 1].seq : 0) + 1;
	return [...list, { seq, text }].slice(-PASTE_AND_SEND_REQUEST_CAP);
}

/**
 * The runs the composer hasn't handled yet, oldest first. Only the first one
 * is pasted in a render, because the composer state the rest would be
 * decided against is stale until it re-renders; the others get the "busy"
 * notice instead of vanishing.
 */
export function unseenPasteAndSendRequests(
	list: readonly PasteAndSendRequest[] | undefined,
	seenSeq: number,
): { first: PasteAndSendRequest | null; dropped: number; maxSeq: number } {
	const unseen = (list ?? []).filter((r) => r.seq > seenSeq);
	if (unseen.length === 0) return { first: null, dropped: 0, maxSeq: seenSeq };
	return {
		first: unseen[0],
		dropped: unseen.length - 1,
		maxSeq: unseen[unseen.length - 1].seq,
	};
}

/** The highest seq in a list (0 when empty) — the "already handled" mark at mount. */
export function lastPasteAndSendSeq(
	list: readonly PasteAndSendRequest[] | undefined,
): number {
	return list && list.length > 0 ? list[list.length - 1].seq : 0;
}

export type PasteAndSendRoute = "tab" | "landing" | "setup";

/**
 * Which surface of a chat view gets the paste: the active tab, the zero-tab
 * landing, or — when the landing shows the first-run card instead of a
 * composer — nothing (a setup notice). Routed on live facts, never on the
 * last active tab's callbacks, which outlive the tab.
 */
export function routePasteAndSend(input: {
	tabCount: number;
	landingCardShown: boolean;
}): PasteAndSendRoute {
	if (input.tabCount > 0) return "tab";
	return input.landingCardShown ? "setup" : "landing";
}

export type PasteOutcomeNoticeKey =
	| "notices.pasteAndSend.sent"
	| "notices.pasteAndSend.launched"
	| "notices.pasteAndSend.queued"
	| "notices.pasteAndSend.notSent";

/**
 * The notice that states what the submit did. A landing launch is the `send`
 * action with `launches`; the new tab then decides whether it sends now, so
 * the notice says only that the text went into a new tab. `steer` and
 * `sendQueuedNow` can't come from this path (no steer gesture, and a locked
 * composer is refused first).
 */
export function pasteOutcomeNoticeKey(
	action: PasteSubmitAction,
	launches: boolean,
): PasteOutcomeNoticeKey | null {
	switch (action) {
		case "send":
			return launches
				? "notices.pasteAndSend.launched"
				: "notices.pasteAndSend.sent";
		case "queue":
			return "notices.pasteAndSend.queued";
		case "none":
			return "notices.pasteAndSend.notSent";
		case "steer":
		case "sendQueuedNow":
			return null;
	}
}

/**
 * Whether the user is typing in this composer right now: it is the active
 * element of a document that has focus. A composer that is merely the active
 * element of a popout window without focus doesn't count, because the user
 * can't see the outcome there.
 */
export function isComposerFocusedForTyping(
	textarea: Pick<HTMLTextAreaElement, "ownerDocument"> | null,
): boolean {
	if (!textarea) return false;
	const doc = textarea.ownerDocument;
	return doc.hasFocus() && doc.activeElement === textarea;
}
