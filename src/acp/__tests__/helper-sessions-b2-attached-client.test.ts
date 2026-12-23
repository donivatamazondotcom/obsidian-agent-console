/**
 * Agent-Spawned Sessions slice (b), PR b2, build step 2: the attached client
 * (§2 Attached client, Adopt, Detaching; §1 One tab per helper, attach in
 * place). A helper tab's AcpClient runs on its parent tab's Kiro process:
 * every connection and launch read is the parent's, adopt sends nothing,
 * and the parent's process ending detaches it with the measured cause.
 *
 * Seam: two real AcpClients with real handlers and managers. Faked: the ACP
 * connection's `request` / `notify` (the wire, R4) and the OS teardown
 * (`processOps`, `process.kill`). Items enter through the parent handler's
 * protocol entries, as the SDK delivers them. Assertions sit on what the
 * wire sends and what each client's listeners receive (R3).
 *
 * Tests: T7, T9 and T9c (acp parts), T11 and T11c (acp parts), T11d (the
 * handler reset on detach).
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AcpClient, AttachedSessionError, type AttachChange } from "../acp-client";
import type AgentClientPlugin from "../../plugin";
import type { AgentConfig } from "../acp-client";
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
	initializePromise: Promise<unknown> | null;
	initializingAgentId: string | null;
	reconcileProcessGone: (proc: ChildProcess) => void;
	doInitialize: (...args: unknown[]) => Promise<unknown>;
	handler: {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
		hasRoute: (id: string) => boolean;
		sessionsChanged: (p: { upserted: Array<{ sessionId: string; title?: string; status?: string; parentSessionId?: string }> }) => Promise<void>;
		getHelperRegistry: () => { sessions: Record<string, { tabId: string | null }> };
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

const INIT = {
	protocolVersion: 1,
	agentCapabilities: { loadSession: true },
	authMethods: [],
};

/**
 * I536: Auto-allow is set per agent; every client of the agent shares one
 * plugin, so one flag here stands for the V3 agent's setting. The plugin
 * answers for the launch the client reports (its parent's for an attached
 * client); no launch, off.
 */
const agentAutoAllow = { on: false };
beforeEach(() => {
	agentAutoAllow.on = false;
});

function plugin(autoAllow?: boolean) {
	if (autoAllow !== undefined) agentAutoAllow.on = autoAllow;
	return {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: (config: { id?: string } | null) =>
			agentAutoAllow.on && config !== null,
	} as unknown as AgentClientPlugin;
}

/** A teardown the test releases: the grace sleep waits on it. */
function heldTeardown() {
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	const ops: ProcessOps = {
		listProcesses: () => Promise.resolve([]),
		sleep: () => held,
	};
	return { ops, release };
}

function fakeProc(pid: number) {
	return { pid, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
}

/** A client that runs its own (fake) Kiro V3 process with session `sessionId`. */
function running(sessionId: string, opts: { autoAllow?: boolean; pid?: number; ops?: ProcessOps } = {}) {
	const client = new AcpClient(plugin(opts.autoAllow));
	const c = client as unknown as Internals;
	const request = vi.fn((method: string, _params: unknown) =>
		Promise.resolve(method === acp.methods.agent.session.prompt ? { stopReason: "end_turn" } : { sessionId: "NEW" }),
	);
	const notify = vi.fn(() => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = fakeProc(opts.pid ?? 5000);
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = opts.ops ?? { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	return { client, c, request, notify, received };
}

/** A tab's client with no process yet (a new helper tab). */
function fresh(opts: { autoAllow?: boolean } = {}) {
	const client = new AcpClient(plugin(opts.autoAllow));
	const c = client as unknown as Internals;
	const received: SessionUpdate[] = [];
	const changes: AttachChange[] = [];
	client.onSessionUpdate((u) => received.push(u));
	client.onAttachChange((ch) => changes.push(ch));
	return { client, c, received, changes };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const configUpdate = () => ({
	sessionUpdate: "config_option_update",
	configOptions: [
		{ id: "model", name: "Model", type: "select", currentValue: "m-helper", options: [{ value: "m-helper", name: "Helper model" }] },
	],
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

/** Parent P links helper H; a fresh client attaches to it on the link. */
async function linkedPair(opts: { parentAutoAllow?: boolean; ops?: ProcessOps } = {}) {
	const parent = running("P", { autoAllow: opts.parentAutoAllow, ops: opts.ops });
	const helper = fresh();
	let attached: Promise<void> | null = null;
	parent.client.onHelperEvent((ev) => {
		if (ev.kind === "linked") attached = helper.client.attach(parent.client, ev.helperId, { tabId: "tab-H" });
	});
	await parent.c.handler.sessionUpdate(upd("H", configUpdate()));
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	expect(attached).not.toBeNull();
	await attached;
	return { parent, helper };
}

// Never signal a real process group from a test.
let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("T7: the attached client reads the parent's process and launch state", () => {
	it("is attached, initialized and reports the parent's launch, and fires the attach signal once", async () => {
		const { parent, helper } = await linkedPair();
		expect(helper.client.isAttached()).toBe(true);
		expect(helper.client.getAttachedHelperId()).toBe("H");
		expect(helper.client.isInitialized()).toBe(true);
		expect(helper.client.getInitializeResult()).toBe(INIT);
		expect(helper.client.getLaunchKey()).toBe(parent.client.getLaunchKey());
		expect(helper.client.getCurrentAgentId()).toBe("kiro-cli");
		expect(helper.client.storesSessionConfig()).toBe(true);
		expect(helper.changes).toEqual([
			{ attached: true, helperId: "H", epoch: helper.client.getAttachEpoch(), stoppedHelpers: 0, parentSessionId: "P", turnId: null },
		]);
		// The registry records the helper's tab.
		expect(parent.c.handler.getHelperRegistry().sessions.H?.tabId).toBe("tab-H");
	});

	it("initialize returns the parent's result and never spawns", async () => {
		const { helper } = await linkedPair();
		const spawn = vi.spyOn(helper.c, "doInitialize");
		await expect(helper.client.initialize(V3)).resolves.toBe(INIT);
		expect(spawn).not.toHaveBeenCalled();
	});

	it("newSession, resume, fork, a load of another ID and Rename with AI reject with AttachedSessionError and send nothing", async () => {
		const { parent, helper } = await linkedPair();
		parent.request.mockClear();
		await expect(helper.client.newSession("/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		await expect(helper.client.resumeSession("H", "/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		await expect(helper.client.forkSession("H", "/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		await expect(helper.client.loadSession("OTHER", "/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		await expect(helper.client.requestSideTitle("title?", "/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		expect(parent.request).not.toHaveBeenCalled();
	});

	it("cancel sends session/cancel on the parent's connection", async () => {
		const { parent, helper } = await linkedPair();
		await helper.client.cancel("H");
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
	});

	it("a prompt goes to the helper on the parent's connection", async () => {
		const { parent, helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await helper.client.sendPrompt("H", [{ type: "text", text: "go on" }]);
		expect(parent.request).toHaveBeenCalledWith(
			acp.methods.agent.session.prompt,
			expect.objectContaining({ sessionId: "H" }),
		);
	});

	it("follows the parent agent's Auto-allow on each request, including a change after attach (I536 T7)", async () => {
		const { parent, helper } = await linkedPair({ parentAutoAllow: true });
		await helper.client.loadSession("H", "/vault");
		await helper.client.deliverAdoptQueue(helper.client.getAttachEpoch());
		const answer = await parent.c.handler.requestPermission(ask("H", "tc-1"));
		expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		agentAutoAllow.on = false;
		let second: acp.RequestPermissionResponse | null = null;
		void parent.c.handler.requestPermission(ask("H", "tc-2")).then((r) => (second = r));
		await flush();
		expect(second).toBeNull();
		expect(helper.c.permissionManager.hasPendingFor("H")).toBe(true);
	});
});

describe("T8/T9: adopt sends nothing and the queue is delivered after it", () => {
	it("loadSession of the helper sends nothing and returns the queued config options, uncounted", async () => {
		const { parent, helper } = await linkedPair();
		parent.request.mockClear();
		const result = await helper.client.loadSession("H", "/vault");
		expect(parent.request).not.toHaveBeenCalled();
		expect(result.sessionId).toBe("H");
		expect(result.replayedConversationUpdates).toBeUndefined();
		expect(result.configOptions?.[0]?.currentValue).toBe("m-helper");
		expect(helper.client.getSessionId()).toBe("H");
	});

	it("holds items until deliverAdoptQueue, then delivers them in order with their arrival times", async () => {
		const { parent, helper } = await linkedPair();
		await parent.c.handler.sessionUpdate(upd("H", chunk("one")));
		await parent.c.handler.sessionUpdate(upd("H", chunk("two")));
		expect(helper.received.filter((u) => u.type === "agent_message_chunk")).toEqual([]);
		await helper.client.loadSession("H", "/vault");
		const r = await helper.client.deliverAdoptQueue(helper.client.getAttachEpoch());
		expect(r).toEqual({ delivered: true, dropped: 0 });
		const texts = helper.received.filter((u) => u.type === "agent_message_chunk");
		expect(texts.map((u) => (u as { text: string }).text)).toEqual(["one", "two"]);
		expect(texts.every((u) => typeof u.arrivedAt === "number")).toBe(true);
		// Live after delivery.
		await parent.c.handler.sessionUpdate(upd("H", chunk("three")));
		expect(helper.received.filter((u) => u.type === "agent_message_chunk")).toHaveLength(3);
	});

	it("a delivery under a stale epoch delivers nothing", async () => {
		const { parent, helper } = await linkedPair();
		await parent.c.handler.sessionUpdate(upd("H", chunk("one")));
		await helper.client.loadSession("H", "/vault");
		const epoch = helper.client.getAttachEpoch();
		await parent.client.disconnect();
		const r = await helper.client.deliverAdoptQueue(epoch);
		expect(r.delivered).toBe(false);
		expect(helper.received.filter((u) => u.type === "agent_message_chunk")).toEqual([]);
	});
});

describe("T11: the parent's process ending detaches the helper with the measured cause", () => {
	it("killProcessTree (disconnect) detaches with ended-by-plugin, keeps the session ID and removes the route", async () => {
		const { parent, helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await parent.client.disconnect();
		expect(helper.client.isAttached()).toBe(false);
		expect(helper.client.getSessionId()).toBe("H");
		expect(helper.client.isInitialized()).toBe(false);
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(helper.changes.at(-1)).toEqual({
			attached: false,
			helperId: "H",
			epoch: helper.client.getAttachEpoch(),
			cause: "ended-by-plugin",
			asHelper: true,
			parentSessionId: "P",
		});
		// A second teardown of the same process does nothing more.
		await parent.client.disconnect();
		expect(helper.changes.filter((c) => !c.attached)).toHaveLength(1);
	});

	it("the process exiting on its own detaches with exited", async () => {
		const { parent, helper } = await linkedPair();
		parent.c.reconcileProcessGone(parent.c.agentProcess as ChildProcess);
		expect(helper.changes.at(-1)).toMatchObject({ attached: false, cause: "exited" });
	});

	it("a replacing initialize detaches with ended-by-plugin", async () => {
		const { parent, helper } = await linkedPair();
		vi.spyOn(parent.client as unknown as { recognizeStartupFailure: () => Promise<null> }, "recognizeStartupFailure").mockResolvedValue(null);
		// The relaunch itself fails at the command check, after the old process is gone.
		await expect(parent.client.initialize({ ...V3, id: "other", command: "" })).rejects.toThrow();
		expect(helper.changes.at(-1)).toMatchObject({ attached: false, cause: "ended-by-plugin" });
	});

	it("T11d: detach resets the helper handler's turn tracking with the cause", async () => {
		const { parent, helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await helper.client.deliverAdoptQueue(helper.client.getAttachEpoch());
		await parent.c.handler.sessionUpdate(upd("H", tstart("ht")));
		expect(helper.received.some((u) => u.type === "engine_turn_effect" && u.effect === "start")).toBe(true);
		parent.c.reconcileProcessGone(parent.c.agentProcess as ChildProcess);
		const end = helper.received.find((u) => u.type === "engine_turn_effect" && u.effect === "end");
		expect(end).toMatchObject({ sessionId: "H", turnId: "ht", teardownCause: "exited" });
	});

	it("T11c: the helper's pending approval is cancelled and its queued approval is answered cancelled", async () => {
		const { parent, helper } = await linkedPair();
		// Queued before adopt: answered cancelled, never shown.
		let queued: acp.RequestPermissionResponse | null = null;
		void parent.c.handler.requestPermission(ask("H", "tc-q")).then((r) => (queued = r));
		await flush();
		await parent.client.disconnect();
		await flush();
		expect(queued).toEqual({ outcome: { outcome: "cancelled" } });
		expect(helper.received.some((u) => u.type === "tool_call" || u.type === "tool_call_update")).toBe(false);
	});

	it("T11c: the helper's whenTornDown waits for the parent's teardown", async () => {
		const td = heldTeardown();
		const { parent, helper } = await linkedPair({ ops: td.ops });
		await parent.client.disconnect();
		let done = false;
		void helper.client.whenTornDown().then(() => (done = true));
		await flush();
		expect(done).toBe(false);
		td.release();
		await parent.client.whenTornDown();
		await flush();
		expect(done).toBe(true);
	});

	it("a pending whenAttached wait settles on detach", async () => {
		const { parent, helper } = await linkedPair();
		await parent.client.disconnect();
		await expect(helper.client.whenAttached()).resolves.toBeUndefined();
	});
});

describe("I431: the detach signal says whether the tab ran a helper, and on whose process", () => {
	/** A tab that holds session B attaches to P's process by §8 (not linked). */
	async function joined() {
		const parent = running("P");
		const holder = fresh();
		parent.client.onUnownedWorking((e) => {
			if (e.sessionId === "B") void holder.client.attach(parent.client, "B");
		});
		await parent.c.handler.sessionUpdate(upd("B", tstart("b1")));
		await flush();
		expect(holder.client.isAttached()).toBe(true);
		return { parent, holder };
	}

	it("§8 attach, the parent's process ends: asHelper false and the parent's session ID", async () => {
		const { parent, holder } = await joined();
		expect(holder.client.isAttachedAsHelper()).toBe(false);
		await parent.client.disconnect();
		expect(holder.changes.at(-1)).toMatchObject({
			attached: false,
			cause: "ended-by-plugin",
			asHelper: false,
			parentSessionId: "P",
		});
	});

	it("§8 attach, the tab drops it: the same facts on the dropped change", async () => {
		const { holder } = await joined();
		await holder.client.disconnect();
		expect(holder.changes.at(-1)).toMatchObject({
			attached: false,
			cause: "dropped",
			asHelper: false,
			parentSessionId: "P",
		});
	});

	it("a helper's tab closing (releaseView) carries asHelper true", async () => {
		const { helper } = await linkedPair();
		helper.client.releaseView();
		expect(helper.changes.at(-1)).toMatchObject({
			attached: false,
			cause: "dropped",
			asHelper: true,
			parentSessionId: "P",
		});
	});
});

describe("I518: the attach signal carries the engine turn open at attach", () => {
	it("a §8 attach during turn b1 says b1", async () => {
		const parent = running("P");
		const holder = fresh();
		parent.client.onUnownedWorking((e) => {
			if (e.sessionId === "B") void holder.client.attach(parent.client, "B");
		});
		await parent.c.handler.sessionUpdate(upd("B", tstart("b1")));
		await flush();
		expect(holder.changes[0]).toMatchObject({ attached: true, helperId: "B", turnId: "b1" });
	});

	it("an attach with no open turn says null", async () => {
		const { helper } = await linkedPair();
		expect(helper.changes[0]).toMatchObject({ attached: true, turnId: null });
	});

	it("the client keeps the turn as an attach fact for a listener that subscribes later, and drops it at the detach", async () => {
		const parent = running("P");
		const late = new AcpClient(plugin());
		parent.client.onUnownedWorking((e) => {
			if (e.sessionId === "B") void late.attach(parent.client, "B");
		});
		await parent.c.handler.sessionUpdate(upd("B", tstart("b1")));
		await flush();
		// Reopen closed tab: nobody listened to the emit; the panel reads the facts.
		expect(late.isAttached()).toBe(true);
		expect(late.getAttachedTurnId()).toBe("b1");
		const detaches: AttachChange[] = [];
		late.onAttachChange((ch) => detaches.push(ch));
		await late.disconnect();
		expect(late.getAttachedTurnId()).toBeNull();
		expect(detaches.at(-1)).not.toHaveProperty("turnId");
	});
});

describe("T7: disconnect on an attached client drops only the attachment", () => {
	it("cancels a working helper, removes the route, keeps the session ID and leaves the parent running", async () => {
		const { parent, helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await parent.c.handler.sessionUpdate(upd("H", tstart("ht")));
		parent.notify.mockClear();
		await helper.client.disconnect();
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(parent.c.handler.getHelperRegistry().sessions.H?.tabId).toBeNull();
		expect(helper.client.isAttached()).toBe(false);
		expect(helper.client.getSessionId()).toBe("H");
		expect(parent.client.isInitialized()).toBe(true);
		expect(helper.changes.at(-1)).toMatchObject({ attached: false, cause: "dropped" });
	});

	it("sends no cancel for an idle helper", async () => {
		const { parent, helper } = await linkedPair();
		parent.notify.mockClear();
		await helper.client.disconnect();
		expect(parent.notify).not.toHaveBeenCalled();
	});

	it("doesn't throw after the parent is torn down (quit order)", async () => {
		const { parent, helper } = await linkedPair();
		await parent.client.disconnect();
		await expect(helper.client.disconnect()).resolves.toBeUndefined();
	});
});

describe("T9c: attach in place over a holder running its own process", () => {
	it("retires the holder's connection, kills only its own process and keeps its session ID; an approval's row waits for delivery", async () => {
		const parent = running("P");
		const holder = running("H", { pid: 6000 });
		const changes: AttachChange[] = [];
		holder.client.onAttachChange((ch) => changes.push(ch));
		const holderProc = holder.c.agentProcess as ChildProcess & { kill: ReturnType<typeof vi.fn> };
		const killed = killSpy;
		let attached: Promise<void> | null = null;
		parent.client.onHelperEvent((ev) => {
			if (ev.kind === "linked") attached = holder.client.attach(parent.client, ev.helperId, { tabId: "tab-H" });
		});
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		await attached;
		await flush();
		// After attach, before adopt: the approval waits in the holder's own
		// manager and its row waits in the queue.
		holder.received.length = 0;
		let answer: acp.RequestPermissionResponse | null = null;
		void parent.c.handler.requestPermission(ask("H", "tc-1")).then((r) => (answer = r));
		await flush();
		expect(changes[0]).toMatchObject({ attached: true, helperId: "H", stoppedHelpers: 0 });
		expect(holder.client.isAttached()).toBe(true);
		expect(holder.client.getSessionId()).toBe("H");
		// Its own process ended; the parent's didn't, and no cancel went to the helper.
		expect(killed.mock.calls.some(([pid]) => Math.abs(pid as number) === 6000)).toBe(true);
		expect(killed.mock.calls.some(([pid]) => Math.abs(pid as number) === 5000)).toBe(false);
		expect(holderProc.stdin?.end).toHaveBeenCalled();
		expect(parent.notify).not.toHaveBeenCalled();
		expect(holder.notify).not.toHaveBeenCalled();
		expect(parent.client.isInitialized()).toBe(true);
		expect(holder.c.permissionManager.hasPendingFor("H")).toBe(true);
		expect(holder.received.some((u) => u.type === "tool_call")).toBe(false);
		await holder.client.loadSession("H", "/vault");
		await holder.client.deliverAdoptQueue(holder.client.getAttachEpoch());
		expect(holder.received.some((u) => u.type === "tool_call" && u.toolCallId === "tc-1")).toBe(true);
		expect(answer).toBeNull();
	});

	it("late items from the holder's old connection never reach the tab", async () => {
		const parent = running("P");
		const holder = running("H", { pid: 6000 });
		// The old connection's handler entry, as registerClientHandlers gates it.
		const { gateClientCallbacks } = await import("../acp-client");
		const internals = holder.client as unknown as { connectionGeneration: number };
		const gen = internals.connectionGeneration;
		const oldEntry = gateClientCallbacks(
			holder.c.handler as unknown as Parameters<typeof gateClientCallbacks>[0],
			() => gen === internals.connectionGeneration,
		);
		await holder.client.attach(parent.client, "H");
		await holder.client.loadSession("H", "/vault");
		await holder.client.deliverAdoptQueue(holder.client.getAttachEpoch());
		await oldEntry.sessionUpdate(upd("H", chunk("late replay")));
		expect(holder.received.some((u) => u.type === "agent_message_chunk")).toBe(false);
		await parent.c.handler.sessionUpdate(upd("H", chunk("live")));
		const live = holder.received.filter((u) => u.type === "agent_message_chunk");
		expect(live).toHaveLength(1);
		expect(live[0]?.replayed).toBeUndefined();
	});

	it("a holder whose own process had working helpers detaches them and reports the count", async () => {
		const parent = running("P");
		const holder = running("H", { pid: 6000 });
		const child = fresh();
		holder.client.onHelperEvent((ev) => {
			if (ev.kind === "linked") void child.client.attach(holder.client, ev.helperId);
		});
		await holder.c.handler.sessionUpdate(upd("H", linkOutput("G")));
		await holder.c.handler.sessionUpdate(upd("G", tstart("gt")));
		expect(child.client.isAttached()).toBe(true);
		const changes: AttachChange[] = [];
		holder.client.onAttachChange((ch) => changes.push(ch));
		await holder.client.attach(parent.client, "H");
		expect(changes[0]).toMatchObject({ attached: true, stoppedHelpers: 1 });
		expect(child.client.isAttached()).toBe(false);
		expect(child.changes.at(-1)).toMatchObject({ attached: false, cause: "ended-by-plugin" });
	});

	it("a holder still initializing settles first and leaves no second process", async () => {
		const parent = running("P");
		const holder = fresh();
		let finish!: () => void;
		const init = new Promise<unknown>((r) => (finish = () => r(INIT)));
		holder.c.initializePromise = init;
		holder.c.initializingAgentId = "kiro-cli";
		let done = false;
		const attaching = holder.client.attach(parent.client, "H").then(() => (done = true));
		await flush();
		expect(done).toBe(false);
		finish();
		await attaching;
		expect(holder.client.isAttached()).toBe(true);
		expect(holder.c.agentProcess).toBeNull();
	});
});

describe("T25: roster facts, the attach signal's parent and the parent recheck (step 4c)", () => {
	it("getHelperInfo reads the parent's registry; onHelperInfo fires on a title or status change only, and adds no transcript item", async () => {
		const { parent, helper } = await linkedPair();
		const infos: Array<{ title: string | null; reportedStatus: string | null }> = [];
		helper.client.onHelperInfo((i) => infos.push(i));
		expect(helper.client.getHelperInfo()).toEqual({ title: null, reportedStatus: null });
		helper.received.length = 0;
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Lint the vault" }] });
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Lint the vault" }] });
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Lint the vault", status: "running eslint" }] });
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "OTHER", title: "Not mine" }] });
		expect(infos).toEqual([
			{ title: "Lint the vault", reportedStatus: null },
			{ title: "Lint the vault", reportedStatus: "running eslint" },
		]);
		expect(helper.client.getHelperInfo()).toEqual({ title: "Lint the vault", reportedStatus: "running eslint" });
		expect(helper.received).toEqual([]);
	});

	it("a roster title that arrived before the attach is read on attach", async () => {
		const parent = running("P");
		const helper = fresh();
		let attached: Promise<void> | null = null;
		parent.client.onHelperEvent((ev) => {
			if (ev.kind === "linked") attached = helper.client.attach(parent.client, ev.helperId);
		});
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Early title", parentSessionId: "P" }] });
		await attached;
		expect(helper.client.getHelperInfo()).toEqual({ title: "Early title", reportedStatus: null });
	});

	it("after a detach, onHelperInfo stops firing and getHelperInfo is null", async () => {
		const { parent, helper } = await linkedPair();
		const infos: unknown[] = [];
		helper.client.onHelperInfo((i) => infos.push(i));
		await helper.client.disconnect();
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Later" }] });
		expect(infos).toEqual([]);
		expect(helper.client.getHelperInfo()).toBeNull();
	});

	it("getSessionTitle reads the connection's registry, the parent's for an attached client", async () => {
		const { parent, helper } = await linkedPair();
		await parent.c.handler.sessionsChanged({ upserted: [{ sessionId: "H", title: "Lint the vault" }] });
		expect(parent.client.getSessionTitle("H")).toBe("Lint the vault");
		expect(helper.client.getSessionTitle("H")).toBe("Lint the vault");
		expect(helper.client.getSessionTitle("nobody")).toBeNull();
	});

	it("the attach signal carries the session of the tab whose process it attaches to", async () => {
		const { helper } = await linkedPair();
		expect(helper.changes[0]).toMatchObject({ attached: true, parentSessionId: "P" });
		expect(helper.client.getAttachedParentSessionId()).toBe("P");
		await helper.client.disconnect();
		expect(helper.client.getAttachedParentSessionId()).toBeNull();
	});

	it("an attach whose parent process ended while the holder initialized never attaches", async () => {
		const parent = running("P");
		const holder = fresh();
		let finish!: () => void;
		holder.c.initializePromise = new Promise<unknown>((r) => (finish = () => r(INIT)));
		holder.c.initializingAgentId = "kiro-cli";
		const gen = parent.client.getProcessGeneration();
		const attaching = holder.client.attach(parent.client, "H", { parentGeneration: gen });
		await flush();
		await parent.client.disconnect();
		expect(parent.client.getProcessGeneration()).not.toBe(gen);
		finish();
		await attaching;
		expect(holder.client.isAttached()).toBe(false);
		expect(holder.changes).toEqual([]);
		expect(parent.c.handler.hasRoute("H")).toBe(false);
	});

	it("an attach given a generation the parent already left never attaches", async () => {
		const parent = running("P");
		const holder = fresh();
		const gen = parent.client.getProcessGeneration();
		await parent.client.disconnect();
		await holder.client.attach(parent.client, "H", { parentGeneration: gen });
		expect(holder.client.isAttached()).toBe(false);
		expect(holder.changes).toEqual([]);
	});

	it("an attach with the current generation attaches", async () => {
		const parent = running("P");
		const holder = fresh();
		await holder.client.attach(parent.client, "H", { parentGeneration: parent.client.getProcessGeneration() });
		expect(holder.client.isAttached()).toBe(true);
	});
});

describe("§2 helper branch: forgetSessionId (step 4d, r42 M3)", () => {
	it("clears the kept helper ID after the drop, so the holder lookup can't find it", async () => {
		const { helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await helper.client.disconnect();
		expect(helper.client.getSessionId()).toBe("H");
		helper.client.forgetSessionId("H");
		expect(helper.client.getSessionId()).toBeNull();
	});

	it("keeps an ID that no longer names the helper (after a fallback)", async () => {
		const { helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		await helper.client.disconnect();
		helper.client.forgetSessionId("other");
		expect(helper.client.getSessionId()).toBe("H");
	});

	it("does nothing while attached", async () => {
		const { helper } = await linkedPair();
		await helper.client.loadSession("H", "/vault");
		helper.client.forgetSessionId("H");
		expect(helper.client.getSessionId()).toBe("H");
		expect(helper.client.isAttached()).toBe(true);
	});
});
