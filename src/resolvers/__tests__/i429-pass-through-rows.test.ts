/**
 * I429: which rows the agent's open block may continue past, and where the
 * open block is. Truth tables for `isPassThroughRow`,
 * `findStreamingMessageIndex` and `findOpenBlockBehindRows`.
 */
import { describe, expect, it } from "vitest";

import type { ChatMessage, MessageContent, SystemNoteKind } from "../../types/chat";
import { findStreamingMessageIndex, isPassThroughRow } from "../notify-row";
import { createWorkingHereNote, findOpenBlockBehindRows } from "../../services/message-state";

const at = new Date(0);
const user: ChatMessage = { id: "u", role: "user", content: [{ type: "text", text: "go" }], timestamp: at };
const assistant = (...content: MessageContent[]): ChatMessage => ({ id: "a", role: "assistant", content, timestamp: at });
const text = (t: string): MessageContent => ({ type: "text", text: t });
const thought = (t: string): MessageContent => ({ type: "agent_thought", text: t });
const notify: ChatMessage = {
	id: "n",
	role: "system",
	content: [{ type: "session_notification", callerSessionId: null, senderLabel: "B", severity: null, text: "42", notifyId: null }],
	timestamp: at,
};
const note = (noteKind: SystemNoteKind): ChatMessage => ({
	id: `note-${noteKind}`,
	role: "system",
	content: [{ type: "system_note", noteKind, text: "row" }],
	timestamp: at,
});

const PASS: SystemNoteKind[] = [
	"helper_no_reply",
	"helper_limit_rejected",
	"helper_unasked",
	"session_working_here",
	// I500: the working row rewritten in place keeps passing through.
	"session_working_ended",
];
const STOP: SystemNoteKind[] = [
	"engine_turn",
	"detached",
	"loaded_again",
	"queue_dropped",
	"action_stopped",
	"attach_failed",
	"now_runs_in",
	"helpers_stopped",
	"process_ended",
];

describe("isPassThroughRow", () => {
	it("a notify row passes", () => expect(isPassThroughRow(notify)).toBe(true));
	it.each(PASS)("a %s row passes", (k) => expect(isPassThroughRow(note(k))).toBe(true));
	it.each(STOP)("a %s row is a boundary", (k) => expect(isPassThroughRow(note(k))).toBe(false));
	it("user and assistant messages never pass", () => {
		expect(isPassThroughRow(user)).toBe(false);
		expect(isPassThroughRow(assistant(text("x")))).toBe(false);
	});
	it("a system message with two items never passes", () => {
		expect(isPassThroughRow({ ...notify, content: [...notify.content, ...notify.content] })).toBe(false);
	});

	it("the I420 working row (with its session ID and label) passes through", () => {
		expect(isPassThroughRow(createWorkingHereNote("w1", "sess_0123abcd", "Notes", 1))).toBe(true);
	});
});

describe("findOpenBlockBehindRows", () => {
	it("text behind one row", () => expect(findOpenBlockBehindRows([user, assistant(text("a")), notify], "text")).toBe(1));
	it("text behind several pass-through rows", () =>
		expect(findOpenBlockBehindRows([user, assistant(text("a")), notify, note("helper_no_reply"), notify], "text")).toBe(1));
	it("a [text, thought] message still holds its text item", () =>
		expect(findOpenBlockBehindRows([user, assistant(text("a"), thought("t")), notify], "text")).toBe(1));
	it("no row passed: null (the normal path applies)", () =>
		expect(findOpenBlockBehindRows([user, assistant(text("a"))], "text")).toBeNull());
	it("no item of the chunk's type: null", () =>
		expect(findOpenBlockBehindRows([user, assistant(thought("t")), notify], "text")).toBeNull());
	it("a user message before the rows: null", () => expect(findOpenBlockBehindRows([user, notify], "text")).toBeNull());
	it.each(STOP)("a %s row stops the walk", (k) =>
		expect(findOpenBlockBehindRows([user, assistant(text("a")), note(k), notify], "text")).toBeNull());
	it("only rows: null", () => expect(findOpenBlockBehindRows([notify], "text")).toBeNull());
	it("empty: null", () => expect(findOpenBlockBehindRows([], "text")).toBeNull());
});

describe("findStreamingMessageIndex", () => {
	it("the last assistant message", () => expect(findStreamingMessageIndex([user, assistant(text("a"))])).toBe(1));
	it("the assistant message behind rows", () =>
		expect(findStreamingMessageIndex([user, assistant(text("a")), notify, note("session_working_here")])).toBe(1));
	it("the assistant message behind an ended working row (I500)", () =>
		expect(findStreamingMessageIndex([user, assistant(text("a")), note("session_working_ended")])).toBe(1));
	it("a user message last: -1", () => expect(findStreamingMessageIndex([assistant(text("a")), user])).toBe(-1));
	it("an anchor last: -1", () => expect(findStreamingMessageIndex([assistant(text("a")), note("engine_turn")])).toBe(-1));
	it("empty: -1", () => expect(findStreamingMessageIndex([])).toBe(-1));
});
