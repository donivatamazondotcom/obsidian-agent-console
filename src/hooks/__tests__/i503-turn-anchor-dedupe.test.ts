/**
 * I503: a chat that rejoins another chat's Kiro process during one engine
 * turn shows one "Kiro started a turn" row for that turn. The reopened tab
 * is a new client with no record of the open turn, so the join's adopt
 * starts a synthetic turn; the restored transcript already holds that
 * turn's anchor, so the hook reuses it instead of writing another.
 *
 * Seam (R2): the public `useAgentMessages` API. The first tab writes its
 * anchor from an `engine_turn_effect` start, as the handler delivers it;
 * its messages are restored into a second hook with `setMessagesFromLocal`,
 * as Reopen closed tab does; the rejoin's start arrives the same way. Only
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
import type { ChatSession, EngineTurnEffectUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => true } as unknown as AcpClient;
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
const ANCHOR = "Kiro started a turn";

function start(turnId: string, at: number): EngineTurnEffectUpdate {
	return { type: "engine_turn_effect", sessionId: "B", effect: "start", turnId, startedAt: at };
}

function end(turnId: string): EngineTurnEffectUpdate {
	return {
		type: "engine_turn_effect",
		sessionId: "B",
		effect: "end",
		turnId,
		cause: "turn_end",
		stopKind: "endTurn",
	} as EngineTurnEffectUpdate;
}

const rowTexts = (messages: ChatMessage[]) =>
	messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note" ? [m.content[0].text] : [],
	);

/** One tab's life: join, the turn's anchor, then its transcript as saved. */
function firstOpen(turnId: string): ChatMessage[] {
	const tab = setup();
	act(() => tab.result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
	act(() => tab.result.current.enqueueUpdate(start(turnId, 1_000)));
	const saved = tab.result.current.messages;
	tab.unmount();
	return saved;
}

/** A reopened tab: restore, rejoin's row, then the adopt's start. */
function rejoin(saved: ChatMessage[], turnId: string, at: number) {
	const tab = setup();
	act(() => tab.result.current.setMessagesFromLocal(saved));
	act(() => tab.result.current.appendSystemNote("now_runs_in", RUNS_IN_A));
	act(() => tab.result.current.enqueueUpdate(start(turnId, at)));
	return tab;
}

describe("I503: a rejoined chat's turn anchor", () => {
	it("a rejoin during the same turn writes no second anchor (live shape: row, anchor)", () => {
		const tab = rejoin(firstOpen("T1"), "T1", 1_000);
		expect(rowTexts(tab.result.current.messages)).toEqual([RUNS_IN_A, ANCHOR]);
	});

	it("two rejoins during the same turn still show one anchor", () => {
		const second = rejoin(firstOpen("T1"), "T1", 1_000);
		const saved = second.result.current.messages;
		second.unmount();
		const third = rejoin(saved, "T1", 1_000);
		expect(rowTexts(third.result.current.messages)).toEqual([RUNS_IN_A, ANCHOR]);
	});

	it("the turn is live on the reused anchor, and its end lands there", () => {
		const tab = rejoin(firstOpen("T1"), "T1", 1_000);
		expect(tab.result.current.engineTurnLive).toBe(true);
		const anchorId = tab.result.current.messages[1].id;
		act(() => tab.result.current.enqueueUpdate(end("T1")));
		expect(tab.result.current.engineTurnLive).toBe(false);
		const anchors = tab.result.current.messages.filter(
			(m) => m.content[0]?.type === "system_note" && m.content[0].noteKind === "engine_turn",
		);
		expect(anchors).toHaveLength(1);
		expect(anchors[0].id).toBe(anchorId);
		expect(anchors[0].turnEndKind).toBeDefined();
		expect(anchors[0].turnEndedAt).toBeDefined();
	});

	it("a reused anchor whose turn UI ended at the close reads live again", () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1", 1_000)));
		act(() =>
			tab.result.current.enqueueUpdate({
				type: "engine_turn_effect",
				sessionId: "B",
				effect: "end",
				turnId: "T1",
				cause: "teardown",
				teardownCause: "ended-by-plugin",
			}),
		);
		const saved = tab.result.current.messages;
		tab.unmount();
		expect(saved[0].turnEndedAt).toBeDefined();
		const again = setup();
		act(() => again.result.current.setMessagesFromLocal(saved));
		act(() => again.result.current.enqueueUpdate(start("T1", 1_000)));
		const msgs = again.result.current.messages;
		expect(rowTexts(msgs)).toEqual([ANCHOR]);
		expect(msgs[0].turnEndedAt).toBeUndefined();
		expect(msgs[0].turnEndKind).toBeUndefined();
		expect(again.result.current.engineTurnLive).toBe(true);
	});

	it("a rejoin during a new turn writes that turn's anchor", () => {
		const tab = rejoin(firstOpen("T1"), "T2", 5_000);
		expect(rowTexts(tab.result.current.messages)).toEqual([RUNS_IN_A, ANCHOR, ANCHOR]);
	});

	it("a new turn in the same tab writes its own anchor", () => {
		const tab = setup();
		act(() => tab.result.current.enqueueUpdate(start("T1", 1_000)));
		act(() => tab.result.current.enqueueUpdate(end("T1")));
		act(() => tab.result.current.enqueueUpdate(start("T2", 2_000)));
		expect(rowTexts(tab.result.current.messages)).toEqual([ANCHOR, ANCHOR]);
	});
});
