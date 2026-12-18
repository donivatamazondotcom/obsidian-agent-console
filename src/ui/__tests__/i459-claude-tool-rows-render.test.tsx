/**
 * I459 smoke P3 (code review r4 L7): Claude Code's Bash and Read rows as the
 * user sees them, through the real ToolCallBlock, the save cap and the
 * exporter. Shapes as claude-agent-acp 0.117.1 sent them (2026-12-17).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {
		getBasePath() {
			return "/vault";
		}
	},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	TFile: class {},
}));

import { FileSystemAdapter } from "obsidian";
import { ToolCallBlock } from "../ToolCallBlock";
import { capToolMediaForSave } from "../../services/session-storage";
import { extractMessageText } from "../../services/session-search";
import type { ChatMessage, MessageContent } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const plugin = {
	app: { vault: { adapter: new FileSystemAdapter() }, workspace: { openLinkText: vi.fn() } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

const DATA = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGM4YWODFTEMpAQAr9U8AVonTcEAAAAASUVORK5CYII=";

const bash: ToolCall = {
	type: "tool_call",
	toolCallId: "bash-1",
	title: "echo hello-i459",
	status: "completed",
	kind: "execute",
	content: [{ type: "content", content: { type: "text", text: "```console\nhello-i459\n```" } }],
	rawInput: { command: "echo hello-i459", description: "Print test string" },
	rawOutput: "hello-i459",
} as unknown as ToolCall;

const read: ToolCall = {
	type: "tool_call",
	toolCallId: "read-1",
	title: "Read i459-sample.png",
	status: "completed",
	kind: "read",
	content: [{ type: "content", content: { type: "image", data: DATA, mimeType: "image/png" } }],
	rawInput: { file_path: "/vault/i459-sample.png" },
	rawOutput: [{ type: "image", source: { type: "base64", data: DATA, media_type: "image/png" } }],
} as unknown as ToolCall;

function show(call: ToolCall) {
	const view = render(<ToolCallBlock content={call} plugin={plugin} />);
	fireEvent.click(view.container.querySelector("button.agent-client-message-tool-call-summary")!);
	return view.container;
}

const rawLabels = (c: HTMLElement) =>
	Array.from(c.querySelectorAll(".agent-client-tool-call-raw-label")).map((x) => x.textContent);

afterEach(cleanup);

describe("I459 P3: Claude Code rows render each result once", () => {
	it("Bash: the output without its fence, the input, and no OUTPUT block", () => {
		const c = show(bash);
		const text = c.querySelector(".agent-client-tool-result-text")?.textContent;
		expect(text).toBe("hello-i459");
		expect(c.textContent).not.toContain("```");
		expect(rawLabels(c)).toEqual(["Input"]);
	});

	it("Read: one image and no OUTPUT block, live and after a save and restore", () => {
		const live = show(read);
		expect(live.querySelectorAll(".agent-client-tool-result-image")).toHaveLength(1);
		expect(rawLabels(live)).toEqual(["Input"]);
		expect(live.textContent).not.toContain(DATA);
		cleanup();
		const msg = { id: "a", role: "assistant", content: [read], timestamp: new Date() } as unknown as ChatMessage;
		const [saved] = capToolMediaForSave([msg]);
		const restored = JSON.parse(JSON.stringify(saved.content[0])) as ToolCall;
		const again = show(restored);
		expect(again.querySelectorAll(".agent-client-tool-result-image")).toHaveLength(1);
		expect(rawLabels(again)).toEqual(["Input"]);
	});

	it("a tool's own single-fence output (no rawOutput) keeps its fences", () => {
		const own = { ...bash, toolCallId: "own-1", rawOutput: undefined, content: [{ type: "content", content: { type: "text", text: "```ts\nconst a = 1;\n```" } }] } as unknown as ToolCall;
		const c = show(own);
		expect(c.querySelector(".agent-client-tool-result-text")?.textContent).toBe("```ts\nconst a = 1;\n```");
	});

	it("an empty fence renders no box (r4 L2)", () => {
		const empty = { ...bash, toolCallId: "empty-1", rawOutput: "", content: [{ type: "content", content: { type: "text", text: "```\n```" } }] } as unknown as ToolCall;
		const c = show(empty);
		expect(c.querySelector(".agent-client-tool-result-text")).toBeNull();
	});

	it("search indexes what the row shows (r4 L5)", () => {
		const msg = { id: "a", role: "assistant", content: [bash], timestamp: new Date() } as unknown as ChatMessage;
		const text = extractMessageText(msg, { includeToolCalls: true });
		expect(text).toContain("hello-i459");
		expect(text).not.toContain("```console");
	});
});
