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
		const { container, getByRole } = renderRows([row("row-1", "session_working_here", TEXT)], { stopFor });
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
			{ stopFor },
		);
		expect(queryByRole("button", { name: /Stop/ })).toBeNull();
	});
});
