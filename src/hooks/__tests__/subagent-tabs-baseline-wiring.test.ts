/**
 * [[Claude Code sub-agent tabs]] R27 baseline case at its boundary (code
 * review r3 L3, spec delta r1 M2): the real `reconnectExistingSession`
 * attach path, `onAttachedReplay` built as ChatPanel builds it
 * (`applyMirrorOpen` with `acpClient.setMirrorOpenSaves`), real AcpClients
 * with the wire faked, the real `ChildHistories`, and the real
 * `useSessionHistory` + `useDebouncedSessionSave` with the settings port
 * faked (R4). A no-op `setOpenSaves` port fails the second open.
 */
import type { ChildProcess } from "child_process";
import type * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type { AcpHandler } from "../../acp/acp-handler";
import { reconnectExistingSession } from "../loadExistingSessionFlow";
import { useSessionHistory } from "../useSessionHistory";
import { useDebouncedSessionSave } from "../useDebouncedSessionSave";
import { applyMirrorOpen } from "../../ui/ChatPanel";
import type { ISettingsAccess } from "../../services/settings-service";
import type { ChatSession, SavedSessionInfo } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

const CLAUDE: AgentConfig = { id: "claude-code", displayName: "Claude Code", command: "claude-agent-acp", args: [], workingDirectory: "/vault" };
const P = "parent-1";
const C = "child-1";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: unknown;
	handler: AcpHandler;
};

const plugin = () =>
	({ settings: { autoAllowPermissions: false, windowsWslMode: false }, manifest: { version: "0.0.0-test" } }) as unknown as AgentClientPlugin;

function runningParent() {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	c.connection = { agent: { request: vi.fn(() => Promise.resolve({})), notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5003, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = CLAUDE;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = CLAUDE.id;
	c.currentSessionId = P;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

const frame = (sessionId: string, update: Record<string, unknown>) => ({ sessionId, update }) as unknown as acp.SessionNotification;

function makeSettings() {
	let savedSessions: SavedSessionInfo[] = [];
	const api = {
		getSavedSessions: () => savedSessions,
		set: (s: SavedSessionInfo[]) => {
			savedSessions = s;
		},
		getSnapshot: () => ({ savedSessions }),
		saveSession: vi.fn(async (info: SavedSessionInfo) => {
			savedSessions = [...savedSessions.filter((s) => s.recordId !== info.recordId), info];
		}),
		saveSessionMessages: vi.fn(async () => true),
		loadSessionMessages: vi.fn(async () => null),
		loadSessionContextNotes: vi.fn(async () => null),
		subscribe: vi.fn(() => () => {}),
	};
	return api as unknown as ISettingsAccess & typeof api;
}

const session = {
	sessionId: C,
	agentId: "claude-code",
	state: "ready",
	authMethods: [],
	capabilities: { listsSessions: false, restoresViaLoad: true, restoresViaResume: true, forks: false, closesSessions: true, reportsModels: false },
} as unknown as ChatSession;

const msg = (id: string): ChatMessage => ({ id, role: "assistant", content: [{ type: "text", text: id }], timestamp: new Date() });

/** One tab: a new panel's latch, a load through the real flow, then one debounced save. */
async function openAndSave(parent: ReturnType<typeof runningParent>, settings: ReturnType<typeof makeSettings>, setOpenSavesPort?: (tab: AcpClient) => (saves: boolean) => void) {
	const tab = new AcpClient(plugin());
	await tab.attach(parent.client, C, { mode: "load" });
	const saveBlocked: { current: false | "continued" | "trimmed" } = { current: false };
	const result = await reconnectExistingSession({
		sessionId: C,
		cwd: "/vault",
		client: tab,
		initialize: vi.fn(async () => {}),
		haveLocalHistory: () => false,
		onLoaded: vi.fn(),
		setIgnoreUpdates: vi.fn(),
		onAttachedReplay: () => {
			applyMirrorOpen({
				mirror: tab.getAttachedTraits()?.transcript === "mirror",
				record: settings.getSavedSessions().find((s) => s.sessionId === C) ?? null,
				facts: tab.getMirrorHistoryFacts(),
				saveBlocked,
				setOpenSaves: setOpenSavesPort ? setOpenSavesPort(tab) : (saves) => tab.setMirrorOpenSaves(saves),
				flush: vi.fn(),
				clearMessages: vi.fn(),
				appendNote: vi.fn(),
			});
		},
	} as Parameters<typeof reconnectExistingSession>[0]);
	expect(result.ok).toBe(true);
	settings.saveSessionMessages.mockClear();
	vi.useFakeTimers();
	const hook = renderHook(
		(p: { messages: ChatMessage[] }) => {
			const history = useSessionHistory({
				agentClient: { getLaunchKey: () => null } as unknown as AcpClient,
				session,
				settingsAccess: settings,
				agentCwd: "/vault",
				restoredSessionId: C,
				restoredRecordId: "rec-C",
				isSaveBlocked: () => saveBlocked.current !== false,
			} as Parameters<typeof useSessionHistory>[0]);
			useDebouncedSessionSave(C, p.messages, [], history.saveSessionMessages, history.registerPendingFlush, 20, 20);
			return history;
		},
		{ initialProps: { messages: [] as ChatMessage[] } },
	);
	hook.rerender({ messages: [msg("a")] });
	await act(async () => {
		await vi.advanceTimersByTimeAsync(60);
	});
	hook.unmount();
	vi.useRealTimers();
	const saved = settings.saveSessionMessages.mock.calls.length > 0;
	tab.releaseView();
	return { saved };
}

async function pastTheBound(parent: ReturnType<typeof runningParent>, n: number) {
	await parent.c.handler.sessionUpdate(frame(P, { sessionUpdate: "subagent_update", sessionId: C, state: { state: "running" } }));
	for (let i = 0; i < n; i++) await parent.c.handler.sessionUpdate(frame(C, { sessionUpdate: "tool_call", toolCallId: `t${i}`, title: "Bash", status: "in_progress" }));
}

describe("R27 baseline through the attach path (spec delta r1 M2)", () => {
	it("a fresh open past the bound records the baseline; a reopen with no new drops saves; one more drop blocks the reopen", async () => {
		const parent = runningParent();
		const settings = makeSettings();
		await pastTheBound(parent, 1003);
		const first = await openAndSave(parent, settings);
		expect(first.saved).toBe(true);
		const facts = parent.c.handler.getMirrorHistoryFacts(C)!;
		expect(facts.dropped).toBeGreaterThan(0);
		expect(facts.savedTakeDropped).toBe(facts.dropped);
		const t0 = Date.now() + 1000;
		settings.set([
			{ recordId: "rec-C", sessionId: C, agentId: "claude-code", cwd: "/vault", title: "Count files", createdAt: new Date(t0).toISOString(), updatedAt: new Date(t0 + 5000).toISOString(), subagentOf: P },
		]);
		expect((await openAndSave(parent, settings)).saved).toBe(true);
		await parent.c.handler.sessionUpdate(frame(C, { sessionUpdate: "tool_call", toolCallId: "more", title: "Bash", status: "in_progress" }));
		expect((await openAndSave(parent, settings)).saved).toBe(false);
	});

	it("red guard: with a no-op setOpenSaves port, the saved reopen past the bound doesn't save", async () => {
		const parent = runningParent();
		const settings = makeSettings();
		await pastTheBound(parent, 1003);
		await openAndSave(parent, settings, () => () => {});
		const t0 = Date.now() + 1000;
		settings.set([
			{ recordId: "rec-C", sessionId: C, agentId: "claude-code", cwd: "/vault", title: "Count files", createdAt: new Date(t0).toISOString(), updatedAt: new Date(t0 + 5000).toISOString(), subagentOf: P },
		]);
		expect((await openAndSave(parent, settings, () => () => {})).saved).toBe(false);
	});
});
