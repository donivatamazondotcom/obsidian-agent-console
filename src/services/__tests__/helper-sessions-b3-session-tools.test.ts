/**
 * [[Agent-Spawned Sessions]] b3 commit 14 (§ Slice (a) Storage and Wire,
 * T2, T3): the saved session tools now carry all three switches, and they
 * reach `session/new` and the launch's message cap from saved settings
 * alone. b2's dev override is gone.
 *
 * - `readKiroSessionTools` keeps `true` for `awareness`, `local` and
 *   `messaging` and drops everything else.
 * - `resolveAgentSessionTools` returns the saved switches for a V3 Kiro
 *   agent (built-in, or a custom kiro-cli agent) and nothing otherwise.
 * - `setKiroSessionTool` writes one key and drops the field only when every
 *   key is off (turning "Find other sessions" off keeps the others).
 * - `kiroV3SessionMeta` states each enabled switch, `messaging` included.
 * - `buildAgentConfigWithApiKey` sets the §4 cap when `local` is on.
 * - `useAgentSession` passes the tools to `session/new` when any is on.
 *
 * Seam (R2): the public resolvers and the hook's `createSession`; only the
 * ACP client is faked (R4). Expected values are written out (R5).
 */
import { describe, it, expect } from "vitest";
import {
	buildAgentConfigWithApiKey,
	findAgentSettings,
	resolveAgentSessionTools,
	setKiroSessionTool,
} from "../session-helpers";
import {
	normalizeRawSettings,
	DEFAULT_SETTINGS,
	readKiroSessionTools,
} from "../settings-normalizer";
import { kiroV3SessionMeta, KIRO_HELPER_DELIVERY_LIMIT } from "../../acp/kiro-v3";
import { SettingsService } from "../settings-service";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import type { AgentConfig } from "../../acp/acp-client";

const idKey = (_d: string, _f: string, current: string) => current;

function v3Settings(raw: Record<string, unknown> = {}) {
	return normalizeRawSettings(
		{ kiro: { engine: "v3", ...(raw.kiro as object) }, kiroEngineDefaultMigrated: true, ...raw },
		DEFAULT_SETTINGS,
		idKey,
	);
}

describe("readKiroSessionTools (T2)", () => {
	it("keeps true values for the three switches", () => {
		expect(readKiroSessionTools({ awareness: true, local: true, messaging: true })).toEqual({
			awareness: true,
			local: true,
			messaging: true,
		});
	});

	it("drops non-boolean values and unknown keys, and is undefined when no key is a boolean (I419)", () => {
		expect(readKiroSessionTools({ local: true, messaging: "yes", other: true })).toEqual({
			local: true,
		});
		expect(readKiroSessionTools({ awareness: false, local: 1 })).toEqual({ awareness: false });
		expect(readKiroSessionTools({ local: 1 })).toBeUndefined();
		expect(readKiroSessionTools(["local"])).toBeUndefined();
	});

	it("survives a settings load for the built-in and a custom agent", () => {
		const s = v3Settings({
			kiro: { engine: "v3", kiroSessionTools: { local: true, messaging: true } },
			customAgents: [
				{ id: "k2", displayName: "K2", command: "kiro-cli", args: [], env: [], kiroSessionTools: { messaging: true } },
			],
		});
		expect(s.kiro.kiroSessionTools).toEqual({ local: true, messaging: true });
		expect(s.customAgents[0].kiroSessionTools).toEqual({ messaging: true });
	});
});

describe("resolveAgentSessionTools from saved settings", () => {
	it("a saved local value turns helpers on for a V3 agent", () => {
		const s = v3Settings({ kiro: { engine: "v3", kiroSessionTools: { local: true } } });
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({ local: true });
	});

	it("returns all three when all are saved", () => {
		const s = v3Settings({
			kiro: { engine: "v3", kiroSessionTools: { awareness: true, local: true, messaging: true } },
		});
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({
			awareness: true,
			local: true,
			messaging: true,
		});
	});

	it("returns nothing for a V2 agent", () => {
		const s = normalizeRawSettings(
			{ kiro: { engine: "v2", kiroSessionTools: { local: true } }, kiroEngineDefaultMigrated: true },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({});
	});

	it("returns nothing for a custom agent whose command isn't kiro-cli", () => {
		const s = v3Settings({
			customAgents: [
				{ id: "c1", displayName: "C", command: "claude", args: [], env: [], engine: "v3", kiroSessionTools: { local: true } },
			],
		});
		expect(resolveAgentSessionTools(s, "c1")).toEqual({});
	});
});

describe("setKiroSessionTool (T3)", () => {
	it("turning Find other sessions off stores false and keeps local and messaging (I419)", () => {
		expect(
			setKiroSessionTool({ awareness: true, local: true, messaging: true }, "awareness", false),
		).toEqual({ awareness: false, local: true, messaging: true });
	});

	it("turning one on adds only that key", () => {
		expect(setKiroSessionTool({ awareness: true }, "messaging", true)).toEqual({
			awareness: true,
			messaging: true,
		});
		expect(setKiroSessionTool(undefined, "local", true)).toEqual({ local: true });
	});

	it("stores false once a key is turned off, never undefined (I419)", () => {
		expect(setKiroSessionTool({ local: true }, "local", false)).toEqual({ local: false });
	});
});

describe("kiroV3SessionMeta with the three switches", () => {
	const cfg: AgentConfig = {
		id: "kiro-cli",
		displayName: "Kiro CLI",
		command: "kiro-cli",
		args: ["acp"],
		workingDirectory: "/vault",
		kiroEngine: "v3",
	};

	it("states messaging.enabled on session/new", () => {
		expect(kiroV3SessionMeta(cfg, {}, { messaging: true })).toEqual({
			_meta: { kiro: { settings: { sessionTools: { messaging: { enabled: true } } } } },
		});
	});

	it("states all three when all are on", () => {
		expect(kiroV3SessionMeta(cfg, {}, { awareness: true, local: true, messaging: true })).toEqual({
			_meta: {
				kiro: {
					settings: {
						sessionTools: {
							awareness: { enabled: true },
							local: { enabled: true },
							messaging: { enabled: true },
						},
					},
				},
			},
		});
	});
});

describe("buildAgentConfigWithApiKey's message cap", () => {
	it("I480 D6: every V3 launch sets kiroDeliveryLimit 200", () => {
		const s = v3Settings();
		const agent = findAgentSettings(s, s.kiro.id)!;
		const config = buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault");
		expect(config).toMatchObject({ kiroEngine: "v3", kiroDeliveryLimit: KIRO_HELPER_DELIVERY_LIMIT });
		expect(KIRO_HELPER_DELIVERY_LIMIT).toBe(200);
	});

	it("a V2 launch sets no cap", () => {
		const s = v3Settings({ kiro: { engine: "v2" } });
		const agent = findAgentSettings(s, s.kiro.id)!;
		expect(buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault")).not.toHaveProperty(
			"kiroDeliveryLimit",
		);
	});
});

describe("b2's dev override is removed", () => {
	it("SettingsService has no override", () => {
		const initial: AgentClientPluginSettings = {
			...DEFAULT_SETTINGS,
			savedSessions: [],
			perLeafTabStates: [],
		};
		const plugin = { settings: initial, saveSettings: async () => {} };
		const svc = new SettingsService(initial, plugin as unknown as AgentClientPlugin);
		expect("getDevSessionToolsOverride" in svc).toBe(false);
		expect("setDevSessionToolsOverride" in svc).toBe(false);
	});
});

describe("useAgentSession launches with the saved tools (live wiring)", () => {
	async function launch(tools?: Record<string, boolean>) {
		const { renderHook, act } = await import("@testing-library/react");
		const { vi } = await import("vitest");
		const { useAgentSession } = await import("../../hooks/useAgentSession");
		// No tools given: DEFAULT_SETTINGS as a new user has them (built-in Kiro
		// on the Default engine, nothing stored; I419 T6).
		const s = tools
			? v3Settings({ kiro: { engine: "v3", kiroSessionTools: tools } })
			: normalizeRawSettings({ kiroEngineDefaultMigrated: true }, DEFAULT_SETTINGS, idKey);
		const initialize = vi.fn(async () => ({}));
		const newSession = vi.fn(async () => ({ sessionId: "S1" }));
		const agentClient = {
			isInitialized: () => false,
			getCurrentAgentId: () => null,
			initialize,
			newSession,
			acceptsInitialConfigPicks: () => true,
			getInitializeResult: () => ({ capabilities: {}, kiroEngine: "v3" }),
			setSessionConfigOption: vi.fn(async () => []),
		};
		const access = { getSnapshot: () => s, updateSettings: vi.fn(async () => {}) };
		const { result } = renderHook(() =>
			useAgentSession(agentClient as never, access as never, "/vault", () => {}, s.kiro.id),
		);
		await act(async () => {
			await result.current.createSession(s.kiro.id);
		});
		return { initialize, newSession };
	}

	it("a saved local initializes with the cap and states local on session/new", async () => {
		const { initialize, newSession } = await launch({ local: true });
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ kiroDeliveryLimit: 200 }));
		expect(newSession).toHaveBeenCalledWith("/vault", expect.anything(), { local: true });
	});

	it("I419 T6: with nothing stored, the Default-engine Kiro states local and gets the cap", async () => {
		const { initialize, newSession } = await launch();
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ kiroDeliveryLimit: 200 }));
		expect(newSession).toHaveBeenCalledWith("/vault", expect.anything(), { local: true });
	});

	it("I419: with local stored off, nothing is stated; the cap stays (I480 D6)", async () => {
		const { initialize, newSession } = await launch({ local: false });
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ kiroDeliveryLimit: 200 }));
		expect((newSession.mock.calls[0] as unknown[]).length).toBe(2);
	});

	it("I479 T2: a remembered Conductor pick is stated on session/new", async () => {
		const { newSession } = await launch({ conductor: true });
		expect(newSession).toHaveBeenCalledWith("/vault", expect.anything(), {
			local: true,
			conductor: true,
		});
	});

	it("messaging alone (local off) is passed to session/new, with the cap (I480 D6)", async () => {
		const { initialize, newSession } = await launch({ local: false, messaging: true });
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ kiroDeliveryLimit: 200 }));
		expect(newSession).toHaveBeenCalledWith("/vault", expect.anything(), { messaging: true });
	});
});
