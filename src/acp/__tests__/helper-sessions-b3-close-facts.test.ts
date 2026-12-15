/**
 * b3 commit 12 ([[Agent-Spawned Sessions]] §7): the client facts the
 * `helpers` hold, the close gate, the confirms and "Stopped ‹N›" read.
 *
 * - `countWorkingHelpers()` walks the process-owning client's registry
 *   (`countWorkingHelpers` in helper-sessions.ts), so a tab-less helper
 *   counts; an attached client counts nothing (T18 gate, never attached
 *   tabs).
 * - `hasLinkedHelpers()` is true while any helper is linked, working or
 *   not (the forced `respawn`).
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpClient, type AgentConfig } from "../acp-client";
import type AgentClientPlugin from "../../plugin";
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
		sessionsChanged: (p: { upserted: { sessionId: string; status?: string; parentSessionId?: string }[] }) => Promise<void>;
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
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
	const request = vi.fn((method: string) =>
		Promise.resolve(method === acp.methods.agent.session.prompt ? { stopReason: "end_turn" } : {}),
	);
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
const linkOutput = (helper: string, toolCallId = `spawn-${helper}`) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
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

describe("commit 12: countWorkingHelpers and hasLinkedHelpers on the client (§7, T17, T18)", () => {
	it("no linked helper: 0 working and nothing linked", () => {
		const { client } = running("P");
		expect(client.countWorkingHelpers()).toBe(0);
		expect(client.hasLinkedHelpers()).toBe(false);
	});

	it("a linked tab-less helper with no turn is linked but not working", async () => {
		const { client, c } = running("P");
		await c.handler.sessionUpdate(upd("P", linkOutput("H")));
		expect(client.hasLinkedHelpers()).toBe(true);
		expect(client.countWorkingHelpers()).toBe(0);
	});

	it("an open turn counts; its turn_end stops the count, even when the roster then says waiting_on_user (T17 order)", async () => {
		const { client, c } = running("P");
		await c.handler.sessionUpdate(upd("P", linkOutput("H")));
		await c.handler.sessionUpdate(upd("H", tstart("t1")));
		expect(client.countWorkingHelpers()).toBe(1);
		await c.handler.sessionUpdate(upd("H", tend("t1")));
		await c.handler.sessionsChanged({ upserted: [{ sessionId: "H", status: "waiting_on_user", parentSessionId: "P" }] });
		expect(client.countWorkingHelpers()).toBe(0);
		expect(client.hasLinkedHelpers()).toBe(true);
	});

	it("a tab-less helper's request waiting in the parent's area counts, with no turn open", async () => {
		const { client, c } = running("P");
		await c.handler.sessionUpdate(upd("P", linkOutput("H")));
		void c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(client.countWorkingHelpers()).toBe(1);
	});

	it("counts each working helper once", async () => {
		const { client, c } = running("P");
		await c.handler.sessionUpdate(upd("P", linkOutput("H1")));
		await c.handler.sessionUpdate(upd("P", linkOutput("H2")));
		await c.handler.sessionUpdate(upd("H1", tstart("a")));
		await c.handler.sessionUpdate(upd("H2", tstart("b")));
		expect(client.countWorkingHelpers()).toBe(2);
	});

	it("an attached helper tab's client counts nothing and has no linked helpers of its own", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
		const helper = new AcpClient(plugin());
		await helper.attach(parent.client, "H", { mode: "load" });
		expect(helper.isAttached()).toBe(true);
		expect(helper.countWorkingHelpers()).toBe(0);
		expect(helper.hasLinkedHelpers()).toBe(false);
		expect(parent.client.countWorkingHelpers()).toBe(1);
	});
});
