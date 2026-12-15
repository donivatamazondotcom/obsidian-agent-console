/**
 * The composer's right-click menu — which items are enabled
 * ([[Agent Console Paste and Go]]). Pure: no React, no Obsidian.
 *
 * Mirrors Obsidian's own editor menu: Cut and Copy need a selection, Cut and
 * every paste need an editable composer (the queued-message lock makes it
 * read-only), and macOS adds "Look up" for a non-blank selection.
 */

export interface ComposerMenuState {
	canCut: boolean;
	canCopy: boolean;
	canPaste: boolean;
	canPasteAndSend: boolean;
	/** The selection text for "Look up", or null when the item is hidden. */
	lookUpSelection: string | null;
}

/** Longest selection shown in the Look up label before it is cut. */
export const LOOK_UP_MAX_CHARS = 25;

export function deriveComposerMenuState(input: {
	value: string;
	selectionStart: number;
	selectionEnd: number;
	readOnly: boolean;
	isMac: boolean;
}): ComposerMenuState {
	const len = input.value.length;
	const clamp = (n: number) => Math.max(0, Math.min(len, n));
	const a = clamp(input.selectionStart);
	const b = clamp(input.selectionEnd);
	const selected = input.value.slice(Math.min(a, b), Math.max(a, b));
	const hasSelection = selected.length > 0;
	const editable = !input.readOnly;
	const trimmed = selected.trim();
	const lookUpSelection =
		input.isMac && trimmed.length > 0
			? trimmed.length > LOOK_UP_MAX_CHARS
				? trimmed.slice(0, LOOK_UP_MAX_CHARS) + "…"
				: trimmed
			: null;
	return {
		canCut: hasSelection && editable,
		canCopy: hasSelection,
		canPaste: editable,
		canPasteAndSend: editable,
		lookUpSelection,
	};
}
