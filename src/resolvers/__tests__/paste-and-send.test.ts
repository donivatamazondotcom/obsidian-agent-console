/**
 * Paste and send – pure decisions ([[Agent Console Paste and Go]]).
 */
import { describe, expect, it } from "vitest";
import {
	decidePasteAndSend,
	insertAtSelection,
	pastePointForPress,
	pasteRange,
} from "../paste-and-send";

describe("decidePasteAndSend", () => {
	it("inserts when the composer is free and the agent is set up", () => {
		expect(decidePasteAndSend({ isQueued: false, setupNeeded: false })).toEqual(
			{ kind: "insert" },
		);
	});
	it("refuses a locked composer (T6)", () => {
		expect(decidePasteAndSend({ isQueued: true, setupNeeded: false })).toEqual(
			{ kind: "locked" },
		);
	});
	it("refuses when the tab shows the first-run card (T15)", () => {
		expect(decidePasteAndSend({ isQueued: false, setupNeeded: true })).toEqual(
			{ kind: "setup" },
		);
	});
	it("setup wins over locked (T21)", () => {
		expect(decidePasteAndSend({ isQueued: true, setupNeeded: true })).toEqual({
			kind: "setup",
		});
	});
});

describe("insertAtSelection", () => {
	it("empty draft gets just the text", () => {
		expect(insertAtSelection("", 0, 0, "hello")).toBe("hello");
	});
	it("inserts at the caret (T2)", () => {
		expect(insertAtSelection("abc", 1, 1, "X")).toBe("aXbc");
	});
	it("replaces a selection (T2)", () => {
		expect(insertAtSelection("abc", 1, 2, "X")).toBe("aXc");
	});
	it("caret at start and end", () => {
		expect(insertAtSelection("abc", 0, 0, "X")).toBe("Xabc");
		expect(insertAtSelection("abc", 3, 3, "X")).toBe("abcX");
	});
	it("no selection info → end of draft", () => {
		expect(insertAtSelection("abc", null, null, "X")).toBe("abcX");
	});
	it("clamps out-of-range and reversed offsets", () => {
		expect(insertAtSelection("abc", 9, 9, "X")).toBe("abcX");
		expect(insertAtSelection("abc", 2, 1, "X")).toBe("aXc");
	});
});

describe("pastePointForPress", () => {
	const base = {
		button: 2,
		ctrlKey: false,
		isMac: true,
		isActiveElement: true,
		selectionStart: 13,
		selectionEnd: 13,
	};
	it("right press on the active composer records its selection", () => {
		expect(pastePointForPress(base)).toEqual({ start: 13, end: 13 });
	});
	it("right press while the composer isn't active → end of draft", () => {
		expect(pastePointForPress({ ...base, isActiveElement: false })).toBe("end");
	});
	it("Control + primary press on macOS is contextual", () => {
		expect(
			pastePointForPress({ ...base, button: 0, ctrlKey: true }),
		).toEqual({ start: 13, end: 13 });
	});
	it("Control + primary press elsewhere is not contextual", () => {
		expect(
			pastePointForPress({ ...base, button: 0, ctrlKey: true, isMac: false }),
		).toBeNull();
	});
	it("a plain primary or middle press clears", () => {
		expect(pastePointForPress({ ...base, button: 0 })).toBeNull();
		expect(pastePointForPress({ ...base, button: 1 })).toBeNull();
	});
});

describe("pasteRange", () => {
	const current = { start: 3, end: 9 };
	it("no recorded point → the current selection", () => {
		expect(pasteRange(null, current)).toEqual(current);
	});
	it("end → append", () => {
		expect(pasteRange("end", current)).toEqual({ start: null, end: null });
	});
	it("a recorded point wins over the current selection", () => {
		expect(pasteRange({ start: 13, end: 13 }, current)).toEqual({
			start: 13,
			end: 13,
		});
	});
});
