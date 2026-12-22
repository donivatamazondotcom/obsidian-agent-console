/**
 * Helper adapter architecture, A2: the rule.
 *
 * A fake third adapter links helpers with its own trait set on a connection
 * that isn't Kiro (`isKiroV3` false, `holdsUnlinkedTraffic` unset). With no
 * other code change it gets the order's steps (2)–(4), its own terminal
 * manager for `load` helpers, Helpers rows and a tab through the on-demand
 * open path. A non-revivable (mirror) helper gets no own manager, its
 * terminals stay with the parent even while a tab routes it, and the view's
 * link plan writes no record and attaches no holder. Every trait set an
 * adapter writes passes the valid-combination rule.
 *
 * The fake adapter reaches the handler's `link()` the way an adapter
 * function inside `acp-handler.ts` does (bracket access; the only cast).
 *
 * Seam: the handler's protocol entries with a real PermissionManager and a
 * fake terminal factory (R4); a real AcpClient with the wire faked for the
 * rows and the tab-open path.
 *
 * Spec: [[Helper adapter architecture]] § Order, § Valid combinations,
 * § Records, A2.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { AcpHandler } from "../acp-handler";
import { AcpClient, type AgentConfig } from "../acp-client";
import { PermissionManager } from "../permission-handler";
import { KIRO_V3_TRAITS, isValidTraitSet, type HelperTraits } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";
import { planHelperLink, runLiveHelperOpen } from "../../ui/ChatView";
import type { HelperParent, SessionHolder } from "../../services/view-registry";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const FAKE_LOAD: HelperTraits = {
	transcript: "load",
	acceptsPrompts: true,
	approvals: "tab-when-open",
	callsInParent: false,
	canCancel: true,
	revivable: true,
};
const FAKE_MIRROR: HelperTraits = {
	transcript: "mirror",
	acceptsPrompts: false,
	approvals: "parent",
	callsInParent: true,
	canCancel: false,
	revivable: false,
};

type FakeAdapterLink = { link: (id: string, parent: string, reserved: boolean, traits: HelperTraits) => void };
/** The fake adapter's link call. */
const fakeLink = (h: AcpHandler, id: string, traits: HelperTraits, parent = "P") =>
	(h as unknown as FakeAdapterLink).link(id, parent, false, traits);

function fakeTerminals(name: string) {
	return {
		name,
		createTerminal: vi.fn(() => `${name}-term`),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		killAllTerminals: vi.fn(),
		hasLiveTerminals: vi.fn(() => false),
	};
}

function handlerFor(current: string | null) {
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
		() => false, // not Kiro V3
		() => false, // holdsUnlinkedTraffic unset
		() => {
			const m = fakeTerminals(`own-${made.length}`);
			made.push(m);
			return m as unknown as Terminals;
		},
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received, own, made };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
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

describe("A2: the valid-combination rule for every trait set an adapter writes", () => {
	it.each([
		["KIRO_V3_TRAITS", KIRO_V3_TRAITS],
		["fake load", FAKE_LOAD],
		["fake mirror", FAKE_MIRROR],
	])("%s is valid", (_name, traits) => {
		expect(isValidTraitSet(traits)).toBe(true);
	});

	it.each([
		["not revivable but load", { ...FAKE_MIRROR, transcript: "load" as const }],
		["not revivable but takes prompts", { ...FAKE_MIRROR, acceptsPrompts: true }],
		["calls in parent but load", { ...FAKE_LOAD, callsInParent: true }],
	])("%s is invalid", (_name, traits) => {
		expect(isValidTraitSet(traits)).toBe(false);
	});
});

describe("A2: a fake adapter's load helper gets the order's steps (2)–(4)", () => {
	it("step (3), tab-less: its updates reach no tab and its tool title is the row's tooltip", async () => {
		const { handler, received } = handlerFor("P");
		fakeLink(handler, "F", FAKE_LOAD);
		expect(handler.isTabless("F")).toBe(true);
		handler.resetUpdateCount();
		await handler.sessionUpdate(upd("F", { sessionUpdate: "tool_call", toolCallId: "c1", title: "Read file", status: "pending" }));
		await handler.sessionUpdate(upd("F", chunk("child")));
		expect(texts(received)).toEqual([]);
		expect(handler.getHelperRegistry().sessions.F?.lastActivity).toBe("Read file");
		expect(handler.hasReceivedUpdates()).toBe(false);
	});

	it("step (3), a tab attaching: updates and requests wait, then move to the route when it is added", async () => {
		const parent = handlerFor("P");
		const tab = handlerFor("F");
		fakeLink(parent.handler, "F", FAKE_LOAD);
		parent.handler.expectRoute("F");
		await parent.handler.sessionUpdate(upd("F", chunk("early")));
		const answer = parent.handler.requestPermission(ask("F", "a1"));
		await flush();
		expect(tab.perm.hasPendingFor("F")).toBe(false);
		expect(parent.perm.hasPendingFor("F")).toBe(false);
		parent.handler.addRoute("F", tab.handler);
		expect(texts(tab.received)).toEqual(["early"]);
		expect(tab.perm.hasPendingFor("F")).toBe(true);
		void answer;
	});

	it("step (2): with a route, its updates and requests go to the route", async () => {
		const parent = handlerFor("P");
		const tab = handlerFor("F");
		fakeLink(parent.handler, "F", FAKE_LOAD);
		parent.handler.addRoute("F", tab.handler);
		await parent.handler.sessionUpdate(upd("F", chunk("live")));
		void parent.handler.requestPermission(ask("F", "a2"));
		await flush();
		expect(texts(tab.received)).toEqual(["live"]);
		expect(tab.perm.hasPendingFor("F")).toBe(true);
		expect(parent.perm.hasPendingFor("F")).toBe(false);
	});

	it("step (3), tab-less request: shown in the parent, labelled as the helper's", async () => {
		const { handler, perm, received } = handlerFor("P");
		fakeLink(handler, "F", FAKE_LOAD);
		void handler.requestPermission(ask("F", "a3"));
		await flush();
		expect(perm.hasPendingFor("F")).toBe(true);
		const row = received.find((u) => u.type === "tool_call" || u.type === "tool_call_update");
		expect(row?.sessionId).toBe("P");
	});

	it("step (4), fact unset: an unlinked ID takes today's non-Kiro path (delivered, counted, never queued)", async () => {
		const { handler, perm } = handlerFor("P");
		fakeLink(handler, "F", FAKE_LOAD);
		handler.resetUpdateCount();
		await handler.sessionUpdate(upd("X", chunk("stray")));
		expect(handler.hasReceivedUpdates()).toBe(true);
		expect(handler.getPendingQueue().items.X).toBeUndefined();
		void handler.requestPermission(ask("X", "a4"));
		await flush();
		expect(perm.hasPendingFor("X")).toBe(true);
	});

	it("terminals: link() gives a load helper its own manager, which terminalsFor uses, tab or not", async () => {
		const parent = handlerFor("P");
		fakeLink(parent.handler, "F", FAKE_LOAD);
		expect(parent.made).toHaveLength(1);
		const r = await parent.handler.createTerminal({ sessionId: "F", command: "ls" } as acp.CreateTerminalRequest);
		expect(r.terminalId).toBe("own-0-term");
		expect(parent.own.createTerminal).not.toHaveBeenCalled();
		const tab = handlerFor("F");
		parent.handler.addRoute("F", tab.handler);
		await parent.handler.createTerminal({ sessionId: "F", command: "ls" } as acp.CreateTerminalRequest);
		expect(parent.made[0]?.createTerminal).toHaveBeenCalledTimes(2);
		expect(tab.own.createTerminal).not.toHaveBeenCalled();
	});
});

describe("A2: a non-revivable (mirror) helper", () => {
	it("gets no own manager, and its terminals use the parent's manager even while a tab routes it", async () => {
		const parent = handlerFor("P");
		fakeLink(parent.handler, "M", FAKE_MIRROR);
		expect(parent.made).toHaveLength(0);
		const tab = handlerFor("M");
		parent.handler.addRoute("M", tab.handler);
		const r = await parent.handler.createTerminal({ sessionId: "M", command: "ls" } as acp.CreateTerminalRequest);
		expect(r.terminalId).toBe("tab-term");
		expect(parent.own.createTerminal).toHaveBeenCalledTimes(1);
		expect(tab.own.createTerminal).not.toHaveBeenCalled();
		expect(parent.made).toHaveLength(0);
	});

	it("the view's link plan writes no record and attaches no holder in place", () => {
		const holder = { tabId: "tab-M" } as unknown as SessionHolder;
		const parent = { tabId: "tab-P", sessionId: "P", label: "Plan" };
		expect(planHelperLink({ holder, parent, title: "x", revivable: false })).toEqual({ kind: "skip" });
		expect(planHelperLink({ holder: null, parent, title: "x", revivable: false })).toEqual({ kind: "skip" });
		expect(planHelperLink({ holder: null, parent, title: "x", revivable: true }).kind).toBe("record");
		expect(planHelperLink({ holder, parent, title: "x", revivable: true }).kind).toBe("attach-in-place");
	});
});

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
	handler: AcpHandler;
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

describe("A2: rows in the tray and a tab through the on-demand open, with no other code change", () => {
	it("a fake adapter's helper on a non-Kiro client is a live helper with a row, and opens by session/load on the parent", async () => {
		const parent = new AcpClient(plugin());
		parent.updateAutoAllow(false);
		const c = parent as unknown as Internals;
		const request = vi.fn((_m: string, _p: unknown) => Promise.resolve({}));
		c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
		c.agentProcess = { pid: 5001, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
		c.currentConfig = CLAUDE;
		c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
		c.isInitializedFlag = true;
		c.currentAgentId = "claude-code";
		c.currentSessionId = "P";
		fakeLink(c.handler, "F", FAKE_LOAD);

		expect(parent.getHelperRows().map((r) => r.sessionId)).toEqual(["F"]);
		expect(parent.isLiveHelper("F")).toBe(true);

		const openHelper = vi.fn();
		const hp = { viewId: "v1", tabId: "tab-P", label: "Plan", sessionId: "P", generation: 0, client: parent, openHelper } as HelperParent;
		expect(runLiveHelperOpen("F", { findHelperParent: (id) => (parent.isLiveHelper(id) ? hp : null), findSessionHolder: () => null })).toBe("opened");

		const tab = new AcpClient(plugin());
		await tab.attach(parent, "F", { mode: "load" });
		await tab.loadSession("F", "/vault");
		const load = request.mock.calls.find(([m]) => m === acp.methods.agent.session.load);
		expect(load?.[1]).toMatchObject({ sessionId: "F" });
		expect(c.handler.hasRoute("F")).toBe(true);
		expect(tab.getAttachedTraits()).toEqual(FAKE_LOAD);
	});
});
