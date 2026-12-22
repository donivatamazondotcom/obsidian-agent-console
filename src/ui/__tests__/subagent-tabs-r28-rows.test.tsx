/**
 * [[Claude Code sub-agent tabs]] R28 and [[Claude Code Helpers]] §4 render:
 * the real MessageList and NotifyRow (R2). A mirror tab renders its
 * outgoing and anchored incoming rows, the "Sub-agent started a turn" note
 * and adjacent incoming rows, with no "Kiro started a turn" text; a parent
 * reads "Message to ‹child›" and "Message from another session"; I422's
 * fold of an engine-turn note is unchanged outside a mirror tab.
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
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeIdleMcpAuthManager, makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";
import { createTurnAnchor, upsertSessionMessageRow } from "../../services/message-state";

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
afterEach(cleanup);

function show(messages: ChatMessage[], foldEngineAnchors: boolean) {
	return render(
		<MessageList
			lastTurnEnd={null}
			messages={messages}
			foldEngineAnchors={foldEngineAnchors}
			isSending={false}
			isUserSending={false}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Claude Code"
			plugin={PLUGIN}
			view={VIEW}
			hasActivePermission={false}
		/>,
	);
}

const row = (prev: ChatMessage[], id: string, direction: "from" | "to" | "other", extra: Record<string, unknown> = {}) =>
	upsertSessionMessageRow(prev, { messageId: id, direction, peerSessionId: "P", label: "Parent", text: `text ${id}`, ...extra }, 1);

describe("R28 rows in a mirror tab", () => {
	it("an outgoing row, then an anchored incoming row: both render", () => {
		let m: ChatMessage[] = [];
		m = row(m, "out", "to");
		m = row(m, "in", "from", { promptsTurn: true });
		const { container } = show(m, false);
		expect(container.textContent).toContain("Message to Parent");
		expect(container.textContent).toContain("Message from Parent");
	});

	it("an outgoing row, then the Sub-agent started a turn note: the note renders, no Kiro text", () => {
		let m: ChatMessage[] = [];
		m = row(m, "out", "to");
		m = [...m, createTurnAnchor("n1", "acp:1", "Sub-agent started a turn", 1)];
		const { container } = show(m, false);
		expect(container.textContent).toContain("Sub-agent started a turn");
		expect(container.textContent).not.toContain("Kiro started a turn");
	});

	it("a replay with two adjacent incoming rows: both render", () => {
		let m: ChatMessage[] = [];
		m = row(m, "a", "from", { promptsTurn: true });
		m = row(m, "b", "from", { promptsTurn: true });
		const { container } = show(m, false);
		expect(container.querySelectorAll(".agent-client-notify-row")).toHaveLength(2);
	});
});

describe("§4 rows in the parent", () => {
	it("reads Message to ‹child› and Message from another session", () => {
		let m: ChatMessage[] = [];
		m = upsertSessionMessageRow(m, { messageId: "t", direction: "to", peerSessionId: "C", label: "Count files", text: "Run ls" }, 1);
		m = upsertSessionMessageRow(m, { messageId: "o", direction: "other", peerSessionId: "X", text: "hi" }, 2);
		const { container } = show(m, true);
		expect(container.textContent).toContain("Message to Count files");
		expect(container.textContent).toContain("Message from another session");
	});

	it("outside a mirror tab, an engine-turn note after a notify row still folds into it (I422)", () => {
		let m: ChatMessage[] = [];
		m = row(m, "n", "from");
		m = [...m, createTurnAnchor("k1", "t1", "Kiro started a turn", 1)];
		const folded = show(m, true).container.textContent ?? "";
		cleanup();
		const unfolded = show(m, false).container.textContent ?? "";
		expect(unfolded).toContain("Kiro started a turn");
		expect(folded.includes("Kiro started a turn")).toBe(false);
	});
});
