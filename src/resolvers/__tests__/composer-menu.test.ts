/**
 * deriveComposerMenuState — the composer right-click menu's enabled states
 * (T1, [[Agent Console Paste and Go]]).
 */
import { describe, expect, it } from "vitest";
import { deriveComposerMenuState } from "../composer-menu";

const base = {
	value: "Please review this",
	selectionStart: 7,
	selectionEnd: 13,
	readOnly: false,
	isMac: true,
};

describe("deriveComposerMenuState", () => {
	it("selection in an editable composer enables everything", () => {
		expect(deriveComposerMenuState(base)).toEqual({
			canCut: true,
			canCopy: true,
			canPaste: true,
			canPasteAndSend: true,
			lookUpSelection: "review",
		});
	});

	it("no selection: Cut and Copy off, no Look up", () => {
		const s = deriveComposerMenuState({ ...base, selectionStart: 4, selectionEnd: 4 });
		expect(s.canCut).toBe(false);
		expect(s.canCopy).toBe(false);
		expect(s.canPaste).toBe(true);
		expect(s.canPasteAndSend).toBe(true);
		expect(s.lookUpSelection).toBeNull();
	});

	it("read-only (locked) composer: only Copy stays on (T4)", () => {
		const s = deriveComposerMenuState({ ...base, readOnly: true });
		expect(s).toMatchObject({
			canCut: false,
			canCopy: true,
			canPaste: false,
			canPasteAndSend: false,
		});
	});

	it("Look up is macOS-only", () => {
		expect(deriveComposerMenuState({ ...base, isMac: false }).lookUpSelection).toBeNull();
	});

	it("whitespace-only selection: Copy on, no Look up", () => {
		const s = deriveComposerMenuState({
			value: "a   b",
			selectionStart: 1,
			selectionEnd: 4,
			readOnly: false,
			isMac: true,
		});
		expect(s.canCopy).toBe(true);
		expect(s.lookUpSelection).toBeNull();
	});

	it("Look up text is trimmed and cut to 25 characters with an ellipsis", () => {
		const long = "  " + "x".repeat(40) + "  ";
		const s = deriveComposerMenuState({
			value: long,
			selectionStart: 0,
			selectionEnd: long.length,
			readOnly: false,
			isMac: true,
		});
		expect(s.lookUpSelection).toBe("x".repeat(25) + "…");
	});

	it("reversed or out-of-range offsets don't throw", () => {
		const s = deriveComposerMenuState({ ...base, selectionStart: 13, selectionEnd: 7 });
		expect(s.lookUpSelection).toBe("review");
		expect(
			deriveComposerMenuState({ ...base, selectionStart: 90, selectionEnd: 99 }).canCopy,
		).toBe(false);
	});
});
