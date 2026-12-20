/**
 * I502: a pick re-apply after a lazy load or fork (`updateSessionFromLoad`)
 * that a same-agent New chat (`restartSession`) supersedes during its
 * `set_config_option` round trip must not rebind the old session id.
 *
 * Seam (R2): the public `useAgentSession` API with only the ACP client port
 * faked (R4); the pending `set_config_option` is controlled by the test.
 * Assertions on session state (R3). Literals (R5).
 *
 * Spec: [[I502 fix plan – spec]] U1–U9.
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { useAgentSession, type LoadApplyResult } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { ErrorInfo } from "../../types/errors";
import type { SessionConfigOption, SessionModeState, SessionModelState } from "../../types/session";

const AGENT = "test-agent";

const option = (
	category: "model" | "thought_level" | "mode",
	current: string,
	values: string[],
): SessionConfigOption => ({
	id: category,
	name: category,
	category,
	type: "select",
	currentValue: current,
	options: values.map((value) => ({ value, name: value })),
});

/** A config-option agent's full snapshot. */
const config = (model: string, thought: string, mode: string) => [
	option("model", model, ["m-a", "m-b"]),
	option("thought_level", thought, ["low", "high"]),
	option("mode", mode, ["default", "plan"]),
];

const legacyModes = (current: string): SessionModeState => ({
	currentModeId: current,
	availableModes: [
		{ id: "default", name: "Manual" },
		{ id: "plan", name: "Plan Mode" },
	],
});
const legacyModels = (current: string): SessionModelState => ({
	currentModelId: current,
	availableModels: [
		{ modelId: "m-a", name: "Model A" },
		{ modelId: "m-b", name: "Model B" },
	],
});

interface Picks {
	model: string;
	thought: string;
	mode: string;
}

function makeSettings(picks: Picks) {
	let settings: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: "claude", displayName: "Claude" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [
			{ id: AGENT, displayName: "Test Agent", command: "test-cli", args: [], env: [] },
		],
		lastUsedModels: {},
		lastUsedModes: {},
		lastUsedThoughtLevels: {},
	};
	/** The agent's saved picks, as another tab would leave them. */
	const pick = (p: Picks) => {
		settings = {
			...settings,
			lastUsedModels: { [AGENT]: p.model },
			lastUsedThoughtLevels: { [AGENT]: p.thought },
			lastUsedModes: { [AGENT]: p.mode },
		};
	};
	pick(picks);
	const updateSettings = vi.fn(async (patch: Record<string, unknown>) => {
		settings = { ...settings, ...patch };
	});
	return {
		access: { getSnapshot: () => settings, updateSettings } as unknown as ISettingsAccess,
		pick,
		updateSettings,
	};
}

const valueOf = (o: SessionConfigOption[] | undefined, category: string) =>
	o?.find((x) => x.category === category)?.currentValue;

const TAB: Picks = { model: "m-a", thought: "high", mode: "plan" };
const OTHER_TAB: Picks = { model: "m-b", thought: "low", mode: "default" };



type Pending = { resolve: (o: SessionConfigOption[]) => void; reject: (e: unknown) => void };

function makeClient(opts: { hold?: boolean } = {}) {
	const state = { initialized: true, hold: opts.hold ?? false };
	let server: SessionConfigOption[] = config("m-b", "low", "default");
	const pending: Pending[] = [];
	const log: string[] = [];
	let n = 0;
	const setSessionConfigOption = vi.fn((sid: string, id: string, value: string) => {
		log.push(`set:${sid}:${id}=${value}`);
		if (state.hold) {
			return new Promise<SessionConfigOption[]>((resolve, reject) => pending.push({ resolve, reject }));
		}
		if (!state.initialized) return Promise.reject(new Error("Connection not initialized. Call initialize() first."));
		server = server.map((o) => (o.id === id ? { ...o, currentValue: value } : o));
		return Promise.resolve(server);
	});
	const client = {
		isInitialized: () => state.initialized,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(async () => {
			log.push("initialize");
			state.initialized = true;
			return null;
		}),
		acceptsInitialConfigPicks: () => false,
		storesSessionConfig: () => false,
		takesSystemPrompt: () => false,
		newSession: vi.fn(async () => {
			if (!state.initialized) throw new Error("ACP connection closed");
			n += 1;
			log.push(`new:s${n}`);
			server = config("m-b", "low", "default");
			return { sessionId: `s${n}`, configOptions: server };
		}),
		getInitializeResult: () => ({ capabilities: { restoresViaLoad: true, restoresViaResume: false } }),
		loadSession: vi.fn(async (sid: string) => {
			log.push(`load:${sid}`);
			server = config("m-b", "low", "default");
			return { sessionId: sid, configOptions: server, replayedConversationUpdates: 3 };
		}),
		setSessionConfigOption,
		setSessionModel: vi.fn(async () => {}),
		setSessionMode: vi.fn(async () => {}),
		cancel: vi.fn(async () => {}),
		disconnect: vi.fn(async () => {
			state.initialized = false;
		}),
		whenTornDown: vi.fn(async () => {}),
		whenDeletesSettled: vi.fn(async () => {}),
		closeSession: vi.fn(async () => {}),
	} as unknown as AcpClient;
	/** The process ends: the client reads uninitialized; pending requests reject. */
	const reap = () => {
		state.initialized = false;
		state.hold = false;
	};
	const rejectPending = async () => {
		for (const p of pending.splice(0)) p.reject(new Error("ACP connection closed"));
		await Promise.resolve();
	};
	const resolvePending = async () => {
		for (const p of pending.splice(0)) p.resolve(server);
		await Promise.resolve();
	};
	return { client, state, log, pending, reap, rejectPending, resolvePending, setSessionConfigOption, hold: (h: boolean) => (state.hold = h) };
}

function mount(c: ReturnType<typeof makeClient>, s: ReturnType<typeof makeSettings>, restoredModeId?: string) {
	return renderHook(() => {
		const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);
		const a = useAgentSession(c.client, s.access, "/cwd", setErrorInfo, AGENT, undefined, restoredModeId);
		return { a, errorInfo, setErrorInfo };
	});
}

async function flush() {
	await act(async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});
}


const fn = (c: ReturnType<typeof makeClient>, name: string) =>
	(c.client as unknown as Record<string, ReturnType<typeof vi.fn>>)[name];

/** A promise the test resolves. */
function gate<T = void>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

/** Bind `sid` as the tab's live session, with the tab's picks applied. */
async function bindLive(r: { current: { a: ReturnType<typeof useAgentSession> } }, sid: string) {
	await act(async () => {
		await r.current.a.updateSessionFromLoad(sid, undefined, undefined, config("m-a", "high", "plan"));
	});
}

describe("I502 U1/U2: a re-apply superseded by a same-agent New chat doesn't rebind", () => {
	it("U1 restartSession: the composer stays on the New chat's session", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let load!: Promise<LoadApplyResult>;
		act(() => {
			load = result.current.a.updateSessionFromLoad("s-old", undefined, undefined, config("m-b", "low", "default"));
		});
		await flush();
		expect(c.pending.length).toBe(1);
		c.hold(false);
		await act(async () => {
			await result.current.a.restartSession(AGENT);
		});
		expect(result.current.a.session.sessionId).toBe("s1");
		let outcome: LoadApplyResult | undefined;
		await act(async () => {
			await c.resolvePending();
			outcome = await load;
		});
		expect(outcome).toBe("superseded");
		expect(result.current.a.session.sessionId).toBe("s1");
		expect(result.current.a.session.state).toBe("ready");
		expect(result.current.errorInfo).toBeNull();
	});

	it("U2 setAgentWithoutSession (the New chat button): stays unbound; the next start sends the saved picks", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		// The released tab ran on TAB's picks; its reconnect re-applies them.
		await bindLive(result, "s-old");
		act(() => {
			result.current.a.rearmPicks();
			result.current.a.markDetached();
		});
		s.pick(OTHER_TAB);
		c.hold(true);
		let load!: Promise<LoadApplyResult>;
		act(() => {
			load = result.current.a.updateSessionFromLoad("s-old", undefined, undefined, config("m-b", "low", "default"));
		});
		await flush();
		expect(c.pending.length).toBe(1);
		act(() => {
			result.current.a.setAgentWithoutSession(AGENT);
		});
		c.hold(false);
		let outcome: LoadApplyResult | undefined;
		await act(async () => {
			await c.resolvePending();
			outcome = await load;
		});
		expect(outcome).toBe("superseded");
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
		// The New chat's first start: no set_config_option for s-old, and its
		// picks are the agent's saved ones (OTHER_TAB matches the fresh
		// snapshot, so none are sent at all).
		c.setSessionConfigOption.mockClear();
		await act(async () => {
			await result.current.a.createSession(AGENT);
		});
		expect(result.current.a.session.sessionId).toBe("s1");
		expect(c.setSessionConfigOption.mock.calls.map((x) => x[0])).not.toContain("s-old");
		expect(c.setSessionConfigOption).not.toHaveBeenCalled();
	});
});

describe("I502 U3/U4/U9: a soft reload superseded during its re-apply ends silently", () => {
	/** A soft reload of s-live whose re-apply pends. */
	async function reloadWithHeldReapply(stillCurrent: () => boolean = () => true) {
		const c = makeClient();
		const s = makeSettings(TAB);
		const r = mount(c, s);
		await bindLive(r.result, "s-live");
		s.pick(OTHER_TAB);
		fn(c, "loadSession").mockImplementationOnce(async (sid: string) => {
			c.hold(true);
			return { sessionId: sid, configOptions: config("m-b", "low", "default"), replayedConversationUpdates: 3 };
		});
		let reload!: Promise<unknown>;
		act(() => {
			reload = r.result.current.a.reloadSession(undefined, () => true, stillCurrent).catch((e: unknown) => e);
		});
		await flush();
		await flush();
		expect(c.pending.length).toBeGreaterThan(0);
		return { c, s, ...r, reload };
	}

	it("U3 New chat during the re-apply: resolves superseded, the tab stays as New chat left it", async () => {
		const { c, result, reload } = await reloadWithHeldReapply();
		act(() => {
			result.current.a.setAgentWithoutSession(AGENT);
		});
		c.hold(false);
		let outcome: unknown;
		await act(async () => {
			await c.resolvePending();
			outcome = await reload;
		});
		expect(outcome).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
	});

	it("U4 a New chat that respawns: superseded, not ProcessEndedError", async () => {
		const { c, result, reload } = await reloadWithHeldReapply();
		act(() => {
			result.current.a.setAgentWithoutSession(AGENT);
		});
		c.reap();
		let outcome: unknown;
		await act(async () => {
			await c.rejectPending();
			outcome = await reload;
		});
		expect(outcome).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(result.current.a.session.sessionId).toBeNull();
	});

	it("U4 (hook) a re-apply superseded by a respawning New chat reports superseded", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let load!: Promise<LoadApplyResult>;
		act(() => {
			load = result.current.a.updateSessionFromLoad("s-old", undefined, undefined, config("m-b", "low", "default"));
		});
		await flush();
		act(() => {
			result.current.a.setAgentWithoutSession(AGENT);
		});
		c.reap();
		let outcome: LoadApplyResult | undefined;
		await act(async () => {
			await c.rejectPending();
			outcome = await load;
		});
		expect(outcome).toBe("superseded");
	});

	it("U9 an attach (the caller's stillCurrent turns false) during the re-apply: not bound to s-live", async () => {
		let attached = false;
		const { c, result, reload } = await reloadWithHeldReapply(() => !attached);
		attached = true;
		act(() => {
			result.current.a.markDetached();
		});
		c.hold(false);
		let outcome: unknown;
		await act(async () => {
			await c.resolvePending();
			outcome = await reload;
		});
		expect(outcome).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
	});
});

describe("I502 U6/U7: a New chat during the soft reload's earlier awaits", () => {
	for (const storesOwn of [true, false]) {
		it(`U6 session/load held (storesSessionConfig ${storesOwn}): superseded, nothing re-applied for s-live`, async () => {
			const c = makeClient();
			const s = makeSettings(TAB);
			(c.client as unknown as { storesSessionConfig: () => boolean }).storesSessionConfig = () => storesOwn;
			const { result } = mount(c, s);
			await bindLive(result, "s-live");
			const loadGate = gate();
			fn(c, "loadSession").mockImplementationOnce(async (sid: string) => {
				await loadGate.promise;
				return { sessionId: sid, configOptions: config("m-b", "low", "default"), replayedConversationUpdates: 3 };
			});
			let reload!: Promise<unknown>;
			act(() => {
				reload = result.current.a.reloadSession(undefined, () => true).catch((e: unknown) => e);
			});
			await flush();
			expect(fn(c, "loadSession")).toHaveBeenCalledWith("s-live", expect.anything(), undefined);
			act(() => {
				result.current.a.setAgentWithoutSession(AGENT);
			});
			c.setSessionConfigOption.mockClear();
			let outcome: unknown;
			await act(async () => {
				loadGate.resolve();
				outcome = await reload;
			});
			expect(outcome).toEqual({ resumed: false, reason: "superseded", sessionId: null });
			expect(result.current.a.session.sessionId).toBeNull();
			expect(result.current.a.session.state).toBe("disconnected");
			expect(c.setSessionConfigOption).not.toHaveBeenCalled();
		});
	}

	it("U7 whenTornDown held: after New chat the reload makes no further client call", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await bindLive(result, "s-live");
		const torn = gate();
		fn(c, "whenTornDown").mockImplementationOnce(() => torn.promise);
		let reload!: Promise<unknown>;
		act(() => {
			reload = result.current.a.reloadSession(undefined, () => true).catch((e: unknown) => e);
		});
		await flush();
		act(() => {
			result.current.a.setAgentWithoutSession(AGENT);
		});
		const inits = fn(c, "initialize").mock.calls.length;
		let outcome: unknown;
		await act(async () => {
			torn.resolve();
			outcome = await reload;
		});
		expect(outcome).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(fn(c, "initialize").mock.calls.length).toBe(inits);
		expect(fn(c, "loadSession")).not.toHaveBeenCalled();
		expect(fn(c, "newSession")).not.toHaveBeenCalled();
	});
});

describe("I502 U5/U8: the three results", () => {
	it("U5 bound: no supersede, process alive", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let outcome: LoadApplyResult | undefined;
		await act(async () => {
			outcome = await result.current.a.updateSessionFromLoad("s-x", undefined, undefined, config("m-b", "low", "default"));
		});
		expect(outcome).toBe("bound");
		expect(result.current.a.session.sessionId).toBe("s-x");
		expect(result.current.a.session.state).toBe("ready");
	});

	it("U8 a caller check that is false at entry: superseded, no writes, no ACP calls", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		const failed: ErrorInfo = { title: "Session Creation Failed", message: "x" };
		act(() => {
			result.current.setErrorInfo(failed);
		});
		let outcome: LoadApplyResult | undefined;
		await act(async () => {
			outcome = await result.current.a.updateSessionFromLoad(
				"s-x", undefined, undefined, config("m-b", "low", "default"), undefined, () => false,
			);
		});
		expect(outcome).toBe("superseded");
		expect(c.setSessionConfigOption).not.toHaveBeenCalled();
		expect(result.current.errorInfo).toBe(failed);
		expect(result.current.a.session.sessionId).toBeNull();
		// No old picks armed: a rearm then a start re-applies nothing from s-x's load.
		act(() => {
			result.current.a.rearmPicks();
		});
		await act(async () => {
			await result.current.a.createSession(AGENT);
		});
		const sent = c.setSessionConfigOption.mock.calls.map((x) => `${x[1]}=${x[2]}`);
		expect(sent).toEqual(["model=m-a", "thought_level=high", "mode=plan"]);
	});
});
