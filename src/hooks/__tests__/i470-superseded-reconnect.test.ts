/**
 * I470 change 1: a reconnect superseded by a reset sends, binds and shows
 * nothing, and the reset releases what that reconnect armed.
 *
 * Seams (R2): `reconnectExistingSession` (the function ChatPanel's
 * `loadExistingSession` delegates to) with its declared `ReconnectClientPort`
 * faked (R4), and the public `useLazySession` hook API via `renderHook`.
 * Outcomes (R3): the request log the agent would receive, whether `onLoaded`
 * / `showRecord` / `setIgnoreUpdates(false)` ran, the result kind, the
 * hook's callbacks and accessor. Literal ids (R5).
 *
 * Spec: [[I470 fix plan]] § Proposed solution 1 and 3 (`isReconnecting`).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
	appliesInitCapabilities,
	reconnectExistingSession,
	type ReconnectClientPort,
} from "../loadExistingSessionFlow";
import {
	useLazySession,
	type SessionAcquisitionResult,
	type UseLazySessionOptions,
} from "../useLazySession";
import {
	NO_AGENT_CAPABILITIES,
	type AgentCapabilities,
	type SessionResult,
} from "../../types/session";

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function gatedClient(opts: { initialized?: boolean; resumes?: boolean } = {}) {
	const log: string[] = [];
	let initialized = opts.initialized ?? false;
	const caps: AgentCapabilities = {
		...NO_AGENT_CAPABILITIES,
		restoresViaLoad: true,
		restoresViaResume: opts.resumes ?? false,
	};
	const load = deferred<SessionResult>();
	const resume = deferred<SessionResult>();
	const init = deferred<void>();
	const client: ReconnectClientPort = {
		isInitialized: () => initialized,
		getInitializeResult: () => (initialized ? { capabilities: caps } : null),
		loadSession: vi.fn((sid: string) => {
			log.push(`session/load ${sid}`);
			return load.promise;
		}),
		resumeSession: vi.fn((sid: string) => {
			log.push(`session/resume ${sid}`);
			return resume.promise;
		}),
	};
	const initialize = vi.fn(async () => {
		log.push("initialize");
		await init.promise;
		initialized = true;
	});
	return { client, initialize, log, load, resume, init };
}

function start(
	c: ReturnType<typeof gatedClient>,
	extra: Record<string, unknown> = {},
) {
	let current = true;
	const onLoaded = vi.fn();
	const setIgnoreUpdates = vi.fn();
	const result = reconnectExistingSession({
		sessionId: "sess_B",
		cwd: "/vault",
		client: c.client,
		initialize: c.initialize,
		haveLocalHistory: () => true,
		onLoaded,
		setIgnoreUpdates,
		stillCurrent: () => current,
		...extra,
	} as Parameters<typeof reconnectExistingSession>[0]);
	return {
		result,
		onLoaded,
		setIgnoreUpdates,
		supersede: () => {
			current = false;
		},
	};
}

describe("I470 a superseded reconnect sends and binds nothing", () => {
	it("superseded while the agent starts → no session/load or resume, superseded", async () => {
		const c = gatedClient();
		const r = start(c);
		await flush();
		r.supersede();
		c.init.resolve();
		const result = await r.result;
		expect(c.log).toEqual(["initialize"]);
		expect(r.onLoaded).not.toHaveBeenCalled();
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("a resume that fails after the supersession → no fallback session/load", async () => {
		const c = gatedClient({ initialized: true, resumes: true });
		const r = start(c);
		await flush();
		r.supersede();
		c.resume.reject(new Error("resume failed"));
		const result = await r.result;
		expect(c.log).toEqual(["session/resume sess_B"]);
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("a resume that answers after the supersession → onLoaded not called", async () => {
		const c = gatedClient({ initialized: true, resumes: true });
		const r = start(c);
		await flush();
		r.supersede();
		c.resume.resolve({ sessionId: "sess_B" });
		const result = await r.result;
		expect(r.onLoaded).not.toHaveBeenCalled();
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("a load that answers after the supersession → onLoaded not called, suppression left to the owner", async () => {
		const c = gatedClient({ initialized: true });
		const r = start(c);
		await flush();
		expect(r.setIgnoreUpdates).toHaveBeenCalledWith(true);
		r.supersede();
		c.load.resolve({ sessionId: "sess_B", replayedConversationUpdates: 4 });
		const result = await r.result;
		expect(r.onLoaded).not.toHaveBeenCalled();
		expect(r.setIgnoreUpdates).not.toHaveBeenCalledWith(false);
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("a load that rejects after the supersession → superseded, not a classified failure", async () => {
		const c = gatedClient({ initialized: true });
		const r = start(c);
		await flush();
		r.supersede();
		c.load.reject(new Error("ACP connection closed"));
		const result = await r.result;
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("a helper record's held transcript isn't shown when the killed load rejects after the reset", async () => {
		const c = gatedClient({ initialized: true });
		const showRecord = vi.fn();
		const r = start(c, {
			helperRecordLoad: {
				held: [{ id: "m1", role: "user", content: [{ type: "text", text: "old" }], timestamp: new Date(0) }],
				onReplayStart: vi.fn(),
				showRecord,
			},
		});
		await flush();
		r.supersede();
		c.load.reject(new Error("ACP connection closed"));
		await r.result;
		expect(showRecord).not.toHaveBeenCalled();
	});

	it("a start that fails after the supersession → superseded", async () => {
		const c = gatedClient();
		const r = start(c);
		await flush();
		r.supersede();
		c.init.reject(new Error("spawn kiro-cli ENOENT"));
		const result = await r.result;
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("an attached (§2 Adopt) load that answers after the supersession → onLoaded not called", async () => {
		const c = gatedClient({ initialized: true });
		c.client.isAttached = () => true;
		const r = start(c);
		await flush();
		expect(c.log).toEqual(["session/load sess_B"]);
		r.supersede();
		c.load.resolve({ sessionId: "sess_B" });
		const result = await r.result;
		expect(r.onLoaded).not.toHaveBeenCalled();
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("an attached (§2 Adopt) load that rejects after the supersession → superseded", async () => {
		const c = gatedClient({ initialized: true });
		c.client.isAttached = () => true;
		const r = start(c);
		await flush();
		r.supersede();
		c.load.reject(new Error("ACP connection closed"));
		const result = await r.result;
		expect(r.onLoaded).not.toHaveBeenCalled();
		expect(result).toMatchObject({ ok: false, failure: "superseded" });
	});

	it("without stillCurrent the flow loads and binds as before", async () => {
		const c = gatedClient({ initialized: true });
		const r = start(c, { stillCurrent: undefined });
		await flush();
		c.load.resolve({ sessionId: "sess_B", replayedConversationUpdates: 4 });
		const result = await r.result;
		expect(r.onLoaded).toHaveBeenCalledTimes(1);
		expect(r.setIgnoreUpdates).toHaveBeenLastCalledWith(false);
		expect(result).toEqual({ ok: true, sessionId: "sess_B" });
	});
});

describe("I470 appliesInitCapabilities: a superseded start of another agent applies nothing", () => {
	it.each([
		["current start", true, "kiro", "claude", true],
		["superseded, same agent (same-agent pick)", false, "kiro", "kiro", true],
		["superseded, another agent (switch)", false, "kiro", "claude", false],
		["superseded, nothing started", false, null, "kiro", false],
	] as const)("%s → %s", (_label, current, startedAgentId, tabAgentId, expected) => {
		expect(
			appliesInitCapabilities({ stillCurrent: () => current, startedAgentId, tabAgentId }),
		).toBe(expected);
	});

	it("missing stillCurrent → applies (fork's start and eager init)", () => {
		expect(appliesInitCapabilities({ startedAgentId: "kiro", tabAgentId: "claude" })).toBe(true);
	});
});

describe("I470 useLazySession: a reset supersedes the kept-ID load", () => {
	type LoadFn = (id: string, stillCurrent?: () => boolean) => Promise<SessionAcquisitionResult>;

	function mount(overrides: Partial<UseLazySessionOptions> = {}) {
		const pending = deferred<SessionAcquisitionResult>();
		let received: (() => boolean) | undefined;
		const loadExistingSession = vi.fn(((_id: string, stillCurrent?: () => boolean) => {
			received = stillCurrent;
			return pending.promise;
		}) as LoadFn);
		const acquireNewSession = vi.fn(async () => ({ ok: true as const, sessionId: "sess_C" }));
		const onAcquisitionSuperseded = vi.fn();
		const options = {
			restoredSessionId: "sess_B",
			acquireNewSession,
			loadExistingSession,
			sendPrompt: vi.fn().mockResolvedValue(undefined),
			onAcquisitionSuperseded,
			...overrides,
		} as unknown as UseLazySessionOptions;
		const hook = renderHook(() => useLazySession(options));
		return { hook, pending, stillCurrent: () => received?.(), acquireNewSession, onAcquisitionSuperseded };
	}

	it("reset during the load: stillCurrent turns false, the owner releases suppression once, no fallback", async () => {
		const m = mount();
		act(() => {
			m.hook.result.current.recoverHistory();
		});
		await act(flush);
		expect(m.stillCurrent()).toBe(true);
		const lazy = m.hook.result.current as unknown as { isReconnecting: () => boolean };
		expect(lazy.isReconnecting()).toBe(true);
		act(() => {
			m.hook.result.current.reset();
		});
		expect(m.stillCurrent()).toBe(false);
		expect(m.onAcquisitionSuperseded).toHaveBeenCalledTimes(1);
		expect((m.hook.result.current as unknown as { isReconnecting: () => boolean }).isReconnecting()).toBe(false);
		await act(async () => {
			m.pending.resolve({ ok: false, error: new Error("closed"), failure: "transport" });
			await flush();
		});
		expect(m.acquireNewSession).not.toHaveBeenCalled();
	});

	it("a superseded load that answers late leaves a newer kept-ID load's isReconnecting true", async () => {
		const loads: Array<ReturnType<typeof deferred<SessionAcquisitionResult>>> = [];
		const options = {
			restoredSessionId: "sess_B",
			acquireNewSession: vi.fn(async () => ({ ok: true as const, sessionId: "sess_C" })),
			loadExistingSession: vi.fn(() => {
				const d = deferred<SessionAcquisitionResult>();
				loads.push(d);
				return d.promise;
			}),
			sendPrompt: vi.fn().mockResolvedValue(undefined),
		} as unknown as UseLazySessionOptions;
		const { result } = renderHook(() => useLazySession(options));
		const reconnecting = () => (result.current as unknown as { isReconnecting: () => boolean }).isReconnecting();
		act(() => {
			result.current.recoverHistory();
		});
		await act(flush);
		expect(loads).toHaveLength(1);
		// New chat: reset, then a fresh session; then it goes to sleep.
		await act(async () => {
			await result.current.acquireNow();
		});
		expect(result.current.sessionId).toBe("sess_C");
		act(() => {
			expect(result.current.release()).toBe(true);
		});
		// The next send reconnects on the kept ID.
		act(() => {
			result.current.onSendClick("hi");
		});
		await act(flush);
		expect(loads).toHaveLength(2);
		expect(reconnecting()).toBe(true);
		// The first, superseded load answers now.
		await act(async () => {
			loads[0].resolve({ ok: false, error: new Error("closed"), failure: "superseded" });
			await flush();
		});
		expect(reconnecting()).toBe(true);
	});

	it("isReconnecting is false during the typing debounce and during a fork", async () => {
		const typing = mount();
		act(() => {
			typing.hook.result.current.onComposerChange("h");
		});
		expect((typing.hook.result.current as unknown as { isReconnecting: () => boolean }).isReconnecting()).toBe(false);

		const fork = deferred<SessionAcquisitionResult>();
		const f = mount({
			restoredSessionId: null,
			forkFromSessionId: "sess_F",
			forkExistingSession: vi.fn(() => fork.promise),
		} as Partial<UseLazySessionOptions>);
		act(() => {
			f.hook.result.current.recoverHistory();
		});
		await act(flush);
		expect((f.hook.result.current as unknown as { isReconnecting: () => boolean }).isReconnecting()).toBe(false);
	});

	it("reset with nothing in flight → onAcquisitionSuperseded not called", () => {
		const m = mount();
		act(() => {
			m.hook.result.current.reset();
		});
		expect(m.onAcquisitionSuperseded).not.toHaveBeenCalled();
	});

	it("isReconnecting is false for a fresh tab's first session/new and for a restore's fallback session/new", async () => {
		const fresh = deferred<SessionAcquisitionResult>();
		const m = mount({
			restoredSessionId: null,
			acquireNewSession: vi.fn(() => fresh.promise),
		} as Partial<UseLazySessionOptions>);
		void act(() => {
			void m.hook.result.current.acquireNow();
		});
		await act(flush);
		expect((m.hook.result.current as unknown as { isReconnecting: () => boolean }).isReconnecting()).toBe(false);

		const fallbackNew = deferred<SessionAcquisitionResult>();
		const fallbackAcquire = vi.fn(() => fallbackNew.promise);
		const f = mount({ acquireNewSession: fallbackAcquire } as Partial<UseLazySessionOptions>);
		act(() => {
			f.hook.result.current.recoverHistory();
		});
		await act(flush);
		await act(async () => {
			f.pending.resolve({ ok: false, error: new Error("gone"), failure: "rejected" });
			await flush();
		});
		expect(fallbackAcquire).toHaveBeenCalledTimes(1);
		expect((f.hook.result.current as unknown as { isReconnecting: () => boolean }).isReconnecting()).toBe(false);
	});
});
