/**
 * Paste and send — pure decisions ([[Agent Console Paste and Go]]).
 *
 * The composer's right-click menu offers Paste and send: paste the clipboard
 * text into the composer, then run the same action a fresh plain Enter press
 * would (`decideComposerEnterAction`). These helpers decide whether the paste
 * may happen at all and where the text lands. No React, no Obsidian.
 */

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

/**
 * Where Paste and send inserts, recorded on the press that opened the menu:
 * the selection as it was before the press, or the end of the draft when the
 * composer wasn't the active element. Recorded because a contextual click on
 * macOS selects the word under the pointer before `contextmenu` fires, and a
 * send can't be undone.
 */
export type PastePoint = { start: number; end: number } | "end";

/**
 * The paste point a mouse press records, or null for a press that isn't
 * contextual (which clears any earlier point). A contextual press is the
 * right button, or Control + the primary button on macOS.
 */
export function pastePointForPress(input: {
	button: number;
	ctrlKey: boolean;
	isMac: boolean;
	isActiveElement: boolean;
	selectionStart: number;
	selectionEnd: number;
}): PastePoint | null {
	const contextual =
		input.button === 2 ||
		(input.isMac && input.button === 0 && input.ctrlKey);
	if (!contextual) return null;
	if (!input.isActiveElement) return "end";
	return { start: input.selectionStart, end: input.selectionEnd };
}

/**
 * The range Paste and send replaces. `null` (no contextual press recorded,
 * for example a menu opened from the keyboard) uses the textarea's current
 * selection; `"end"` appends.
 */
export function pasteRange(
	point: PastePoint | null,
	current: { start: number | null; end: number | null },
): { start: number | null; end: number | null } {
	if (point === null) return current;
	if (point === "end") return { start: null, end: null };
	return { start: point.start, end: point.end };
}
