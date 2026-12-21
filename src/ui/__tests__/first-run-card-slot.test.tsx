/**
 * The first-run card slot in MessageList (design C § 3): an empty chat
 * renders the card the tab passes in place of the plain empty-state text;
 * without one it falls back to today's connecting text. The old
 * getting-started panel (picks, install rows) is gone.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as React from "react";

import { MessageList } from "../MessageList";
import type { IChatViewHost } from "../view-host";
import type AgentClientPlugin from "../../plugin";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

vi.mock("obsidian", () => ({
	setIcon: vi.fn(),
	MarkdownRenderer: { render: vi.fn() },
	Component: class {},
	Platform: { isMobile: false },
}));

vi.mock("../MessageBubble", async () => ({
	// I422: MessageList provides the folded notify rows' scroll context.
	NotifyRowScrollContext: (await import("react")).createContext(null),
	MessageBubble: () => <div data-testid="bubble" />,
}));

function makeView(): IChatViewHost {
	return { registerDomEvent: vi.fn() } as unknown as IChatViewHost;
}
function makePlugin(): AgentClientPlugin {
	return makeMessageListPlugin();
}

afterEach(cleanup);

function renderList(firstRunCard?: React.ReactNode, sessionGone = false) {
	return render(
		<MessageList
			lastTurnEnd={null}
			messages={[]}
			isSending={false}
			isUserSending={false}
			lazyState="connecting"
			isRestoringSession={false}
			agentLabel="Claude Code"
			plugin={makePlugin()}
			view={makeView()}
			hasActivePermission={false}
			firstRunCard={firstRunCard}
			sessionGone={sessionGone}
		/>,
	);
}

describe("first-run card slot", () => {
	it("renders the card in place of the empty-state text", () => {
		const { container, getByText } = renderList(
			<div className="probe-card">Set up Claude Code</div>,
		);
		expect(getByText("Set up Claude Code")).toBeTruthy();
		expect(container.textContent).not.toContain("Connecting to");
		expect(container.querySelector(".agent-client-getting-started")).toBeNull();
	});

	it("a card shows even when the session is gone, so the card and the send block agree (L2)", () => {
		const { getByText, container } = renderList(<div>Set up Claude Code</div>, true);
		expect(getByText("Set up Claude Code")).toBeTruthy();
		expect(container.querySelector(".agent-client-session-gone")).toBeNull();
	});

	it("falls back to the normal connecting text when no card is passed", () => {
		const { container } = renderList();
		expect(
			container.querySelector(".agent-client-chat-empty-state")?.textContent,
		).toContain("Connecting to Claude Code");
	});
});
