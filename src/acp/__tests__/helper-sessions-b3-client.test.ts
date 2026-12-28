/**
 * Agent-Spawned Sessions b3, commit 4: the client.
 *
 * - `attach(parent, id, { mode: "load" })` adds no route: the helper stays
 *   tab-less until the tab's `loadSession` sends `session/load` on the
 *   parent's connection and adds the route in the same step. The replay
 *   renders; items from before the load are gone (T28, T28d).
 * - A replay that ends inside the helper's open turn returns its prompt as
 *   `openTurnPromptId` and starts the tab's synthetic turn with it, no
 *   anchor, clocked from the registry's `turn_start` time (T28c).
 * - A failed load removes the route and hands the terminal manager back;
 *   the helper is tab-less again (T28e client half).
 * - `releaseView()` removes the route, sends no `session/cancel`, and moves
 *   the helper's pending requests to the parent with their resolvers (T15
 *   client half, T35 client half).
 * - `cancelHelper()` and parent Stop (T27b client half, T30c).
 * - `getHelperRows` / `onHelperRowsChange`; `hasPendingFor` passthrough.
 *
 * Seam: two real AcpClients with real handlers and managers; the wire
 * (`request` / `notify`) is faked (R4). Updates enter through the parent
 * handler's protocol entries (R2).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1, §2,
 * §5, §12.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AcpClient, type AgentConfig } from "../acp-client";
import type AgentClientPlugin from "../../plugin";
import type { SessionUpdate } from "../../types/session";
import type { ProcessOps } from "../process-teardown";
import type { PermissionManager } from "../permission-handler";
import { runHelperReview, type HelperReviewPorts } from "../../ui/ChatHelperTray";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: ProcessOps;
	terminalManager: unknown;
	handler: {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
		hasRoute: (id: string) => boolean;
		isTabless: (id: string) => boolean;
		getHelperTerminals: (id: string) => { hasLiveTerminals: () => boolean; killAllTerminals: () => void } | undefined;
		getHelperRegistry: () => { sessions: Record<string, { tabId?: string | null }> };
	};
	permissionManager: {
		hasPendingFor: (id: string) => boolean;
		respond: (requestId: string, optionId: string) => void;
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
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
}

type Req = (method: string, params: { sessionId?: string }) => Promise<unknown>;

function running(sessionId: string) {
	const client = new AcpClient(plugin());
	const c = client as unknown as Internals;
	let impl: Req = (method) =>
		Promise.resolve(method === acp.methods.agent.session.prompt ? { stopReason: "end_turn" } : {});
	const request = vi.fn((method: string, params: { sessionId?: string }) => impl(method, params));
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
	return { client, c, request, notify, received, setRequest: (f: Req) => (impl = f) };
}

function fresh() {
	const client = new AcpClient(plugin());
	const c = client as unknown as Internals;
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	return { client, c, received };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
const rtstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id, replay: true });
const rtend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" }, replay: true });
const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const userChunk = (text: string) => ({
	sessionUpdate: "user_message_chunk",
	content: { type: "text", text },
	_meta: { kiro: { replay: true } },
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

/** Parent P links tab-less helper H (no tab took it). */
async function tablessPair() {
	const parent = running("P");
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	expect(parent.c.handler.isTabless("H")).toBe(true);
	return { parent, helper: fresh() };
}

/** Make the parent's session/load for H replay `items` before answering. */
function replayOnLoad(parent: ReturnType<typeof running>, items: Record<string, unknown>[], fail = false) {
	parent.setRequest(async (method, params) => {
		if (method !== acp.methods.agent.session.load) return {};
		for (const item of items) await parent.c.handler.sessionUpdate(upd(params.sessionId ?? "", item));
		if (fail) throw new Error("load failed");
		return {};
	});
}

let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	vi.restoreAllMocks();
	void killSpy;
});

describe("T28: an on-demand open loads the helper on the parent's process", () => {
	it("attach in load mode adds no route; loadSession sends session/load on the parent's connection and the replay renders", async () => {
		const { parent, helper } = await tablessPair();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		expect(helper.client.isAttached()).toBe(true);
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		replayOnLoad(parent, [userChunk("task"), chunk("reply")]);
		const result = await helper.client.loadSession("H", "/vault");
		const load = parent.request.mock.calls.find(([m]) => m === acp.methods.agent.session.load);
		expect(load?.[1]).toMatchObject({ sessionId: "H" });
		expect(parent.c.handler.hasRoute("H")).toBe(true);
		expect(result.replayedConversationUpdates).toBe(2);
		const texts = helper.received.filter((u) => u.type === "agent_message_chunk" || u.type === "user_message_chunk");
		expect(texts.map((u) => (u as { text: string }).text)).toEqual(["task", "reply"]);
		expect(texts.every((u) => u.replayed === true)).toBe(true);
	});

	it("T28d: items between the attach and the load request reach nothing; the transcript is the replay then live items", async () => {
		const { parent, helper } = await tablessPair();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
		await parent.c.handler.sessionUpdate(upd("H", chunk("early")));
		await parent.c.handler.sessionUpdate(upd("H", tend("t1")));
		replayOnLoad(parent, [userChunk("task"), chunk("early")]);
		await helper.client.loadSession("H", "/vault");
		await parent.c.handler.sessionUpdate(upd("H", chunk("late")));
		const texts = helper.received
			.filter((u) => u.type === "agent_message_chunk")
			.map((u) => (u as { text: string }).text);
		expect(texts).toEqual(["early", "late"]);
		expect(helper.received.filter((u) => u.type === "engine_turn_effect")).toHaveLength(0);
	});

	it("lends the helper's terminal manager at load, and the parent keeps counting its live terminals", async () => {
		const { parent, helper } = await tablessPair();
		const lent = parent.c.handler.getHelperTerminals("H");
		expect(lent).toBeDefined();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		expect(helper.c.terminalManager).toBe(lent);
		vi.spyOn(lent!, "hasLiveTerminals").mockReturnValue(true);
		expect(parent.client.hasLiveTerminals()).toBe(true);
		helper.client.releaseView();
		expect(helper.c.terminalManager).not.toBe(lent);
		expect(parent.client.hasLiveTerminals()).toBe(true);
	});
});

describe("T28c: a load that ends inside the helper's open turn", () => {
	async function openTurnLoad(items: Record<string, unknown>[]) {
		const { parent, helper } = await tablessPair();
		const now = vi.spyOn(Date, "now");
		now.mockReturnValue(7000);
		await parent.c.handler.sessionUpdate(upd("H", tstart("t2")));
		now.mockRestore();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, items);
		const result = await helper.client.loadSession("H", "/vault");
		return { parent, helper, result };
	}

	it("gives the open turn its prompt from the last replayed user message, no anchor, clocked from turn_start", async () => {
		const { parent, helper, result } = await openTurnLoad([
			userChunk("first"),
			rtstart("t1"),
			chunk("a"),
			rtend("t1"),
			userChunk("second"),
			rtstart("t2"),
			chunk("b"),
		]);
		const users = helper.received.filter((u) => u.type === "user_message_chunk") as (SessionUpdate & {
			messageId?: string;
		})[];
		expect(users).toHaveLength(2);
		expect(users[0].messageId).toBeTruthy();
		expect(users[1].messageId).not.toBe(users[0].messageId);
		expect(result.openTurnPromptId).toBe(users[1].messageId);
		const effects = helper.received.filter((u) => u.type === "engine_turn_effect");
		expect(effects).toHaveLength(1);
		expect(effects[0]).toMatchObject({
			effect: "start",
			turnId: "t2",
			promptId: users[1].messageId,
			startedAt: 7000,
		});
		await parent.c.handler.sessionUpdate(upd("H", tend("t2")));
		const ends = helper.received.filter((u) => u.type === "engine_turn_effect" && (u as { effect: string }).effect === "end");
		expect(ends).toHaveLength(1);
	});

	it("a replay with no user message after its last turn_end starts the turn with no prompt (the anchor is written)", async () => {
		const { helper, result } = await openTurnLoad([userChunk("first"), rtstart("t1"), chunk("a"), rtend("t1")]);
		expect(result.openTurnPromptId).toBeUndefined();
		const start = helper.received.find((u) => u.type === "engine_turn_effect");
		expect(start).toMatchObject({ effect: "start", turnId: "t2" });
		expect((start as { promptId?: string }).promptId).toBeUndefined();
	});

	it("a live turn_end that closes the turn before the load answers leaves the tab not working", async () => {
		const { parent, helper } = await tablessPair();
		await parent.c.handler.sessionUpdate(upd("H", tstart("t2")));
		await helper.client.attach(parent.client, "H", { mode: "load" });
		parent.setRequest(async (method, params) => {
			if (method !== acp.methods.agent.session.load) return {};
			await parent.c.handler.sessionUpdate(upd(params.sessionId ?? "", userChunk("second")));
			await parent.c.handler.sessionUpdate(upd(params.sessionId ?? "", tend("t2")));
			return {};
		});
		await helper.client.loadSession("H", "/vault");
		expect(helper.received.filter((u) => u.type === "engine_turn_effect")).toHaveLength(0);
	});
});

describe("T28e: a load that fails", () => {
	it("removes the route and hands the terminal manager back; the helper's approvals go to the parent", async () => {
		const { parent, helper } = await tablessPair();
		const own = helper.c.terminalManager;
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, [chunk("partial")], true);
		await expect(helper.client.loadSession("H", "/vault")).rejects.toThrow("load failed");
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(helper.c.terminalManager).toBe(own);
		expect(helper.client.isAttached()).toBe(true);
		void parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(parent.c.permissionManager.hasPendingFor("H")).toBe(true);
		expect(helper.c.permissionManager.hasPendingFor("H")).toBe(false);
		// A retry adds the route once.
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		expect(parent.c.handler.hasRoute("H")).toBe(true);
	});
});

describe("releaseView: closing a helper tab doesn't stop the helper (§5)", () => {
	it("removes the route, sends no session/cancel, and moves its pending request to the parent with its resolver", async () => {
		const { parent, helper } = await tablessPair();
		await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
		await helper.client.attach(parent.client, "H", { mode: "load", tabId: "tab-H" });
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		const answer = parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(helper.c.permissionManager.hasPendingFor("H")).toBe(true);
		helper.client.releaseView();
		expect(parent.notify).not.toHaveBeenCalled();
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(parent.c.handler.isTabless("H")).toBe(true);
		expect(helper.client.isAttached()).toBe(false);
		expect(parent.c.handler.getHelperRegistry().sessions.H?.tabId).toBeNull();
		expect(helper.c.permissionManager.hasPendingFor("H")).toBe(false);
		expect(parent.c.permissionManager.hasPendingFor("H")).toBe(true);
		const row = parent.received.find(
			(u) => u.type === "tool_call" && (u as { askedBy?: string }).askedBy === "H",
		) as { permissionRequest: { requestId: string } } | undefined;
		expect(row).toBeDefined();
		parent.c.permissionManager.respond(row!.permissionRequest.requestId, "allow");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});
});

describe("Stop: tray Stop, Stop in the helper tab, and parent Stop", () => {
	it("T30c: cancelHelper sends session/cancel for the helper on the parent's connection and kills its terminals", async () => {
		const { parent } = await tablessPair();
		const kill = vi.spyOn(parent.c.handler.getHelperTerminals("H")!, "killAllTerminals");
		await parent.client.cancelHelper("H");
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
		expect(kill).toHaveBeenCalled();
	});

	it("T27b: parent Stop cancels the parent's own and unknown IDs' requests, and leaves a tab-less helper's request and terminals", async () => {
		const { parent } = await tablessPair();
		const own = parent.c.handler.requestPermission(ask("P", "p1"));
		const unknown = parent.c.handler.requestPermission(ask("X", "x1"));
		void parent.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		const kill = vi.spyOn(parent.c.handler.getHelperTerminals("H")!, "killAllTerminals");
		await parent.client.cancel("P");
		await expect(own).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		await expect(unknown).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(parent.c.permissionManager.hasPendingFor("H")).toBe(true);
		expect(kill).not.toHaveBeenCalled();
	});
});

describe("rows and pending passthrough (§12 data path)", () => {
	it("getHelperRows lists linked helpers with the pending fact from either manager; a change fires onHelperRowsChange", async () => {
		const { parent, helper } = await tablessPair();
		const fired = vi.fn();
		parent.client.onHelperRowsChange(fired);
		expect(parent.client.getHelperRows().map((r) => r.sessionId)).toEqual(["H"]);
		expect(parent.client.getHelperRows()[0].pending).toBe(false);
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		fired.mockClear();
		void parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(helper.client.hasPendingFor("H")).toBe(true);
		expect(fired).toHaveBeenCalled();
		expect(parent.client.getHelperRows()[0].pending).toBe(true);
	});
});

describe("I434: getHelperRows normalizes the last turn end's stop reason", () => {
	it.each([
		["max_tokens", "maxTokens"],
		["max_turn_requests", "maxRequests"],
		["refusal", "refusal"],
		["error", "error"],
		["cancelled", "cancelled"],
		["end_turn", "endTurn"],
		["weird", "unknown"],
	])("a helper turn_end with stopReason %s reads as stopKind %s", async (stopReason, stopKind) => {
		const { parent } = await tablessPair();
		await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
		await parent.c.handler.sessionUpdate(
			upd("H", marker({ kind: "turn_end", turnId: "t1", turnEnd: { stopReason } })),
		);
		const row = parent.client.getHelperRows()[0];
		expect(row.lastTurnEnd?.stopKind).toBe(stopKind);
		expect(row.lastTurnEnd).not.toHaveProperty("reason");
	});

	it.each([
		["no turnEnd", {}],
		["an empty stopReason", { turnEnd: { stopReason: "" } }],
	])("a helper turn_end with %s reads as endTurn (Done), not unknown", async (_name, extra) => {
		const { parent } = await tablessPair();
		await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
		await parent.c.handler.sessionUpdate(upd("H", marker({ kind: "turn_end", turnId: "t1", ...extra })));
		expect(parent.client.getHelperRows()[0].lastTurnEnd?.stopKind).toBe("endTurn");
	});
});

describe("round-6 Low: an attached helper tab's wait fact", () => {
	it("counts a request for the helper waiting in its own manager or in the parent's area, and stops after release", async () => {
		const { parent, helper } = await tablessPair();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		const changes: string[] = [];
		helper.client.onPendingWaitChange((id) => changes.push(id));
		// Before the load: a request goes to the parent's area (tab-less).
		void parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(helper.client.hasPendingWait("H")).toBe(true);
		expect(changes).toContain("H");
		helper.client.releaseView();
		expect(helper.client.hasPendingWait("H")).toBe(false);
	});
});

describe("commit 6: the facts the on-demand open reads (§2)", () => {
	it("isLiveHelper: a linked helper on a running, unattached client; not an unknown ID, an attached client or a stopped process", async () => {
		const { parent, helper } = await tablessPair();
		expect(parent.client.isLiveHelper("H")).toBe(true);
		expect(parent.client.isLiveHelper("X")).toBe(false);
		await helper.client.attach(parent.client, "H", { mode: "load" });
		expect(helper.client.isLiveHelper("H")).toBe(false);
		parent.c.connection = null;
		expect(parent.client.isLiveHelper("H")).toBe(false);
	});

	it("isAttachedForLoad is true only for a load-mode attach, until release", async () => {
		const { parent, helper } = await tablessPair();
		expect(helper.client.isAttachedForLoad()).toBe(false);
		await helper.client.attach(parent.client, "H", { mode: "load" });
		expect(helper.client.isAttachedForLoad()).toBe(true);
		helper.client.releaseView();
		expect(helper.client.isAttachedForLoad()).toBe(false);
		await helper.client.attach(parent.client, "H", { mode: "adopt" });
		expect(helper.client.isAttachedForLoad()).toBe(false);
	});

	it("hasPendingInParent: a request for the helper held in the parent's area, not one held in the tab", async () => {
		const { parent, helper } = await tablessPair();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		void parent.c.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(helper.client.hasPendingInParent("H")).toBe(true);
		const fresh2 = await tablessPair();
		await fresh2.helper.client.attach(fresh2.parent.client, "H", { mode: "load" });
		replayOnLoad(fresh2.parent, []);
		await fresh2.helper.client.loadSession("H", "/vault");
		void fresh2.parent.c.handler.requestPermission(ask("H", "a2"));
		await flush();
		expect(fresh2.helper.client.hasPendingFor("H")).toBe(true);
		expect(fresh2.helper.client.hasPendingInParent("H")).toBe(false);
	});

	it("a row says whether the helper is tab-less: true until a load adds the route, true again after release", async () => {
		const { parent, helper } = await tablessPair();
		expect(parent.client.getHelperRows()[0].tabless).toBe(true);
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		expect(parent.client.getHelperRows()[0].tabless).toBe(false);
		helper.client.releaseView();
		expect(parent.client.getHelperRows()[0].tabless).toBe(true);
	});

	it("T34 edge: a titled session_info_update for a tab-less helper sets its row title and fires a row change", async () => {
		const { parent } = await tablessPair();
		const fired = vi.fn();
		parent.client.onHelperRowsChange(fired);
		await parent.c.handler.sessionUpdate(upd("H", { sessionUpdate: "session_info_update", title: "Lint the docs" }));
		expect(parent.client.getHelperRows()[0].title).toBe("Lint the docs");
		expect(fired).toHaveBeenCalled();
	});
});

/** The real manager behind the test client's narrowed field. */
const locate = (p: ReturnType<typeof running>, id: string) =>
	(p.c.permissionManager as unknown as PermissionManager).locatePendingFor(id);

describe("Review's request lookup (§12 Review, T30, T30b)", () => {
	// A helper's row in the parent is keyed `H:h1` (rowKey), the key the DOM carries.
	// I546: every waiting request has its own buttons, so Review points at
	// the helper's own row and nothing is "ahead" of it.
	it("a helper request that arrived after the parent's own: the helper's own row", async () => {
		const { parent } = await tablessPair();
		void parent.c.handler.requestPermission(ask("P", "p1"));
		void parent.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(locate(parent, "H")).toEqual({ toolCallId: "H:h1" });
		expect(parent.client.locateHelperRequest("H")).toEqual({ kind: "parent", toolCallId: "H:h1" });
	});

	it("the helper's request is the only one: its own row", async () => {
		const { parent } = await tablessPair();
		void parent.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(parent.client.locateHelperRequest("H")).toEqual({ kind: "parent", toolCallId: "H:h1" });
	});

	it("I546: two helpers' requests waiting: each helper's Review scrolls to its own card, with no notice", async () => {
		const { parent } = await tablessPair();
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H2")));
		void parent.c.handler.requestPermission(ask("H", "h1"));
		void parent.c.handler.requestPermission(ask("H2", "h2"));
		await flush();
		const rows = parent.client.getHelperRows();
		expect(rows.filter((r) => r.pending).map((r) => r.sessionId).sort()).toEqual(["H", "H2"]);
		const scrollTo = vi.fn();
		const notify = vi.fn();
		const ports: HelperReviewPorts = {
			locate: (id) => parent.client.locateHelperRequest(id),
			joined: () => false,
			isOwnChat: () => false,
			findChatTab: () => null,
			findOwnerTab: () => null,
			notify,
			scrollTo,
			openTab: vi.fn(),
		};
		runHelperReview("H2", ports);
		runHelperReview("H", ports);
		expect(scrollTo.mock.calls).toEqual([["H2:h2"], ["H:h1"]]);
		expect(notify).not.toHaveBeenCalled();
	});

	it("a request held in the helper's open tab: the tab; none held: none", async () => {
		const { parent, helper } = await tablessPair();
		expect(parent.client.locateHelperRequest("H")).toEqual({ kind: "none" });
		expect(locate(parent, "H")).toBeNull();
		await helper.client.attach(parent.client, "H", { mode: "load" });
		replayOnLoad(parent, []);
		await helper.client.loadSession("H", "/vault");
		void parent.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(helper.client.hasPendingFor("H")).toBe(true);
		expect(parent.client.locateHelperRequest("H")).toEqual({ kind: "tab" });
	});
});
