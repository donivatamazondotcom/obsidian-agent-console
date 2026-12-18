/**
 * I459 smoke P3 (code review r2 L7): Claude Code's Read returns an image as
 * a `content` image block and mirrors the same base64 into rawOutput as
 * `[{ type: "image", source: { type: "base64", data, media_type } }]`
 * (observed 2026-12-17, claude-agent-acp 0.117.1). The row renders the image
 * once, leaves the mirror out of the body and the badge, and the transcript
 * doesn't save the mirror.
 */
import { describe, expect, it } from "vitest";
import { countLines, rawOutputRepeatsContent } from "../toolCallSummary";
import { capToolMediaForSave } from "../../services/session-storage";
import type { ChatMessage } from "../../types/chat";

type ToolCallContent = Parameters<typeof countLines>[0];

const DATA = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGM4YWODFTEMpAQAr9U8AVonTcEAAAAASUVORK5CYII=";

function readRow(mirror: unknown): ToolCallContent {
	return {
		type: "tool_call",
		toolCallId: "t1",
		title: "Read i459-sample.png",
		status: "completed",
		kind: "read",
		content: [{ type: "content", content: { type: "image", data: DATA, mimeType: "image/png" } }],
		rawInput: { file_path: "/v/i459-sample.png" },
		rawOutput: mirror as ToolCallContent["rawOutput"],
	} as unknown as ToolCallContent;
}

const CLAUDE_MIRROR = [{ type: "image", source: { type: "base64", data: DATA, media_type: "image/png" } }];

describe("I459 P3: a rawOutput that mirrors the row's media", () => {
	it("Claude Code's Read shape counts as a repeat; the badge is the image plus the raw input", () => {
		const row = readRow(CLAUDE_MIRROR);
		expect(rawOutputRepeatsContent(row)).toBe(true);
		// 1 image line + 3 lines of rawInput JSON; no rawOutput JSON.
		expect(countLines(row)).toBe(4);
	});

	it("an MCP-style { content: [image] } mirror with inline data counts too", () => {
		expect(rawOutputRepeatsContent(readRow({ content: [{ type: "image", data: DATA, mimeType: "image/png" }] }))).toBe(true);
	});

	it("different bytes, or anything beyond the mirror, is not a repeat", () => {
		expect(rawOutputRepeatsContent(readRow([{ type: "image", source: { data: "AAAA" } }]))).toBe(false);
		expect(rawOutputRepeatsContent(readRow([...CLAUDE_MIRROR, { type: "other" }]))).toBe(false);
		expect(rawOutputRepeatsContent(readRow({ file: "x", size: 3 }))).toBe(false);
	});

	it("the transcript save drops the mirror and keeps the image", () => {
		const msg = { id: "a1", role: "assistant", content: [readRow(CLAUDE_MIRROR)], timestamp: new Date() } as unknown as ChatMessage;
		const [saved] = capToolMediaForSave([msg]);
		const call = saved.content[0] as ToolCallContent;
		expect(call.rawOutput).toBeUndefined();
		expect(call.content?.[0]).toEqual({ type: "content", content: { type: "image", data: DATA, mimeType: "image/png" } });
		// The live row is unchanged.
		expect((msg.content[0] as ToolCallContent).rawOutput).toBe(CLAUDE_MIRROR);
	});

	it("a row without a mirror saves unchanged (same array)", () => {
		const msg = { id: "a1", role: "assistant", content: [readRow({ file: "x" })], timestamp: new Date() } as unknown as ChatMessage;
		const list = [msg];
		expect(capToolMediaForSave(list)).toBe(list);
	});
});

describe("I459 P3 / r4 M1: a text result that is one code fence", () => {
	it("shows its inside only when rawOutput is that inside (Claude Code's Bash)", async () => {
		const { resultDisplayText } = await import("../toolCallSummary");
		expect(resultDisplayText("```console\nhello-i459\n```", "hello-i459")).toBe("hello-i459");
		expect(resultDisplayText("```\na\nb\n```\n", "a\nb\n")).toBe("a\nb");
		// r4 L8: a longer fence (output that itself contains ```).
		expect(resultDisplayText("````\n```\nx\n```\n````", "```\nx\n```")).toBe("```\nx\n```");
	});

	it("keeps the fences of a tool's own fenced output (no rawOutput, or a different one)", async () => {
		const { resultDisplayText } = await import("../toolCallSummary");
		const fenced = "```ts\nconst a = 1;\n```";
		expect(resultDisplayText(fenced, undefined)).toBe(fenced);
		expect(resultDisplayText(fenced, { stdout: "const a = 1;" })).toBe(fenced);
		expect(resultDisplayText(fenced, "something else")).toBe(fenced);
		expect(resultDisplayText("plain", "plain")).toBe("plain");
		expect(resultDisplayText("before\n```\nx\n```", "x")).toBe("before\n```\nx\n```");
	});

	it("the badge counts the shown lines, and a rawOutput string equal to the inside counts as a repeat", () => {
		const row = {
			type: "tool_call", toolCallId: "t2", title: "echo", status: "completed", kind: "execute",
			content: [{ type: "content", content: { type: "text", text: "```console\nhello-i459\n```" } }],
			rawInput: { command: "echo hello-i459", description: "Print" },
			rawOutput: "hello-i459",
		} as unknown as ToolCallContent;
		expect(rawOutputRepeatsContent(row)).toBe(true);
		// command strip 1 + shown text 1 + rawInput JSON 4.
		expect(countLines(row)).toBe(6);
		// Same block, no rawOutput yet (an earlier update): the fences show and count.
		const early = { ...row, rawOutput: undefined } as unknown as ToolCallContent;
		expect(countLines(early)).toBe(1 + 3 + 4);
	});
});

describe("I459 r4 L6: an object rawOutput with other keys is kept on save", () => {
	it("{ content: [mirror], isError } is not dropped", () => {
		const raw = { content: [{ type: "image", data: DATA, mimeType: "image/png" }], isError: false };
		const msg = { id: "a1", role: "assistant", content: [readRow(raw)], timestamp: new Date() } as unknown as ChatMessage;
		const [saved] = capToolMediaForSave([msg]);
		expect((saved.content[0] as ToolCallContent).rawOutput).toEqual(raw);
	});
});
