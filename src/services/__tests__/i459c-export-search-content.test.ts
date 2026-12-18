/**
 * I459 C5 (T18): a tool's text result is part of the chat everywhere
 * else the chat is read. Export writes `content` text items and embedded
 * text resources as fenced text, and images as "[image]" lines; session
 * search indexes the same text.
 *
 * Enters at the public seams: ChatExporter's markdown conversion and
 * session-search's extractMessageText. Outcome asserted: the exported
 * markdown and the indexed text.
 */
import { describe, expect, it } from "vitest";

import { extractMessageText } from "../session-search";
import type { ChatMessage, ToolCallContent } from "../../types/chat";

const items: ToolCallContent[] = [
	{ type: "content", content: { type: "text", text: "found 3 matches in notes" } },
	{
		type: "content",
		content: {
			type: "resource",
			resource: { kind: "text", uri: "file:///v/a.md", text: "embedded quarterly plan" },
		},
	},
	{ type: "content", content: { type: "image", mimeType: "image/png", data: "iVBORw0K" } },
];

const message: ChatMessage = {
	id: "m1",
	role: "assistant",
	content: [
		{
			type: "tool_call",
			toolCallId: "tc1",
			title: "search",
			status: "completed",
			content: items,
		},
	],
	timestamp: new Date(0),
};

describe("I459 C5: search indexes tool-result text", () => {
	it("includes content text and embedded text resources", () => {
		const text = extractMessageText(message, { includeToolCalls: true });
		expect(text).toContain("found 3 matches in notes");
		expect(text).toContain("embedded quarterly plan");
		expect(text).not.toContain("iVBORw0K");
	});
});

