/**
 * I478 at the tab: the issue's symptom. After a completed turn the tab's own
 * agent process ends; the tab shows "Not connected" and one row, keeps its
 * session ID, and the next message runs `initialize`, then `session/load`
 * with the kept ID, then `session/prompt` with the message — never
 * "Connection not initialized".
 *
 * Driven as ChatPanel wires it: the real useAgentSession, useAgentMessages
 * (real message-sender) and useLazySession, the real
 * reconnectExistingSession, the exported runOwnProcessExit step and the real
 * deriveTabState. Only the ACP port is faked (R4): its exit clears
 * `isInitialized()` and the session id and emits `onOwnProcessExited` in one
 * call, as `reconcileProcessGone` does, and its `sendPrompt` throws
 * "Connection not initialized" when the client isn't initialized, as
 * `requireConnection()` does. Assertions on the method log the agent sees,
 * the banner and the rendered tab state (R3). Literals (R5).
 *
 * Spec: [[I478 fix plan – slice 1 spec]] U10, U11, U15.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";

import { useAgentSession } from "../useAgentSession";
import { useAgentMessages } from "../useAgentMessages";
import { useLazySession } from "../useLazySession";
import { reconnectExistingSession } from "../loadExistingSessionFlow";
import { runOwnProcessExit } from "../../ui/ChatPanel";
import { deriveTabState } from "../../resolvers/tab-state";
import type { AcpClient, OwnProcessExit } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import { NO_AGENT_CAPABILITIES, type SessionResult, type TurnStopKind } from "../../types/session";
import type { PromptContent } from "../../types/chat";
import type { ErrorInfo } from "../../types/errors";

const AGENT = "claude-code-acp";

function fakeAgent() {
	const log: string[] = [];
	const state = { initialized: false, sessionId: null as string | null };
	const listeners = new Set<(e: OwnProcessExit) => void>();
	let n = 0;
	const text = (c: PromptContent[]) =>
		c.map((b) => (b.type === "text" ? b.text : "")).join("");
	const client = {
		isInitialized: () => state.initialized,
		isAttached: () => false,
		isRetired: () => false,
		getCurrentAgentId: () => AGENT,
		getSessionId: () => state.sessionId,
		initialize: vi.fn(async () => {
			log.push("initialize");
			state.initialized = true;
			return null;
		}),
		acceptsInitialConfigPicks: () => false,
		takesSystemPrompt: () => false,
		storesSessionConfig: () => false,
		getInitializeResult: () => ({
			capabilities: { ...NO_AGENT_CAPABILITIES, restoresViaLoad: true, restoresViaResume: false },
			promptCapabilities: { image: false, audio: false, embeddedContext: false },
		}),
		newSession: vi.fn(async () => {
			n += 1;
			log.push(`new:s${n}`);
			state.sessionId = `s${n}`;
			return { sessionId: `s${n}` } as SessionResult;
		}),
		loadSession: vi.fn(async (sid: string) => {
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			log.push(`load:${sid}`);
			state.sessionId = sid;
			return { sessionId: sid, replayedConversationUpdates: 2 } as SessionResult;
		}),
		resumeSession: vi.fn(),
		sendPrompt: vi.fn(async (sid: string, content: PromptContent[]): Promise<{ stopKind: TurnStopKind }> => {
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			log.push(`prompt:${sid}:${text(content)}`);
			return { stopKind: "endTurn" };
		}),
		setSessionConfigOption: vi.fn(async () => []),
		setSessionMode: vi.fn(async () => {}),
		setSessionModel: vi.fn(async () => {}),
		whenTornDown: vi.fn(async () => {}),
		whenDeletesSettled: vi.fn(async () => {}),
		disconnect: vi.fn(async () => {}),
		onOwnProcessExited: (cb: (e: OwnProcessExit) => void) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
	};
	/** The process ends: state cleared, then the tab is told, in one call. */
	const exit = (over: Partial<OwnProcessExit> = {}) => {
		const sessionId = state.sessionId;
		state.initialized = false;
		state.sessionId = null;
		for (const l of [...listeners]) {
			l({ sessionId, connectionLost: false, ownProcessEndedRowWritten: false, ...over });
		}
	};
	return { client: client as unknown as AcpClient, raw: client, log, exit };
}

function settings(): ISettingsAccess {
	const base: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: AGENT, displayName: "Claude Code", command: "x", args: [], env: [], apiKeySecretId: "" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {}, lastUsedModes: {}, lastUsedThoughtLevels: {},
		titleStrategy: "agent-timestamp",
		windowsWslMode: false,
		savedSessions: [],
	};
	return { getSnapshot: () => base, updateSettings: vi.fn(async () => {}) } as unknown as ISettingsAccess;
}

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function mountTab() {
	const agent = fakeAgent();
	const access = settings();
	const hook = renderHook(() => {
		const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);
		const s = useAgentSession(agent.client, access, "/v", setErrorInfo, AGENT, undefined, undefined, "/v");
		const m = useAgentMessages(agent.client, access, vaultAccess, s.session, setErrorInfo);
		const lazy = useLazySession({
			restoredSessionId: null,
			forkFromSessionId: null,
			acquireNewSession: async () => {
				const sid = await s.createSession();
				return sid ? { ok: true, sessionId: sid } : { ok: false, error: new Error("no session") };
			},
			loadExistingSession: (id, stillCurrent) =>
				reconnectExistingSession({
					sessionId: id,
					cwd: "/v",
					client: agent.client,
					initialize: async () => {
						await agent.raw.initialize();
					},
					haveLocalHistory: () => true,
					onAttemptStart: m.clearError,
					onLoaded: (r) => void s.updateSessionFromLoad(r.sessionId, r.modes, r.models, r.configOptions),
					setIgnoreUpdates: () => {},
					stillCurrent,
				}),
			sendPrompt: vi.fn(),
			debounceMs: 0,
		});
		const tabState = deriveTabState({
			lifecycle: lazy.state,
			isSending: m.isSending,
			hasActivePermission: false,
			unseen: null,
			hasHeldSession: lazy.keptSessionId !== null,
			hasFailedTurnBanner: false,
			releaseCause: lazy.releaseCause,
		});
		return { s, m, lazy, errorInfo, tabState };
	});
	// ChatPanel's subscription, with the panel's ports.
	const commits: Array<() => void> = [];
	agent.raw.onOwnProcessExited((exit) => {
		const r = hook.result.current;
		runOwnProcessExit(exit, {
			retired: () => false,
			acquiring: r.lazy.isAcquiring,
			rearmPicks: r.s.rearmPicks,
			endTurn: r.m.endTurnForDetach,
			clearTurnFailureBanner: r.m.clearTurnFailureBanner,
			lazyDetach: r.lazy.detach,
			appendRow: r.m.appendSystemNote,
			releaseHeldMessage: () => {},
			holdReconnect: () => {},
			// The detach-commit effect: after render, go disconnected.
			commitAfterRender: () => commits.push(() => hook.result.current.s.markDetached()),
			agentName: () => r.s.session.agentDisplayName,
		});
	});

	async function send(text: string) {
		await act(async () => {
			hook.result.current.lazy.onSendClick(text);
		});
		await waitFor(() => expect(hook.result.current.lazy.state).toBe("ready"));
		await waitFor(() => expect(hook.result.current.s.session.state).toBe("ready"));
		await act(async () => {
			await hook.result.current.m.sendMessage(text, { vaultBasePath: "/v", contextNotes: [] } as never);
		});
		await waitFor(() => expect(hook.result.current.m.isSending).toBe(false));
	}
	async function processEnds(over: Partial<OwnProcessExit> = {}) {
		act(() => agent.exit(over));
		act(() => {
			for (const c of commits.splice(0)) c();
		});
	}
	return { ...hook, agent, send, processEnds };
}

const rowsOf = (r: ReturnType<typeof mountTab>["result"]) =>
	r.current.m.messages
		.filter((x) => x.role === "system")
		.map((x) => (x.content[0] as { noteKind: string; text: string }))
		.filter((c) => c.noteKind === "process_ended")
		.map((c) => c.text);

describe("I478 at the tab: an own-process exit, then the next message", () => {
	it("reconnects with the kept id and delivers the message (U10)", async () => {
		const { result, agent, send, processEnds } = mountTab();
		await send("hi");
		expect(agent.log).toEqual(["initialize", "new:s1", "prompt:s1:hi"]);

		await processEnds();
		expect(result.current.lazy.state).toBe("released");
		expect(result.current.tabState).toBe("disconnected");
		expect(result.current.s.session.state).toBe("disconnected");
		expect(rowsOf(result)).toEqual([
			"Claude Code stopped running in this chat. Send a message to restart it.",
		]);

		await send("back");
		expect(agent.log.slice(3)).toEqual(["initialize", "load:s1", "prompt:s1:back"]);
		expect(result.current.errorInfo).toBeNull();
		expect(result.current.tabState).toBe("ready");
	});

	it("a recorded connection loss: the banner and one row; the reconnect clears the banner (U11)", async () => {
		const { result, agent, send, processEnds } = mountTab();
		await send("hi");
		act(() => {
			result.current.s.handleSessionUpdate({
				type: "process_error",
				sessionId: "s1",
				error: { type: "process_crashed", agentId: AGENT, title: "Connection closed", message: "The connection to Claude Code closed: boom." },
			} as never);
		});
		await processEnds({ connectionLost: true });
		expect(result.current.errorInfo?.title).toBe("Connection closed");
		expect(rowsOf(result)).toHaveLength(1);
		await send("back");
		expect(agent.log.slice(3)).toEqual(["initialize", "load:s1", "prompt:s1:back"]);
		expect(result.current.errorInfo).toBeNull();
	});

	it("the kept id survives for a restart before the next message (U15)", async () => {
		const { result, send, processEnds } = mountTab();
		await send("hi");
		await processEnds();
		expect(result.current.lazy.keptSessionId).toBe("s1");
		expect(result.current.lazy.sessionId).toBeNull();
	});
});
