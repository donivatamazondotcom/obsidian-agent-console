/**
 * I429: while a reply streams into a message that has rows from other
 * sessions below it, that message is still the streaming one. MessageList
 * tells its bubble so (`a2uiIsStreamingTurn`), and an a2ui surface in it
 * keeps the "streaming" refusal instead of switching to "sending".
 *
 * Seam: the real MessageList with MessageBubble stubbed to record the prop
 * it receives (the bubble's own tests map the prop to the refusal reason).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	setIcon: vi.fn(),
	setTooltip: vi.fn(),
	Notice: vi.fn(),
	MarkdownRenderer: { render: vi.fn() },
	Component: class {},
	Platform: { isMacOS: true },
}));

const streaming = new Map<string, boolean>();
vi.mock("../MessageBubble", async () => ({
	NotifyRowScrollContext: (await import("react")).createContext(null),
	MessageBubble: ({ message, a2uiIsStreamingTurn }: { message: { id: string }; a2uiIsStreamingTurn?: boolean }) => {
		streaming.set(message.id, a2uiIsStreamingTurn ?? false);
		return <div data-message-id={message.id} />;
	},
}));

import { MessageList } from "../MessageList";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

afterEach(cleanup);

const VIEW = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;
const PLUGIN = makeMessageListPlugin();

const user: ChatMessage = { id: "u1", role: "user", content: [{ type: "text", text: "go" }], timestamp: new Date(0) };
const reply: ChatMessage = { id: "a1", role: "assistant", content: [{ type: "text", text: "Pick one" }], timestamp: new Date(0) };
const notifyRow: ChatMessage = {
	id: "n1",
	role: "system",
	content: [
		{ type: "session_notification", callerSessionId: "sess_bbbbbbbb", senderLabel: "B", severity: null, text: "42", notifyId: null },
	],
	timestamp: new Date(0),
};
const anchor: ChatMessage = {
	id: "e1",
	role: "system",
	content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
	timestamp: new Date(0),
	sentAt: 0,
};

function renderList(messages: ChatMessage[], isSending: boolean) {
	render(
		<MessageList
			messages={messages}
			isSending={isSending}
			isUserSending={isSending}
			lastTurnEnd={null}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Test Agent"
			hasActivePermission={false}
			view={VIEW}
			plugin={PLUGIN}
			isActive={true}
		/>,
	);
}

beforeEach(() => {
	streaming.clear();
	(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});

describe("I429: the streaming message behind a row", () => {
	it("a reply with a notify row below it is still the streaming message", () => {
		renderList([user, reply, notifyRow], true);
		expect(streaming.get("a1")).toBe(true);
		expect(streaming.get("n1")).toBe(false);
	});

	it("without a row, the last assistant message streams (unchanged)", () => {
		renderList([user, reply], true);
		expect(streaming.get("a1")).toBe(true);
	});

	it("nothing streams when the tab isn't sending", () => {
		renderList([user, reply, notifyRow], false);
		expect(streaming.get("a1")).toBe(false);
	});

	it("an engine anchor below the reply ends it: the reply isn't streaming", () => {
		renderList([user, reply, notifyRow, anchor], true);
		expect(streaming.get("a1")).toBe(false);
	});
});
