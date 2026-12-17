/**
 * Agent-Spawned Sessions b3, commit 13: §8 at the `acp/` edge and the client.
 *
 * A `turn_start` on a Kiro V3 connection for a session outside its owned
 * set either attaches the tab that holds that ID (the §1 holder path, here a
 * listener that attaches a second client synchronously, as ChatView does) or
 * writes one "Session ‹x› is working in this tab's Kiro process" row into
 * the connection's tab, whose Stop sends `session/cancel` and goes away at
 * that turn's `turn_end`. A later `turn_start` for a session attached by §8
 * adds nothing; a session shown with a row is forgotten at its turn's
 * `turn_end`, so its next turn is checked again (T19, T9c §8 cases, I420).
 *
 * Seam (R2): two real AcpClients with real handlers; updates enter through
 * the parent handler's protocol entry. Only the wire (`request` / `notify`)
 * is faked (R4). Assertions are on the updates the parent's tab receives,
 * the Stop the row offers and the requests sent (R3).
 *
 * Spec: [[Agent-Spawned Sessions]] §8, T19, T9c.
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

describe("T19: the working row when no tab holds the session", () => {
	it("an unowned turn_start writes one row into the connection's tab, with a Stop for that session", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("abcdef1234567", tstart("x1")));
		const rows = workingRows(parent.received);
		expect(rows).toEqual([
			{ sessionId: "P", workingSessionId: "abcdef1234567", title: null, rowId: expect.any(String) },
		]);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)).toEqual({
			sessionId: "abcdef1234567",
			label: "abcdef12",
		});
	});

	it("names the session by its roster title when one arrived", async () => {
		const parent = running("P");
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "X", title: "Fix the docs" }] });
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [row] = workingRows(parent.received);
		expect(row.title).toBe("Fix the docs");
		expect(parent.client.getWorkingHereStop(row.rowId)?.label).toBe("Fix the docs");
	});

	it("Stop sends session/cancel for that session on this tab's connection", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.client.stopWorkingHere("X");
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "X" });
	});

	it("that turn's turn_end removes the Stop and tells the panel", async () => {
		const parent = running("P");
		const changed = vi.fn();
		parent.client.onWorkingHereChange(changed);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [row] = workingRows(parent.received);
		changed.mockClear();
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		expect(parent.client.getWorkingHereStop(row.rowId)).toBeNull();
		expect(changed).toHaveBeenCalled();
		// A Stop after the row lost it sends nothing.
		await parent.client.stopWorkingHere("X");
		expect(parent.notify).not.toHaveBeenCalled();
	});

	it("a shown session is forgotten at its turn_end: its next turn writes a new row with its own Stop (I420 H1)", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		const [first] = workingRows(parent.received);
		// The old row's Stop is gone and a Stop sends nothing between turns.
		expect(parent.client.getWorkingHereStop(first.rowId)).toBeNull();
		await parent.client.stopWorkingHere("X");
		expect(parent.notify).not.toHaveBeenCalled();
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		const rows = workingRows(parent.received);
		expect(rows).toHaveLength(2);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)).toBeNull();
		expect(parent.client.getWorkingHereStop(rows[1].rowId)?.sessionId).toBe("X");
	});

	it("a stale turn_end for a replaced turn keeps the row's Stop, and a repeat turn_start adds no row (I420 review r2 L1)", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		const rows = workingRows(parent.received);
		expect(rows).toHaveLength(1);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)?.sessionId).toBe("X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		expect(workingRows(parent.received)).toHaveLength(1);
	});

	it("its updates stay dropped: nothing but the row reaches the tab", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", chunk("hello")));
		expect(parent.received.map((u) => u.type)).toEqual(["session_working_here"]);
	});

	it("a process end clears the Stop", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		const [row] = workingRows(parent.received);
		parent.c.handler.resetProcessTracking();
		expect(parent.client.getWorkingHereStop(row.rowId)).toBeNull();
	});

	it("a side session's turn_start shows nothing", async () => {
		const parent = running("P");
		parent.c.handler.registerSideSession("S", () => {});
		await parent.c.handler.sessionUpdate(upd("S", tstart("s1")));
		expect(workingRows(parent.received)).toEqual([]);
	});

	it("the tab's own session and a linked helper show nothing", async () => {
		const parent = running("P");
		await parent.c.handler.sessionUpdate(upd("P", tstart("p1")));
		await parent.c.handler.sessionUpdate(upd("P", spawnLinked("c1", "H")));
		await parent.c.handler.sessionUpdate(upd("H", tstart("h1")));
		expect(workingRows(parent.received)).toEqual([]);
	});
});

describe("T19 / T9c §8: a tab that holds the session attaches instead", () => {
	/** A listener that attaches `holder` in place, as ChatView's holder path does. */
	function holderTakes(parent: ReturnType<typeof running>, holder: ReturnType<typeof fresh>, id: string) {
		const seen: string[] = [];
		parent.client.onUnownedWorking((e) => {
			seen.push(e.sessionId);
			if (e.sessionId === id) void holder.client.attach(parent.client, id);
		});
		return seen;
	}

	it("attaches the holder, writes no row in the parent's tab, and routes the session there", async () => {
		const parent = running("P");
		const holder = fresh();
		const seen = holderTakes(parent, holder, "X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		expect(seen).toEqual(["X"]);
		expect(workingRows(parent.received)).toEqual([]);
		expect(holder.client.isAttached()).toBe(true);
		expect(holder.client.getAttachedHelperId()).toBe("X");
		// Not a helper: never marked, never counted (§2 Marking, §6).
		expect(holder.client.isAttachedAsHelper()).toBe(false);
		expect(parent.client.countWorkingHelpers()).toBe(0);
		// Its items go to the holder's route (held there until its panel adopts).
		expect(parent.c.handler.hasRoute("X")).toBe(true);
		await parent.c.handler.sessionUpdate(upd("X", chunk("hello")));
		expect(parent.received.some((u) => u.type === "agent_message_chunk")).toBe(false);
	});

	it("a holder attach that fails ends with the working row and a live Stop (review M1)", async () => {
		const parent = running("P");
		const holder = fresh();
		// The holder's own startup ends retired, so attach() rejects after it
		// expected the route (attach's finally then cancels the expectation).
		(holder.client as unknown as { initializePromise: Promise<void> }).initializePromise =
			Promise.resolve().then(() => {
				(holder.client as unknown as { retired: boolean }).retired = true;
			});
		parent.client.onUnownedWorking((e) => {
			void holder.client.attach(parent.client, e.sessionId).catch(() => undefined);
		});
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		expect(workingRows(parent.received)).toEqual([]);
		await flush();
		expect(holder.client.isAttached()).toBe(false);
		const rows = workingRows(parent.received);
		expect(rows.map((r) => r.workingSessionId)).toEqual(["X"]);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)?.sessionId).toBe("X");
	});

	it("closing the §8 holder mid-turn (release) shows the working row with a live Stop in the parent (review r2 M1)", async () => {
		const parent = running("P");
		const holder = fresh();
		holderTakes(parent, holder, "X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		expect(workingRows(parent.received)).toEqual([]);
		holder.client.releaseView();
		const rows = workingRows(parent.received);
		expect(rows.map((r) => r.workingSessionId)).toEqual(["X"]);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)?.sessionId).toBe("X");
		expect(parent.notify).not.toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "X" });
	});

	it("a §8 holder released between turns shows nothing then, and the next turn gets the row (review r2 M1)", async () => {
		const parent = running("P");
		const holder = fresh();
		// The holder's tab closes after the first turn, so no tab holds X then.
		let tabOpen = true;
		parent.client.onUnownedWorking((e) => {
			if (tabOpen) void holder.client.attach(parent.client, e.sessionId);
		});
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		holder.client.releaseView();
		tabOpen = false;
		expect(workingRows(parent.received)).toEqual([]);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		expect(workingRows(parent.received).map((r) => r.workingSessionId)).toEqual(["X"]);
	});

	it("a holder attach that fails after the turn ended lets the next turn show its row (review r2 M1)", async () => {
		const parent = running("P");
		const holder = fresh();
		let release!: () => void;
		(holder.client as unknown as { initializePromise: Promise<void> }).initializePromise = new Promise<void>((r) => {
			release = () => {
				(holder.client as unknown as { retired: boolean }).retired = true;
				r();
			};
		});
		parent.client.onUnownedWorking((e) => {
			void holder.client.attach(parent.client, e.sessionId).catch(() => undefined);
		});
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		release();
		await flush();
		expect(workingRows(parent.received)).toEqual([]);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		expect(workingRows(parent.received).map((r) => r.workingSessionId)).toEqual(["X"]);
	});

	/** A holder that holds X until it drops it (New chat there). */
	function droppingHolder(parent: ReturnType<typeof running>) {
		const holder = fresh();
		let holds = true;
		parent.client.onUnownedWorking((e) => {
			if (holds) void holder.client.attach(parent.client, e.sessionId);
		});
		return {
			holder,
			drop: async () => {
				holds = false;
				await holder.client.disconnect();
			},
		};
	}

	it("New chat in a §8 tab mid-turn stops the session and writes no row in the owning tab (review r3 M1)", async () => {
		const parent = running("P");
		const { drop } = droppingHolder(parent);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		await drop();
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "X" });
		expect(workingRows(parent.received)).toEqual([]);
		// Its later turn on this process shows again.
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		const rows = workingRows(parent.received);
		expect(rows.map((r) => r.workingSessionId)).toEqual(["X"]);
		expect(parent.client.getWorkingHereStop(rows[0].rowId)?.sessionId).toBe("X");
	});

	it("a §8 holder dropped between turns lets the next turn show its row (review r3 M1)", async () => {
		const parent = running("P");
		const { drop } = droppingHolder(parent);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		await drop();
		expect(workingRows(parent.received)).toEqual([]);
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		expect(workingRows(parent.received).map((r) => r.workingSessionId)).toEqual(["X"]);
	});

	it("a session shown while no tab held it attaches the tab that holds it now on its next turn (I420 H1: closed, then reopened)", async () => {
		const parent = running("P");
		const holder = fresh();
		let tabOpen = false;
		parent.client.onUnownedWorking((e) => {
			if (tabOpen) void holder.client.attach(parent.client, e.sessionId);
		});
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		expect(workingRows(parent.received)).toHaveLength(1);
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		tabOpen = true;
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		await flush();
		expect(holder.client.isAttached()).toBe(true);
		expect(holder.client.getAttachedHelperId()).toBe("X");
		expect(workingRows(parent.received)).toHaveLength(1);
	});

	it("a §8 holder closed mid-turn gets a row; after that turn ends, the reopened tab attaches on the next turn with no second row (I420 review r2 L3a)", async () => {
		const parent = running("P");
		const first = fresh();
		const reopened = fresh();
		let holder: ReturnType<typeof fresh> | null = first;
		parent.client.onUnownedWorking((e) => {
			if (holder) void holder.client.attach(parent.client, e.sessionId);
		});
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		holder = null;
		first.client.releaseView();
		expect(workingRows(parent.received)).toHaveLength(1);
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		holder = reopened;
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		await flush();
		expect(reopened.client.isAttached()).toBe(true);
		expect(reopened.client.getAttachedHelperId()).toBe("X");
		expect(workingRows(parent.received)).toHaveLength(1);
	});

	it("a repeat turn_start for a §8-attached tab does nothing", async () => {
		const parent = running("P");
		const holder = fresh();
		const seen = holderTakes(parent, holder, "X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		await parent.c.handler.sessionUpdate(upd("X", tend("x1")));
		await parent.c.handler.sessionUpdate(upd("X", tstart("x2")));
		await flush();
		expect(seen).toEqual(["X"]);
		expect(workingRows(parent.received)).toEqual([]);
	});

	it("a helper started from a §8-attached tab links on the process owner and gets its tray row", async () => {
		const parent = running("P");
		const holder = fresh();
		holderTakes(parent, holder, "X");
		await parent.c.handler.sessionUpdate(upd("X", tstart("x1")));
		await flush();
		await parent.c.handler.sessionUpdate(upd("X", spawnLinked("c1", "H")));
		expect(parent.client.getHelperRows().map((r) => r.sessionId)).toEqual(["H"]);
		expect(workingRows(parent.received)).toEqual([]);
	});
});
