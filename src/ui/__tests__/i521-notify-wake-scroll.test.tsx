/**
 * I521: a message from another session must not move a scrolled-up chat.
 *
 * A helper's result arrives as a session_notification row, and when the
 * chat is idle the engine starts a turn to answer it. That engine turn makes
 * `isSending` true (useAgentMessages: `isSending || syntheticLive`), but the
 * user sent nothing, so the list must keep the reader's place. Only the
 * user's own prompt (`isUserSending`) scrolls to the bottom.
 *
 * Drives the real MessageList and the real useAutoScrollPin; geometry is
 * stubbed because JSDOM has no layout.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";

import { MessageList } from "../MessageList";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

vi.mock("../MessageBubble", async () => ({
	NotifyRowScrollContext: (await import("react")).createContext(null),
	MessageBubble: ({ message }: { message: ChatMessage }) => (
		<div data-testid="bubble">{message.id}</div>
	),
}));

const mockPlugin = makeMessageListPlugin();
const mockView = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;

const base: ChatMessage[] = Array.from({ length: 10 }, (_, i) => ({
	id: `m${i}`,
	role: i % 2 ? "assistant" : "user",
	content: [{ type: "text", text: `message ${i}` }],
	timestamp: new Date(0),
}));

const notifyRow: ChatMessage = {
	id: "m10",
	role: "system",
	content: [
		{
			type: "session_notification",
			callerSessionId: "sess_helper",
			senderLabel: "Fix I521 scroll jump",
			severity: "info",
			text: "Root cause found.",
			notifyId: null,
		},
	],
	timestamp: new Date(0),
};

const geom = { scrollTop: 0, scrollHeight: 5000, clientHeight: 600 };
let originalRO: typeof globalThis.ResizeObserver | undefined;

beforeEach(() => {
	originalRO = globalThis.ResizeObserver;
	(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	geom.scrollTop = 0;
	geom.scrollHeight = 5000;
	geom.clientHeight = 600;
});

afterEach(() => {
	// vitest globals are off, so Testing Library's auto-cleanup never runs.
	cleanup();
	if (originalRO) globalThis.ResizeObserver = originalRO;
});

function list(messages: ChatMessage[], isSending: boolean, isUserSending: boolean) {
	return (
		<MessageList
			lastTurnEnd={null}
			messages={messages}
			isSending={isSending}
			isUserSending={isUserSending}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Claude"
			plugin={mockPlugin}
			view={mockView}
			hasActivePermission={false}
			isActive={true}
		/>
	);
}

/** Mount the idle list and scroll the reader up to 1200 px. */
function mountScrolledUp() {
	const utils = render(list(base, false, false));
	const scrollEl = utils.container.querySelector(
		".agent-client-chat-view-messages",
	) as HTMLDivElement;
	Object.defineProperty(scrollEl, "scrollHeight", { configurable: true, get: () => geom.scrollHeight });
	Object.defineProperty(scrollEl, "clientHeight", { configurable: true, get: () => geom.clientHeight });
	Object.defineProperty(scrollEl, "scrollTop", {
		configurable: true,
		get: () => geom.scrollTop,
		set: (v: number) => {
			geom.scrollTop = v;
		},
	});
	act(() => {
		scrollEl.dispatchEvent(new WheelEvent("wheel", { deltaY: -50 }));
		geom.scrollTop = 1200;
		scrollEl.dispatchEvent(new Event("scroll"));
	});
	return { ...utils, scrollEl };
}

describe("I521: a notification that wakes the chat keeps a scrolled-up reader's place", () => {
	it("an engine-started turn after a notify row does not scroll to the bottom", async () => {
		const { rerender } = mountScrolledUp();
		await act(async () => {
			await new Promise((r) => setTimeout(r, 5));
		});

		// The notify row lands, then the engine starts a turn to answer it.
		act(() => {
			geom.scrollHeight = 5200;
			rerender(list([...base, notifyRow], false, false));
		});
		expect(geom.scrollTop).toBe(1200);
		act(() => {
			rerender(list([...base, notifyRow], true, false));
		});

		expect(geom.scrollTop).toBe(1200);
	});

	it("the user's own send still scrolls a scrolled-up list to the bottom", async () => {
		const { rerender } = mountScrolledUp();
		await act(async () => {
			await new Promise((r) => setTimeout(r, 5));
		});

		act(() => {
			rerender(list(base, true, true));
		});

		expect(geom.scrollTop).toBe(geom.scrollHeight - geom.clientHeight - 1);
	});
});
