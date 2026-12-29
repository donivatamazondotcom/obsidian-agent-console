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

	it("I536 T6 (I544 P5 D8): a helper tab's client follows a settings change on its next request, with no push; unload reaches it", () => {
		const { plugin } = makePlugin();
		const helper = plugin.getOrCreateAcpClient("tab-H", { trackMcpAuth: false });
		const internals = helper as unknown as {
			permissionManager: { getAutoAllow: () => boolean };
			currentConfig: unknown;
		};
		// No launch yet (mid-startup): off whatever the setting.
		plugin.settings.globalAutoAllow = true;
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		internals.currentConfig = { id: DEFAULT_SETTINGS.opencode.id };
		expect(internals.permissionManager.getAutoAllow()).toBe(true);
		plugin.settings.globalAutoAllow = false;
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		// D8: Kiro follows the global switch.
		internals.currentConfig = { id: "kiro-cli", kiroEngine: "v3" };
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		plugin.settings.globalAutoAllow = true;
		expect(internals.permissionManager.getAutoAllow()).toBe(true);
		// Claude Code has its own Mode menu: never on.
		internals.currentConfig = { id: DEFAULT_SETTINGS.claude.id };
		expect(internals.permissionManager.getAutoAllow()).toBe(false);
		plugin.onunload();
		expect(helper.isRetired()).toBe(true);
	});

	it("I536 T4 (I544 P5 D8): with the switch on, a Claude client's requests are shown; Kiro V2 and OpenCode clients' are answered", async () => {
		const { plugin } = makePlugin();
		plugin.settings.globalAutoAllow = true;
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
		const answered = { outcome: { outcome: "selected", optionId: "y" } };
		const kiro = plugin.getOrCreateAcpClient("tab-K") as unknown as Internals;
		kiro.currentConfig = { id: "kiro-cli", kiroEngine: "v2" };
		expect(await kiro.permissionManager.request(ask)).toEqual(answered);
		const opencode = plugin.getOrCreateAcpClient("tab-O") as unknown as Internals;
		opencode.currentConfig = { id: DEFAULT_SETTINGS.opencode.id };
		expect(await opencode.permissionManager.request(ask)).toEqual(answered);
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
