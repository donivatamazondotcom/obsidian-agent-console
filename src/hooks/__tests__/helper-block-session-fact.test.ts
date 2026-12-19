/**
 * The helper-sessions session fact ([[Obsidian System Prompt – helper sessions block]] T3,
 * I480): `ChatSession.statedTools` holds the tools Agent Console stated on
 * session/new, written with the sessionId and cleared by a load and by an
 * agent switch. `sendsHelperBlock` reads the session's own Local sessions
 * option when it has one, else `statedTools` (I480 T4).
 *
 * I479 T1: a composer session-tool pick is remembered for the agent only
 * on a successful user pick, never from a helper tab.
 *
 * Entered at the public hook API with only the ACP client port and the
 * settings port faked (R2, R4); asserts session state (R3).
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import { sendsHelperBlock } from "../../services/session-helpers";

const AGENT = "kiro-v3-custom";

function makeSettings(local: boolean | undefined) {
	let settings: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: "claude", displayName: "Claude" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [
			{
				id: AGENT, displayName: "Kiro V3", command: "kiro-cli", args: ["acp"], env: [], engine: "v3",
				// undefined: nothing stored, the I419 default (on).
				...(local === undefined ? {} : { kiroSessionTools: { local } }),
			},
		],
		lastUsedModels: {}, lastUsedModes: {}, lastUsedThoughtLevels: {},
	};
	return {
		getSnapshot: () => settings,
		updateSettings: vi.fn(async (patch: Record<string, unknown>) => {
			settings = { ...settings, ...patch };
		}),
	} as unknown as ISettingsAccess;
}

function makeClient(picksAsInputs: boolean) {
	const newSession = vi.fn(async () => ({ sessionId: "s1", configOptions: undefined }));
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(),
		acceptsInitialConfigPicks: () => picksAsInputs,
		newSession,
		getInitializeResult: () => null,
		setSessionConfigOption: vi.fn(async () => []),
		setSessionMode: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return { client, newSession };
}

function mount(local: boolean | undefined, picksAsInputs = true) {
	const { client, newSession } = makeClient(picksAsInputs);
	const hook = renderHook(() =>
		useAgentSession(client, makeSettings(local), "/cwd", () => {}, AGENT),
	);
	return { hook, newSession };
}

describe("statedTools session fact (T3, I480)", () => {
	it("is true for a V3 session created with Start helper sessions stated", async () => {
		const { hook, newSession } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd", expect.anything(), { local: true });
		expect(hook.result.current.session.sessionId).toBe("s1");
		expect(hook.result.current.session.statedTools).toEqual({ local: true });
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(true);
	});

	it("I419 T7: is true with no session tools stored (the default), so the first prompt carries the block", async () => {
		const { hook, newSession } = mount(undefined);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd", expect.anything(), { local: true });
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(true);
	});

	it("is false when the setting is off", async () => {
		const { hook } = mount(false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});

	it("is false when the agent doesn't take picks as inputs (nothing is stated)", async () => {
		const { hook, newSession } = mount(true, false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd");
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});

	it("a load clears it, even after a session that had it", async () => {
		const { hook } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(true);
		await act(async () => {
			await hook.result.current.updateSessionFromLoad("s2");
		});
		expect(hook.result.current.session.sessionId).toBe("s2");
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});

	it("an agent switch clears it", async () => {
		const { hook } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		act(() => {
			hook.result.current.setAgentWithoutSession(AGENT);
		});
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});
});

/** Kiro V3's Local sessions option as the session reports it. */
function localOption(value: "on" | "off") {
	return {
		id: "sessionToolsLocal",
		name: "Local sessions",
		type: "select",
		currentValue: value,
		options: [
			{ value: "on", name: "On" },
			{ value: "off", name: "Off" },
		],
	};
}

describe("I480 T4: a loaded session reports its own Local sessions value", () => {
	it("a load with Local sessions on gets the block decision from the option, not statedTools", async () => {
		const { hook } = mount(false);
		await act(async () => {
			await hook.result.current.updateSessionFromLoad(
				"s2",
				undefined,
				undefined,
				[localOption("on")] as never,
			);
		});
		expect(hook.result.current.session.statedTools).toBeUndefined();
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(true);
		expect(sendsHelperBlock(hook.result.current.session, true)).toBe(false);
	});
});

describe("I479 T1: composer session-tool picks are remembered for the agent", () => {
	function mountWithOptions(opts: { fails?: boolean; helper?: boolean } = {}) {
		const settings = makeSettings(undefined);
		const setSessionConfigOption = vi.fn(async (_s: string, id: string, value: string) => {
			if (opts.fails) throw new Error("rejected");
			return id === "sessionToolsLocal" ? [localOption(value as "on" | "off")] : [];
		});
		const client = {
			isInitialized: () => true,
			getCurrentAgentId: () => AGENT,
			initialize: vi.fn(),
			acceptsInitialConfigPicks: () => true,
			newSession: vi.fn(async () => ({ sessionId: "s1", configOptions: [localOption("on")] })),
			getInitializeResult: () => null,
			setSessionConfigOption,
			setSessionMode: vi.fn(async () => {}),
		} as unknown as AcpClient;
		const hook = renderHook(() =>
			useAgentSession(client, settings, "/cwd", () => {}, AGENT, undefined, undefined, undefined, () =>
				opts.helper === true,
			),
		);
		return { hook, settings };
	}

	const storedTools = (settings: ISettingsAccess) =>
		(settings.getSnapshot() as unknown as {
			customAgents: Array<{ kiroSessionTools?: Record<string, boolean> }>;
		}).customAgents[0].kiroSessionTools;

	it("turning Local sessions off in the composer stores local: false, and the next session states nothing", async () => {
		const { hook, settings } = mountWithOptions();
		await act(async () => {
			await hook.result.current.createSession();
		});
		await act(async () => {
			await hook.result.current.setConfigOption("sessionToolsLocal", "off");
		});
		expect(storedTools(settings)).toEqual({ local: false });
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});

	it("a rejected pick stores nothing", async () => {
		const { hook, settings } = mountWithOptions({ fails: true });
		await act(async () => {
			await hook.result.current.createSession();
		});
		await act(async () => {
			await hook.result.current.setConfigOption("sessionToolsLocal", "off");
		});
		expect(storedTools(settings)).toBeUndefined();
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(true);
	});

	it("a pick in a helper tab stores nothing", async () => {
		const { hook, settings } = mountWithOptions({ helper: true });
		await act(async () => {
			await hook.result.current.createSession();
		});
		await act(async () => {
			await hook.result.current.setConfigOption("sessionToolsLocal", "off");
		});
		expect(storedTools(settings)).toBeUndefined();
	});
});

describe("I479 T10: a released tab keeps its own session tools when it starts fresh", () => {
	it("a tab with Local sessions off, released and restarted, states no local while the agent's remembered pick is on", async () => {
		const settings = makeSettings(true);
		let call = 0;
		const newSession = vi.fn(async () => {
			call++;
			// The first session reports Local sessions off (turned off in this
			// tab without being remembered, e.g. on another device's pick).
			return { sessionId: `s${call}`, configOptions: call === 1 ? [localOption("off")] : undefined };
		});
		const client = {
			isInitialized: () => true,
			getCurrentAgentId: () => AGENT,
			initialize: vi.fn(),
			acceptsInitialConfigPicks: () => true,
			newSession,
			getInitializeResult: () => null,
			setSessionConfigOption: vi.fn(async () => []),
			setSessionMode: vi.fn(async () => {}),
			disconnect: vi.fn(async () => {}),
			whenTornDown: vi.fn(async () => {}),
		} as unknown as AcpClient;
		const hook = renderHook(() => useAgentSession(client, settings, "/cwd", () => {}, AGENT));
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenNthCalledWith(1, "/cwd", expect.anything(), { local: true });
		await act(async () => {
			await hook.result.current.releaseSession();
		});
		await act(async () => {
			await hook.result.current.createSession();
		});
		// Nothing stated: the released off removed local from the agent's on.
		expect((newSession.mock.calls[1] as unknown[]).length).toBe(2);
		expect(sendsHelperBlock(hook.result.current.session, false)).toBe(false);
	});
});
