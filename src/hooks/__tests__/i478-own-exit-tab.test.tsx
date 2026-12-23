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
import { reloadResultToAcquisition } from "../reloadSessionFlow";
import { buildOwnProcessExitPorts, runOwnProcessExit } from "../../ui/ChatPanel";
import { createReleaseGate } from "../useIdleRelease";
import { AcpHandler } from "../../acp/acp-handler";
import { PermissionManager } from "../../acp/permission-handler";
import { PromptConnectionClosedError } from "../../acp/load-error";
import { deriveTabState } from "../../resolvers/tab-state";
import type { AcpClient, OwnProcessExit } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import { NO_AGENT_CAPABILITIES, type SessionResult, type TurnStopKind } from "../../types/session";
import type { PromptContent } from "../../types/chat";
import type { ErrorInfo } from "../../types/errors";

const AGENT = "claude-code-acp";

type Hold<T> = { resolve: (v: T) => void; reject: (e: unknown) => void };

function fakeAgent(opts: { v3?: boolean; withPicks?: boolean } = {}) {
	const log: string[] = [];
	const state = { initialized: false, sessionId: null as string | null };
	// Requests the test answers by hand, when armed.
	const hold = {
		load: false,
		newSession: false,
		prompt: false,
		loads: [] as Hold<SessionResult>[],
		news: [] as Hold<SessionResult>[],
		prompts: [] as Hold<{ stopKind: TurnStopKind }>[],
		config: false,
		configs: [] as Hold<unknown>[],
	};
	// Slice 2: with picks, sessions report a mode option the tab re-applies.
	const MODE = [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }] }];
	const withOpts = (r: Record<string, unknown>) => (opts.withPicks ? { ...r, configOptions: MODE } : r);
	// Kiro V3: the real handler tracks engine turns, as AcpClient's does.
	const perm = new PermissionManager({ onSessionUpdate: () => {} }, () => true);
	const handler = new AcpHandler(
		perm,
		{ killAllTerminals: () => {}, hasLiveTerminals: () => false } as unknown as ConstructorParameters<typeof AcpHandler>[1],
		() => "/v",
		() => state.sessionId,
		{ log: () => {}, debug: () => {}, warn: () => {}, error: () => {} } as unknown as ConstructorParameters<typeof AcpHandler>[4],
		() => "posix",
		() => opts.v3 === true,
		() => opts.v3 === true,
	);
	const listeners = new Set<(e: OwnProcessExit) => void>();
	let n = 0;
	const text = (c: PromptContent[]) =>
		c.map((b) => (b.type === "text" ? b.text : "")).join("");
	const client = {
		isInitialized: () => state.initialized,
		isAttached: () => false,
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
			if (hold.newSession) {
				await new Promise<SessionResult>((resolve, reject) => hold.news.push({ resolve, reject }));
			}
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			n += 1;
			log.push(`new:s${n}`);
			state.sessionId = `s${n}`;
			return withOpts({ sessionId: `s${n}` }) as unknown as SessionResult;
		}),
		loadSession: vi.fn(async (sid: string) => {
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			if (hold.load) {
				log.push(`load-sent:${sid}`);
				await new Promise<SessionResult>((resolve, reject) => hold.loads.push({ resolve, reject }));
			}
			log.push(`load:${sid}`);
			state.sessionId = sid;
			return withOpts({ sessionId: sid, replayedConversationUpdates: 2 }) as unknown as SessionResult;
		}),
		resumeSession: vi.fn(),
		sendPrompt: vi.fn(async (sid: string, content: PromptContent[]): Promise<{ stopKind: TurnStopKind }> => {
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			log.push(`prompt:${sid}:${text(content)}`);
			const settle = handler.reportPromptStart(sid);
			try {
				if (hold.prompt) {
					return await new Promise<{ stopKind: TurnStopKind }>((resolve, reject) =>
						hold.prompts.push({ resolve, reject }),
					);
				}
				return { stopKind: "endTurn" };
			} finally {
				settle();
			}
		}),
		setSessionConfigOption: vi.fn(async (_sid: string, id: string, value: string) => {
			log.push(`set:${id}=${value}`);
			if (hold.config) await new Promise((resolve, reject) => hold.configs.push({ resolve, reject }));
			if (!state.initialized) throw new Error("Connection not initialized. Call initialize() first.");
			return MODE.map((o) => ({ ...o, currentValue: value }));
		}),
		setSessionMode: vi.fn(async () => {}),
		setSessionModel: vi.fn(async () => {}),
		whenTornDown: vi.fn(async () => {}),
		isRetired: () => false,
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
		// As reconcileProcessGone: the handler's teardown (while the id is
		// still current), then the state clear, then the listeners.
		const ownProcessEndedRowWritten = handler.resetProcessTracking("exited");
		state.initialized = false;
		state.sessionId = null;
		for (const l of [...listeners]) {
			l({ sessionId, connectionLost: false, ownProcessEndedRowWritten, ...over });
		}
	};
	return { client: client as unknown as AcpClient, raw: client, log, exit, hold, handler };
}

function settings(withPicks = false): ISettingsAccess {
	const base: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: AGENT, displayName: "Claude Code", command: "x", args: [], env: [], apiKeySecretId: "" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {}, lastUsedModes: withPicks ? { [AGENT]: "plan" } : {}, lastUsedThoughtLevels: {},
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

function mountTab(opts: { v3?: boolean; withPicks?: boolean } = {}) {
	const agent = fakeAgent(opts);
	const access = settings(opts.withPicks);
	const gate = createReleaseGate();
	const queueRespawn = vi.fn();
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
			loadExistingSession: async (id, stillCurrent) => {
				// As ChatPanel's lazy load: wait for a teardown first (I209).
				await gate.wait();
				return reconnectExistingSession({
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
				});
			},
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
	// The engine's own updates reach the tab as AcpClient routes them.
	agent.handler.onSessionUpdate((u) => hook.result.current.m.enqueueUpdate(u));
	// ChatPanel's subscription, with the panel's ports.
	const commits: Array<() => void> = [];
	agent.raw.onOwnProcessExited((exit) => {
		const r = hook.result.current;
		// ChatPanel's own port wiring (buildOwnProcessExitPorts), with the
		// agent facade's members taken from the real hooks.
		runOwnProcessExit(
			exit,
			buildOwnProcessExitPorts({
				acpClient: agent.client,
				lazy: r.lazy,
				agent: {
					rearmPicks: r.s.rearmPicks,
					endTurnForDetach: r.m.endTurnForDetach,
					clearTurnFailureBanner: r.m.clearTurnFailureBanner,
					appendSystemNote: r.m.appendSystemNote,
					session: r.s.session,
				},
				queueRespawn,
				holdGate: (until) => gate.hold(until),
				// The detach-commit effect: after render, go disconnected.
				commitAfterRender: () => commits.push(() => hook.result.current.s.markDetached()),
			}),
		);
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
	/** Reload, as useChatActions' soft reload calls the lazy owner. */
	function reload() {
		const r = hook.result.current;
		return r.lazy.reloadNow(async () =>
			reloadResultToAcquisition(await r.s.reloadSession(undefined, () => true, () => true)),
		);
	}
	return { ...hook, agent, send, processEnds, queueRespawn, reload };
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

	it("a recorded connection loss: the hinted banner and no row; the reconnect clears the banner (U11, slice 2 U29)", async () => {
		const { result, agent, send, processEnds } = mountTab();
		await send("hi");
		act(() => {
			result.current.s.handleSessionUpdate({
				type: "process_error",
				sessionId: "s1",
				error: { type: "process_crashed", agentId: AGENT, title: "Connection closed", message: "The connection to Claude Code closed: boom.", suggestion: "Your next message restarts it." },
			} as never);
		});
		await processEnds({ connectionLost: true });
		expect(result.current.errorInfo?.title).toBe("Connection closed");
		expect(result.current.errorInfo?.suggestion).toBe("Your next message restarts it.");
		expect(rowsOf(result)).toHaveLength(0);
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

describe("I478 at the tab: an exit mid-turn (U14)", () => {
	async function midTurn(order: "exit-first" | "rejection-first") {
		const tab = mountTab();
		const { result, agent, send, processEnds, queueRespawn } = tab;
		await send("hi");
		agent.hold.prompt = true;
		act(() => {
			void result.current.m.sendMessage("long one", { vaultBasePath: "/v", contextNotes: [] } as never);
		});
		await waitFor(() => expect(agent.hold.prompts).toHaveLength(1));
		const closed = new PromptConnectionClosedError(new Error("ACP connection closed"));
		if (order === "exit-first") {
			await processEnds();
			await act(async () => {
				agent.hold.prompts[0].reject(closed);
				await Promise.resolve();
			});
		} else {
			await act(async () => {
				agent.hold.prompts[0].reject(closed);
				await Promise.resolve();
			});
			await processEnds();
		}
		await waitFor(() => expect(result.current.m.isSending).toBe(false));
		agent.hold.prompt = false;
		return { ...tab, queueRespawn };
	}

	for (const order of ["exit-first", "rejection-first"] as const) {
		it(`${order}: the turn failed, one row, no banner, a held message is released, and the next message reconnects`, async () => {
			const { result, agent, send, queueRespawn } = await midTurn(order);
			const users = result.current.m.messages.filter((x) => x.role === "user");
			expect(users[users.length - 1].turnEndKind).toBe("failed");
			expect(rowsOf(result)).toHaveLength(1);
			expect(result.current.errorInfo).toBeNull();
			expect(queueRespawn).toHaveBeenCalledTimes(1);
			expect(result.current.tabState).toBe("disconnected");
			await send("back");
			expect(agent.log.slice(-3)).toEqual(["initialize", "load:s1", "prompt:s1:back"]);
		});
	}
});

describe("I478 at the tab: an exit while reconnecting is left to the acquisition (U12)", () => {
	it("reap first, during the load: the transport fallback starts a new session, no row", async () => {
		const { result, agent, send, processEnds } = mountTab();
		await send("hi");
		await processEnds();
		expect(rowsOf(result)).toHaveLength(1);
		agent.hold.load = true;
		act(() => result.current.lazy.onSendClick("back"));
		await waitFor(() => expect(agent.hold.loads).toHaveLength(1));
		// The new process dies before answering the load.
		await processEnds();
		agent.hold.load = false;
		await act(async () => {
			agent.hold.loads[0].reject(new Error("ACP connection closed"));
			await Promise.resolve();
		});
		await waitFor(() => expect(result.current.lazy.state).toBe("ready"));
		expect(rowsOf(result)).toHaveLength(1);
		expect(result.current.lazy.isFallbackRecovery).toBe(true);
		expect(agent.log).toContain("new:s2");
	});

	it("rejection first, then the reap while the fallback's session/new is in flight: Retry send, no row", async () => {
		const { result, agent, send, processEnds } = mountTab();
		await send("hi");
		await processEnds();
		agent.hold.load = true;
		agent.hold.newSession = true;
		act(() => result.current.lazy.onSendClick("back"));
		await waitFor(() => expect(agent.hold.loads).toHaveLength(1));
		await act(async () => {
			agent.hold.loads[0].reject(new Error("ACP connection closed"));
			await Promise.resolve();
		});
		await waitFor(() => expect(agent.hold.news).toHaveLength(1));
		await processEnds();
		agent.hold.load = false;
		agent.hold.newSession = false;
		await act(async () => {
			agent.hold.news[0].resolve({ sessionId: "unused" } as SessionResult);
			await Promise.resolve();
		});
		await waitFor(() => expect(result.current.lazy.state).toBe("error"));
		expect(rowsOf(result)).toHaveLength(1);
		// Retry send starts the agent again and loads the kept id (I280).
		await send("again");
		expect(agent.log.slice(-3)).toEqual(["initialize", "load:s1", "prompt:s1:again"]);
	});
});

describe("I478 at the tab on Kiro V3 with the real handler (U17)", () => {
	it("after a completed reply, the exit gives exactly one process_ended row", async () => {
		const { result, send, processEnds } = mountTab({ v3: true });
		await send("hi");
		await processEnds();
		expect(rowsOf(result)).toEqual([
			"Claude Code stopped running in this chat. Send a message to restart it.",
		]);
	});

	it("with an engine-started turn live at exit, the handler's row is the only one", async () => {
		const { result, agent, send, processEnds } = mountTab({ v3: true });
		await send("hi");
		await act(async () => {
			await agent.handler.sessionUpdate({
				sessionId: "s1",
				update: {
					sessionUpdate: "session_info_update",
					_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: "t9" } },
				},
			} as never);
		});
		await waitFor(() => expect(result.current.m.isSending).toBe(true));
		await processEnds();
		await waitFor(() => expect(rowsOf(result)).toHaveLength(1));
		await new Promise((r) => setTimeout(r, 20));
		expect(rowsOf(result)).toHaveLength(1);
	});
});

describe("I478 slice 2 at the tab: exits during a pick re-apply", () => {
	it("U22: after a reconnect's load, the process ends during the re-apply: one row, released, no rebind, next send reconnects", async () => {
		const { result, agent, send, processEnds } = mountTab({ withPicks: true });
		await send("hi");
		await processEnds();
		expect(rowsOf(result)).toHaveLength(1);
		agent.hold.config = true;
		act(() => result.current.lazy.onSendClick("back"));
		await waitFor(() => expect(agent.hold.configs).toHaveLength(1));
		// The load answered and the acquisition ended; the re-apply pends.
		await waitFor(() => expect(result.current.lazy.state).toBe("ready"));
		await processEnds();
		agent.hold.config = false;
		await act(async () => {
			agent.hold.configs[0].reject(new Error("ACP connection closed"));
			await Promise.resolve();
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(rowsOf(result)).toHaveLength(2);
		expect(result.current.lazy.state).toBe("released");
		expect(result.current.s.session.sessionId).toBeNull();
		expect(result.current.s.session.state).toBe("disconnected");
		expect(result.current.tabState).toBe("disconnected");
		await send("again");
		expect(agent.log.slice(-3)[0]).toBe("load:s1");
		expect(agent.log[agent.log.length - 1]).toBe("prompt:s1:again");
	});

	it("U21 at the tab: a first start whose process ends during its restore ends connectFailed; Retry send starts again", async () => {
		const { result, agent, send } = mountTab({ withPicks: true });
		agent.hold.config = true;
		act(() => result.current.lazy.onSendClick("hi"));
		await waitFor(() => expect(agent.hold.configs).toHaveLength(1));
		act(() => agent.exit());
		agent.hold.config = false;
		await act(async () => {
			agent.hold.configs[0].reject(new Error("ACP connection closed"));
			await Promise.resolve();
		});
		await waitFor(() => expect(result.current.lazy.state).toBe("error"));
		expect(result.current.errorInfo?.message).toContain("Claude Code stopped while the session was starting");
		expect(rowsOf(result)).toHaveLength(0);
		await send("again");
		expect(agent.log.filter((l) => l === "initialize")).toHaveLength(2);
		expect(agent.log[agent.log.length - 1]).toMatch(/^prompt:s2:again$/);
	});
});

describe("I478 slice 2 at the tab: an exit during a soft reload's re-apply (U23)", () => {
	for (const lost of [false, true]) {
		it(`${lost ? "connection loss" : "process exit"}: the reload fails (no "Session reloaded"), the tab keeps its id, and the next message loads it with the tab's mode`, async () => {
			const { result, agent, send, processEnds, reload } = mountTab({ withPicks: true });
			await send("hi");
			expect(result.current.s.session.sessionId).toBe("s1");
			agent.hold.config = true;
			let outcome!: Promise<unknown>;
			act(() => {
				outcome = reload().catch((e: unknown) => e);
			});
			await waitFor(() => expect(agent.hold.configs).toHaveLength(1));
			expect(agent.log.slice(-2)).toEqual(["load:s1", "set:mode=plan"]);
			if (lost) {
				act(() => {
					result.current.s.handleSessionUpdate({
						type: "process_error",
						sessionId: "s1",
						error: { type: "process_crashed", agentId: AGENT, title: "Connection closed", message: "The connection to Claude Code closed: boom.", suggestion: "Your next message restarts it." },
					} as never);
				});
			}
			await processEnds({ connectionLost: lost });
			agent.hold.config = false;
			let settled: unknown;
			await act(async () => {
				agent.hold.configs[0].reject(new Error("ACP connection closed"));
				settled = await outcome;
			});
			// reloadNow rejects, so the soft reload's catch shows "reload
			// failed", never "Session reloaded".
			expect((settled as Error).name).toBe("ProcessEndedError");
			expect(result.current.lazy.state).toBe("error");
			expect(result.current.lazy.keptSessionId).toBe("s1");
			expect(result.current.s.session.sessionId).toBeNull();
			expect(result.current.s.session.state).toBe(lost ? "error" : "disconnected");
			if (lost) {
				expect(result.current.errorInfo?.suggestion).toBe("Your next message restarts it.");
				expect(rowsOf(result)).toHaveLength(0);
			}
			// No fresh session was started behind the user's back.
			expect(agent.log.some((l) => l.startsWith("new:s2"))).toBe(false);
			await send("again");
			expect(agent.log.slice(-4)).toEqual(["initialize", "load:s1", "set:mode=plan", "prompt:s1:again"]);
		});
	}
});
