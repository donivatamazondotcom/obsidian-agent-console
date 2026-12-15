/**
 * Paste and send – pure decisions ([[Agent Console Paste and Go]]).
 */
import { describe, expect, it } from "vitest";
import {
	decidePasteAndSend,
	insertAtSelection,
	pasteOutcomeNoticeKey,
	routePasteAndSend,
	isComposerFocusedForTyping,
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

describe("routePasteAndSend", () => {
	it("routes to the active tab when tabs exist", () => {
		expect(routePasteAndSend({ tabCount: 2, landingCardShown: true })).toBe(
			"tab",
		);
	});
	it("zero tabs → landing (T10)", () => {
		expect(routePasteAndSend({ tabCount: 0, landingCardShown: false })).toBe(
			"landing",
		);
	});
	it("zero tabs with the first-run card → setup (T11)", () => {
		expect(routePasteAndSend({ tabCount: 0, landingCardShown: true })).toBe(
			"setup",
		);
	});
});

describe("pasteOutcomeNoticeKey", () => {
	it("maps each submit action", () => {
		expect(pasteOutcomeNoticeKey("send", false)).toBe(
			"notices.pasteAndSend.sent",
		);
		expect(pasteOutcomeNoticeKey("send", true)).toBe(
			"notices.pasteAndSend.launched",
		);
		expect(pasteOutcomeNoticeKey("queue", false)).toBe(
			"notices.pasteAndSend.queued",
		);
		expect(pasteOutcomeNoticeKey("none", false)).toBe(
			"notices.pasteAndSend.notSent",
		);
	});
	it("unreachable actions get no notice", () => {
		expect(pasteOutcomeNoticeKey("steer", false)).toBeNull();
		expect(pasteOutcomeNoticeKey("sendQueuedNow", false)).toBeNull();
	});
});

describe("isComposerFocusedForTyping", () => {
	it("null textarea → not focused (T22b)", () => {
		expect(isComposerFocusedForTyping(null)).toBe(false);
	});
	it("focused textarea in a focused document → focused", () => {
		const doc = { hasFocus: () => true, activeElement: null as unknown };
		const ta = { ownerDocument: doc };
		doc.activeElement = ta;
		expect(isComposerFocusedForTyping(ta as never)).toBe(true);
	});
	it("active element of a document without focus → not focused (T22)", () => {
		const doc = { hasFocus: () => false, activeElement: null as unknown };
		const ta = { ownerDocument: doc };
		doc.activeElement = ta;
		expect(isComposerFocusedForTyping(ta as never)).toBe(false);
	});
	it("another element active → not focused", () => {
		const doc = { hasFocus: () => true, activeElement: {} };
		expect(
			isComposerFocusedForTyping({ ownerDocument: doc } as never),
		).toBe(false);
	});
});

import {
	appendPasteAndSendRequest,
	unseenPasteAndSendRequests,
	lastPasteAndSendSeq,
	PASTE_AND_SEND_REQUEST_CAP,
} from "../paste-and-send";

describe("paste-and-send request list", () => {
	it("appends with increasing seqs and caps the list", () => {
		let list = appendPasteAndSendRequest(undefined, "a");
		list = appendPasteAndSendRequest(list, "b");
		expect(list).toEqual([
			{ seq: 1, text: "a" },
			{ seq: 2, text: "b" },
		]);
		for (let i = 0; i < 20; i++) list = appendPasteAndSendRequest(list, "x");
		expect(list).toHaveLength(PASTE_AND_SEND_REQUEST_CAP);
		expect(lastPasteAndSendSeq(list)).toBe(22);
	});
	it("unseen: first unhandled, count of the rest, new mark", () => {
		const list = [
			{ seq: 1, text: "a" },
			{ seq: 2, text: "b" },
			{ seq: 3, text: "c" },
		];
		expect(unseenPasteAndSendRequests(list, 1)).toEqual({
			first: { seq: 2, text: "b" },
			dropped: 1,
			maxSeq: 3,
		});
		expect(unseenPasteAndSendRequests(list, 3)).toEqual({
			first: null,
			dropped: 0,
			maxSeq: 3,
		});
		expect(lastPasteAndSendSeq(undefined)).toBe(0);
	});
});
