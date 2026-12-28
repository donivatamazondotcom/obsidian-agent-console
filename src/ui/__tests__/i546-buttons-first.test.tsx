/**
 * I546 step 3 (H1): a waiting spawn approval, and a waiting card whose body
 * is only the raw payload, show their buttons right under the header; the
 * spawn's raw input leaves out the prompt the task box already shows. A
 * waiting diff card keeps its buttons under the diff. The banner's place is
 * fixed when the request arrives (design review round 3, L4), so a body
 * that later gains diff content doesn't move or remount it.
 *
 * RED on main `cdeba8be`: the buttons come after the raw payload and the
 * task box, and the raw payload prints the prompt.
 *
 * Spec: [[I546 A waiting approval shows no Review in the Helpers tray and no
 * waiting icon on the tab]] § Fix plan 3.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
	Notice: class {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import type { MessageContent } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

afterEach(cleanup);

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const plugin = {
	app: { vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

const PROMPT = "Summarize Library/Dune.md\n\nRead the note and reply with one sentence.";
const waiting = {
	requestId: "req-1",
	options: [
		{ optionId: "allow", name: "Allow", kind: "allow_once" as const },
		{ optionId: "reject", name: "Reject", kind: "reject_once" as const },
	],
	isActive: true,
};

/** Document-order comparison: true when `a` comes before `b`. */
const before = (a: Element | null, b: Element | null) =>
	!!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

const spawnCard = (): ToolCall =>
	({
		type: "tool_call",
		toolCallId: "spawn-1",
		title: 'Create local session "Summarize Dune"',
		status: "pending",
		kind: "other",
		rawInput: { location: "local", title: "Summarize Dune", prompt: PROMPT },
		spawnTask: { prompt: PROMPT },
		permissionRequest: waiting,
	}) as ToolCall;

describe("I546: buttons first on spawn and raw-payload cards", () => {
	it("a waiting spawn card shows its buttons before the raw input and the task box, and the raw input has no prompt", () => {
		const { container } = render(<ToolCallBlock content={spawnCard()} plugin={plugin} />);
		const banner = container.querySelector(".agent-client-message-permission-request");
		const raw = container.querySelector(".agent-client-tool-call-raw-payload");
		const task = container.querySelector(".agent-client-tool-call-spawn-task");
		expect(banner).not.toBeNull();
		expect(before(banner, raw)).toBe(true);
		expect(before(banner, task)).toBe(true);
		expect(raw?.textContent).toContain("Summarize Dune");
		expect(raw?.textContent).not.toContain("Read the note");
		expect(task?.textContent).toContain("Read the note");
	});

	it("keeps the raw input's prompt when it differs from the task box's (review L4)", () => {
		const card = { ...spawnCard(), rawInput: { location: "local", title: "Summarize Dune", prompt: "Other text" } } as ToolCall;
		const { container } = render(<ToolCallBlock content={card} plugin={plugin} />);
		const raw = container.querySelector(".agent-client-tool-call-raw-payload");
		expect(raw?.textContent).toContain("Other text");
	});

	it("a waiting card whose body is only the raw payload shows its buttons first", () => {
		const card = {
			type: "tool_call",
			toolCallId: "send-1",
			title: "Helper Summarize Dune wants to: Send Message",
			status: "pending",
			kind: "other",
			rawInput: { sessionId: "P", message: "Dune is a novel about a desert planet." },
			permissionRequest: waiting,
		} as ToolCall;
		const { container } = render(<ToolCallBlock content={card} plugin={plugin} />);
		const banner = container.querySelector(".agent-client-message-permission-request");
		const raw = container.querySelector(".agent-client-tool-call-raw-payload");
		expect(before(banner, raw)).toBe(true);
	});

	it("a waiting diff card keeps its buttons after the diff", () => {
		const card = {
			type: "tool_call",
			toolCallId: "edit-1",
			title: "Edit notes.md",
			status: "pending",
			kind: "edit",
			content: [{ type: "diff", path: "/v/notes.md", oldText: "a\n", newText: "b\n" }],
			permissionRequest: waiting,
		} as ToolCall;
		const { container } = render(<ToolCallBlock content={card} plugin={plugin} />);
		const banner = container.querySelector(".agent-client-message-permission-request");
		const diff = container.querySelector(".agent-client-diff-container, [class*='diff']");
		expect(diff).not.toBeNull();
		expect(before(diff, banner)).toBe(true);
	});

	it("keeps the banner's place when a waiting raw-payload card later gains diff content (L4)", () => {
		const card = {
			type: "tool_call",
			toolCallId: "edit-2",
			title: "Edit notes.md",
			status: "pending",
			kind: "edit",
			rawInput: { path: "/v/notes.md" },
			permissionRequest: waiting,
		} as ToolCall;
		const view = render(<ToolCallBlock content={card} plugin={plugin} />);
		const bannerBefore = view.container.querySelector(".agent-client-message-permission-request");
		view.rerender(
			<ToolCallBlock
				content={{ ...card, content: [{ type: "diff", path: "/v/notes.md", oldText: "a\n", newText: "b\n" }] } as ToolCall}
				plugin={plugin}
			/>,
		);
		const bannerAfter = view.container.querySelector(".agent-client-message-permission-request");
		// Same DOM node: not remounted, so a half-done scope step survives.
		expect(bannerAfter).toBe(bannerBefore);
		const diff = view.container.querySelector("[class*='diff']");
		expect(before(bannerAfter, diff)).toBe(true);
	});
});
