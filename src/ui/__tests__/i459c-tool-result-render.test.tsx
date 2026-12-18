/**
 * I459 C3 (T13–T15, T13b; upstream RAIT-09 #386): a tool result made of
 * standard ACP content blocks renders in the expanded tool body.
 *
 * Before: content items were dropped, so the body showed only the raw JSON
 * fallback (or nothing). Now each block renders: text as plain text,
 * allowed images and audio from inline data, links that open a note or the
 * browser, embedded resources. SVG and other image types are refused. The
 * collapsed badge counts exactly the lines the body renders (I03), and a
 * row with content and no diff/terminal still shows the tool's raw input.
 *
 * Enters at <ToolCallBlock>, the component MessageBubble mounts for a row.
 * Outcome asserted: the rendered DOM and the badge text.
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
}));

import { FileSystemAdapter } from "obsidian";
import { ToolCallBlock } from "../ToolCallBlock";
import type { MessageContent, ToolCallContent } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const openLinkText = vi.fn(() => Promise.resolve());
const plugin = {
	app: { vault: { adapter: new FileSystemAdapter() }, workspace: { openLinkText } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

const item = (content: unknown) => ({ type: "content", content }) as ToolCallContent;

function row(content: ToolCallContent[], extra: Partial<ToolCall> = {}): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "tc-1",
		title: "MCP tool",
		status: "completed",
		kind: "other",
		content,
		...extra,
	} as ToolCall;
}

/** Badge number on the collapsed row. */
function badge(container: HTMLElement): number {
	const text =
		container.querySelector(".agent-client-message-tool-call-summary-lines")?.textContent ?? "";
	const m = /(\d+)/.exec(text);
	return m ? Number(m[1]) : 0;
}

function expand(container: HTMLElement) {
	fireEvent.click(container.querySelector("button.agent-client-message-tool-call-summary")!);
}

/** Lines the expanded body shows: every line of every <pre>, plus each one-line item. */
function renderedLines(container: HTMLElement): number {
	let n = 0;
	for (const pre of Array.from(container.querySelectorAll("pre"))) {
		const parts = (pre.textContent ?? "").split("\n");
		if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
		n += parts.length;
	}
	n += container.querySelectorAll(".agent-client-tool-result-line").length;
	return n;
}

const PNG = item({ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" });
const ALL_KINDS = [
	item({ type: "text", text: "line one\nline two\n<b>not bold</b>" }),
	PNG,
	item({ type: "image", data: "PHN2Zz4=", mimeType: "image/svg+xml" }),
	item({ type: "audio", data: "UklGRg==", mimeType: "audio/wav" }),
	item({ type: "resource_link", uri: "https://example.com/doc", name: "doc", title: "The doc" }),
	item({ type: "resource_link", uri: "file:///vault/Notes/a.md", name: "a.md" }),
	item({ type: "resource_link", uri: "mcp://srv/x", name: "x-resource" }),
	item({
		type: "resource",
		resource: { kind: "text", uri: "file:///vault/b.ts", text: "const b = 1;\nexport {};" },
	}),
	item({
		type: "resource",
		resource: { kind: "blob", uri: "file:///vault/c.bin", mimeType: "application/octet-stream", size: 2048 },
	}),
];

describe("I459 C3: tool-result content renders in the expanded body", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		openLinkText.mockClear();
	});

	it("T13: text renders as a plain text node, not markup", () => {
		const view = render(<ToolCallBlock content={row([ALL_KINDS[0]])} plugin={plugin} />);
		expand(view.container);
		const pre = view.container.querySelector("pre.agent-client-tool-result-text");
		expect(pre?.textContent).toBe("line one\nline two\n<b>not bold</b>");
		expect(view.container.querySelector("b")).toBeNull();
	});

	it("T14: allowed images render from a data URI; SVG is refused", () => {
		const view = render(<ToolCallBlock content={row(ALL_KINDS.slice(1, 3))} plugin={plugin} />);
		expand(view.container);
		const imgs = view.container.querySelectorAll("img");
		expect(imgs).toHaveLength(1);
		expect(imgs[0].getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
		expect(view.container.textContent).toContain("Image (image/svg+xml) not shown");
	});

	it("T14: audio renders as a player from a data URI", () => {
		const view = render(<ToolCallBlock content={row([ALL_KINDS[3]])} plugin={plugin} />);
		expand(view.container);
		const audio = view.container.querySelector("audio");
		expect(audio?.getAttribute("src")).toBe("data:audio/wav;base64,UklGRg==");
		expect(audio?.hasAttribute("controls")).toBe(true);
	});

	it("T15: links open the note or the browser; other schemes show as text; nothing is fetched", () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("no")));
		const open = vi.spyOn(window, "open").mockImplementation(() => null);
		const view = render(<ToolCallBlock content={row(ALL_KINDS.slice(4, 7))} plugin={plugin} />);
		expand(view.container);
		const links = Array.from(view.container.querySelectorAll("a.agent-client-tool-result-link"));
		expect(links.map((a) => a.textContent)).toEqual(["The doc", "a.md"]);
		fireEvent.click(links[0]);
		expect(open).toHaveBeenCalledWith("https://example.com/doc", "_blank");
		fireEvent.click(links[1]);
		expect(openLinkText).toHaveBeenCalledWith("Notes/a.md", "", false);
		expect(view.container.textContent).toContain("x-resource");
		expect(view.container.querySelector('a[href^="mcp:"]')).toBeNull();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("T15: embedded text shows its URI and text; a blob shows URI, MIME type and size only", () => {
		const view = render(<ToolCallBlock content={row(ALL_KINDS.slice(7))} plugin={plugin} />);
		expand(view.container);
		const text = view.container.textContent ?? "";
		expect(text).toContain("file:///vault/b.ts");
		expect(text).toContain("const b = 1;\nexport {};");
		expect(text).toContain("file:///vault/c.bin");
		expect(text).toContain("application/octet-stream");
		expect(text).toContain("2\u00a0KB");
	});

	it("T13–T15: the collapsed badge equals the lines the body renders", () => {
		const view = render(<ToolCallBlock content={row(ALL_KINDS)} plugin={plugin} />);
		// 3 text + png + svg note + audio + 3 links + (uri + 2 lines) + blob line = 13
		expect(badge(view.container)).toBe(13);
		expand(view.container);
		expect(renderedLines(view.container)).toBe(13);
	});

	it("T13b: content with no diff/terminal shows the content and the raw input, badge equal", () => {
		const content = row([item({ type: "text", text: "42 results" })], {
			rawInput: { query: "foo", limit: 5 },
			rawOutput: { content: [{ type: "text", text: "42 results" }] },
		});
		const view = render(<ToolCallBlock content={content} plugin={plugin} />);
		// text 1 + rawInput JSON 4 (rawOutput repeats the content, so hidden)
		expect(badge(view.container)).toBe(5);
		expand(view.container);
		expect(view.container.textContent).toContain("42 results");
		expect(view.container.textContent).toContain('"query": "foo"');
		expect(view.container.querySelectorAll(".agent-client-tool-call-raw-section")).toHaveLength(1);
		expect(renderedLines(view.container)).toBe(5);
	});

	it("T13b: a rawOutput that differs from the content stays visible", () => {
		const content = row([item({ type: "text", text: "ok" })], {
			rawInput: { q: 1 },
			rawOutput: { status: 200 },
		});
		const view = render(<ToolCallBlock content={content} plugin={plugin} />);
		expect(badge(view.container)).toBe(1 + 3 + 3);
		expand(view.container);
		expect(view.container.querySelectorAll(".agent-client-tool-call-raw-section")).toHaveLength(2);
		expect(renderedLines(view.container)).toBe(7);
	});

	it("T17c: a diff row with a text summary shows both and counts both", () => {
		const content = row(
			[
				{ type: "diff", path: "/vault/a.md", newText: "new", oldText: "old" },
				item({ type: "text", text: "Edited a.md" }),
			],
			{ kind: "edit", rawInput: { path: "/vault/a.md" } },
		);
		const view = render(<ToolCallBlock content={content} plugin={plugin} />);
		const before = badge(view.container);
		expand(view.container);
		expect(view.container.querySelector(".agent-client-tool-call-diff")).not.toBeNull();
		expect(view.container.querySelector("pre.agent-client-tool-result-text")?.textContent).toBe(
			"Edited a.md",
		);
		// Raw input is not shown when a diff renders (unchanged rule).
		expect(view.container.querySelector(".agent-client-tool-call-raw-payload")).toBeNull();
		const diffLines = view.container.querySelectorAll(".agent-client-diff-line, .agent-client-diff-hunk-header").length;
		expect(before).toBe(diffLines + 1);
	});

	it("a restored image saved without data shows the placeholder", () => {
		const view = render(
			<ToolCallBlock
				content={row([
					item({ type: "image", mimeType: "image/png", omittedBytes: 3 * 1024 * 1024 }),
					item({ type: "audio", mimeType: "audio/mpeg", omittedBytes: 5 * 1024 * 1024 }),
				])}
				plugin={plugin}
			/>,
		);
		expand(view.container);
		expect(view.container.querySelector("img")).toBeNull();
		expect(view.container.textContent).toContain("Image not saved (3.0\u00a0MB)");
		expect(view.container.textContent).toContain("Audio not saved (5.0\u00a0MB)");
	});

	it("rows with no content item render exactly as before (raw payload only)", () => {
		const content = row([], { rawInput: { a: 1 }, rawOutput: { b: 2 } });
		const view = render(<ToolCallBlock content={content} plugin={plugin} />);
		expand(view.container);
		expect(view.container.querySelector(".agent-client-tool-result")).toBeNull();
		expect(view.container.querySelectorAll(".agent-client-tool-call-raw-section")).toHaveLength(2);
	});
});
