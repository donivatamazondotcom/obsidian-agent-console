/**
 * I491: a tab that joins another tab's Kiro process in adopt mode (a §8
 * join, the I420 reopen join, Open helper in place) shows a turn that was
 * already running there, even when that turn's `turn_start` went to an
 * earlier route and never reached this tab's queue.
 *
 * Seam: real AcpClients with real handlers. Faked: the ACP wire
 * (`request` / `notify`) and OS teardown. Items enter through the parent
 * handler's protocol entry; assertions sit on what each client's listeners
 * receive and what the wire sends.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
		isWorkingHereStoppable: (id: string) => boolean;
		getHelperRegistry: () => {
			sessions: Record<string, { currentTurnId: string | null; turnStartedAt?: number }>;
		};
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
	return { client, c, request, notify };
}

/** A tab's client, recording what its listeners receive. */
function tab() {
	const client = new AcpClient(plugin());
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	const effects = () =>
		received.filter((u) => u.type === "engine_turn_effect") as Array<
			SessionUpdate & { effect: string; turnId: string; startedAt?: number; cause?: string }
		>;
	return { client, received, effects };
}

/** What the lazy session does for an adopt attach: attach, load (no wire call), deliver. */
async function join(t: ReturnType<typeof tab>, parent: AcpClient, id: string, tabId: string) {
	await t.client.attach(parent, id, { tabId });
	await t.client.loadSession(id, "/vault");
	return t.client.deliverAdoptQueue(t.client.getAttachEpoch());
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason = "end_turn") =>
	marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason } });
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

beforeEach(() => {
	vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => vi.restoreAllMocks());

/** U joined P's process in tab1; t1 started while tab1 held it; tab1 closed. */
async function joinedThenClosedMidTurn() {
	const P = running("P");
	const tab1 = tab();
	await join(tab1, P.client, "U", "tab-1");
	await P.c.handler.sessionUpdate(upd("U", tstart("t1")));
	expect(tab1.effects().map((e) => e.effect)).toEqual(["start"]);
	tab1.client.releaseView();
	return { P, tab1 };
}

describe("I491: an adopt join shows a turn already running on the keeper's process", () => {
	it("a chat closed mid-turn and reopened gets one start for that turn, clocked from the keeper's record", async () => {
		const { P } = await joinedThenClosedMidTurn();
		const startedAt = P.c.handler.getHelperRegistry().sessions.U?.turnStartedAt;
		expect(startedAt).toEqual(expect.any(Number));
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		const starts = tab2.effects().filter((e) => e.effect === "start");
		expect(starts).toHaveLength(1);
		expect(starts[0]).toMatchObject({ sessionId: "U", turnId: "t1", startedAt });
	});

	it("Stop in the reopened tab cancels the turn on the keeper's connection", async () => {
		const { P } = await joinedThenClosedMidTurn();
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		await tab2.client.cancel("U");
		expect(P.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "U" });
		expect(tab2.effects().at(-1)).toMatchObject({ effect: "end", turnId: "t1", cause: "stop" });
		await P.c.handler.sessionUpdate(upd("U", tend("t1", "cancelled")));
		expect(tab2.effects().at(-1)).toMatchObject({ effect: "settle", turnId: "t1" });
	});

	it("someone always has Stop: the keeper's row gives it to the reopened tab and takes it back on release", async () => {
		const { P } = await joinedThenClosedMidTurn();
		expect(P.c.handler.isWorkingHereStoppable("U")).toBe(true);
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		expect(P.c.handler.isWorkingHereStoppable("U")).toBe(false);
		tab2.client.releaseView();
		expect(P.c.handler.isWorkingHereStoppable("U")).toBe(true);
	});

	it("the turn's end reaching the reopened tab ends its turn", async () => {
		const { P } = await joinedThenClosedMidTurn();
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		await P.c.handler.sessionUpdate(upd("U", tend("t1")));
		expect(tab2.effects().map((e) => e.effect)).toEqual(["start", "end", "settle"]);
		expect(tab2.effects()[1]).toMatchObject({ turnId: "t1", cause: "turn_end" });
	});

	it("a chat closed before its turn started gets exactly one start, from its queue", async () => {
		const P = running("P");
		await P.c.handler.sessionUpdate(upd("U", tstart("t1")));
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		expect(tab2.effects().filter((e) => e.effect === "start")).toHaveLength(1);
		expect(tab2.effects()[0]).toMatchObject({ turnId: "t1" });
	});

	it("a queue holding an ended turn and a newer open one shows each once, with no superseded effects", async () => {
		const P = running("P");
		await P.c.handler.sessionUpdate(upd("U", tstart("t1")));
		await P.c.handler.sessionUpdate(upd("U", tend("t1")));
		await P.c.handler.sessionUpdate(upd("U", tstart("t2")));
		expect(P.c.handler.getHelperRegistry().sessions.U?.currentTurnId).toBe("t2");
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		expect(tab2.effects().map((e) => `${e.effect}:${e.turnId}`)).toEqual([
			"start:t1",
			"end:t1",
			"settle:t1",
			"start:t2",
		]);
	});

	it("a turn that ended before the reopen starts nothing", async () => {
		const P = running("P");
		const tab1 = tab();
		await join(tab1, P.client, "U", "tab-1");
		await P.c.handler.sessionUpdate(upd("U", tstart("t1")));
		await P.c.handler.sessionUpdate(upd("U", tend("t1")));
		tab1.client.releaseView();
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		expect(tab2.effects().filter((e) => e.effect === "start")).toHaveLength(0);
	});

	it("delivering twice starts the turn once, and a stale epoch starts nothing", async () => {
		const { P } = await joinedThenClosedMidTurn();
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		await tab2.client.deliverAdoptQueue(tab2.client.getAttachEpoch());
		expect(tab2.effects().filter((e) => e.effect === "start")).toHaveLength(1);

		const tab3 = tab();
		await tab3.client.attach(P.client, "V", { tabId: "tab-3" });
		await tab3.client.loadSession("V", "/vault");
		await P.c.handler.sessionUpdate(upd("V", tstart("v1")));
		const stale = tab3.client.getAttachEpoch() - 1;
		await tab3.client.deliverAdoptQueue(stale);
		expect(tab3.effects()).toHaveLength(0);
	});

	it("a tab closed before its queue was delivered, reopened, shows the live turn", async () => {
		const P = running("P");
		const tab1 = tab();
		await tab1.client.attach(P.client, "U", { tabId: "tab-1" });
		await tab1.client.loadSession("U", "/vault");
		await P.c.handler.sessionUpdate(upd("U", tstart("t1")));
		tab1.client.releaseView();
		const tab2 = tab();
		await join(tab2, P.client, "U", "tab-2");
		expect(tab2.effects().filter((e) => e.effect === "start")).toEqual([
			expect.objectContaining({ turnId: "t1" }),
		]);
	});

	it("Open helper in place on a working tab-less helper shows its live turn", async () => {
		const P = running("P");
		await P.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		await P.c.handler.sessionUpdate(upd("H", tstart("h1")));
		const holder = tab();
		await join(holder, P.client, "H", "tab-H");
		expect(holder.effects().filter((e) => e.effect === "start")).toEqual([
			expect.objectContaining({ sessionId: "H", turnId: "h1" }),
		]);
	});

	it("a link-time helper attach whose queue holds the turn_start starts it once", async () => {
		const P = running("P");
		await P.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		const helper = tab();
		await helper.client.attach(P.client, "H", { tabId: "tab-H" });
		await P.c.handler.sessionUpdate(upd("H", tstart("h1")));
		await helper.client.loadSession("H", "/vault");
		await helper.client.deliverAdoptQueue(helper.client.getAttachEpoch());
		expect(helper.effects().filter((e) => e.effect === "start")).toHaveLength(1);
	});
});
