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

	it("drops non-true values and unknown keys, and is undefined when nothing is on", () => {
		expect(readKiroSessionTools({ local: true, messaging: "yes", other: true })).toEqual({
			local: true,
		});
		expect(readKiroSessionTools({ awareness: false, local: 1 })).toBeUndefined();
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
	it("turning Find other sessions off keeps local and messaging", () => {
		expect(
			setKiroSessionTool({ awareness: true, local: true, messaging: true }, "awareness", false),
		).toEqual({ local: true, messaging: true });
	});

	it("turning one on adds only that key", () => {
		expect(setKiroSessionTool({ awareness: true }, "messaging", true)).toEqual({
			awareness: true,
			messaging: true,
		});
		expect(setKiroSessionTool(undefined, "local", true)).toEqual({ local: true });
	});

	it("is undefined once every key is off", () => {
		expect(setKiroSessionTool({ local: true }, "local", false)).toBeUndefined();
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
	it("sets kiroDeliveryLimit 200 when local is on", () => {
		const s = v3Settings();
		const agent = findAgentSettings(s, s.kiro.id)!;
		const config = buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault", { local: true });
		expect(config).toMatchObject({ kiroEngine: "v3", kiroDeliveryLimit: KIRO_HELPER_DELIVERY_LIMIT });
		expect(KIRO_HELPER_DELIVERY_LIMIT).toBe(200);
	});

	it("sets nothing without local", () => {
		const s = v3Settings();
		const agent = findAgentSettings(s, s.kiro.id)!;
		expect(
			buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault", { awareness: true, messaging: true }),
		).not.toHaveProperty("kiroDeliveryLimit");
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
	async function launch(tools: Record<string, true>) {
		const { renderHook, act } = await import("@testing-library/react");
		const { vi } = await import("vitest");
		const { useAgentSession } = await import("../../hooks/useAgentSession");
		const s = v3Settings({ kiro: { engine: "v3", kiroSessionTools: tools } });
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

	it("messaging alone is passed to session/new, with no cap", async () => {
		const { initialize, newSession } = await launch({ messaging: true });
		expect(initialize).toHaveBeenCalledWith(
			expect.not.objectContaining({ kiroDeliveryLimit: expect.anything() }),
		);
		expect(newSession).toHaveBeenCalledWith("/vault", expect.anything(), { messaging: true });
	});
});
