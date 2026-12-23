/**
 * Agent-Spawned Sessions b2 (§2 Attached client): the plugin creates a helper
 * tab's client without MCP auth tracking (its auth events arrive on the
 * parent's connection), and the client stays in the plugin's map so
 * `updateAllAutoAllow` and unload still reach it.
 *
 * Seam: the real `AgentClientPlugin.getOrCreateAcpClient`,
 * `updateAllAutoAllow` and `onunload` on an `Object.create` instance (the
 * I388 pattern). Faked: the MCP auth manager (R4). Assertions: which clients
 * the manager tracks, the client's Auto-allow and its retirement (R3).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const real = (await importOriginal()) as Record<string | symbol, unknown>;
	return new Proxy(real, {
		get(target, key) {
			if (key in target) return target[key];
			if (typeof key !== "string" || key === "then" || key.startsWith("__"))
				return undefined;
			return class {};
		},
		has: () => true,
	});
});

import AgentClientPlugin from "../../plugin";
import { DEFAULT_SETTINGS } from "../settings-normalizer";

function makePlugin() {
	const plugin = Object.create(AgentClientPlugin.prototype) as AgentClientPlugin;
	const trackClient = vi.fn(() => vi.fn());
	const seams = plugin as unknown as Record<string, unknown>;
	seams._acpClients = new Map();
	seams.mcpAuthUnsubscribers = new Map();
	seams.mcpAuthManager = { trackClient, destroy: vi.fn() };
	seams.settings = {
		...DEFAULT_SETTINGS,
		kiro: { ...DEFAULT_SETTINGS.kiro, autoAllowPermissions: false },
		windowsWslMode: false,
	};
	seams.viewRegistry = { clear: vi.fn() };
	return { plugin, trackClient };
}

describe("b2: the plugin's helper tab clients", () => {
	it("a helper tab's client isn't tracked for MCP auth; an ordinary tab's is", () => {
		const { plugin, trackClient } = makePlugin();
		const helper = plugin.getOrCreateAcpClient("tab-H", { trackMcpAuth: false });
		expect(trackClient).not.toHaveBeenCalled();
		const ordinary = plugin.getOrCreateAcpClient("tab-P");
		expect(trackClient).toHaveBeenCalledTimes(1);
		expect(trackClient).toHaveBeenCalledWith("tab-P", ordinary);
		expect(plugin.getOrCreateAcpClient("tab-H")).toBe(helper);
	});

	it("I536 T6: a helper tab's client follows a settings change on its next request, with no push; unload reaches it", () => {
		const { plugin } = makePlugin();
		const helper = plugin.getOrCreateAcpClient("tab-H", { trackMcpAuth: false });
		const internals = helper as unknown as {
			permissionManager: { getAutoAllow: () => boolean };
			currentConfig: unknown;
		};
		// No launch yet (mid-startup): off whatever the setting.
		plugin.settings.kiro.autoAllowPermissions = true;
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		internals.currentConfig = { id: "kiro-cli", kiroEngine: "v3" };
		expect(internals.permissionManager.getAutoAllow()).toBe(true);
		plugin.settings.kiro.autoAllowPermissions = false;
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		// Claude Code has its own Mode menu: never on.
		internals.currentConfig = { id: DEFAULT_SETTINGS.claude.id };
		plugin.settings.kiro.autoAllowPermissions = true;
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		plugin.onunload();
		expect(helper.isRetired()).toBe(true);
	});

	it("I536 T4: a Claude client's request is shown even with every Auto-allow field set; a Kiro V2 client's is answered", async () => {
		const { plugin } = makePlugin();
		for (const key of ["kiro", "opencode"] as const) plugin.settings[key].autoAllowPermissions = true;
		(plugin.settings.claude as { autoAllowPermissions?: boolean }).autoAllowPermissions = true;
		const ask = {
			sessionId: "s",
			toolCall: { toolCallId: "t", title: "run", status: "pending" },
			options: [
				{ optionId: "y", name: "Yes", kind: "allow_once" },
				{ optionId: "n", name: "No", kind: "reject_once" },
			],
		} as never;
		type Internals = {
			permissionManager: {
				request: (p: never) => Promise<unknown>;
				hasPendingFor: (id: string) => boolean;
			};
			currentConfig: unknown;
		};
		const claude = plugin.getOrCreateAcpClient("tab-C") as unknown as Internals;
		claude.currentConfig = { id: DEFAULT_SETTINGS.claude.id };
		void claude.permissionManager.request(ask);
		await Promise.resolve();
		expect(claude.permissionManager.hasPendingFor("s")).toBe(true);
		const kiro = plugin.getOrCreateAcpClient("tab-K") as unknown as Internals;
		kiro.currentConfig = { id: "kiro-cli", kiroEngine: "v2" };
		expect(await kiro.permissionManager.request(ask)).toEqual({
			outcome: { outcome: "selected", optionId: "y" },
		});
	});

	it("unload retires every client before any disconnect, so a helper's detach sees itself retired (§2 Detaching)", async () => {
		const { plugin } = makePlugin();
		// The parent comes first in the map, so its disconnect runs first.
		const parent = plugin.getOrCreateAcpClient("tab-P");
		const helper = plugin.getOrCreateAcpClient("tab-H", { trackMcpAuth: false });
		await helper.attach(parent, "helper-1", { tabId: "tab-H" });
		const seen: boolean[] = [];
		helper.onAttachChange((change) => {
			if (!change.attached) seen.push(helper.isRetired());
		});
		plugin.onunload();
		expect(seen).toEqual([true]);
	});
});
