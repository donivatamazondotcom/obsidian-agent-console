/**
 * Agent-Spawned Sessions b3, commit 7: closing a helper tab doesn't stop
 * the helper (§5), on every close route.
 *
 * - `retireClosedTabClient` releases a client that is still attached after
 *   the unsent-discard step and returns `{ releasedHelperId }`; a client
 *   that detached meanwhile, or never attached, is disconnected and the
 *   result is null (T15).
 * - `plugin.removeAcpClient` (tab close, pane close and view unmount all
 *   reach it) raises `helperStale` only on a release, including when the
 *   release throws after it detached (round-4 L1).
 * - Closing the pane that holds a working helper's tab sends no
 *   `session/cancel`, moves its request to the parent and keeps its row;
 *   closing a pane with a parent tab and its helper's tab ends each client
 *   once with no error logged; when the parent detaches the helper first,
 *   the helper's record stays unchanged (T15, T35).
 * - Quit and plugin disable drop the attachment and raise nothing (T31d).
 *
 * Seam: the real `AgentClientPlugin.removeAcpClient` / `onunload` on an
 * `Object.create` instance (the i388-plugin-close-paths pattern), with two
 * real AcpClients whose wire is faked, and a real SessionStore over an
 * in-memory port (R2, R4). Assertions are on the wire calls, the client
 * facts and the stored record (R3). Expected values are literals (R5).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §5;
 * [[Agent-Spawned Sessions b3 – build plan]] commit 7.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import { retireClosedTabClient } from "../retire-live-session";
import { SessionStore } from "../session-store";
import type { SavedSessionInfo } from "../../types/session";
import type { ProcessOps } from "../../acp/process-teardown";
import { getLogger } from "../../utils/logger";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: ProcessOps;
	handler: {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		requestPermission: (
			p: acp.RequestPermissionRequest,
		) => Promise<acp.RequestPermissionResponse>;
		hasRoute: (id: string) => boolean;
		isTabless: (id: string) => boolean;
		getHelperRegistry: () => { sessions: Record<string, unknown> };
	};
	permissionManager: { hasPendingFor: (id: string) => boolean };
};

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};
const INIT = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };

function pluginStub() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(pluginStub());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const request = vi.fn((method: string) =>
		Promise.resolve(method === acp.methods.agent.session.prompt ? { stopReason: "end_turn" } : {}),
	);
	const notify = vi.fn(() => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, request, notify };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const tstart = (id: string) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: id } },
});
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const ask = (sessionId: string, toolCallId: string) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Run ls" },
		options: [
			{ optionId: "allow", name: "Yes", kind: "allow_once" },
			{ optionId: "reject", name: "No", kind: "reject_once" },
		],
	}) as unknown as acp.RequestPermissionRequest;
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Parent P with working helper H, and H's tab attached for a load. */
async function workingHelperTab() {
	const parent = running("P");
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
	const helper = new AcpClient(pluginStub());
	await helper.attach(parent.client, "H", { mode: "load", tabId: "tab-H" });
	await helper.loadSession("H", "/vault");
	return { parent, helper };
}

function memoryStore(records: SavedSessionInfo[]) {
	let saved = [...records];
	const port = {
		getSavedSessions: () => saved,
		saveSession: async (info: SavedSessionInfo) => {
			saved = [...saved.filter((s) => s.sessionId !== info.sessionId), info];
		},
	};
	const store = new SessionStore(port as never);
	return { store, get: (id: string) => saved.find((s) => s.sessionId === id) };
}

const helperRecord: SavedSessionInfo = {
	sessionId: "H",
	agentId: "kiro-cli",
	cwd: "/vault",
	title: "Helper",
	createdAt: "2026-12-14T00:00:00.000Z",
	updatedAt: "2026-12-14T00:00:00.000Z",
	helperOf: "P",
	helperStale: 1,
	helperSynced: 1,
} as SavedSessionInfo;

function makePlugin(clients: Record<string, unknown>, store: SessionStore) {
	const plugin = Object.create(AgentClientPlugin.prototype) as AgentClientPlugin;
	const seams = plugin as unknown as {
		_acpClients: Map<string, unknown>;
		mcpAuthUnsubscribers: Map<string, () => void>;
		mcpAuthManager: { trackClient: () => () => void; destroy: () => void };
		settings: Record<string, unknown>;
		viewRegistry: { clear: () => void };
		settingsService: { sessionStore: SessionStore };
	};
	seams._acpClients = new Map(Object.entries(clients));
	seams.mcpAuthUnsubscribers = new Map();
	seams.mcpAuthManager = { trackClient: () => vi.fn(), destroy: vi.fn() };
	seams.settings = { autoAllowPermissions: false, windowsWslMode: false };
	seams.viewRegistry = { clear: vi.fn() };
	seams.settingsService = { sessionStore: store };
	return plugin;
}

const KEEP = { kind: "keep", reason: "no-session" } as const;

let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	vi.spyOn(process, "kill").mockImplementation(() => true);
	warnSpy = vi.spyOn(getLogger(), "warn");
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("retireClosedTabClient: release or disconnect (T15)", () => {
	it("an attached client is released after the discard and the result names the helper", async () => {
		const { parent, helper } = await workingHelperTab();
		const result = await retireClosedTabClient(helper, KEEP, vi.fn());
		expect(result).toEqual({ releasedHelperId: "H" });
		expect(helper.isAttached()).toBe(false);
		expect(parent.c.handler.isTabless("H")).toBe(true);
		expect(parent.notify).not.toHaveBeenCalled();
	});

	it("a client that detached while the discard ran is disconnected and the result is null", async () => {
		const { parent, helper } = await workingHelperTab();
		let releaseDelete!: () => void;
		const held = new Promise<void>((r) => (releaseDelete = r));
		const client = Object.assign(helper, {
			isUnsentSession: () => true,
			deleteUnsentSession: () => held,
		});
		const disconnect = vi.spyOn(client, "disconnect");
		const closing = retireClosedTabClient(client, { kind: "delete", sessionId: "H" }, vi.fn());
		// The parent's process ends while the delete is held.
		await parent.client.disconnect();
		releaseDelete();
		await expect(closing).resolves.toBeNull();
		expect(disconnect).toHaveBeenCalledTimes(1);
	});

	it("an ordinary client is disconnected and the result is null", async () => {
		const { client } = running("S");
		const disconnect = vi.spyOn(client, "disconnect");
		await expect(retireClosedTabClient(client, KEEP, vi.fn())).resolves.toBeNull();
		expect(disconnect).toHaveBeenCalledTimes(1);
	});
});

describe("plugin.removeAcpClient raises helperStale only on a release", () => {
	it("closing a working helper's tab sends no session/cancel, moves its request to the parent, keeps its row and raises helperStale", async () => {
		const { parent, helper } = await workingHelperTab();
		const answer = parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect((helper as unknown as Internals).permissionManager.hasPendingFor("H")).toBe(true);
		const { store, get } = memoryStore([helperRecord]);
		const plugin = makePlugin({ "tab-P": parent.client, "tab-H": helper }, store);

		await plugin.removeAcpClient("tab-H");
		await flush();

		expect(parent.notify).not.toHaveBeenCalled();
		expect(parent.c.permissionManager.hasPendingFor("H")).toBe(true);
		expect(parent.client.getHelperRows().map((r) => r.sessionId)).toEqual(["H"]);
		expect(get("H")?.helperStale).toBe(2);
		void answer;
	});

	it("a release that throws after detaching still raises helperStale", async () => {
		const { parent, helper } = await workingHelperTab();
		const real = helper.releaseView.bind(helper);
		vi.spyOn(helper, "releaseView").mockImplementation(() => {
			real();
			throw new Error("save failed");
		});
		const { store, get } = memoryStore([helperRecord]);
		const plugin = makePlugin({ "tab-P": parent.client, "tab-H": helper }, store);

		await plugin.removeAcpClient("tab-H");
		await flush();

		expect(get("H")?.helperStale).toBe(2);
		expect(helper.isAttached()).toBe(false);
	});

	it("closing a pane with the parent tab first: each client ends once, nothing logged, the helper's record unchanged", async () => {
		const { parent, helper } = await workingHelperTab();
		const parentDisconnect = vi.spyOn(parent.client, "disconnect");
		const helperDisconnect = vi.spyOn(helper, "disconnect");
		const helperRelease = vi.spyOn(helper, "releaseView");
		const { store, get } = memoryStore([helperRecord]);
		const plugin = makePlugin({ "tab-P": parent.client, "tab-H": helper }, store);

		// The view-unmount sweep: parent tab first, then the helper's tab.
		await Promise.all([plugin.removeAcpClient("tab-P"), plugin.removeAcpClient("tab-H")]);
		await flush();

		expect(parentDisconnect).toHaveBeenCalledTimes(1);
		expect(helperDisconnect.mock.calls.length + helperRelease.mock.calls.length).toBe(1);
		expect(warnSpy).not.toHaveBeenCalled();
		expect(get("H")?.helperStale).toBe(1);
	});

	it("closing a pane with the helper's tab first: the helper is released once, then the parent ends once", async () => {
		const { parent, helper } = await workingHelperTab();
		const parentDisconnect = vi.spyOn(parent.client, "disconnect");
		const helperDisconnect = vi.spyOn(helper, "disconnect");
		const { store, get } = memoryStore([helperRecord]);
		const plugin = makePlugin({ "tab-H": helper, "tab-P": parent.client }, store);

		await plugin.removeAcpClient("tab-H");
		await plugin.removeAcpClient("tab-P");
		await flush();

		expect(helperDisconnect).not.toHaveBeenCalled();
		expect(parentDisconnect).toHaveBeenCalledTimes(1);
		expect(warnSpy).not.toHaveBeenCalled();
		expect(get("H")?.helperStale).toBe(2);
	});
});

describe("T31d: quit and plugin disable raise nothing", () => {
	it("plugin disable with a synced attached helper tab leaves helperSynced ≥ helperStale", async () => {
		const { parent, helper } = await workingHelperTab();
		const { store, get } = memoryStore([helperRecord]);
		const plugin = makePlugin({ "tab-P": parent.client, "tab-H": helper }, store);
		(plugin as unknown as { mcpAuthManager: { destroy: () => void } }).mcpAuthManager = {
			destroy: vi.fn(),
		} as never;

		plugin.onunload();
		// A late view unmount after unload finds no client.
		await plugin.removeAcpClient("tab-H");
		await flush();

		const record = get("H")!;
		expect(record.helperSynced! >= record.helperStale!).toBe(true);
	});
});
