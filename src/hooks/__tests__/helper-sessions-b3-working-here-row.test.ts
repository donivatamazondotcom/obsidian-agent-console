/**
 * Agent-Spawned Sessions b3, commit 13: the §8 working row. A
 * `session_working_here` update from the `acp/` edge becomes one system row,
 * `session_working_here`, reading "Session ‹title or short id› is working in
 * this tab's Kiro process.", with the edge's row ID so the panel can find
 * the row's Stop.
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

describe("§8 working row", () => {
	it("names the session by its title, with the edge's row ID", async () => {
		const { result } = setup();
		await feed(result, {
			type: "session_working_here",
			sessionId: "s1",
			workingSessionId: "X",
			title: "Fix the docs",
			rowId: "row-1",
		});
		expect(rows(result)).toEqual([
			{
				id: "row-1",
				kind: "session_working_here",
				text: "Session Fix the docs is working in this tab's Kiro process.",
			},
		]);
	});

	it("uses the short ID when the session has no title", async () => {
		const { result } = setup();
		await feed(result, {
			type: "session_working_here",
			sessionId: "s1",
			workingSessionId: "abcdef1234567",
			title: null,
			rowId: "row-2",
		});
		expect(rows(result)[0]?.text).toBe(
			"Session abcdef12 is working in this tab's Kiro process.",
		);
	});

	it("is written while a load's replay suppression is on (review M1: live state, never replayed)", async () => {
		const { result } = setup();
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, {
			type: "session_working_here",
			sessionId: "s1",
			workingSessionId: "X",
			title: "Fix the docs",
			rowId: "row-3",
		});
		expect(rows(result).map((r) => r.id)).toEqual(["row-3"]);
	});
});
