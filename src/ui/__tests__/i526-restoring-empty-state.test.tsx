/**
 * I526: while the tab holds its load's replay and nothing is on screen, the
 * rendered empty state says "Restoring session...". Seam: the real
 * MessageList as ChatPanel renders it (R2); assertions on the DOM text (R3),
 * literal strings (R5).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import * as React from "react";

vi.mock("../shared/MarkdownRenderer", async () => {
	const React = await import("react");
	return {
		MarkdownRenderer: (props: { text: string }) =>
			React.createElement("div", { className: "test-markdown" }, props.text),
	};
});

import { MessageList } from "../MessageList";
import { TurnActivityStoreContext } from "../turn-activity-context";
import { createTurnActivityStore } from "../../services/turn-activity-store";
import { localDayStore } from "../../services/local-day-store";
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

function emptyText(replayHeld: boolean): string {
	const { container } = render(
		<TurnActivityStoreContext.Provider value={createTurnActivityStore()}>
			<MessageList
				messages={[]}
				isSending={false}
				isUserSending={false}
				lastTurnEnd={null}
				lazyState="connecting"
				isRestoringSession={false}
				replayHeld={replayHeld}
				agentLabel="Kiro CLI"
				plugin={PLUGIN}
				view={VIEW}
				hasActivePermission={false}
			/>
		</TurnActivityStoreContext.Provider>,
	);
	return container.querySelector(".agent-client-chat-empty-state")?.textContent ?? "";
}

describe("I526 empty state while a replay is held", () => {
	it("says Restoring session... while held", () => {
		expect(emptyText(true)).toBe("Restoring session...");
	});
	it("says the lazy state when nothing is held", () => {
		expect(emptyText(false)).toBe("Connecting to Kiro CLI...");
	});
});
