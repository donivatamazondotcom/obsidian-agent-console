/**
 * I478 slice 1 §4 (`rearmPicks`): a tab whose own agent process ended
 * reconnects in its own model, effort and mode (I325), not the agent's saved
 * picks. While a reconnect's pick re-apply is in flight, the picks it is
 * sending win over a session record the load hasn't updated yet
 * (`inFlightPicksRef`), and a restored tab's own mode survives an exit that
 * happens before any session consumed it. New chat forgets all of it.
 *
 * Seam (R2): the public `useAgentSession` API (`rearmPicks`, `markDetached`,
 * `updateSessionFromLoad`, `createSession`, `handleSessionUpdate`), with
 * only the ACP client port faked (R4). Assertions on the values the fake
 * agent receives and on session state (R3). Literals (R5).
 *
 * Spec: [[I478 fix plan – slice 1 spec]] U24–U27. Harness copied from the
 * I325 test.
 */

import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type {
	SessionConfigOption,
	SessionModeState,
	SessionModelState,
} from "../../types/session";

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

function makeClient(
	freshProcess: SessionConfigOption[] = config("m-b", "low", "default"),
	opts: { picksAsInputs?: boolean; failNewSession?: number; canResume?: boolean } = {},
) {
	let server: SessionConfigOption[] = freshProcess;
	let failures = opts.failNewSession ?? 0;
	const setSessionConfigOption = vi.fn(async (_s: string, id: string, value: string) => {
		server = server.map((o) => (o.id === id ? { ...o, currentValue: value } : o));
		return server;
	});
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(),
		acceptsInitialConfigPicks: () => opts.picksAsInputs === true,
		storesSessionConfig: () => false,
		newSession: vi.fn(async (_cwd: string, _inputs?: { modelId?: string; effortLevel?: string }) => {
			if (failures > 0) {
				failures--;
				throw new Error("agent exited during session/new");
			}
			server = freshProcess;
			return { sessionId: "s-new", configOptions: server };
		}),
		getInitializeResult: () =>
			opts.canResume
				? { capabilities: { restoresViaLoad: true, restoresViaResume: false } }
				: null,
		loadSession: vi.fn(async (sid: string) => {
			server = freshProcess;
			return { sessionId: sid, configOptions: server, replayedConversationUpdates: 3 };
		}),
		setSessionConfigOption,
		setSessionModel: vi.fn(async () => {}),
		setSessionMode: vi.fn(async () => {}),
		cancel: vi.fn(async () => {}),
		disconnect: vi.fn(async () => {}),
		whenTornDown: vi.fn(async () => {}),
		whenDeletesSettled: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return {
		client,
		setSessionConfigOption,
		/** Server-side state change, as a config_option_update reports it. */
		setServer: (next: SessionConfigOption[]) => {
			server = next;
		},
		newSession: client.newSession as ReturnType<typeof vi.fn>,
		setSessionModel: client.setSessionModel as ReturnType<typeof vi.fn>,
		setSessionMode: client.setSessionMode as ReturnType<typeof vi.fn>,
	};
}

const valueOf = (o: SessionConfigOption[] | undefined, category: string) =>
	o?.find((x) => x.category === category)?.currentValue;

const TAB: Picks = { model: "m-a", thought: "high", mode: "plan" };
const OTHER_TAB: Picks = { model: "m-b", thought: "low", mode: "default" };

function mount(
	c: ReturnType<typeof makeClient>,
	s: ReturnType<typeof makeSettings>,
	restoredModeId?: string,
) {
	return renderHook(() =>
		useAgentSession(c.client, s.access, "/cwd", () => {}, AGENT, undefined, restoredModeId),
	);
}


function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function connectInTabPicks(
	c: ReturnType<typeof makeClient>,
	s: ReturnType<typeof makeSettings>,
	result: ReturnType<typeof mount>["result"],
) {
	await act(async () => {
		await result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-a", "high", "plan"));
	});
	s.pick(OTHER_TAB);
	c.setSessionConfigOption.mockClear();
}

/** The own-process exit's session steps, in the tab's order. */
function exitSteps(result: ReturnType<typeof mount>["result"]) {
	act(() => {
		result.current.rearmPicks();
		result.current.markDetached();
	});
}

const sentValue = (c: ReturnType<typeof makeClient>, id: string) =>
	c.setSessionConfigOption.mock.calls.filter((x) => x[1] === id).map((x) => x[2]).pop();

describe("I478 U24: an own-process exit keeps the tab's picks for the reconnect", () => {
	it("config-option agent: the reconnect re-applies the tab's model, effort and mode", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await connectInTabPicks(c, s, result);
		exitSteps(result);
		expect(result.current.session.state).toBe("disconnected");
		await act(async () => {
			// The new process reports the agent's saved picks.
			await result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		expect(sentValue(c, "model")).toBe("m-a");
		expect(sentValue(c, "thought_level")).toBe("high");
		expect(sentValue(c, "mode")).toBe("plan");
	});

	it("legacy mode and model API", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await act(async () => {
			await result.current.updateSessionFromLoad("s1", legacyModes("plan"), legacyModels("m-a"));
		});
		s.pick(OTHER_TAB);
		exitSteps(result);
		await act(async () => {
			await result.current.updateSessionFromLoad("s1", legacyModes("default"), legacyModels("m-b"));
		});
		expect(c.setSessionMode).toHaveBeenLastCalledWith("s1", "plan");
		expect(c.setSessionModel).toHaveBeenLastCalledWith("s1", "m-a");
	});

	it("a reconnect whose load failed falls back to a new session in the tab's picks", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await connectInTabPicks(c, s, result);
		exitSteps(result);
		await act(async () => {
			await result.current.createSession(AGENT);
		});
		const opts = result.current.session.configOptions;
		expect(valueOf(opts, "model")).toBe("m-a");
		expect(valueOf(opts, "mode")).toBe("plan");
	});
});

describe("I478 U25: an exit during a reconnect's pick re-apply keeps the picks it was sending", () => {
	it("a restored tab keeps its own mode", async () => {
		const c = makeClient();
		const s = makeSettings(OTHER_TAB);
		const { result } = mount(c, s, "plan");
		const pending = deferred<SessionConfigOption[]>();
		c.setSessionConfigOption.mockImplementationOnce(() => pending.promise);
		let load!: Promise<unknown>;
		act(() => {
			// The restored tab's first load; the mode re-apply hangs.
			load = result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(c.setSessionConfigOption).toHaveBeenCalledWith("s1", "mode", "plan");
		exitSteps(result);
		await act(async () => {
			pending.reject(new Error("connection closed"));
			await load;
		});
		c.setSessionConfigOption.mockClear();
		c.setServer(config("m-b", "low", "default"));
		await act(async () => {
			await result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		expect(sentValue(c, "mode")).toBe("plan");
	});

	it("a released tab keeps the model it was re-applying, even after an update reporting the agent's", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await connectInTabPicks(c, s, result);
		act(() => {
			result.current.rearmPicks();
			result.current.markDetached();
		});
		const pending = deferred<SessionConfigOption[]>();
		c.setSessionConfigOption.mockImplementationOnce(() => pending.promise);
		let load!: Promise<unknown>;
		act(() => {
			load = result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		await act(async () => {
			await Promise.resolve();
		});
		// The load reports the agent's values before the re-apply answers.
		act(() => {
			result.current.handleSessionUpdate({
				type: "config_option_update",
				sessionId: "s1",
				configOptions: config("m-b", "low", "default"),
			});
		});
		exitSteps(result);
		await act(async () => {
			pending.reject(new Error("connection closed"));
			await load;
		});
		c.setSessionConfigOption.mockClear();
		// The new process reports its own state.
		c.setServer(config("m-b", "low", "default"));
		await act(async () => {
			await result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		expect(sentValue(c, "model")).toBe("m-a");
		expect(sentValue(c, "mode")).toBe("plan");
	});
});

describe("I478 U26: a restored tab whose process ended before any session keeps its mode", () => {
	it("the next load applies the tab's own mode", async () => {
		const c = makeClient();
		const s = makeSettings(OTHER_TAB);
		const { result } = mount(c, s, "plan");
		// Eager initialize ran with no session; the process then ends.
		exitSteps(result);
		await act(async () => {
			await result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		expect(sentValue(c, "mode")).toBe("plan");
	});

	it("a load that falls back to a new session also applies it", async () => {
		const c = makeClient();
		const s = makeSettings(OTHER_TAB);
		const { result } = mount(c, s, "plan");
		exitSteps(result);
		await act(async () => {
			await result.current.createSession(AGENT);
		});
		expect(valueOf(result.current.session.configOptions, "mode")).toBe("plan");
	});
});

describe("I478 U27: New chat during an in-flight re-apply forgets it", () => {
	it("the new chat's first session applies the agent's saved picks", async () => {
		const c = makeClient();
		const s = makeSettings(TAB);
		const { result } = mount(c, s);
		await connectInTabPicks(c, s, result);
		exitSteps(result);
		const pending = deferred<SessionConfigOption[]>();
		c.setSessionConfigOption.mockImplementationOnce(() => pending.promise);
		let load!: Promise<unknown>;
		act(() => {
			load = result.current.updateSessionFromLoad("s1", undefined, undefined, config("m-b", "low", "default"));
		});
		await act(async () => {
			await Promise.resolve();
		});
		act(() => result.current.setAgentWithoutSession(AGENT));
		// The new chat's process ends while idle, before its first session
		// (the old re-apply still pending: its intent must not carry over).
		exitSteps(result);
		c.setSessionConfigOption.mockClear();
		await act(async () => {
			await result.current.createSession(AGENT);
		});
		// Read before the old re-apply settles (its late finish is slice 2).
		const opts = result.current.session.configOptions;
		expect(valueOf(opts, "model")).toBe("m-b");
		expect(valueOf(opts, "mode")).toBe("default");
		expect(sentValue(c, "mode")).toBeUndefined();
		await act(async () => {
			pending.reject(new Error("connection closed"));
			await load;
		});
	});
});
