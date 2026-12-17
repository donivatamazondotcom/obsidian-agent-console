/**
 * I415 fix (a), spec T5 client half: a `cancelled` end after the user stops
 * a helper from Agent Console still writes the parent's row.
 *
 * - The Helpers list's Stop (`AcpClient.cancelHelper`).
 * - Closing or New chat in the helper's open tab while it works
 *   (`disconnect()` → `dropAttachment`, which removes the route and the
 *   registry tab before the helper's `turn_end` arrives).
 *
 * Both keep the parent link today; these pin that, so a later change that
 * unlinks on Stop or on drop fails here.
 *
 * Seam (R2/R4): two real AcpClients with real handlers and managers; only
 * the wire (`request` / `notify`) is faked. Protocol items enter through the
 * parent handler's `sessionNotify` / `sessionUpdate`, as AcpClient wires
 * them. Literals (R5).
 *
 * Spec: [[Helper ended its turn without messaging its parent]] §1–2, T5.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AcpClient, type AgentConfig } from "../acp-client";
import type AgentClientPlugin from "../../plugin";
import type { SessionUpdate } from "../../types/session";
import type { ProcessOps } from "../process-teardown";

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
		sessionNotify: (p: { sessionId: string; callerSessionId: string; message: string }) => Promise<void>;
		hasRoute: (id: string) => boolean;
	};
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

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const request = vi.fn(() => Promise.resolve({}));
	const notify = vi.fn(() => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	return { client, c, notify, received };
}

function fresh() {
	const client = new AcpClient(plugin());
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	return { client, received };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason: string) =>
	marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason }, stopReason });
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

const noReplies = (received: SessionUpdate[]) =>
	received
		.filter((u) => u.type === "helper_no_reply")
		.map((u) => {
			const n = u as Extract<SessionUpdate, { type: "helper_no_reply" }>;
			return { sessionId: n.sessionId, helper: n.helperSessionId, reason: n.stopReason };
		});

/** P spawns H, which is working and owes P a reply (task notify, open turn, link). */
async function workingHelper() {
	const parent = running("P");
	await parent.c.handler.sessionNotify({ sessionId: "H", callerSessionId: "P", message: "task" });
	await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	return parent;
}

let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	vi.restoreAllMocks();
	void killSpy;
});

describe("T5: a cancelled end after Agent Console stops a helper writes the parent's row", () => {
	it("the Helpers list's Stop: cancelHelper, then the helper's cancelled turn end", async () => {
		const parent = await workingHelper();
		await parent.client.cancelHelper("H");
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
		await parent.c.handler.sessionUpdate(upd("H", tend("t1", "cancelled")));
		expect(noReplies(parent.received)).toEqual([{ sessionId: "P", helper: "H", reason: "cancelled" }]);
	});

	it("closing or New chat in the helper's open tab: the drop removes the route and tab, and the row still lands in the parent's tab", async () => {
		const parent = await workingHelper();
		const helper = fresh();
		await helper.client.attach(parent.client, "H", { tabId: "tab-H" });
		expect(parent.c.handler.hasRoute("H")).toBe(true);
		await helper.client.disconnect();
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
		await parent.c.handler.sessionUpdate(upd("H", tend("t1", "cancelled")));
		expect(noReplies(parent.received)).toEqual([{ sessionId: "P", helper: "H", reason: "cancelled" }]);
		expect(noReplies(helper.received)).toEqual([]);
	});
});
