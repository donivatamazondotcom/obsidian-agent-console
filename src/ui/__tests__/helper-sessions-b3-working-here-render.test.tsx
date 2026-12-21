/**
 * Agent-Spawned Sessions b3, commit 13: the §8 working row on screen. The
 * row shows its stored text; while the connection still offers a Stop for
 * its row ID (`WorkingHereContext`), a native Stop button follows the text
 * and runs that Stop. Once the Stop is gone (that turn's `turn_end`, a
 * process end, a restored transcript) the row is text only. Other rows
 * never show a Stop.
 *
 * Seam (R2): the real MessageList and MessageBubble, with the context the
 * panel provides; the Obsidian plugin is the shared stub (R4). Assertions
 * are on the rendered row and the Stop it calls (R3).
 *
 * Spec: [[Agent-Spawned Sessions]] §8, T19.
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
import { WorkingHereContext, type WorkingHerePorts } from "../MessageBubble";
import { localDayStore } from "../../services/local-day-store";
import type { ChatMessage, SystemNoteKind } from "../../types/chat";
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

function row(id: string, noteKind: SystemNoteKind, text: string): ChatMessage {
	const at = Date.now() - 1_000;
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind, text }],
		timestamp: new Date(at),
		sentAt: at,
	};
}

function renderRows(messages: ChatMessage[], ports: WorkingHerePorts | null) {
	return render(
		<WorkingHereContext.Provider value={ports}>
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
		</WorkingHereContext.Provider>,
	);
}

const TEXT = "Session Fix the docs is working in this tab's Kiro process.";

describe("§8 working row", () => {
	it("shows a Stop named for the session while the connection offers one, and runs it", () => {
		const stop = vi.fn();
		const stopFor = vi.fn((id: string) => (id === "row-1" ? { label: "Fix the docs", stop } : null));
		const { container, getByRole } = renderRows([row("row-1", "session_working_here", TEXT)], { stopFor, isLive: () => true });
		expect(container.textContent).toContain(TEXT);
		const button = getByRole("button", { name: "Stop Fix the docs" });
		expect(button.textContent).toBe("Stop");
		expect(button.className).toContain("agent-client-system-row-stop");
		fireEvent.click(button);
		expect(stop).toHaveBeenCalledTimes(1);
	});

	it("is text only once the connection offers no Stop for the row", () => {
		const { container, queryByRole } = renderRows([row("row-1", "session_working_here", TEXT)], {
			stopFor: () => null,
			isLive: () => false,
		});
		expect(container.textContent).toContain(TEXT);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
	});

	it("is text only with no provider (a transcript outside a live panel)", () => {
		const { queryByRole } = renderRows([row("row-1", "session_working_here", TEXT)], null);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
	});

	it("other rows never show a Stop, even when asked by the same ID", () => {
		const stopFor = vi.fn(() => ({ label: "x", stop: vi.fn() }));
		const { queryByRole } = renderRows(
			[row("row-1", "detached", "This helper's parent tab stopped its Kiro process.")],
			{ stopFor, isLive: () => true },
		);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
	});
});

/**
 * I500: a working row that stored its session's ID and name. While its
 * turn is open (`isLive`) it says the session is working; a row no live
 * process tracks (restored, or its process ended first) says the session
 * was working; an ended row says how the turn ended. The name opens that
 * chat in every case, and only a live row offers Stop.
 */
function namedRow(
	id: string,
	noteKind: "session_working_here" | "session_working_ended",
	text: string,
	workingEnded?: string,
): ChatMessage {
	const at = Date.now() - 1_000;
	return {
		id,
		role: "system",
		content: [
			{
				type: "system_note",
				noteKind,
				text,
				helperSessionId: "sess_X",
				helperLabel: "Fix the docs",
				...(workingEnded ? { workingEnded } : {}),
			} as ChatMessage["content"][number],
		],
		timestamp: new Date(at),
		sentAt: at,
	};
}

describe("I500: the named working row", () => {
	it("live: says the session is working, with its Stop", () => {
		const { container, getByRole } = renderRows([namedRow("row-1", "session_working_here", TEXT)], {
			stopFor: () => ({ label: "Fix the docs", stop: vi.fn() }),
			isLive: () => true,
		});
		expect(container.textContent).toContain(TEXT);
		expect(getByRole("button", { name: "Stop Fix the docs" })).toBeTruthy();
	});

	it("live without a Stop (a joined tab holds it): still says working", () => {
		const { container, queryByRole } = renderRows([namedRow("row-1", "session_working_here", TEXT)], {
			stopFor: () => null,
			isLive: () => true,
		});
		expect(container.textContent).toContain(TEXT);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
	});

	it("not live (restored from a saved chat): says the session was working, no Stop, name still opens it", () => {
		const { container, queryByRole, getByRole } = renderRows(
			[namedRow("row-1", "session_working_here", TEXT)],
			{ stopFor: () => null, isLive: () => false },
		);
		expect(container.textContent).toContain(
			"Session Fix the docs was working in this tab's Kiro process.",
		);
		expect(container.textContent).not.toContain("is working");
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
		expect(getByRole("button", { name: "Fix the docs" }).tagName).toBe("BUTTON");
	});

	it.each([
		["stopped", "Session Fix the docs stopped."],
		["finished", "Session Fix the docs finished its turn."],
		["ended", "Session Fix the docs ended its turn."],
		["error", "Session Fix the docs stopped with an error."],
		["process_ended", "Session Fix the docs stopped when this tab's Kiro process ended."],
	])("ended as %s: shows its sentence with the name as a link and no Stop", (how, sentence) => {
		const stopFor = vi.fn(() => ({ label: "x", stop: vi.fn() }));
		const { container, queryByRole, getByRole } = renderRows(
			[namedRow("row-1", "session_working_ended", sentence, how)],
			{ stopFor, isLive: () => true },
		);
		expect(container.textContent).toContain(sentence);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
		expect(getByRole("button", { name: "Fix the docs" }).tagName).toBe("BUTTON");
	});

	it("an ended row with an end this build doesn't know shows its stored text", () => {
		const { container } = renderRows(
			[namedRow("row-1", "session_working_ended", "Session Fix the docs did a new thing.", "later_kind")],
			{ stopFor: () => null, isLive: () => false },
		);
		expect(container.textContent).toContain("Session Fix the docs did a new thing.");
	});
});
