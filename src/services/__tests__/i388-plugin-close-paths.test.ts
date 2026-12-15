/**
 * I388 — every plugin close path retires the tab's AcpClient, so nothing
 * still in flight can start an agent for it, and a closing client is never
 * handed out again.
 *
 * Seam: the real `AgentClientPlugin.removeAcpClient`, `getOrCreateAcpClient`
 * and `onunload` (prototype methods on an `Object.create` instance, the
 * kiro-engine-default pattern). Faked: the AcpClient each tab holds (a
 * recorder with the retire / delete / disconnect surface) and the MCP auth
 * manager (R2, R4). Assertions sit on that client boundary: the order of
 * retire / delete / disconnect calls, and which object the map hands out
 * (R3). Expected values are literals (R5).
 *
 * Spec: [[I388 Closing a tab while it reconnects leaves an agent running]].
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
import { AcpClient } from "../../acp/acp-client";

/** A tab's client whose session/delete the test holds open. */
function makeClosingClient() {
	const log: string[] = [];
	let releaseDelete!: () => void;
	const deleteHeld = new Promise<void>((resolve) => {
		releaseDelete = resolve;
	});
	let retired = false;
	const client = {
		// Logs the transition only: retire() is idempotent.
		retire: vi.fn(() => {
			if (!retired) log.push("retire");
			retired = true;
		}),
		isRetired: () => retired,
		isUnsentSession: () => true,
		deleteUnsentSession: vi.fn(async (id: string) => {
			log.push(`delete ${id}`);
			await deleteHeld;
		}),
		disconnect: vi.fn(async () => {
			log.push("disconnect");
		}),
		// b3 §5: never attached, so the close route disconnects.
		isAttached: () => false,
		getAttachedHelperId: () => null,
		releaseView: vi.fn(),
	};
	return { client, log, releaseDelete };
}

type PluginSeams = {
	_acpClients: Map<string, unknown>;
	mcpAuthUnsubscribers: Map<string, () => void>;
	mcpAuthManager: { trackClient: () => () => void; destroy: () => void };
	settings: Record<string, unknown>;
	viewRegistry: { clear: () => void };
};

function makePlugin(tabId: string, client: unknown) {
	const plugin = Object.create(AgentClientPlugin.prototype) as AgentClientPlugin;
	const seams = plugin as unknown as PluginSeams;
	seams._acpClients = new Map([[tabId, client]]);
	seams.mcpAuthUnsubscribers = new Map([[tabId, vi.fn()]]);
	seams.mcpAuthManager = { trackClient: () => vi.fn(), destroy: vi.fn() };
	seams.settings = { autoAllowPermissions: false, windowsWslMode: false };
	seams.viewRegistry = { clear: vi.fn() };
	return { plugin, seams };
}

const DELETE = { kind: "delete", sessionId: "s1" } as const;

describe("I388 plugin close paths retire the tab's client", () => {
	it("T5: removeAcpClient retires before its first await, then deletes, then disconnects", async () => {
		const { client, log, releaseDelete } = makeClosingClient();
		const { plugin } = makePlugin("tab-1", client);

		const closing = plugin.removeAcpClient("tab-1", DELETE);
		// Synchronously, before the held delete settles.
		expect(log).toEqual(["retire", "delete s1"]);

		releaseDelete();
		await closing;
		expect(log).toEqual(["retire", "delete s1", "disconnect"]);
	});

	it("T5: during a held delete the closing client stays reachable, but is never handed out", async () => {
		const { client, releaseDelete } = makeClosingClient();
		const { plugin, seams } = makePlugin("tab-1", client);

		const closing = plugin.removeAcpClient("tab-1", DELETE);
		expect(seams._acpClients.get("tab-1")).toBe(client);

		const replacement = plugin.getOrCreateAcpClient("tab-1");
		expect(replacement).not.toBe(client);
		expect(replacement).toBeInstanceOf(AcpClient);
		expect(replacement.isRetired()).toBe(false);

		releaseDelete();
		await closing;
		// The closing call doesn't drop the replacement.
		expect(seams._acpClients.get("tab-1")).toBe(replacement);
	});

	it("T5: unload during a held delete retires and disconnects the closing client", async () => {
		const { client, log, releaseDelete } = makeClosingClient();
		const { plugin, seams } = makePlugin("tab-1", client);

		const closing = plugin.removeAcpClient("tab-1", DELETE);
		plugin.onunload();
		expect(client.retire.mock.calls.length).toBeGreaterThanOrEqual(1);
		expect(log).toEqual(["retire", "delete s1", "disconnect"]);
		expect(seams._acpClients.size).toBe(0);

		releaseDelete();
		await closing;
		expect(client.disconnect).toHaveBeenCalledTimes(2);
	});

	it("T5: unload retires every live client before disconnecting it", () => {
		const { client, log } = makeClosingClient();
		const { plugin } = makePlugin("tab-1", client);
		plugin.onunload();
		expect(log).toEqual(["retire", "disconnect"]);
	});
});
