/**
 * I518: a chat that rejoins another chat's Kiro process during one engine
 * turn shows "This chat now runs in ‹A›'s Kiro process." once, even when the
 * turn's tool card or reply sits between the joins. I499's rule walks back
 * over turn anchors only, so the turn's own output made the row repeat.
 *
 * The row now carries the engine turn it was written in (the parent
 * registry's open turn at attach). A rejoin in the same turn, with only that
 * turn's anchors and output since the row, writes no second row. A user
 * message, another turn's anchor, another row or a row with no turn still
 * writes it, as before.
 *
 * Seam (R2): the public `useAgentMessages` API: `setMessagesFromLocal` as
 * the restore does, then `appendSystemNote` as `runHelperAttach` does. Only
 * the ACP port is faked (R4). Assertions are on the rows in message state
 * (R3), with the expected text written out (R5).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => false } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "B",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}

const RUNS_IN_A = "This chat now runs in Reply with test keyword's Kiro process.";

function row(id: string, text: string, turnId?: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "now_runs_in", text, ...(turnId ? { turnId } : {}) }],
		timestamp: new Date(1_000),
		sentAt: 1_000,
	};
}

function anchor(id: string, turnId?: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn", ...(turnId ? { turnId } : {}) },
		],
		timestamp: new Date(1_500),
		sentAt: 1_500,
	};
}

function toolCard(id: string): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "tool_call", toolCallId: `call-${id}`, title: "Sleep for 240 seconds", status: "in_progress" }],
		timestamp: new Date(2_000),
	};
}

function reply(id: string, text: string): ChatMessage {
	return { id, role: "assistant", content: [{ type: "text", text }], timestamp: new Date(2_500) };
}

function userMessage(id: string, text: string): ChatMessage {
	return { id, role: "user", content: [{ type: "text", text }], timestamp: new Date(3_000) };
}

const rowTexts = (messages: ChatMessage[]) =>
	messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note" ? [m.content[0].text] : [],
	);

const ANCHOR = "Kiro started a turn";

function notify(id: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: "A",
				senderLabel: "Reply with test keyword",
				severity: null,
				text: "Run sleep 240",
				notifyId: `n-${id}`,
			},
		],
		timestamp: new Date(1_200),
		sentAt: 1_200,
	} as ChatMessage;
}

function note(id: string, noteKind: string, text: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind, text }],
		timestamp: new Date(2_200),
		sentAt: 2_200,
	} as ChatMessage;
}

describe("I518: now-runs-in around the turn's own output", () => {
	it("a rejoin in the same turn with the turn's tool card since the row writes no second row (live shape: row, anchor, card)", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), anchor("a-1", "T1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR]);
		expect(result.current.messages).toHaveLength(3);
	});

	it("the anchor before the row and a reply after the card: still one row", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				anchor("a-1", "T1"),
				row("r-1", RUNS_IN_A, "T1"),
				toolCard("c-1"),
				reply("p-1", "Sleeping now."),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([ANCHOR, RUNS_IN_A]);
	});

	it("two more rejoins in the turn, with output between each: one row", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), anchor("a-1", "T1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		act(() => result.current.setMessagesFromLocal([...result.current.messages, toolCard("c-2")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages).filter((t) => t === RUNS_IN_A)).toHaveLength(1);
	});

	it("a written row carries the turn it was written in", () => {
		const { result } = setup();
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(result.current.messages[0]?.content[0]).toEqual({
			type: "system_note",
			noteKind: "now_runs_in",
			text: RUNS_IN_A,
			turnId: "T1",
		});
	});

	it("a rejoin during a later turn whose anchor is already shown writes its row", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				anchor("a-1", "T1"),
				toolCard("c-1"),
				anchor("a-2", "T2"),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T2"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, ANCHOR, RUNS_IN_A]);
	});

	it("a rejoin during a later turn that started while the tab was closed writes its row", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), anchor("a-1", "T1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T2"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it("a user message since the row writes it again", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				anchor("a-1", "T1"),
				userMessage("u-1", "XRAY518"),
				toolCard("c-1"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it("another row since the earlier one writes it again", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				toolCard("c-1"),
				{
					id: "d-1",
					role: "system",
					content: [{ type: "system_note", noteKind: "detached", text: "Detached." }],
					timestamp: new Date(2_200),
					sentAt: 2_200,
				},
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, "Detached.", RUNS_IN_A]);
	});

	it("a row written before this build (no turn) with a card since: written again, as I499", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A), anchor("a-1", "T1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it("a join with no open turn and a card since: written again, as I499", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, RUNS_IN_A]);
	});

	it("an anchor with no turn between the row and the card: written again", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), anchor("a-1"), toolCard("c-1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it("(a) the live repro shape, A's message delivered after the row: one row", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A, "T1"), notify("n-1"), anchor("a-1", "T1"), toolCard("c-1")]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR]);
	});

	it("(b) a second message from A mid-turn: one row", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				anchor("a-1", "T1"),
				toolCard("c-1"),
				notify("n-2"),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR]);
	});

	it("(c) a later turn woken by a second message: the row again", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				notify("n-1"),
				anchor("a-1", "T1"),
				toolCard("c-1"),
				notify("n-2"),
				anchor("a-2", "T2"),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T2"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, ANCHOR, RUNS_IN_A]);
	});

	it("(d) a row with no turn, then a message and an anchor: the row again, as today", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([row("r-1", RUNS_IN_A), notify("n-1"), anchor("a-1", "T1")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it("(e) the adopt's dropped-items row since the row: one row", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				notify("n-1"),
				anchor("a-1", "T1"),
				toolCard("c-1"),
				note("q-1", "queue_dropped", "Some earlier updates weren't kept."),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages).filter((t) => t === RUNS_IN_A)).toHaveLength(1);
	});

	it("output, an anchor of another turn, then more output: the row again", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				toolCard("c-1"),
				anchor("a-0", "T0"),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, RUNS_IN_A]);
	});

	it.each(["helper_no_reply", "helper_limit_rejected"])("a %s row from the turn since the row: one row", (kind) => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				anchor("a-1", "T1"),
				toolCard("c-1"),
				note("h-1", kind, "Helper row."),
				toolCard("c-2"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages).filter((t) => t === RUNS_IN_A)).toHaveLength(1);
	});

	it("a saved row of a kind this build doesn't know, since the row: the row again", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([
				row("r-1", RUNS_IN_A, "T1"),
				anchor("a-1", "T1"),
				note("x-1", "some_future_kind", "Future."),
				toolCard("c-1"),
			]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A, "T1"));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, "Future.", RUNS_IN_A]);
	});
});
