/**
 * I518, the reported path end to end: Reopen closed tab attaches the new
 * tab's client to A's Kiro process before its panel mounts, so nobody hears
 * the attach signal; the panel's mount step replays it from the client's
 * attach facts and `runHelperAttach` writes the "now runs in" row.
 *
 * Seam (R2): two real `AcpClient`s with real handlers (only the ACP wire is
 * faked, R4), the panel's exported mount step (`replayAttachAtMount`) and
 * attach step (`runHelperAttach`), and the real `useAgentMessages` hook as
 * the row's writer. Assertions are on the rows in message state (R3), with
 * the expected text written out (R5).
 */
import * as acp from "@agentclientprotocol/sdk";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import { replayAttachAtMount, runHelperAttach } from "../ChatPanel";
import { useAgentMessages } from "../../hooks/useAgentMessages";
import type AgentClientPlugin from "../../plugin";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};
const INIT = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };

type Internals = {
	agentProcess: unknown;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: unknown;
	handler: { sessionUpdate: (p: acp.SessionNotification) => Promise<void> };
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

/** A's client, running its own (fake) Kiro V3 process with session "A". */
function parentA() {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const request = vi.fn(() => Promise.resolve({ sessionId: "NEW" }));
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } };
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = "A";
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const tstart = (id: string) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: id } },
});
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function chatB() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => true } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "B",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() => useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()));
}

const RUNS_IN_A = "This chat now runs in Plan the release's Kiro process.";

const sys = (id: string, content: ChatMessage["content"][number]): ChatMessage =>
	({ id, role: "system", content: [content], timestamp: new Date(1_000), sentAt: 1_000 }) as ChatMessage;
const card = (id: string): ChatMessage => ({
	id,
	role: "assistant",
	content: [{ type: "tool_call", toolCallId: `call-${id}`, title: "Sleep for 240 seconds", status: "in_progress" }],
	timestamp: new Date(2_000),
});
const notifyFromA = sys("n-1", {
	type: "session_notification",
	callerSessionId: "A",
	senderLabel: "Plan the release",
	severity: null,
	text: "Run sleep 240",
	notifyId: "notify-1",
} as ChatMessage["content"][number]);

/** Reopen closed tab during A's turn `turnId`, then the new panel mounts. */
async function reopenB(turnId: string, restored: ChatMessage[]) {
	const a = parentA();
	const reopened = new AcpClient(plugin());
	a.client.onUnownedWorking((e) => {
		if (e.sessionId === "B") void reopened.attach(a.client, "B");
	});
	await a.c.handler.sessionUpdate(upd("B", tstart(turnId)));
	await flush();
	expect(reopened.isAttached()).toBe(true);
	const hook = chatB();
	act(() => hook.result.current.setMessagesFromLocal(restored));
	act(() =>
		replayAttachAtMount(reopened, (change) =>
			runHelperAttach(change, {
				applyInitCapabilities: () => {},
				markStarted: () => {},
				adoptNow: () => {},
				appendRow: hook.result.current.appendSystemNote,
				parentLabel: () => "Plan the release",
				attachedAsHelper: () => reopened.isAttachedAsHelper(),
				claimRunsInRow: (epoch) => reopened.claimRunsInRow(epoch),
			}),
		),
	);
	return hook;
}

const runsInRows = (messages: ChatMessage[]) =>
	messages.filter((m) => m.content[0]?.type === "system_note" && m.content[0].noteKind === "now_runs_in");

describe("I518: Reopen closed tab during the same turn (the reported path)", () => {
	it("a reopen in turn b1 over [row(b1), A's message, anchor(b1), card] writes no second row", async () => {
		const hook = await reopenB("b1", [
			sys("r-1", { type: "system_note", noteKind: "now_runs_in", text: RUNS_IN_A, turnId: "b1" }),
			notifyFromA,
			sys("a-1", { type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn", turnId: "b1" }),
			card("c-1"),
		]);
		expect(runsInRows(hook.result.current.messages)).toHaveLength(1);
	});

	it("the first reopen writes the row with the turn, so the next reopen can match it", async () => {
		const hook = await reopenB("b1", [card("c-0")]);
		const rows = runsInRows(hook.result.current.messages);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.content[0]).toEqual({
			type: "system_note",
			noteKind: "now_runs_in",
			text: RUNS_IN_A,
			turnId: "b1",
		});
	});

	it("a reopen in a later turn b2 writes the row again", async () => {
		const hook = await reopenB("b2", [
			sys("r-1", { type: "system_note", noteKind: "now_runs_in", text: RUNS_IN_A, turnId: "b1" }),
			notifyFromA,
			sys("a-1", { type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn", turnId: "b1" }),
			card("c-1"),
		]);
		expect(runsInRows(hook.result.current.messages)).toHaveLength(2);
	});
});
