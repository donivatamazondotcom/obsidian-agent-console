/**
 * I512 §2: the line under a send_message Kiro refused as not authorized.
 *
 * Seams (R2): the real MessageList with the HelperLinkContext the panel
 * provides. R3: the rendered row text, and that rows other than a refusal
 * never read the saved records. Spec: [[I512 fix plan – spec]].
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

vi.mock("../shared/MarkdownRenderer", async () => {
	const React = await import("react");
	return {
		MarkdownRenderer: (props: { text: string }) =>
			React.createElement("div", { className: "test-markdown" }, props.text),
	};
});

import { MessageList } from "../MessageList";
import { HelperLinkContext, type HelperLinkPorts } from "../ToolCallBlock";
import { localDayStore } from "../../services/local-day-store";
import type { ChatMessage, MessageContent } from "../../types/chat";
import type { SavedSessionInfo } from "../../types/session";
import type { IChatViewHost } from "../view-host";
import { makeIdleMcpAuthManager, makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

const PLUGIN = makeMessageListPlugin({
	app: { workspace: { getActiveFile: () => null }, vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: false } },
	mcpAuthManager: makeIdleMcpAuthManager(),
});
const VIEW = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;

beforeAll(() => {
	(window as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
afterEach(() => {
	cleanup();
	localDayStore.dispose();
});

const CHAT_B = "e32cce45-64b0-4cdd-b444-1fdc167de3e5";
const SESS_B = "sess_0f42ef5b-1111-2222-3333-444455556666";

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: CHAT_B,
	sessionId: SESS_B,
	agentId: "kiro",
	cwd: "/vault",
	title: "Probe tab B",
	createdAt: "2026-12-20T10:00:00.000Z",
	updatedAt: "2026-12-20T10:00:00.000Z",
	...over,
});

const refusal = (id: string) =>
	`Failed to send message: Not authorized to target session '${id}'. send_message can only target …`;

function call(over: Partial<Extract<MessageContent, { type: "tool_call" }>> = {}) {
	return {
		type: "tool_call",
		toolCallId: "t1",
		title: "Send Message",
		status: "failed",
		kind: "other",
		content: [{ type: "content", content: { type: "text", text: refusal(CHAT_B) } }],
		rawInput: { sessionId: CHAT_B, message: "Hello!" },
		rawOutput: { message: refusal(CHAT_B) },
		...over,
	} as MessageContent;
}

function msg(content: MessageContent): ChatMessage {
	return { id: "m1", role: "assistant", content: [content], timestamp: new Date(1000) };
}

function renderRow(content: MessageContent, ports: HelperLinkPorts) {
	return render(
		<HelperLinkContext.Provider value={ports}>
			<MessageList
				lastTurnEnd={null}
				messages={[msg(content)]}
				isSending={false}
				isUserSending={false}
				lazyState="ready"
				isRestoringSession={false}
				agentLabel="Kiro"
				plugin={PLUGIN}
				view={VIEW}
				hasActivePermission={false}
			/>
		</HelperLinkContext.Provider>,
	);
}

function ports(records: () => SavedSessionInfo[], held = (_id: string) => false) {
	const listeners = new Set<() => void>();
	const savedChats = vi.fn(records);
	const p: HelperLinkPorts = {
		openHelper: vi.fn(),
		helperTitle: (id) => id,
		subscribe: (l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		savedChats,
		isHeldByTab: held,
	};
	return { p, savedChats, fire: () => listeners.forEach((l) => l()) };
}

const hint = (c: HTMLElement) => {
	const els = c.querySelectorAll(".agent-client-tool-call-target-hint");
	expect(els.length).toBeLessThanOrEqual(1);
	return els[0]?.textContent ?? null;
};

describe("the refused send's target line (I512 §2)", () => {
	it("names the chat and its Kiro session ID for a chat ID", () => {
		const { p } = ports(() => [rec({})]);
		const { container } = renderRow(call(), p);
		expect(hint(container)).toBe(
			`This is the chat ID of Probe tab B. Kiro's session tools need its session ID: ${SESS_B}`,
		);
		expect(container.querySelector(".agent-client-tool-call-target-hint-id")?.textContent).toBe(
			SESS_B,
		);
	});

	it("says no saved chat has an unknown ID", () => {
		const { p } = ports(() => []);
		const { container } = renderRow(call(), p);
		expect(hint(container)).toBe("No saved chat in this vault has this ID.");
	});

	it("shows nothing for a real refusal or without the port", () => {
		const { p } = ports(() => [rec({ recordId: "x", sessionId: CHAT_B })]);
		expect(hint(renderRow(call(), p).container)).toBeNull();
		cleanup();
		const bare: HelperLinkPorts = { openHelper: vi.fn(), helperTitle: (id) => id, subscribe: () => () => {} };
		expect(hint(renderRow(call(), bare).container)).toBeNull();
	});

	it("never reads the records for a completed or other failed row", () => {
		const { p, savedChats } = ports(() => [rec({})]);
		renderRow(call({ status: "completed" }), p);
		cleanup();
		renderRow(
			call({
				content: [{ type: "content", content: { type: "text", text: "held elsewhere" } }],
				rawOutput: { message: "held elsewhere" },
			}),
			p,
		);
		expect(savedChats).not.toHaveBeenCalled();
	});

	it("keeps the line once the row is expanded", () => {
		const { p } = ports(() => [rec({})]);
		const { container } = renderRow(call(), p);
		const summary = container.querySelector("button.agent-client-message-tool-call-summary");
		expect(summary).not.toBeNull();
		fireEvent.click(summary!);
		expect(container.querySelector("button.agent-client-message-tool-call-summary")).toBeNull();
		expect(hint(container)).toContain(SESS_B);
	});

	it("follows the record when it rebinds", () => {
		let records = [rec({})];
		const { p, fire } = ports(() => records);
		const { container } = renderRow(call(), p);
		expect(hint(container)).toContain(SESS_B);
		records = [rec({ sessionId: "sess_new" })];
		act(() => fire());
		expect(hint(container)).toContain("sess_new");
	});
});
