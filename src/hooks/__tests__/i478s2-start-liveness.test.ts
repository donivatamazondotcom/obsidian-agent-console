/**
 * I478 slice 2 §1–3: a start or a pick re-apply ends `ready` only while the
 * agent's process is initialized; a start superseded by a later start, New
 * chat, an agent switch or a close (the start counter moved on) ends
 * silently; a soft reload whose process ended during its re-apply fails
 * instead of reporting success.
 *
 * Seam (R2): the public `useAgentSession` API with only the ACP client port
 * faked (R4): its `isInitialized()` and the pending `set_config_option` are
 * controlled by the test, as a reaped process leaves them. Assertions on
 * session state, the banner and the values the fake agent receives (R3).
 * Literals (R5).
 *
 * Spec: [[I478 fix plan – slice 2 spec]] U21, U21c–e, U22 (hook), U23, U23c.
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

describe("I478 slice 2 U21: a start whose process ended during its pick restore fails", () => {
	it("ends in error with the agent-stopped banner, not ready", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let started!: Promise<string | null>;
		act(() => {
			started = result.current.a.createSession(AGENT);
		});
		await flush();
		expect(c.pending).toHaveLength(1);
		c.reap();
		let id: string | null = "unset";
		await act(async () => {
			await c.rejectPending();
			id = await started;
		});
		expect(id).toBeNull();
		expect(result.current.a.session.state).toBe("error");
		expect(result.current.errorInfo?.message).toContain("Test Agent stopped while the session was starting");
		expect(result.current.errorInfo?.suggestion).toBe("Your next message restarts it.");
		// Retry: a new process, a new session.
		await act(async () => {
			await result.current.a.createSession(AGENT);
		});
		expect(result.current.a.session.state).toBe("ready");
		expect(c.log.slice(-1)[0]).toMatch(/^set:s2:|^new:s2$/);
		expect(c.log).toContain("initialize");
	});

	it("U21c: a loss banner raised before the check stays", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let started!: Promise<string | null>;
		act(() => {
			started = result.current.a.createSession(AGENT);
		});
		await flush();
		const loss: ErrorInfo = { title: "Connection closed", message: "The connection to Test Agent closed: x." };
		act(() => result.current.setErrorInfo(loss));
		c.reap();
		await act(async () => {
			await c.rejectPending();
			await started;
		});
		expect(result.current.errorInfo).toBe(loss);
		expect(result.current.a.session.state).toBe("error");
	});

	it("U21d: the retry still applies the released tab's picks", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await act(async () => {
			await result.current.a.updateSessionFromLoad("s0", undefined, undefined, config("m-a", "high", "plan"));
		});
		s.pick(OTHER_TAB);
		await act(async () => {
			await result.current.a.releaseSession();
		});
		c.state.initialized = true;
		c.hold(true);
		let started!: Promise<string | null>;
		act(() => {
			started = result.current.a.createSession(AGENT);
		});
		await flush();
		c.reap();
		await act(async () => {
			await c.rejectPending();
			await started;
		});
		c.setSessionConfigOption.mockClear();
		await act(async () => {
			await result.current.a.createSession(AGENT);
		});
		const sent = c.setSessionConfigOption.mock.calls.map((x) => `${x[1]}=${x[2]}`);
		expect(sent).toContain("model=m-a");
		expect(sent).toContain("mode=plan");
	});
});

describe("I478 slice 2 U21e: a superseded start ends silently", () => {
	it("New chat (setAgentWithoutSession) during its restore: no banner, not error", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let started!: Promise<string | null>;
		act(() => {
			started = result.current.a.createSession(AGENT);
		});
		await flush();
		act(() => result.current.a.setAgentWithoutSession(AGENT));
		c.reap();
		let id: string | null = "unset";
		await act(async () => {
			await c.rejectPending();
			id = await started;
		});
		expect(id).toBeNull();
		expect(result.current.errorInfo).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
	});

	it("hard reload (closeSession) during its restore: no banner", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let started!: Promise<string | null>;
		act(() => {
			started = result.current.a.createSession(AGENT);
		});
		await flush();
		await act(async () => {
			const closing = result.current.a.closeSession();
			c.hold(false);
			await c.rejectPending();
			await closing;
			await started;
		});
		expect(result.current.errorInfo).toBeNull();
		expect(result.current.a.session.state).not.toBe("error");
	});

	it("same agent, the old start finishing after the new one is ready: the new id stays", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let oldStart!: Promise<string | null>;
		act(() => {
			oldStart = result.current.a.createSession(AGENT);
		});
		await flush();
		act(() => result.current.a.setAgentWithoutSession(AGENT));
		c.hold(false);
		await act(async () => {
			await result.current.a.createSession(AGENT);
		});
		expect(result.current.a.session.sessionId).toBe("s2");
		await act(async () => {
			await c.resolvePending();
			await oldStart;
		});
		expect(result.current.a.session.sessionId).toBe("s2");
		expect(result.current.a.session.state).toBe("ready");
	});

	it("an old start whose session/new fails after a switch writes no banner", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let release!: () => void;
		(c.client.newSession as ReturnType<typeof vi.fn>).mockImplementationOnce(
			() => new Promise((_r, rej) => (release = () => rej(new Error("ACP connection closed")))),
		);
		let oldStart!: Promise<string | null>;
		act(() => {
			oldStart = result.current.a.createSession(AGENT);
		});
		await flush();
		act(() => result.current.a.setAgentWithoutSession(AGENT));
		await act(async () => {
			release();
			await oldStart;
		});
		expect(result.current.errorInfo).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
	});
});

describe("I478 slice 2 U21e: a start superseded before its picks publish", () => {
	it("an old session/new that answers after a switch sends no set_config_option for its id", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let answer!: () => void;
		(c.client.newSession as ReturnType<typeof vi.fn>).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = () => resolve({ sessionId: "old", configOptions: config("m-b", "low", "default") });
				}),
		);
		let oldStart!: Promise<string | null>;
		act(() => {
			oldStart = result.current.a.createSession(AGENT);
		});
		await flush();
		act(() => result.current.a.setAgentWithoutSession(AGENT));
		let id: string | null = "unset";
		await act(async () => {
			answer();
			id = await oldStart;
		});
		expect(id).toBeNull();
		expect(c.log.filter((l) => l.startsWith("set:old:"))).toEqual([]);
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.errorInfo).toBeNull();
	});

	it("New chat on the same agent (restartSession) supersedes a start in its restore: the new id stays", async () => {
		const c = makeClient({ hold: true });
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		let oldStart!: Promise<string | null>;
		act(() => {
			oldStart = result.current.a.createSession(AGENT);
		});
		await flush();
		c.hold(false);
		await act(async () => {
			await result.current.a.restartSession(AGENT);
		});
		expect(result.current.a.session.sessionId).toBe("s2");
		await act(async () => {
			await c.resolvePending();
			await oldStart;
		});
		expect(result.current.a.session.sessionId).toBe("s2");
		expect(result.current.a.session.state).toBe("ready");
		expect(result.current.errorInfo).toBeNull();
	});
});

describe("I478 slice 2 U22 (hook): a re-apply whose process ended doesn't rebind", () => {
	it("returns false, keeps disconnected and no session id", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await act(async () => {
			await result.current.a.updateSessionFromLoad("s0", undefined, undefined, config("m-a", "high", "plan"));
		});
		act(() => {
			result.current.a.rearmPicks();
			result.current.a.markDetached();
		});
		c.hold(true);
		let load!: Promise<LoadApplyResult>;
		act(() => {
			load = result.current.a.updateSessionFromLoad("s0", undefined, undefined, config("m-b", "low", "default"));
		});
		await flush();
		c.reap();
		let ok: LoadApplyResult | undefined;
		await act(async () => {
			await c.rejectPending();
			ok = await load;
		});
		expect(ok).toBe("process-ended");
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
	});
});

describe("I478 slice 2 U23: a soft reload whose process ended during its re-apply fails", () => {
	it("throws, unbinds, and the retry re-applies the tab's picks (U23c)", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await act(async () => {
			await result.current.a.updateSessionFromLoad("s1", undefined, undefined, config("m-a", "high", "plan"));
		});
		s.pick(OTHER_TAB);
		// The reload's load answers; its re-apply then pends and the process ends.
		(c.client.loadSession as ReturnType<typeof vi.fn>).mockImplementationOnce(async (sid: string) => {
			c.hold(true);
			return { sessionId: sid, configOptions: config("m-b", "low", "default"), replayedConversationUpdates: 3 };
		});
		let reload!: Promise<unknown>;
		act(() => {
			reload = result.current.a.reloadSession(undefined, () => true).catch((e: unknown) => e);
		});
		await flush();
		await flush();
		expect(c.pending.length).toBeGreaterThan(0);
		c.reap();
		let outcome: unknown;
		await act(async () => {
			await c.rejectPending();
			outcome = await reload;
		});
		expect((outcome as Error).name).toBe("ProcessEndedError");
		expect(result.current.a.session.sessionId).toBeNull();
		expect(result.current.a.session.state).toBe("disconnected");
		// A pick before the next send doesn't call the dead client.
		c.setSessionConfigOption.mockClear();
		await act(async () => {
			await result.current.a.setConfigOption?.("model", "m-b");
		});
		expect(c.setSessionConfigOption).not.toHaveBeenCalled();
		// Retry: the reconnect re-applies the tab's picks.
		c.state.initialized = true;
		await act(async () => {
			await result.current.a.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		const sent = c.setSessionConfigOption.mock.calls.map((x) => `${x[1]}=${x[2]}`);
		expect(sent).toContain("model=m-a");
	});
});
