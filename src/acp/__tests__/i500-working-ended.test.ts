/**
 * I500: the §8 working row says how its session's turn ended. At the
 * `turn_end` that closes the turn (or at a process end mid-turn) the
 * handler sends one `session_working_ended` update to the tab the row is
 * in, with what the engine reported: `cancelled` is stopped, `end_turn`
 * finished, `error` an error, any other reason ended, a process end
 * process_ended. `isWorkingRowLive` is true while the row's turn is open.
 *
 * Seam (R2): real AcpClients with real handlers, updates entering through
 * the parent handler's protocol entry. Only the wire is faked (R4).
 * Assertions are on the updates the parent's tab receives (R3).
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
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
		sessionsChanged: (p: { upserted: Array<Record<string, unknown>> }) => Promise<void>;
		registerSideSession: (id: string, tap: (text: string) => void) => void;
		hasRoute: (id: string) => boolean;
		resetProcessTracking: () => void;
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
	return { client, c, request, notify, received };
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
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const spawnLinked = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** The `session_working_here` rows the parent's tab received. */
const workingRows = (received: SessionUpdate[]) =>
	received.flatMap((u) =>
		u.type === "session_working_here"
			? [{ sessionId: u.sessionId, workingSessionId: u.workingSessionId, title: u.title, rowId: u.rowId }]
			: [],
	);

let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	vi.restoreAllMocks();
	void killSpy;
});


const tendWith = (id: string, stopReason?: string) =>
	marker({ kind: "turn_end", turnId: id, turnEnd: stopReason ? { stopReason } : {} });

const endedRows = (received: SessionUpdate[]) =>
	received.flatMap((u) =>
		u.type === "session_working_ended"
			? [{ sessionId: u.sessionId, workingSessionId: u.workingSessionId, rowId: u.rowId, ended: u.ended }]
			: [],
	);

async function shownRow(parent: ReturnType<typeof running>) {
	await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
	const [row] = workingRows(parent.received);
	return row.rowId;
}

describe("I500: the working row learns how its turn ended", () => {
	it.each([
		["cancelled", "stopped"],
		["end_turn", "finished"],
		["error", "error"],
		["refusal", "ended"],
		["max_tokens", "ended"],
		["something_new", "ended"],
		[undefined, "ended"],
	])("a turn_end with stopReason %s ends the row as %s, addressed to the row's tab", async (reason, ended) => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		expect(parent.client.isWorkingRowLive(rowId)).toBe(true);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", reason)));
		expect(endedRows(parent.received)).toEqual([
			{ sessionId: "P", workingSessionId: "X", rowId, ended },
		]);
		expect(parent.client.isWorkingRowLive(rowId)).toBe(false);
	});

	it("the row's Stop, then a cancelled turn_end: stopped (the end, not the click, writes it)", async () => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		await parent.client.stopWorkingHere("X");
		expect(endedRows(parent.received)).toEqual([]);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "cancelled")));
		expect(endedRows(parent.received).map((r) => [r.rowId, r.ended])).toEqual([[rowId, "stopped"]]);
	});

	it("a stale turn_end for a replaced turn sends nothing and the row stays live", async () => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("old", "cancelled")));
		expect(endedRows(parent.received)).toEqual([]);
		expect(parent.client.isWorkingRowLive(rowId)).toBe(true);
	});

	it("a second turn_end for the same turn sends nothing more", async () => {
		const parent = running("P");
		await shownRow(parent);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "end_turn")));
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "end_turn")));
		expect(endedRows(parent.received)).toHaveLength(1);
	});

	it("a chat that joined mid-turn and stopped there still ends the row as stopped", async () => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		const joined = fresh();
		await joined.client.attach(parent.client, "X");
		await flush();
		expect(parent.c.handler.hasRoute("X")).toBe(true);
		// The joined tab holds the Stop now; the row's turn is still open here.
		expect(parent.client.getWorkingHereStop(rowId)).toBeNull();
		expect(parent.client.isWorkingRowLive(rowId)).toBe(true);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "cancelled")));
		expect(endedRows(parent.received).map((r) => [r.rowId, r.ended])).toEqual([[rowId, "stopped"]]);
		expect(parent.client.isWorkingRowLive(rowId)).toBe(false);
	});

	it("a row whose Stop came back after a joined tab closed mid-turn, then cancelled: one stopped update", async () => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		const joined = fresh();
		await joined.client.attach(parent.client, "X");
		await flush();
		joined.client.releaseView();
		expect(parent.client.getWorkingHereStop(rowId)?.sessionId).toBe("X");
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "cancelled")));
		expect(endedRows(parent.received).map((r) => [r.rowId, r.ended])).toEqual([[rowId, "stopped"]]);
	});

	it("a process end mid-turn ends the row as process_ended", async () => {
		const parent = running("P");
		const rowId = await shownRow(parent);
		parent.c.handler.resetProcessTracking();
		expect(endedRows(parent.received)).toEqual([
			{ sessionId: "P", workingSessionId: "X", rowId, ended: "process_ended" },
		]);
		expect(parent.client.isWorkingRowLive(rowId)).toBe(false);
	});

	it("a process end after the turn ended sends nothing more", async () => {
		const parent = running("P");
		await shownRow(parent);
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "end_turn")));
		parent.c.handler.resetProcessTracking();
		expect(endedRows(parent.received).map((r) => r.ended)).toEqual(["finished"]);
	});

	it("a tab that moved to a new chat before the end gets nothing", async () => {
		const parent = running("P");
		await shownRow(parent);
		parent.c.currentSessionId = "P2";
		await parent.c.handler.sessionUpdate(upd("X", tendWith("x1", "cancelled")));
		expect(endedRows(parent.received)).toEqual([]);
	});

	it("an unknown row ID is never live", () => {
		const parent = running("P");
		expect(parent.client.isWorkingRowLive("working-here-nope")).toBe(false);
	});
});
