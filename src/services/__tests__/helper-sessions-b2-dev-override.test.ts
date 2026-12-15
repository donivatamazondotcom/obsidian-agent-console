/**
 * [[Agent-Spawned Sessions]] b2 step 5 (Delivery plan): the dev-only
 * override that turns helpers on for the b2 smoke, and the message cap it
 * brings to every launch path (T1b, sent on `initialize`).
 *
 * - `resolveAgentSessionTools` takes the override as a third argument and
 *   returns `local` on a V3 agent; saved settings still can't turn it on.
 * - `kiroV3SessionMeta` states `sessionTools.local.enabled` on `session/new`.
 * - `buildAgentConfigWithApiKey` sets `kiroDeliveryLimit: 200` when the
 *   resolved tools have `local`, and nothing otherwise.
 * - `SettingsService` holds the override in memory, never in `data.json`.
 */
import { describe, it, expect } from "vitest";
import {
	buildAgentConfigWithApiKey,
	findAgentSettings,
	resolveAgentSessionTools,
} from "../session-helpers";
import { normalizeRawSettings, DEFAULT_SETTINGS } from "../settings-normalizer";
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

describe("resolveAgentSessionTools with the dev override", () => {
	it("returns local on a V3 agent when the override sets it", () => {
		const s = v3Settings();
		expect(resolveAgentSessionTools(s, s.kiro.id, { local: true })).toEqual({ local: true });
	});

	it("keeps awareness beside it", () => {
		const s = v3Settings({ kiro: { engine: "v3", kiroSessionTools: { awareness: true } } });
		expect(resolveAgentSessionTools(s, s.kiro.id, { local: true })).toEqual({
			awareness: true,
			local: true,
		});
	});

	it("returns nothing for a V2 agent", () => {
		const s = normalizeRawSettings(
			{ kiro: { engine: "v2" }, kiroEngineDefaultMigrated: true },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(resolveAgentSessionTools(s, s.kiro.id, { local: true })).toEqual({});
	});

	it("a saved local value still can't turn helpers on", () => {
		const s = v3Settings({ kiro: { engine: "v3", kiroSessionTools: { local: true } } });
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({});
	});
});

describe("kiroV3SessionMeta with local", () => {
	const cfg: AgentConfig = {
		id: "kiro-cli",
		displayName: "Kiro CLI",
		command: "kiro-cli",
		args: ["acp"],
		workingDirectory: "/vault",
		kiroEngine: "v3",
	};

	it("states local.enabled on session/new", () => {
		expect(kiroV3SessionMeta(cfg, {}, { local: true })).toEqual({
			_meta: { kiro: { settings: { sessionTools: { local: { enabled: true } } } } },
		});
	});

	it("states both when both are on", () => {
		expect(kiroV3SessionMeta(cfg, {}, { awareness: true, local: true })).toEqual({
			_meta: {
				kiro: {
					settings: {
						sessionTools: { awareness: { enabled: true }, local: { enabled: true } },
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
			buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault", { awareness: true }),
		).not.toHaveProperty("kiroDeliveryLimit");
		expect(buildAgentConfigWithApiKey(s, agent, s.kiro.id, "/vault")).not.toHaveProperty(
			"kiroDeliveryLimit",
		);
	});
});

describe("SettingsService keeps the override in memory", () => {
	it("returns what was set and never writes it to the saved settings", () => {
		const initial: AgentClientPluginSettings = {
			...DEFAULT_SETTINGS,
			savedSessions: [],
			perLeafTabStates: [],
		};
		const plugin = { settings: initial, saveSettings: async () => {} };
		const svc = new SettingsService(initial, plugin as unknown as AgentClientPlugin);
		expect(svc.getDevSessionToolsOverride()).toBeNull();
		svc.setDevSessionToolsOverride({ local: true });
		expect(svc.getDevSessionToolsOverride()).toEqual({ local: true });
		expect(JSON.stringify(svc.getSnapshot())).not.toContain("devSessionTools");
		svc.setDevSessionToolsOverride(null);
		expect(svc.getDevSessionToolsOverride()).toBeNull();
	});
});

describe("useAgentSession launches with the override (live wiring)", () => {
	it("initializes with the cap and states local on session/new", async () => {
		const { renderHook, act } = await import("@testing-library/react");
		const { vi } = await import("vitest");
		const { useAgentSession } = await import("../../hooks/useAgentSession");
		const s = v3Settings();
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
		const access = {
			getSnapshot: () => s,
			updateSettings: vi.fn(async () => {}),
			getDevSessionToolsOverride: () => ({ local: true }),
		};
		const { result } = renderHook(() =>
			useAgentSession(
				agentClient as never,
				access as never,
				"/vault",
				() => {},
				s.kiro.id,
			),
		);
		await act(async () => {
			await result.current.createSession(s.kiro.id);
		});
		expect(initialize).toHaveBeenCalledWith(
			expect.objectContaining({ kiroDeliveryLimit: 200 }),
		);
		expect(newSession).toHaveBeenCalledWith(
			"/vault",
			expect.anything(),
			{ local: true },
		);
	});
});
