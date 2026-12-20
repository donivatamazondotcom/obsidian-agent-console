/**
 * [[Agent-Spawned Sessions]] b2 step 4b: the lazy owner and the panel's
 * attach and detach steps (§2 Opening, Attach signal, Adopt, Failed
 * acquisition, Detaching, Detach resets the helper's turn tracking; T9c,
 * T11b, T11d).
 *
 * Seams (R2): the public `useTabSessionState`, `useLazySession` and
 * `useAgentMessages` APIs, the pure `decideRestoreFailure`, the
 * `reconnectExistingSession` seam ChatPanel's load runs through, and the
 * panel's exported `runHelperDetach` step. Only the ACP port is faked (R4).
 * Assertions are on state, bound IDs, persisted message fields and the
 * order of the panel's steps (R3). Expected values are literals (R5).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { useTabSessionState } from "../useTabSessionState";
import {
	useLazySession,
	type SessionAcquisitionResult,
	type UseLazySessionOptions,
} from "../useLazySession";
import { decideRestoreFailure } from "../../resolvers/restore-failure";
import {
	reconnectExistingSession,
	type ReconnectClientPort,
} from "../loadExistingSessionFlow";
import { AttachedSessionError } from "../../utils/error-utils";
import { useAgentMessages } from "../useAgentMessages";
import { runHelperDetach, type HelperDetachPorts } from "../../ui/ChatPanel";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate, TurnStopKind } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

// ============================================================================
// useTabSessionState: DETACH from every state
// ============================================================================

describe("useTabSessionState.detach (§2 Detaching)", () => {
	const drive: Record<string, (api: ReturnType<typeof useTabSessionState>) => void> = {
		idle: () => {},
		connecting: (a) => a.startConnect(),
		ready: (a) => {
			a.startConnect();
			a.connectSucceeded();
		},
		busy: (a) => {
			a.startConnect();
			a.connectSucceeded();
			a.startBusy();
		},
		permission: (a) => {
			a.startConnect();
			a.connectSucceeded();
			a.requestPermission();
		},
		error: (a) => {
			a.startConnect();
			a.connectFailed();
		},
		released: (a) => {
			a.startConnect();
			a.connectSucceeded();
			a.release();
		},
	};
	for (const [from, go] of Object.entries(drive)) {
		it(`${from} → released`, () => {
			const { result } = renderHook(() => useTabSessionState());
			act(() => go(result.current));
			expect(result.current.state).toBe(from);
			act(() => result.current.detach());
			expect(result.current.state).toBe("released");
		});
	}

	it("a released tab still leaves only by connect or reset", () => {
		const { result } = renderHook(() => useTabSessionState());
		act(() => result.current.detach());
		act(() => result.current.startBusy());
		expect(result.current.state).toBe("released");
		act(() => result.current.startConnect());
		expect(result.current.state).toBe("connecting");
	});
});

// ============================================================================
// useLazySession: adoptNow and detach
// ============================================================================

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

function lazyOptions(
	overrides: Partial<UseLazySessionOptions> = {},
): UseLazySessionOptions {
	return {
		acquireNewSession: vi.fn().mockResolvedValue({ ok: true, sessionId: "own" }),
		loadExistingSession: vi
			.fn()
			.mockImplementation(async (id: string) => ({ ok: true, sessionId: id })),
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

function attachedPort(epoch = 1, dropped = 0) {
	const state = { epoch, attached: true };
	return {
		state,
		port: {
			isAttached: () => state.attached,
			getEpoch: () => state.epoch,
			deliverAdoptQueue: vi.fn(async (e: number) =>
				e === state.epoch && state.attached
					? { delivered: true, dropped }
					: { delivered: false, dropped: 0 },
			),
		},
	};
}

function mountLazy(options: UseLazySessionOptions) {
	return renderHook((props: UseLazySessionOptions) => useLazySession(props), {
		initialProps: options,
	});
}

describe("useLazySession.adoptNow (§2 Opening, Adopt)", () => {
	it("from idle: loads the helper ID, binds it, delivers the queue under the adopt's epoch", async () => {
		const { port } = attachedPort(3);
		const options = lazyOptions({ attached: port });
		const { result } = mountLazy(options);
		let outcome = "";
		await act(async () => {
			outcome = await result.current.adoptNow("helper-1");
		});
		expect(outcome).toBe("bound");
		expect(options.loadExistingSession).toHaveBeenCalledWith("helper-1", expect.any(Function));
		expect(options.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("ready");
		expect(result.current.sessionId).toBe("helper-1");
		expect(result.current.keptSessionId).toBe("helper-1");
		expect(port.deliverAdoptQueue).toHaveBeenCalledWith(3);
	});

	it("delivers only after the load has settled", async () => {
		const { port } = attachedPort();
		const load = deferred<SessionAcquisitionResult>();
		const options = lazyOptions({
			attached: port,
			loadExistingSession: vi.fn(() => load.promise),
		});
		const { result } = mountLazy(options);
		let p!: Promise<unknown>;
		act(() => {
			p = result.current.adoptNow("helper-1");
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(port.deliverAdoptQueue).not.toHaveBeenCalled();
		await act(async () => {
			load.resolve({ ok: true, sessionId: "helper-1" });
			await p;
		});
		expect(port.deliverAdoptQueue).toHaveBeenCalledTimes(1);
	});

	it("reports the queue's dropped count once", async () => {
		const { port } = attachedPort(1, 7);
		const onQueueDropped = vi.fn();
		const { result } = mountLazy(lazyOptions({ attached: port, onQueueDropped }));
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		expect(onQueueDropped).toHaveBeenCalledTimes(1);
		expect(onQueueDropped).toHaveBeenCalledWith(7);
	});

	it("from ready on another session: binds the helper, not the old ID", async () => {
		const { port } = attachedPort();
		const options = lazyOptions({ attached: port });
		const { result } = mountLazy(options);
		await act(async () => {
			await result.current.acquireNow();
		});
		expect(result.current.sessionId).toBe("own");
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		expect(result.current.sessionId).toBe("helper-1");
		expect(result.current.state).toBe("ready");
	});

	it("supersedes a load in flight: the old load can't bind, and replay suppression is turned off", async () => {
		const { port } = attachedPort();
		const oldLoad = deferred<SessionAcquisitionResult>();
		const onAcquisitionSuperseded = vi.fn();
		const loadExistingSession = vi.fn((id: string) =>
			id === "kept" ? oldLoad.promise : Promise.resolve({ ok: true as const, sessionId: id }),
		);
		const options = lazyOptions({
			restoredSessionId: "kept",
			attached: port,
			loadExistingSession,
			onAcquisitionSuperseded,
		});
		const { result } = mountLazy(options);
		act(() => {
			result.current.onSendClick("hi");
		});
		expect(result.current.state).toBe("connecting");
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		expect(onAcquisitionSuperseded).toHaveBeenCalledTimes(1);
		expect(result.current.sessionId).toBe("helper-1");
		await act(async () => {
			oldLoad.resolve({ ok: false, error: new Error("closed"), failure: "transport" });
			await Promise.resolve();
		});
		expect(result.current.sessionId).toBe("helper-1");
		expect(result.current.state).toBe("ready");
		expect(options.acquireNewSession).not.toHaveBeenCalled();
	});

	it("a second adopt of the same helper on the same route does nothing", async () => {
		const { port } = attachedPort();
		const options = lazyOptions({ attached: port });
		const { result } = mountLazy(options);
		await act(async () => {
			await result.current.adoptNow("helper-1");
			await result.current.adoptNow("helper-1");
		});
		expect(options.loadExistingSession).toHaveBeenCalledTimes(1);
		expect(port.deliverAdoptQueue).toHaveBeenCalledTimes(1);
	});

	it("a new route (epoch) for the same helper adopts again", async () => {
		const { state, port } = attachedPort(1);
		const options = lazyOptions({ attached: port });
		const { result } = mountLazy(options);
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		state.epoch = 3;
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		expect(options.loadExistingSession).toHaveBeenCalledTimes(2);
		expect(port.deliverAdoptQueue).toHaveBeenLastCalledWith(3);
	});

	it("excludes the tab from eagerAcquire: an eager request after adopt starts no new session", async () => {
		const { port } = attachedPort();
		const options = lazyOptions({ attached: port });
		const { result, rerender } = mountLazy(options);
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		rerender({ ...options, eagerAcquire: true });
		await act(async () => {
			await Promise.resolve();
		});
		expect(options.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.sessionId).toBe("helper-1");
	});

	it("an attached failure falls back to nothing, keeps the helper ID and reports it", async () => {
		const { port } = attachedPort();
		const onAttachedFailure = vi.fn();
		const options = lazyOptions({
			attached: port,
			onAttachedFailure,
			loadExistingSession: vi.fn().mockResolvedValue({
				ok: false,
				error: new AttachedSessionError("loadSession"),
				failure: "attached",
			}),
		});
		const { result } = mountLazy(options);
		let outcome = "";
		await act(async () => {
			outcome = await result.current.adoptNow("helper-1");
		});
		expect(outcome).toBe("failed");
		expect(options.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("error");
		expect(result.current.keptSessionId).toBe("helper-1");
		expect(result.current.isFallbackRecovery).toBe(false);
		expect(result.current.sessionGone).toBe(false);
		expect(onAttachedFailure).toHaveBeenCalledTimes(1);
		expect(port.deliverAdoptQueue).not.toHaveBeenCalled();
	});
});

describe("useLazySession.detach (§2 Detaching)", () => {
	it("from ready: released, live ID cleared, ID kept for the next send", async () => {
		const { port } = attachedPort();
		const options = lazyOptions({ attached: port });
		const { result } = mountLazy(options);
		await act(async () => {
			await result.current.adoptNow("helper-1");
		});
		act(() => result.current.detach());
		expect(result.current.state).toBe("released");
		expect(result.current.sessionId).toBeNull();
		expect(result.current.keptSessionId).toBe("helper-1");
		port.isAttached = () => false;
		await act(async () => {
			result.current.onSendClick("hi");
			await Promise.resolve();
		});
		expect(options.loadExistingSession).toHaveBeenLastCalledWith("helper-1", expect.any(Function));
		expect(result.current.sessionId).toBe("helper-1");
	});

	it("during an in-flight adopt: the adopt can't land, the claim is cleared and no queue is delivered", async () => {
		const { port } = attachedPort();
		const load = deferred<SessionAcquisitionResult>();
		const onAcquisitionSuperseded = vi.fn();
		const options = lazyOptions({
			attached: port,
			onAcquisitionSuperseded,
			loadExistingSession: vi
				.fn()
				.mockImplementationOnce(() => load.promise)
				.mockImplementation(async (id: string) => ({ ok: true, sessionId: id })),
		});
		const { result } = mountLazy(options);
		let adopt!: Promise<string>;
		act(() => {
			adopt = result.current.adoptNow("helper-1");
		});
		act(() => result.current.detach());
		expect(onAcquisitionSuperseded).toHaveBeenCalledTimes(1);
		expect(result.current.state).toBe("released");
		expect(result.current.isAcquisitionPending()).toBe(false);
		await act(async () => {
			load.resolve({ ok: true, sessionId: "helper-1" });
			expect(await adopt).toBe("superseded");
		});
		expect(result.current.sessionId).toBeNull();
		expect(port.deliverAdoptQueue).not.toHaveBeenCalled();
		// The next acquisition isn't skipped by a stale claim.
		await act(async () => {
			result.current.onSendClick("hi");
			await Promise.resolve();
		});
		expect(result.current.sessionId).toBe("helper-1");
	});

	it("clears an armed typing debounce", async () => {
		vi.useFakeTimers();
		try {
			const options = lazyOptions({ restoredSessionId: "kept" });
			const { result } = mountLazy(options);
			act(() => result.current.onComposerChange("h"));
			expect(result.current.isAcquisitionPending()).toBe(true);
			act(() => result.current.detach());
			expect(result.current.isAcquisitionPending()).toBe(false);
			await act(async () => {
				vi.advanceTimersByTime(1000);
			});
			expect(options.loadExistingSession).not.toHaveBeenCalled();
			expect(result.current.keptSessionId).toBe("kept");
		} finally {
			vi.useRealTimers();
		}
	});

	it("from error and idle: released, the kept ID unchanged", () => {
		const { result } = mountLazy(lazyOptions({ restoredSessionId: "kept" }));
		act(() => result.current.detach());
		expect(result.current.state).toBe("released");
		expect(result.current.keptSessionId).toBe("kept");
	});
});

// ============================================================================
// decideRestoreFailure and the reconnect seam: the attached kind
// ============================================================================

describe("decideRestoreFailure: attached (§2 Failed acquisition)", () => {
	for (const hasLocalRecord of [true, false]) {
		for (const haveLocalHistory of [true, false]) {
			it(`never falls back (record ${hasLocalRecord}, history ${haveLocalHistory})`, () => {
				expect(
					decideRestoreFailure({ hasLocalRecord, haveLocalHistory, failure: "attached" }),
				).toEqual({ kind: "attached" });
			});
		}
	}
});

function reconnectPort(overrides: Partial<ReconnectClientPort> = {}) {
	return {
		isInitialized: () => true,
		isAttached: () => true,
		getInitializeResult: () => ({
			capabilities: { restoresViaResume: true } as never,
			kiroEngine: "v3" as const,
		}),
		loadSession: vi.fn(async (sessionId: string) => ({
			sessionId,
			replayedConversationUpdates: undefined,
		})),
		resumeSession: vi.fn(async () => {
			throw new AttachedSessionError("resumeSession");
		}),
		...overrides,
	} as ReconnectClientPort & {
		loadSession: ReturnType<typeof vi.fn>;
		resumeSession: ReturnType<typeof vi.fn>;
	};
}

describe("reconnectExistingSession on an attached client (§2 Adopt)", () => {
	it("loads without resume or replay suppression, and skips the engine check", async () => {
		const client = reconnectPort();
		const setIgnoreUpdates = vi.fn();
		const onLoaded = vi.fn();
		const result = await reconnectExistingSession({
			sessionId: "helper-1",
			cwd: "/v",
			client,
			initialize: vi.fn(),
			haveLocalHistory: () => true,
			onLoaded,
			setIgnoreUpdates,
			storedEngine: "v2",
		});
		expect(result).toEqual({ ok: true, sessionId: "helper-1" });
		expect(client.resumeSession).not.toHaveBeenCalled();
		expect(client.loadSession).toHaveBeenCalledWith("helper-1", "/v");
		expect(setIgnoreUpdates).not.toHaveBeenCalled();
		expect(onLoaded).toHaveBeenCalledTimes(1);
	});

	it("an AttachedSessionError is the attached failure kind", async () => {
		const client = reconnectPort({
			loadSession: vi.fn(async () => {
				throw new AttachedSessionError("loadSession");
			}),
		});
		const result = await reconnectExistingSession({
			sessionId: "other",
			cwd: "/v",
			client,
			initialize: vi.fn(),
			haveLocalHistory: () => false,
			onLoaded: vi.fn(),
			setIgnoreUpdates: vi.fn(),
		});
		expect(result.ok).toBe(false);
		expect(!result.ok && result.failure).toBe("attached");
	});
});

// ============================================================================
// useAgentMessages: the detach step's turn end and system rows
// ============================================================================

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setupMessages() {
	const prompts: Array<{
		resolve: (r: { stopKind: TurnStopKind }) => void;
		reject: (e: unknown) => void;
	}> = [];
	const sendPrompt = vi.fn(
		() =>
			new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => {
				prompts.push({ resolve, reject });
			}),
	);
	const agentClient = { sendPrompt, isAttached: () => false } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const setErrorInfo = vi.fn();
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, setErrorInfo),
	);
	return { ...hook, prompts, sendPrompt, setErrorInfo };
}

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

type MsgResult = { current: ReturnType<typeof useAgentMessages> };
function sendMsg(result: MsgResult, text = "go") {
	let p!: Promise<void>;
	act(() => {
		p = result.current.sendMessage(text, { vaultBasePath: "/vault", contextNotes: [] } as never);
	});
	return p;
}

const userOf = (ms: ChatMessage[]) => ms.filter((m) => m.role === "user");
const rowsOf = (ms: ChatMessage[]) =>
	ms
		.filter((m) => m.role === "system")
		.map((m) => (m.content[0] as { noteKind: string; text: string }));

describe("useAgentMessages.endTurnForDetach (§2 Detach resets the helper's turn tracking)", () => {
	it("ended-by-plugin ends the prompted turn as Stop does", async () => {
		const { result, prompts, setErrorInfo } = setupMessages();
		void sendMsg(result);
		await flushBatch();
		expect(result.current.isSending).toBe(true);
		let ended = false;
		act(() => {
			ended = result.current.endTurnForDetach("ended-by-plugin");
		});
		expect(ended).toBe(true);
		expect(result.current.isSending).toBe(false);
		expect(userOf(result.current.messages)[0].turnEndKind).toBe("stopped");
		expect(result.current.getTurnClose()).toMatchObject({ reported: false, outcome: "cancelled" });
		await act(async () => {
			prompts[0].reject(new Error("closed"));
			await Promise.resolve();
		});
		await flushBatch();
		expect(setErrorInfo).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.anything() }));
		expect(userOf(result.current.messages)[0].turnEndKind).toBe("stopped");
	});

	it("exited ends it as failed, with no banner and no settle gate", async () => {
		const { result, prompts, setErrorInfo, sendPrompt } = setupMessages();
		void sendMsg(result);
		await flushBatch();
		act(() => {
			result.current.endTurnForDetach("exited");
		});
		expect(result.current.isSending).toBe(false);
		expect(userOf(result.current.messages)[0].turnEndKind).toBe("failed");
		expect(result.current.lastTurnEnd).toMatchObject({ outcome: "failed" });
		expect(result.current.lastTurnEnd?.errorInfo).toBeUndefined();
		expect(result.current.getTurnClose()).toMatchObject({ reported: false, outcome: "failed" });
		// The old request never settles: the next send isn't held behind it.
		void sendMsg(result, "again");
		await flushBatch();
		expect(sendPrompt).toHaveBeenCalledTimes(2);
		expect(userOf(result.current.messages)).toHaveLength(2);
		// The old request rejecting afterwards changes nothing.
		await act(async () => {
			prompts[0].reject(new Error("closed"));
			await Promise.resolve();
		});
		await flushBatch();
		expect(setErrorInfo).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.anything() }));
		expect(userOf(result.current.messages)[0].turnEndKind).toBe("failed");
	});

	it("no live turn: returns false and changes nothing", () => {
		const { result } = setupMessages();
		let ended = true;
		act(() => {
			ended = result.current.endTurnForDetach("exited");
		});
		expect(ended).toBe(false);
		expect(result.current.lastTurnEnd).toBeNull();
	});

	it("appendSystemNote applies the pending batch first, then the row", async () => {
		const { result } = setupMessages();
		void sendMsg(result);
		await flushBatch();
		act(() => {
			result.current.enqueueUpdate({
				type: "agent_message_chunk",
				sessionId: "s1",
				text: "partial",
			} as SessionUpdate);
			result.current.endTurnForDetach("exited");
			result.current.appendSystemNote("detached", "gone");
		});
		const ms = result.current.messages;
		const last = ms[ms.length - 1];
		expect(last.role).toBe("system");
		expect(rowsOf(ms)).toEqual([{ type: "system_note", noteKind: "detached", text: "gone" }]);
		const assistant = ms.filter((m) => m.role === "assistant");
		expect(JSON.stringify(assistant)).toContain("partial");
		expect(ms.indexOf(assistant[assistant.length - 1])).toBeLessThan(ms.length - 1);
	});
});

// ============================================================================
// runHelperDetach: the panel's detach step
// ============================================================================

function detachPorts(overrides: Partial<HelperDetachPorts> = {}) {
	const calls: string[] = [];
	const ports: HelperDetachPorts = {
		retired: () => false,
		endTurn: vi.fn(() => {
			calls.push("endTurn");
			return true;
		}),
		lazyDetach: vi.fn(() => calls.push("lazyDetach")),
		rearmPicks: vi.fn(() => calls.push("rearmPicks")),
		appendRow: vi.fn((kind: string, text: string) => calls.push(`row:${kind}:${text}`)),
		releaseHeldMessage: vi.fn(() => calls.push("releaseHeldMessage")),
		holdReconnect: vi.fn(() => calls.push("holdReconnect")),
		commitAfterRender: vi.fn(() => calls.push("commitAfterRender")),
		chatName: (id: string) => (id === "P" ? "Plan the release" : id.slice(0, 8)),
		...overrides,
	};
	return { ports, calls };
}

describe("runHelperDetach (§2 Detaching, tab side)", () => {
	it("ended-by-plugin: ends the turn, detaches the owner, writes the parent row, releases the draft, then commits", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "ended-by-plugin", asHelper: true, parentSessionId: "P" }, ports);
		expect(calls).toEqual([
			"rearmPicks",
			"endTurn",
			"lazyDetach",
			"row:detached:This helper's parent tab stopped its Kiro process. Send a message to continue here.",
			"releaseHeldMessage",
			"holdReconnect",
			"commitAfterRender",
		]);
		expect(ports.endTurn).toHaveBeenCalledWith("ended-by-plugin");
		// I478: released because its process ended, not asleep.
		expect(ports.lazyDetach).toHaveBeenCalledWith("ended");
	});

	it("exited: the process-ended row", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "exited", asHelper: true, parentSessionId: "P" }, ports);
		expect(ports.endTurn).toHaveBeenCalledWith("exited");
		expect(calls).toContain(
			"row:detached:The Kiro process running this helper ended. Send a message to continue here.",
		);
	});

	it("a retired client (plugin unload) writes no row and makes no save", () => {
		const { ports, calls } = detachPorts({ retired: () => true });
		runHelperDetach({ cause: "ended-by-plugin", asHelper: true, parentSessionId: "P" }, ports);
		expect(calls).toEqual(["lazyDetach"]);
	});

	// I431: a chat joined by §8 was told "This chat now runs in ‹sender›'s
	// Kiro process"; its detach row uses the same words, never "helper".
	it("§8, ended-by-plugin: the sender's tab stopped the process this chat ran in", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "ended-by-plugin", asHelper: false, parentSessionId: "P" }, ports);
		expect(calls).toEqual([
			"rearmPicks",
			"endTurn",
			"lazyDetach",
			"row:detached:Plan the release's tab stopped the Kiro process this chat ran in. Send a message to continue here.",
			"releaseHeldMessage",
			"holdReconnect",
			"commitAfterRender",
		]);
	});

	it("§8, exited: the sender's process ended", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "exited", asHelper: false, parentSessionId: "P" }, ports);
		expect(calls).toContain(
			"row:detached:Plan the release's Kiro process, which this chat ran in, ended. Send a message to continue here.",
		);
	});

	it("§8 with no parent session ID names another session", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "ended-by-plugin", asHelper: false, parentSessionId: null }, ports);
		expect(calls).toContain(
			"row:detached:another session's tab stopped the Kiro process this chat ran in. Send a message to continue here.",
		);
	});

	it("§8, retired or dropped: no row", () => {
		const retired = detachPorts({ retired: () => true });
		runHelperDetach({ cause: "exited", asHelper: false, parentSessionId: "P" }, retired.ports);
		expect(retired.calls).toEqual(["lazyDetach"]);
		const dropped = detachPorts();
		runHelperDetach({ cause: "dropped", asHelper: false, parentSessionId: "P" }, dropped.ports);
		expect(dropped.calls).toEqual([]);
	});

	it("a dropped attachment is the tab's own action and changes nothing here", () => {
		const { ports, calls } = detachPorts();
		runHelperDetach({ cause: "dropped", asHelper: true, parentSessionId: "P" }, ports);
		expect(calls).toEqual([]);
	});
});
