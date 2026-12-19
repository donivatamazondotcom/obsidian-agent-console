/**
 * I420 part 1 (closed chat joins the keeper process) at the `acp/` edge and
 * the client: which process keeps a closed chat (`keepsSession`), the
 * working row's Stop when the reopened tab joins and leaves, a later turn
 * while joined, and the `turnMarker` tag the queue cap pins on.
 *
 * Seam (R2): two real AcpClients with real handlers; updates enter through
 * the parent handler's protocol entry; the reopened tab joins with a real
 * adopt `attach()`. Only the wire is faked (R4). Assertions are on rows the
 * parent's tab receives, the Stop it offers, and the keeper facts (R3).
 *
 * Spec: [[I420 closed-chat woken turn – spec]] §1–§3.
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


describe("§1 keepsSession: which process keeps a closed chat", () => {
	it("keeps X while its woken turn runs, and after it ends while items wait", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		expect(parent.client.keepsSession("X")).toMatchObject({ openTurn: true });
		await parent.c.handler.sessionUpdate(upd("X", chunk("42")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		const kept = parent.client.keepsSession("X");
		expect(kept).toMatchObject({ openTurn: false });
		expect(kept?.lastArrivedAt).toBeGreaterThan(0);
	});

	it("keeps nothing for a session it never saw, after its process ends, or for a linked helper", async () => {
		const parent = running("P");
		expect(parent.client.keepsSession("X")).toBeNull();
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		parent.c.handler.resetProcessTracking();
		expect(parent.client.keepsSession("X")).toBeNull();
		await parent.c.handler.sessionUpdate(upd("P", spawnLinked("c1", "H")));
		await parent.c.handler.sessionUpdate(upd("H", tstart("h1")));
		expect(parent.client.keepsSession("H")).toBeNull();
	});

	it("an attached client keeps nothing (it owns no process)", async () => {
		const parent = running("P");
		const tab = fresh();
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await tab.client.attach(parent.client, "X");
		expect(tab.client.keepsSession("X")).toBeNull();
	});

	it("tags queued turn markers so the cap can pin the open turn's start", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", chunk("hi")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		const items = (parent.c.handler as unknown as { getPendingQueue: () => { items: Record<string, Array<{ turnMarker?: string }>> } })
			.getPendingQueue().items.X;
		expect(items.map((i) => i.turnMarker ?? null)).toEqual(["start", null, "end"]);
	});
});

describe("§3 the working row while the reopened tab joins", () => {
	it("joining mid-turn removes the row's Stop and tells the panel; closing the tab again brings it back", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [row] = workingRows(parent.received);
		expect(parent.client.getWorkingHereStop(row.rowId)?.sessionId).toBe("X");
		const changes = vi.fn();
		parent.client.onWorkingHereChange(changes);
		const tab = fresh();
		await tab.client.attach(parent.client, "X");
		expect(parent.client.getWorkingHereStop(row.rowId)).toBeNull();
		expect(changes).toHaveBeenCalled();
		tab.client.releaseView();
		expect(parent.client.getWorkingHereStop(row.rowId)?.sessionId).toBe("X");
		expect(workingRows(parent.received)).toHaveLength(1);
	});

	it("closing the joined tab after the turn ended brings no Stop back", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [row] = workingRows(parent.received);
		const tab = fresh();
		await tab.client.attach(parent.client, "X");
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		tab.client.releaseView();
		expect(parent.client.getWorkingHereStop(row.rowId)).toBeNull();
		expect(workingRows(parent.received)).toHaveLength(1);
	});

	it("joined after its turn ended: a later turn while joined, then the tab closes, writes a row with Stop", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		const tab = fresh();
		await tab.client.attach(parent.client, "X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		expect(workingRows(parent.received)).toHaveLength(1);
		tab.client.releaseView();
		const rows = workingRows(parent.received);
		expect(rows).toHaveLength(2);
		expect(parent.client.getWorkingHereStop(rows[1].rowId)?.sessionId).toBe("X");
	});

	it("joined mid-turn with a row: turn 1 ends while joined, turn 2 runs, the tab closes → a new row with Stop; the turn-1 row has none", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [first] = workingRows(parent.received);
		const tab = fresh();
		await tab.client.attach(parent.client, "X");
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		tab.client.releaseView();
		const rows = workingRows(parent.received);
		expect(rows).toHaveLength(2);
		expect(parent.client.getWorkingHereStop(first.rowId)).toBeNull();
		expect(parent.client.getWorkingHereStop(rows[1].rowId)?.sessionId).toBe("X");
	});
});
