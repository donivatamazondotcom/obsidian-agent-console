/**
 * I420 part 1 §1–§2 at the view seam: `ChatViewRegistry.findSessionKeeper`
 * across views, and `runReopenJoin`, the step both reopen paths run right
 * after creating the tab. Then the client half: a fresh tab client joined
 * this way takes the keeper's queued items for the chat and starts no
 * process of its own.
 *
 * Seams (R2): the registry and the runner with its ports, as the b3 open
 * path is tested; the real AcpClient pair for the client half (only the
 * wire is faked, R4). R3: the attach the runner makes, the keeper found,
 * the queue handed to the joined tab.
 *
 * Spec: [[I420 closed-chat woken turn – spec]] §1, §2.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import {
	ChatViewRegistry,
	type IChatViewContainer,
	type SessionKeeper,
} from "../../services/view-registry";
import { runReopenJoin } from "../ChatView";
import { AcpClient } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";

const keeperIn = (viewId: string, tabId: string): SessionKeeper => ({
	viewId,
	tabId,
	label: tabId,
	sessionId: "A",
	generation: 3,
	client: {} as AcpClient,
});

function view(viewId: string, keepers: Array<{ keeper: SessionKeeper; kept: { openTurn: boolean; lastArrivedAt: number } }>) {
	return {
		viewId,
		viewType: "sidebar",
		onActivate: () => {},
		onDeactivate: () => {},
		findSessionKeepers: () => keepers,
	} as unknown as IChatViewContainer;
}

describe("ChatViewRegistry.findSessionKeeper", () => {
	it("searches every view and picks an open turn over a later arrival", () => {
		const reg = new ChatViewRegistry();
		const a = keeperIn("v1", "tA");
		const c = keeperIn("v2", "tC");
		reg.register(view("v1", [{ keeper: a, kept: { openTurn: false, lastArrivedAt: 900 } }]));
		reg.register(view("v2", [{ keeper: c, kept: { openTurn: true, lastArrivedAt: 100 } }]));
		expect(reg.findSessionKeeper("B")).toBe(c);
	});

	it("null when no view keeps it", () => {
		const reg = new ChatViewRegistry();
		reg.register(view("v1", []));
		expect(reg.findSessionKeeper("B")).toBeNull();
	});
});

describe("runReopenJoin (§2)", () => {
	const ports = (over: Partial<Parameters<typeof runReopenJoin>[2]> = {}) => ({
		findSessionHolder: () => null,
		findSessionKeeper: () => keeperIn("v1", "tA"),
		attach: vi.fn(),
		...over,
	});

	it("attaches the new tab to the keeper with its generation", () => {
		const p = ports();
		expect(runReopenJoin("B", false, p)).toBe(true);
		expect(p.attach).toHaveBeenCalledWith(expect.objectContaining({ tabId: "tA", generation: 3 }));
	});

	it("no keeper, a tab already holding the chat, or a stale helper record: no attach", () => {
		for (const p of [
			ports({ findSessionKeeper: () => null }),
			ports({ findSessionHolder: () => ({ tabId: "t9" }) }),
		]) {
			expect(runReopenJoin("B", false, p)).toBe(false);
			expect(p.attach).not.toHaveBeenCalled();
		}
		const stale = ports();
		expect(runReopenJoin("B", true, stale)).toBe(false);
		expect(stale.attach).not.toHaveBeenCalled();
	});
});

describe("the joined tab's client (§2 client half)", () => {
	const plugin = () =>
		({ settings: { autoAllowPermissions: false, windowsWslMode: false }, manifest: { version: "0" } }) as unknown as AgentClientPlugin;
	function runningA() {
		const client = new AcpClient(plugin());
		client.updateAutoAllow(false);
		const c = client as unknown as Record<string, unknown> & {
			handler: { sessionUpdate: (p: acp.SessionNotification) => Promise<void>; getPendingQueue: () => { items: Record<string, unknown[]> } };
		};
		c.connection = { agent: { request: vi.fn(() => Promise.resolve({})), notify: vi.fn(() => Promise.resolve()) } };
		c.agentProcess = { pid: 1, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
		c.currentConfig = { id: "kiro-cli", displayName: "Kiro CLI", command: "kiro-cli", args: ["acp"], workingDirectory: "/v", kiroEngine: "v3" };
		c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
		c.isInitializedFlag = true;
		c.currentAgentId = "kiro-cli";
		c.currentSessionId = "A";
		return { client, c };
	}
	const upd = (sessionId: string, update: Record<string, unknown>) => ({ sessionId, update }) as unknown as acp.SessionNotification;
	const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });

	it("takes the keeper's queued items for the chat and owns no process", async () => {
		const a = runningA();
		await a.c.handler.sessionUpdate(upd("B", marker({ kind: "turn_start", turnStart: true, turnId: "b1" })));
		await a.c.handler.sessionUpdate(upd("B", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "42" } }));
		await a.c.handler.sessionUpdate(upd("B", marker({ kind: "turn_end", turnId: "b1", turnEnd: { stopReason: "end_turn" } })));
		expect(a.c.handler.getPendingQueue().items.B).toHaveLength(3);
		const tab = new AcpClient(plugin());
		const spawn = vi.spyOn(tab as unknown as { initialize: () => Promise<unknown> }, "initialize");
		expect(runReopenJoin("B", false, {
			findSessionHolder: () => null,
			findSessionKeeper: () => ({ ...keeperIn("v1", "tA"), client: a.client, generation: a.client.getProcessGeneration() }),
			attach: (k) => void tab.attach(k.client, "B", { tabId: "tB", parentGeneration: k.generation }),
		})).toBe(true);
		await Promise.resolve();
		expect(tab.isAttached()).toBe(true);
		expect(tab.getAttachedHelperId()).toBe("B");
		expect(a.c.handler.getPendingQueue().items.B).toBeUndefined();
		expect(a.client.keepsSession("B")).not.toBeNull();
		expect(spawn).not.toHaveBeenCalled();
	});
});
