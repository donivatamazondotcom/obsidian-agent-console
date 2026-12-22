/**
 * Helper adapter architecture, A3: the gate change keeps today's behavior.
 *
 * The helper path in `sessionUpdate`, `routePermission` and the terminal
 * entries is now taken for a linked helper, a routed session or a
 * connection that `holdsUnlinkedTraffic`, instead of on `isKiroV3()`.
 *
 * - For Kiro V2 and agents that aren't Kiro, with nothing linked, every
 *   update and request takes the tab's own path, as the `!isKiroV3()`
 *   branch did: own-session updates render in order, a foreign ID's update
 *   is counted and dropped by the emit filter (never queued). A request for
 *   the tab's own ID reaches the manager unlabelled; one for a stray ID is
 *   labelled in this tab, so it can't wait unseen (smoke 2026-12-22: the
 *   child-session form of claude-agent-acp 0.89.x). Frames are the shapes those
 *   agents send (Kiro V2, Codex 1.1.0, Gemini, Claude Code and Codex 2.16.1
 *   without the `subagents` capability: children roll into the parent).
 * - With `feedEngineTurn` ungated, a full prompt, a load, a stop, a
 *   teardown and a process reset still emit no `engine_turn_effect` for
 *   those agents.
 * - Kiro V3: an unlinked ID's update is queued, not counted, and moves to
 *   the route at link; an unknown ID's request is labelled in the tab and
 *   parent Stop cancels it (T10); with no current session it reaches the
 *   manager unlabelled; a linked helper's request with an expected route
 *   waits and reaches the tab's manager when the route is added; a §8
 *   route with no link keeps today's delivery, requests and terminals.
 * - One client switching from Claude Code to Kiro V3 follows the running
 *   launch's config.
 * - The parent's process ending while a helper tab is open detaches the tab
 *   as today (during the load and after it), and the traits are gone.
 * - Terminals: a linked Kiro helper uses its own manager with and without a
 *   tab; Kiro V2 and Claude Code with nothing linked use the tab's manager.
 *
 * Seam: the handler's protocol entries with a real PermissionManager and a
 * fake terminal factory; real AcpClients with the wire faked (R2, R4).
 *
 * Spec: [[Helper adapter architecture]] § Order, § Connection fact, A3.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AcpHandler } from "../acp-handler";
import { AcpClient, type AgentConfig } from "../acp-client";
import { PermissionManager } from "../permission-handler";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function fakeTerminals(name: string) {
	return {
		createTerminal: vi.fn(() => `${name}-term`),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		killAllTerminals: vi.fn(),
		hasLiveTerminals: vi.fn(() => false),
	};
}

function handlerFor(opts: { current: string | null; v3: boolean; factory?: boolean }) {
	let current = opts.current;
	const received: SessionUpdate[] = [];
	const own = fakeTerminals("tab");
	const made: ReturnType<typeof fakeTerminals>[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, false);
	handler = new AcpHandler(
		perm,
		own as unknown as Terminals,
		() => "/w",
		() => current,
		logger,
		() => "posix",
		() => opts.v3,
		() => opts.v3,
		opts.factory === false
			? null
			: () => {
					const m = fakeTerminals(`own-${made.length}`);
					made.push(m);
					return m as unknown as Terminals;
				},
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received, own, made, setCurrent: (s: string | null) => (current = s) };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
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
const texts = (r: SessionUpdate[]) =>
	r.filter((u) => u.type === "agent_message_chunk").map((u) => (u as { text: string }).text);
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** The update shapes each agent sends on its own session (and one stray ID). */
const FRAMES: Record<string, Array<Record<string, unknown>>> = {
	"Kiro V2": [
		chunk("v2 a"),
		{ sessionUpdate: "tool_call", toolCallId: "k1", title: "fs_read", status: "pending", kind: "read" },
		{ sessionUpdate: "tool_call_update", toolCallId: "k1", status: "completed" },
		// A V2 build that sends a Kiro turn marker still feeds no engine turn.
		tstart("v2-t1"),
		chunk("v2 b"),
		tend("v2-t1"),
	],
	"Codex 1.1.0": [
		{ sessionUpdate: "plan", entries: [{ content: "Step", priority: "medium", status: "pending" }] },
		chunk("codex a"),
		{ sessionUpdate: "tool_call", toolCallId: "c1", title: "shell", status: "in_progress", kind: "execute" },
		{ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" },
	],
	Gemini: [
		{ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } },
		chunk("gemini a"),
	],
	"Claude Code (no subagents capability)": [
		chunk("claude a"),
		{ sessionUpdate: "tool_call", toolCallId: "agent-1", title: "Agent", status: "pending", kind: "think", _meta: { claudeCode: { toolName: "Agent" } } },
		{ sessionUpdate: "tool_call", toolCallId: "bash-1", title: "Bash", status: "pending", kind: "execute", _meta: { claudeCode: { toolName: "Bash", parentToolUseId: "agent-1" } } },
		{ sessionUpdate: "tool_call_update", toolCallId: "agent-1", status: "completed" },
		chunk("claude b"),
	],
	"Codex 2.16.1 (no subagents capability)": [
		chunk("codex2 a"),
		{ sessionUpdate: "tool_call", toolCallId: "spawn_agent-1", title: "spawn_agent", status: "completed" },
		chunk("codex2 b"),
	],
};

let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	vi.restoreAllMocks();
	void killSpy;
});

describe("A3: agents with nothing linked take the tab's own path", () => {
	it.each(Object.entries(FRAMES))("%s: own updates render in order; a stray ID is counted, dropped, never queued", async (_agent, frames) => {
		const { handler, received } = handlerFor({ current: "S", v3: false });
		for (const f of frames) await handler.sessionUpdate(upd("S", f));
		const expected = frames
			.filter((f) => f.sessionUpdate === "agent_message_chunk")
			.map((f) => (f.content as { text: string }).text);
		expect(texts(received)).toEqual(expected);
		handler.resetUpdateCount();
		await handler.sessionUpdate(upd("CHILD", chunk("stray")));
		expect(handler.hasReceivedUpdates()).toBe(true);
		expect(texts(received)).toEqual(expected);
		expect(handler.getPendingQueue().order).toEqual([]);
		expect(received.some((u) => u.type === "engine_turn_effect")).toBe(false);
	});

	it.each(Object.keys(FRAMES))("%s: an own-ID request is unlabelled; a stray ID's is labelled in this tab (Claude Code Helpers Known issues)", async () => {
		const { handler, perm, received } = handlerFor({ current: "S", v3: false });
		void handler.requestPermission(ask("S", "p1"));
		void handler.requestPermission(ask("CHILD", "p2"));
		await flush();
		expect(perm.hasPendingFor("S")).toBe(true);
		expect(perm.hasPendingFor("CHILD")).toBe(true);
		const rows = received.filter((u) => u.type === "tool_call");
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ sessionId: "S", toolCallId: "p1" });
		expect(rows[1]).toMatchObject({ sessionId: "S" });
		expect((rows[1] as { title?: string }).title).toMatch(/^Session \S+ wants to: /);
	});

	it("a full prompt, a load, a stop, a teardown and a process reset emit no engine_turn_effect", async () => {
		for (const frames of Object.values(FRAMES)) {
			const { handler, received } = handlerFor({ current: "S", v3: false });
			const settle = handler.reportPromptStart("S");
			for (const f of frames) await handler.sessionUpdate(upd("S", f));
			settle();
			const gen = handler.beginReplayCount("S");
			for (const f of frames) await handler.sessionUpdate(upd("S", f));
			handler.endReplayCount("S", gen);
			handler.reportStop("S");
			handler.reportTeardown("S", "ended-by-plugin");
			handler.reportPromptStart("S");
			handler.resetProcessTracking("exited");
			expect(received.some((u) => u.type === "engine_turn_effect")).toBe(false);
		}
	});

	it("terminals: Kiro V2 and Claude Code with nothing linked use the tab's manager, for any session ID", async () => {
		const { handler, own, made } = handlerFor({ current: "S", v3: false });
		await handler.createTerminal({ sessionId: "S", command: "ls" } as acp.CreateTerminalRequest);
		await handler.createTerminal({ sessionId: "CHILD", command: "ls" } as acp.CreateTerminalRequest);
		expect(own.createTerminal).toHaveBeenCalledTimes(2);
		expect(made).toHaveLength(0);
	});
});

describe("A3: Kiro V3 keeps today's paths", () => {
	it("an unlinked ID's update is queued, isn't counted, and moves to the route at link", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		const tab = handlerFor({ current: "H", v3: true });
		parent.handler.resetUpdateCount();
		await parent.handler.sessionUpdate(upd("H", chunk("early")));
		expect(parent.handler.hasReceivedUpdates()).toBe(false);
		expect(parent.handler.getPendingQueue().items.H).toHaveLength(1);
		parent.handler.onHelperEvent((e) => {
			if (e.kind === "linked") parent.handler.addRoute(e.helperId, tab.handler);
		});
		await parent.handler.sessionUpdate(upd("P", linkOutput("H")));
		expect(texts(tab.received)).toEqual(["early"]);
	});

	it("T10: an unknown ID's request is labelled in the tab, and parent Stop cancels it", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		const answer = parent.handler.requestPermission(ask("X1234567-aaaa", "t1"));
		await flush();
		const row = parent.received.find((u) => u.type === "tool_call");
		expect(row).toMatchObject({ sessionId: "P", toolCallId: "X1234567-aaaa:t1" });
		expect((row as { title?: string }).title).toContain("X1234567");
		parent.perm.cancelAll();
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});

	it("spec delta r2 L4: on Kiro V3, a labelled ask the agent withdraws settles cancelled and its row goes inactive", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		const ctl = new AbortController();
		const answer = parent.handler.requestPermission(ask("X1234567-aaaa", "t1"), ctl.signal);
		await flush();
		ctl.abort();
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		const settled = parent.received.filter(
			(u) => u.type === "tool_call_update" && (u as { permissionRequest?: { isCancelled?: boolean } }).permissionRequest?.isCancelled,
		);
		expect(settled).toHaveLength(1);
		expect(settled[0]).toMatchObject({ sessionId: "P", permissionRequest: { isActive: false } });
	});

	it("code review r7 L1: on Kiro V3, a spawn ask from an unknown ID the agent withdraws settles cancelled", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		const ctl = new AbortController();
		const spawn = {
			...ask("X1234567-aaaa", "spawn-x"),
			_meta: { kiro: { toolId: "create_session" } },
		} as unknown as acp.RequestPermissionRequest;
		const answer = parent.handler.requestPermission(spawn, ctl.signal);
		await flush();
		ctl.abort();
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		const settled = parent.received.filter(
			(u) => u.type === "tool_call_update" && (u as { permissionRequest?: { isCancelled?: boolean } }).permissionRequest?.isCancelled,
		);
		expect(settled).toHaveLength(1);
	});

	it("with no current session, an unknown ID's request reaches the manager unlabelled", async () => {
		const parent = handlerFor({ current: null, v3: true });
		void parent.handler.requestPermission(ask("X1", "t1"));
		await flush();
		expect(parent.perm.hasPendingFor("X1")).toBe(true);
		expect(parent.received.some((u) => u.type === "tool_call" && u.sessionId === null)).toBe(false);
	});

	it("a linked helper's request with an expected route waits, then reaches the tab's manager when the route is added", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		const tab = handlerFor({ current: "H", v3: true });
		parent.handler.onHelperEvent((e) => {
			if (e.kind === "linked") parent.handler.expectRoute(e.helperId);
		});
		await parent.handler.sessionUpdate(upd("P", linkOutput("H")));
		void parent.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(parent.perm.hasPendingFor("H")).toBe(false);
		expect(tab.perm.hasPendingFor("H")).toBe(false);
		parent.handler.addRoute("H", tab.handler);
		expect(tab.perm.hasPendingFor("H")).toBe(true);
	});

	it("§8 unowned attach (a route with no link): adopt delivery and requests reach the holder; terminals as today", async () => {
		const parent = handlerFor({ current: "P", v3: true, factory: false });
		const tab = handlerFor({ current: "S8", v3: true });
		parent.handler.addRoute("S8", tab.handler);
		await parent.handler.sessionUpdate(upd("S8", chunk("joined")));
		void parent.handler.requestPermission(ask("S8", "t1"));
		await flush();
		expect(texts(tab.received)).toEqual(["joined"]);
		expect(tab.perm.hasPendingFor("S8")).toBe(true);
		// Without a factory, the route takes the terminal (today's b3 §8).
		await parent.handler.createTerminal({ sessionId: "S8", command: "ls" } as acp.CreateTerminalRequest);
		expect(tab.own.createTerminal).toHaveBeenCalledTimes(1);
		expect(parent.own.createTerminal).not.toHaveBeenCalled();
		// With a factory (as AcpClient wires it), the session's own manager (I492).
		const p2 = handlerFor({ current: "P", v3: true });
		const t2 = handlerFor({ current: "S8", v3: true });
		p2.handler.addRoute("S8", t2.handler);
		await p2.handler.createTerminal({ sessionId: "S8", command: "ls" } as acp.CreateTerminalRequest);
		expect(p2.made[0]?.createTerminal).toHaveBeenCalledTimes(1);
		expect(t2.own.createTerminal).not.toHaveBeenCalled();
	});

	it("terminals: a linked Kiro helper uses its own manager, with and without a tab", async () => {
		const parent = handlerFor({ current: "P", v3: true });
		await parent.handler.sessionUpdate(upd("P", linkOutput("H")));
		expect(parent.made).toHaveLength(1);
		await parent.handler.createTerminal({ sessionId: "H", command: "ls" } as acp.CreateTerminalRequest);
		const tab = handlerFor({ current: "H", v3: true });
		parent.handler.addRoute("H", tab.handler);
		await parent.handler.createTerminal({ sessionId: "H", command: "ls" } as acp.CreateTerminalRequest);
		expect(parent.made[0]?.createTerminal).toHaveBeenCalledTimes(2);
		expect(parent.own.createTerminal).not.toHaveBeenCalled();
		expect(tab.own.createTerminal).not.toHaveBeenCalled();
	});
});

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};
const CLAUDE: AgentConfig = {
	id: "claude-code",
	displayName: "Claude Code",
	command: "claude-agent-acp",
	args: [],
	workingDirectory: "/vault",
};

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: unknown;
	handler: AcpHandler;
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string, config: AgentConfig) {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	let impl = (_m: string, _p: unknown): Promise<unknown> => Promise.resolve({});
	const request = vi.fn((m: string, p: unknown) => impl(m, p));
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5002, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = config;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = config.id;
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, request, setRequest: (f: typeof impl) => (impl = f) };
}

describe("A3: the connection fact follows the running launch", () => {
	it("one client switches from Claude Code to Kiro V3: an unlinked Kiro update is queued", async () => {
		const { c } = running("P", CLAUDE);
		await c.handler.sessionUpdate(upd("CHILD", chunk("claude child")));
		expect(c.handler.getPendingQueue().order).toEqual([]);
		c.currentConfig = V3;
		c.currentAgentId = "kiro-cli";
		await c.handler.sessionUpdate(upd("H", chunk("kiro helper")));
		expect(c.handler.getPendingQueue().items.H).toHaveLength(1);
	});
});

describe("A3: the parent's process ends while a Kiro helper tab is open", () => {
	it("after the load: the tab detaches as today and the traits are gone", async () => {
		const parent = running("P", V3);
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		const tab = new AcpClient(plugin());
		await tab.attach(parent.client, "H", { mode: "load" });
		await tab.loadSession("H", "/vault");
		expect(tab.getHelperTraits("H")).not.toBeNull();
		await parent.client.disconnect();
		expect(tab.isAttached()).toBe(false);
		expect(tab.getSessionId()).toBe("H");
		expect(tab.getAttachedTraits()).toBeNull();
		expect(parent.client.getHelperTraits("H")).toBeNull();
		// Every route belongs to an attached client, and every reset path
		// takes the attached clients (removing their routes) first.
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		// Promptable: not retired and not initialized, so its next send
		// starts its own process (as today).
		expect(tab.isRetired()).toBe(false);
		expect(tab.isInitialized()).toBe(false);
	});

	it("between addRoute and the session/load reply: the tab detaches and the late reply changes nothing", async () => {
		const parent = running("P", V3);
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		let reply!: () => void;
		parent.setRequest((m) =>
			m === acp.methods.agent.session.load ? new Promise((r) => (reply = () => r({}))) : Promise.resolve({}),
		);
		const tab = new AcpClient(plugin());
		await tab.attach(parent.client, "H", { mode: "load" });
		const loading = tab.loadSession("H", "/vault").catch(() => undefined);
		await flush();
		expect(parent.c.handler.hasRoute("H")).toBe(true);
		await parent.client.disconnect();
		reply();
		await loading;
		expect(tab.isAttached()).toBe(false);
		expect(tab.getSessionId()).toBe("H");
		expect(parent.c.handler.hasRoute("H")).toBe(false);
		expect(tab.isRetired()).toBe(false);
		expect(tab.isInitialized()).toBe(false);
	});
});
