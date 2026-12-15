/**
 * Agent-Spawned Sessions b3, commit 11: the §6 rows. A `helper_spawn_note`
 * update from the `acp/` edge becomes one system row with the delta's
 * wording: `helper_limit_rejected` ("Kiro asked to start another helper.
 * ‹N› helpers are working or starting, the limit set in Settings.") and
 * `helper_unasked` ("Kiro started a helper without asking. ‹N› helpers are
 * working or starting.").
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
			? [{ kind: m.content[0].noteKind, text: m.content[0].text }]
			: [],
	);

describe("§6 rows", () => {
	it("a rejected spawn adds the limit row", async () => {
		const { result } = setup();
		await feed(result, { type: "helper_spawn_note", sessionId: "s1", note: "limit_rejected", count: 8 });
		expect(rows(result)).toEqual([
			{
				kind: "helper_limit_rejected",
				text: "Kiro asked to start another helper. 8 helpers are working or starting, the limit set in Settings.",
			},
		]);
	});

	it("one working helper reads in the singular", async () => {
		const { result } = setup();
		await feed(result, { type: "helper_spawn_note", sessionId: "s1", note: "limit_rejected", count: 1 });
		expect(rows(result)[0]?.text).toBe(
			"Kiro asked to start another helper. 1 helper is working or starting, the limit set in Settings.",
		);
	});

	it("a spawn that skipped the ask adds the 'without asking' row", async () => {
		const { result } = setup();
		await feed(result, { type: "helper_spawn_note", sessionId: "s1", note: "unasked", count: 9 });
		expect(rows(result)).toEqual([
			{
				kind: "helper_unasked",
				text: "Kiro started a helper without asking. 9 helpers are working or starting.",
			},
		]);
	});
});
