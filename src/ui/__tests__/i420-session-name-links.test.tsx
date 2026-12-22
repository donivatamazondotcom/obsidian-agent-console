/**
 * I420 part 1 §4: names that open the closed chat.
 *
 * - `createWorkingHereNote` keeps the full sentence as `text` and stores the
 *   working session's ID and label.
 * - The working row renders the name as a link button only when both are
 *   stored; an older row (neither) renders its text, as before.
 * - Clicking it runs the panel's `revealOrOpenSession` port.
 * - `revealOrOpenSession`: reveal a tab that holds the chat, else open its
 *   saved record, else the "not open in a tab" notice.
 *
 * Seams (R2): the real MessageList/MessageBubble with the contexts the panel
 * provides; the pure helpers. R3: the rendered row and the port it calls.
 * Spec: [[I420 closed-chat woken turn – spec]] §4.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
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
import { createWorkingHereNote } from "../../services/message-state";
import { liveHelperOpener, revealOrOpenSession } from "../helper-link-ports";
import { localDayStore } from "../../services/local-day-store";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

const PLUGIN = makeMessageListPlugin({
	app: { workspace: { getActiveFile: () => null } },
	settings: { displaySettings: { showEmojis: false } },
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

function renderRows(messages: ChatMessage[], ports: HelperLinkPorts) {
	return render(
		<HelperLinkContext.Provider value={ports}>
			<MessageList
				lastTurnEnd={null}
				messages={messages}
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

const ports = (open = vi.fn()): HelperLinkPorts => ({
	openHelper: vi.fn(),
	helperTitle: (id) => id,
	subscribe: () => () => {},
	revealOrOpenSession: open,
});

describe("createWorkingHereNote", () => {
	it("keeps the full sentence and stores the session's ID and label", () => {
		const m = createWorkingHereNote("r1", "sess_B", "Confirm ready status", 1000);
		expect(m.content[0]).toMatchObject({
			type: "system_note",
			noteKind: "session_working_here",
			text: "Session Confirm ready status is working in this tab's Kiro process.",
			helperSessionId: "sess_B",
			helperLabel: "Confirm ready status",
		});
	});
});

describe("the working row's name link", () => {
	it("renders the name as a button that opens the chat", () => {
		const open = vi.fn();
		const { container, getByRole } = renderRows(
			[createWorkingHereNote("r1", "sess_B", "Confirm ready status", Date.now() - 1000)],
			ports(open),
		);
		const btn = getByRole("button", { name: "Confirm ready status" });
		expect(btn.tagName).toBe("BUTTON");
		expect(container.textContent).toContain("Session Confirm ready status is working in this tab's Kiro process.");
		fireEvent.click(btn);
		expect(open).toHaveBeenCalledWith("sess_B");
	});

	it("an older row with no stored ID renders its text and no link", () => {
		const at = Date.now() - 1000;
		const old: ChatMessage = {
			id: "r0",
			role: "system",
			content: [{ type: "system_note", noteKind: "session_working_here", text: "Session X is working in this tab's Kiro process." }],
			timestamp: new Date(at),
			sentAt: at,
		};
		const { container, queryByRole } = renderRows([old], ports());
		expect(queryByRole("button", { name: "X" })).toBeNull();
		expect(container.textContent).toContain("Session X is working in this tab's Kiro process.");
	});
});

describe("revealOrOpenSession", () => {
	const deps = (over: Partial<Parameters<typeof revealOrOpenSession>[1]> = {}) => ({
		findSessionHolder: () => null,
		hasRecord: () => false,
		open: vi.fn(),
		notice: vi.fn(),
		...over,
	});
	it("reveals a tab that holds the chat", () => {
		const reveal = vi.fn();
		const d = deps({ findSessionHolder: () => ({ reveal }), hasRecord: () => true });
		revealOrOpenSession("B", d);
		expect(reveal).toHaveBeenCalled();
		expect(d.open).not.toHaveBeenCalled();
	});
	it("opens the saved record when no tab holds it", () => {
		const d = deps({ hasRecord: () => true });
		revealOrOpenSession("B", d);
		expect(d.open).toHaveBeenCalledWith("B");
		expect(d.notice).not.toHaveBeenCalled();
	});
	it("says it isn't open when there's no tab and no record", () => {
		const d = deps();
		revealOrOpenSession("B", d);
		expect(d.notice).toHaveBeenCalled();
		expect(d.open).not.toHaveBeenCalled();
	});
	it("[[Claude Code sub-agent tabs]] §6: a live helper opens first, before the holder, the record or the notice", () => {
		const reveal = vi.fn();
		const d = deps({ findSessionHolder: () => ({ reveal }), hasRecord: () => true, openLiveHelper: () => true });
		revealOrOpenSession("B", d);
		expect(reveal).not.toHaveBeenCalled();
		expect(d.open).not.toHaveBeenCalled();
		expect(d.notice).not.toHaveBeenCalled();
	});
	it("a helper that isn't live falls through to the holder, record and notice order", () => {
		const d = deps({ openLiveHelper: () => false });
		revealOrOpenSession("B", d);
		expect(d.notice).toHaveBeenCalled();
	});
});

describe("liveHelperOpener (the ChatPanel link ports' live-helper step)", () => {
	it("a live helper with no tab opens through its parent; not live returns false", () => {
		const openHelper = vi.fn();
		const parent = { openHelper, client: { getHelperTraits: () => null }, tabId: "t", sessionId: "P", label: "P", generation: 0 };
		const registry = {
			findHelperParent: (id: string) => (id === "C" ? parent : null),
			findSessionHolder: () => null,
		};
		const open = liveHelperOpener(registry as unknown as Parameters<typeof liveHelperOpener>[0]);
		expect(open("C")).toBe(true);
		expect(openHelper).toHaveBeenCalledWith("C");
		expect(open("X")).toBe(false);
	});
});
