/**
 * I500: a `session_working_ended` update rewrites the §8 working row in
 * place: same row ID, kind `session_working_ended`, the end it records
 * (`workingEnded`) and the sentence for it, the session's ID and name kept
 * so the name still opens that chat.
 *
 * Seam (R2): the public `useAgentMessages` API, fed as `useAgent` feeds it
 * (`enqueueUpdate`). Only the ACP port is faked (R4). Assertions are on the
 * rows in message state (R3), with the expected text written out (R5).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";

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
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}

async function feed(result: { current: ReturnType<typeof useAgentMessages> }, u: SessionUpdate) {
	act(() => result.current.enqueueUpdate(u));
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

const rows = (result: { current: ReturnType<typeof useAgentMessages> }) =>
	result.current.messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note"
			? [{ id: m.id, kind: m.content[0].noteKind, text: m.content[0].text }]
			: [],
	);


const working = (rowId: string): SessionUpdate => ({
	type: "session_working_here",
	sessionId: "s1",
	workingSessionId: "X",
	title: "Fix the docs",
	rowId,
});

const ended = (
	rowId: string,
	how: "stopped" | "finished" | "ended" | "error" | "process_ended",
): SessionUpdate => ({
	type: "session_working_ended",
	sessionId: "s1",
	workingSessionId: "X",
	rowId,
	ended: how,
});

const full = (result: { current: ReturnType<typeof useAgentMessages> }) =>
	result.current.messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note" ? [{ id: m.id, ...m.content[0] }] : [],
	);

describe("I500: the working row says how the turn ended", () => {
	it.each([
		["stopped", "Session Fix the docs stopped."],
		["finished", "Session Fix the docs finished its turn."],
		["ended", "Session Fix the docs ended its turn."],
		["error", "Session Fix the docs stopped with an error."],
		["process_ended", "Session Fix the docs stopped when this tab's Kiro process ended."],
	] as const)("%s rewrites the row in place", async (how, text) => {
		const { result } = setup();
		await feed(result, working("row-1"));
		await feed(result, ended("row-1", how));
		expect(full(result)).toEqual([
			{
				id: "row-1",
				type: "system_note",
				noteKind: "session_working_ended",
				workingEnded: how,
				text,
				helperSessionId: "X",
				helperLabel: "Fix the docs",
			},
		]);
	});

	it("keeps the row's place and time", async () => {
		const { result } = setup();
		await feed(result, working("row-1"));
		const before = result.current.messages[0];
		await feed(result, ended("row-1", "stopped"));
		expect(result.current.messages).toHaveLength(1);
		expect(result.current.messages[0].timestamp).toEqual(before.timestamp);
		expect(result.current.messages[0].sentAt).toBe(before.sentAt);
	});

	it("an unknown row ID changes nothing", async () => {
		const { result } = setup();
		await feed(result, working("row-1"));
		await feed(result, ended("row-2", "stopped"));
		expect(rows(result)).toEqual([
			{
				id: "row-1",
				kind: "session_working_here",
				text: "Session Fix the docs is working in this tab's Kiro process.",
			},
		]);
	});

	it("a second update for a row already rewritten changes nothing", async () => {
		const { result } = setup();
		await feed(result, working("row-1"));
		await feed(result, ended("row-1", "stopped"));
		await feed(result, ended("row-1", "finished"));
		expect(rows(result)[0]?.text).toBe("Session Fix the docs stopped.");
	});

	it("is applied while a load's replay suppression is on (live state, never replayed)", async () => {
		const { result } = setup();
		await feed(result, working("row-1"));
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, ended("row-1", "stopped"));
		expect(rows(result)[0]?.kind).toBe("session_working_ended");
	});
});
