/**
 * I459 part C2: how `content` items merge on a tool-call row.
 *
 * Rule: an update that carries at least one `content` item replaces the
 * row's `content` items (they are the tool's latest result, not a log);
 * diffs keep their own replace rule and terminals their I255 de-duplication,
 * untouched by content items. An update with no `content` item keeps the
 * row's `content` items. Full ACP replace was not adopted (spec Decision 6):
 * a text-only completion, a partial permission request or an all-skipped
 * update would wipe diffs and terminals that render today.
 *
 * Enters at the runtime seam: applySingleUpdate over SessionUpdate events,
 * the path `tool_call`, `tool_call_update` and the permission upsert share.
 */
import { describe, expect, it } from "vitest";

import { applySingleUpdate, createStreamContinuity } from "../message-state";
import type { ChatMessage, ToolCallContent } from "../../types/chat";
import type { SessionUpdate } from "../../types/session";

const SESSION = "sess-1";
const CALL = "call-1";

const text = (t: string): ToolCallContent => ({
	type: "content",
	content: { type: "text", text: t },
});
const terminal = (id: string): ToolCallContent => ({ type: "terminal", terminalId: id });
const diff = (newText: string): ToolCallContent => ({
	type: "diff",
	path: "/v/a.md",
	newText,
	oldText: "old",
});

function toolCall(content?: ToolCallContent[]): SessionUpdate {
	return {
		type: "tool_call",
		sessionId: SESSION,
		toolCallId: CALL,
		title: "tool",
		kind: "other",
		status: "pending",
		content,
	};
}

function update(content?: ToolCallContent[]): SessionUpdate {
	return {
		type: "tool_call_update",
		sessionId: SESSION,
		toolCallId: CALL,
		status: "in_progress",
		content,
	};
}

function permissionRow(content?: ToolCallContent[]): SessionUpdate {
	return {
		type: "tool_call",
		sessionId: SESSION,
		toolCallId: CALL,
		title: "tool",
		kind: "other",
		status: "pending",
		content,
		permissionRequest: {
			requestId: "req-1",
			options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
			isActive: true,
		},
	};
}

function applyAll(updates: SessionUpdate[]): ToolCallContent[] {
	const index = new Map<string, number>();
	const continuity = createStreamContinuity();
	let messages: ChatMessage[] = [];
	for (const u of updates) {
		messages = applySingleUpdate(messages, u, index, continuity);
	}
	for (const m of messages) {
		for (const c of m.content) {
			if (c.type === "tool_call" && c.toolCallId === CALL) return c.content ?? [];
		}
	}
	throw new Error("tool call not found");
}

describe("I459 C2: content items in mergeToolCallContent", () => {
	it("a later update's content items replace the earlier ones", () => {
		expect(
			applyAll([toolCall([text("partial")]), update([text("final result")])]),
		).toEqual([text("final result")]);
	});

	it("T17: an update with no content item keeps the row's content items", () => {
		expect(applyAll([toolCall([text("result")]), update(undefined)])).toEqual([
			text("result"),
		]);
		expect(applyAll([toolCall([text("result")]), update([terminal("t1")])])).toEqual([
			text("result"),
			terminal("t1"),
		]);
	});

	it("T17: the I255 terminal resend still renders once next to content items", () => {
		expect(
			applyAll([
				toolCall([terminal("t1")]),
				update([terminal("t1"), text("exit 0")]),
				update([terminal("t1"), text("exit 0")]),
			]),
		).toEqual([terminal("t1"), text("exit 0")]);
	});

	it("T17b: a permission upsert with partial content keeps existing items", () => {
		expect(
			applyAll([
				toolCall([diff("new"), text("preview")]),
				permissionRow([diff("newer")]),
			]),
		).toEqual([text("preview"), diff("newer")]);
		expect(
			applyAll([toolCall([diff("new"), text("preview")]), permissionRow(undefined)]),
		).toEqual([diff("new"), text("preview")]);
	});

	it("T17c: a text-only completion after a diff keeps the diff", () => {
		expect(applyAll([toolCall([diff("new")]), update([text("Edited a.md")])])).toEqual([
			diff("new"),
			text("Edited a.md"),
		]);
	});

	it("T17d: an all-skipped update ([]) changes nothing", () => {
		expect(
			applyAll([toolCall([diff("new"), terminal("t1"), text("r")]), update([])]),
		).toEqual([diff("new"), terminal("t1"), text("r")]);
	});
});
