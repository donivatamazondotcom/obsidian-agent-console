/**
 * I433 T7, T12: lifecycle harness for the holders-changed signal.
 *
 * Models ChatView's structure for this feature (precedent:
 * i406-unseen-restart-harness): a leaf that keeps a tab list and the
 * session signature, runs `useHolderSignal` as ChatView does, and answers
 * the registry's holder lookup with the real `findSessionHolderTab` over its
 * tabs. A real MessageList renders the parent tab's notify row against the
 * real ChatViewRegistry. Rendering the real ChatComponent would need the
 * plugin, ACP client and vault mocks and would test mounting plumbing.
 *
 * Boundary: the rendered notify row. Outcome: link or plain name after the
 * sender's tab closes (T7), and no signal on a tab icon change (T12).
 *
 * Spec: [[I433 change spec – sender name is the link]] T7, T12.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";
import { MarkdownRenderer as ObsidianMarkdownRenderer } from "obsidian";

import { MessageList } from "../MessageList";
import { useHolderSignal } from "../../hooks/useHolderSignal";
import { localDayStore } from "../../services/local-day-store";
import { ChatViewRegistry, type IChatViewContainer } from "../../services/view-registry";
import { buildTabIdentitySignature } from "../../services/session-helpers";
import { findSessionHolderTab } from "../../resolvers/chat-target";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

const SENDER = "sess_sender-2222";

beforeAll(() => {
	(window as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
beforeEach(() => {
	vi.mocked(ObsidianMarkdownRenderer.render).mockImplementation(
		async (_app: unknown, text: string, el: HTMLElement) => {
			el.textContent = text;
		},
	);
});
afterEach(() => {
	cleanup();
	localDayStore.dispose();
	vi.mocked(ObsidianMarkdownRenderer.render).mockReset();
});

interface Tab {
	tabId: string;
	state: string;
}

const ROW: ChatMessage = {
	id: "n1",
	role: "system",
	content: [
		{
			type: "session_notification",
			callerSessionId: SENDER,
			senderLabel: "Review docs",
			severity: null,
			text: "done",
			notifyId: null,
		},
	],
	timestamp: new Date(),
};

function harness() {
	const registry = new ChatViewRegistry();
	const notify = vi.spyOn(registry, "notifyHoldersChanged");
	const live = new Map<string, string | null>([
		["a", "sess_parent-1111"],
		["b", SENDER],
	]);
	const persisted = new Map<string, string | null>();
	let tabsNow: Tab[] = [];
	const view = {
		viewId: "v1",
		viewType: "sidebar",
		onActivate: () => {},
		onDeactivate: () => {},
		findSessionHolder: (id: string) => {
			const tabId = findSessionHolderTab(
				id,
				tabsNow.map((t) => t.tabId),
				live,
				persisted,
				() => null,
			);
			return tabId ? { label: tabId, reveal: () => {} } : null;
		},
	} as unknown as IChatViewContainer;
	registry.register(view);
	const plugin = makeMessageListPlugin({
		app: { workspace: { getActiveFile: () => null }, vault: { adapter: {} }, metadataCache: null },
		settings: { displaySettings: { showEmojis: false }, windowsWslMode: false },
		viewRegistry: registry,
	} as never);
	const setTabsRef: { current: (t: Tab[]) => void } = { current: () => {} };

	function Leaf() {
		const [tabs, setTabs] = React.useState<Tab[]>([
			{ tabId: "a", state: "ready" },
			{ tabId: "b", state: "ready" },
		]);
		tabsNow = tabs;
		setTabsRef.current = setTabs;
		const sessionSignature = buildTabIdentitySignature(live, new Map());
		useHolderSignal(
			registry,
			tabs.map((t) => t.tabId),
			sessionSignature,
		);
		return (
			<MessageList
				lastTurnEnd={null}
				messages={[ROW]}
				isSending={false}
				isUserSending={false}
				lazyState="ready"
				isRestoringSession={false}
				agentLabel="Kiro"
				plugin={plugin}
				view={{ registerDomEvent: vi.fn() } as unknown as IChatViewHost}
				hasActivePermission={false}
			/>
		);
	}
	const r = render(<Leaf />);
	return { ...r, notify, setTabs: (t: Tab[]) => act(() => setTabsRef.current(t)) };
}

const link = (c: HTMLElement) => c.querySelector("button.agent-client-notify-row-sender-link");

describe("I433 T7 closing the sender's tab turns its name plain", () => {
	it("the parent tab's row shows a link, then plain text once tab b closes", () => {
		const h = harness();
		expect(link(h.container)?.textContent).toBe("Review docs");
		h.setTabs([{ tabId: "a", state: "ready" }]);
		expect(link(h.container)).toBeNull();
		expect(h.container.querySelector("span.agent-client-system-notify-sender")?.textContent).toBe(
			"Review docs",
		);
	});
});

describe("I433 T12 tab icon state doesn't fire the signal", () => {
	it("a busy → ready change makes a new tab array but no holders-changed call", () => {
		const h = harness();
		h.notify.mockClear();
		h.setTabs([
			{ tabId: "a", state: "busy" },
			{ tabId: "b", state: "ready" },
		]);
		h.setTabs([
			{ tabId: "a", state: "ready" },
			{ tabId: "b", state: "ready" },
		]);
		expect(h.notify).not.toHaveBeenCalled();
	});
});
