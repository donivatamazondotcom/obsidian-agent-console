/**
 * I499: a chat that joins another chat's Kiro process again with nothing in
 * between shows "This chat now runs in ‹A›'s Kiro process." once. The
 * reopened tab gets a new client, so the client's epoch guard
 * (`claimRunsInRow`) lets a second row through; the hook skips a
 * now-runs-in row that repeats the chat's last row.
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

function saved(id: string, text: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "now_runs_in", text }],
		timestamp: new Date(1_000),
		sentAt: 1_000,
	};
}

function anchor(id: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		timestamp: new Date(1_500),
		sentAt: 1_500,
	};
}

function reply(id: string, text: string): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "text", text }],
		timestamp: new Date(2_000),
	};
}

const rowTexts = (messages: ChatMessage[]) =>
	messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note" ? [m.content[0].text] : [],
	);

describe("I499: a repeated now-runs-in row", () => {
	it("a reopened chat whose restored transcript ends with the same row gets no second row", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([reply("r1", "court"), saved("row-1", RUNS_IN_A)]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A]);
		expect(result.current.messages).toHaveLength(2);
	});

	it("two joins in one tab with nothing between write one row", () => {
		const { result } = setup();
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A]);
	});

	it("a rejoin's turn anchor between the rows still counts as a repeat (live shape: row, anchor, row)", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([saved("row-1", RUNS_IN_A), anchor("t-1")]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, "Kiro started a turn"]);
	});

	it("a third rejoin skips over both anchors the earlier rejoins left (live shape: row, anchor, anchor, row)", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([saved("row-1", RUNS_IN_A), anchor("t-1"), anchor("t-2")]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([
			RUNS_IN_A,
			"Kiro started a turn",
			"Kiro started a turn",
		]);
	});

	it("a tool call or reply between the joins keeps both rows", () => {
		const { result } = setup();
		act(() =>
			result.current.setMessagesFromLocal([saved("row-1", RUNS_IN_A), anchor("t-1"), reply("r1", "court")]),
		);
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, "Kiro started a turn", RUNS_IN_A]);
	});

	it("a message between the joins keeps both rows", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([saved("row-1", RUNS_IN_A), reply("r1", "XRAY492")]));
		act(() => result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
		expect(rowTexts(result.current.messages)).toEqual([RUNS_IN_A, RUNS_IN_A]);
	});

	it("a join into a different parent's process writes its row", () => {
		const { result } = setup();
		act(() => result.current.setMessagesFromLocal([saved("row-1", RUNS_IN_A)]));
		act(() =>
			result.current.appendSystemNote("now_runs_in", "This chat now runs in Docs's Kiro process."),
		);
		expect(rowTexts(result.current.messages)).toEqual([
			RUNS_IN_A,
			"This chat now runs in Docs's Kiro process.",
		]);
	});

	it("other row kinds still repeat: each is its own event", () => {
		const { result } = setup();
		act(() => result.current.appendSystemNote("detached", "Detached."));
		act(() => result.current.appendSystemNote("detached", "Detached."));
		expect(rowTexts(result.current.messages)).toEqual(["Detached.", "Detached."]);
	});
});
