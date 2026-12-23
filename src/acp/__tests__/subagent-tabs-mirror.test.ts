/**
 * [[Claude Code sub-agent tabs]] through real AcpClients with the wire
 * faked (R2, R4): R2–R5 (history and route delivery), R9 (Stop through the
 * parent), the engine-turn feed of §4 Working as effects the tab receives,
 * and the banner's same-folder check (R17, client half).
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpClient, AttachedSessionError, type AgentConfig } from "../acp-client";
import type { AcpHandler } from "../acp-handler";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";

const CLAUDE: AgentConfig = {
	id: "claude-code",
	displayName: "Claude Code",
	command: "claude-agent-acp",
	args: [],
	workingDirectory: "/vault",
};
const KIRO: AgentConfig = { ...CLAUDE, id: "kiro-cli", command: "kiro-cli", kiroEngine: "v3" };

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
	sentSessionCwd: string | null;
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string, config: AgentConfig = CLAUDE) {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const request = vi.fn((_m: string, _p: unknown): Promise<unknown> => Promise.resolve({}));
	const notify = vi.fn((_m: string, _p: unknown) => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = { pid: 5003, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = config;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = config.id;
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, request, notify };
}

const P = "parent-1";
const C = "child-1";
const frame = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const sub = (extra: Record<string, unknown>) =>
	frame(P, { sessionUpdate: "subagent_update", sessionId: C, ...extra });
const call = (id: string, status = "in_progress") =>
	frame(C, { sessionUpdate: "tool_call", toolCallId: id, title: "Bash", status });
const text = (t: string) => frame(C, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
const incoming = (id: string, content: unknown[] = [{ type: "text", text: "Run ls" }]) =>
	frame(C, { sessionUpdate: "session_message", messageId: id, senderSessionId: P, recipientSessionId: C, content });
const outgoing = (id: string) =>
	frame(C, { sessionUpdate: "session_message", messageId: id, senderSessionId: C, recipientSessionId: P, content: [{ type: "text", text: "12" }] });

async function openTab(parent: ReturnType<typeof running>) {
	const tab = new AcpClient(plugin());
	const got: SessionUpdate[] = [];
	(tab as unknown as Internals).handler.onSessionUpdate((u) => got.push(u));
	await tab.attach(parent.client, C, { mode: "load" });
	const result = await tab.loadSession(C, "/vault");
	return { tab, got, result };
}

const effects = (got: SessionUpdate[]) =>
	got
		.filter((u) => u.type === "engine_turn_effect")
		.map((u) => {
			const e = u as Extract<SessionUpdate, { type: "engine_turn_effect" }>;
			return [e.effect, e.promptId ?? (e.noAnchor ? "noAnchor" : e.noteSentAt !== undefined ? "note" : ""), e.stopKind ?? (e.unobserved ? "unobserved" : "")].join(":");
		});

describe("R2 R3 the parent keeps and routes a child's items", () => {
	it("a tool call reaches the parent and the history; text reaches only the history; options reach neither", async () => {
		const parent = running(P);
		const parentGot: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => parentGot.push(u));
		await parent.c.handler.sessionUpdate(sub({ title: "Count files", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(call("t1"));
		await parent.c.handler.sessionUpdate(text("hello"));
		await parent.c.handler.sessionUpdate(frame(C, { sessionUpdate: "config_option_update", configOptions: [] }));
		await parent.c.handler.sessionUpdate(frame(C, { sessionUpdate: "usage_update", size: 1, used: 1 }));
		expect(parentGot.filter((u) => u.type === "tool_call")).toHaveLength(1);
		expect(parentGot.some((u) => u.type === "agent_message_chunk")).toBe(false);
		const h = parent.c.handler.takeChildHistory(C)!;
		expect(h.items.map((u) => u.sessionUpdate)).toEqual(["tool_call", "agent_message_chunk"]);
	});

	it("with a route open, each kept item is delivered to the tab in order; a permission request goes to the parent", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "Count files", state: { state: "running" } }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(call("t2"));
		await parent.c.handler.sessionUpdate(text("live"));
		const kinds = got.filter((u) => u.type !== "engine_turn_effect" && u.type !== "session_message").map((u) => u.type);
		expect(kinds).toEqual(["tool_call", "agent_message_chunk"]);
		const parentGot: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => parentGot.push(u));
		void parent.c.handler.requestPermission({
			sessionId: C,
			toolCall: { toolCallId: "t2", title: "Bash" },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
		} as unknown as acp.RequestPermissionRequest);
		await Promise.resolve();
		expect(parentGot.some((u) => u.type === "tool_call" && u.permissionRequest)).toBe(true);
		expect(got.some((u) => u.type === "tool_call" && (u as { permissionRequest?: unknown }).permissionRequest)).toBe(false);
	});
});

describe("R4 clear points", () => {
	it("unlink and reset clear the history; a replayed announcement starts one that keeps the replayed items", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(call("t1"));
		parent.c.handler.discardMirrorChildren(P);
		expect(parent.c.handler.takeChildHistory(C)).toBeNull();
		parent.c.handler.beginReplayCount(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(call("t-replayed"));
		parent.c.handler.endReplayCount(P);
		expect(parent.c.handler.getMirrorHistoryFacts(C)?.fromReplay).toBe(true);
		expect(parent.c.handler.takeChildHistory(C)!.items).toHaveLength(1);
		parent.c.handler.resetProcessTracking("ended-by-plugin");
		expect(parent.c.handler.takeChildHistory(C)).toBeNull();
	});
});

describe("R5 loadAttachedHelper for a mirror child", () => {
	it("sends no request and delivers the history; a live item after the call lands once, after it", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(incoming("m1"));
		await parent.c.handler.sessionUpdate(call("t1"));
		parent.request.mockClear();
		const { got } = await openTab(parent);
		await parent.c.handler.sessionUpdate(call("t-live"));
		expect(parent.request).not.toHaveBeenCalled();
		const ids = got.filter((u) => u.type === "tool_call").map((u) => (u as { toolCallId: string }).toolCallId);
		expect(ids).toEqual(["t1", "t-live"]);
	});

	it("with a dropped count, the weren't-kept row comes first", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		for (let i = 0; i < 1005; i++) await parent.c.handler.sessionUpdate(call(`t${i}`));
		const { got } = await openTab(parent);
		expect(got[0]).toMatchObject({ type: "history_dropped", count: 5 });
	});

	it("fails with AttachedSessionError and detaches when the child isn't linked", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		const tab = new AcpClient(plugin());
		await tab.attach(parent.client, C, { mode: "load" });
		parent.c.handler.discardMirrorChildren(P);
		await expect(tab.loadSession(C, "/vault")).rejects.toBeInstanceOf(AttachedSessionError);
		expect(tab.isAttached()).toBe(false);
	});

	it("for a Kiro helper it still sends session/load", async () => {
		const parent = running(P, KIRO);
		await parent.c.handler.sessionUpdate(
			frame(P, {
				sessionUpdate: "tool_call_update",
				toolCallId: "spawn-1",
				status: "completed",
				rawOutput: { sessionId: "H", relationshipRecorded: true },
			}),
		);
		const tab = new AcpClient(plugin());
		await tab.attach(parent.client, "H", { mode: "load" });
		await tab.loadSession("H", "/vault");
		expect(parent.request).toHaveBeenCalledWith(acp.methods.agent.session.load, expect.objectContaining({ sessionId: "H" }));
	});
});

describe("§4 Working: the tab's engine-turn feed", () => {
	it("live: running, then the incoming row, then calls, then idle end_turn: one anchored turn with a Done end and no Kiro row", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A" }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(incoming("m1"));
		await parent.c.handler.sessionUpdate(call("t1"));
		await parent.c.handler.sessionUpdate(sub({ state: { state: "idle", stopReason: "end_turn" } }));
		expect(effects(got)).toEqual(["start:noAnchor:", "anchor:msg:m1:", "end::endTurn", "settle::"]);
		const row = got.find((u) => u.type === "session_message") as { promptsTurn?: boolean; direction?: string };
		expect(row).toMatchObject({ promptsTurn: true, direction: "from" });
	});

	it("an incoming row before running is adopted by the running", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A" }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(incoming("m0"));
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		expect(effects(got)).toEqual(["start:msg:m0:"]);
	});

	it("a run with no incoming row writes the note before its first item; idle with no reason ends unobserved", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A" }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(call("t1"));
		await parent.c.handler.sessionUpdate(sub({ state: { state: "idle" } }));
		expect(effects(got)).toEqual(["start:noAnchor:", "anchor:note:", "end::unobserved", "settle::"]);
		const order = got.map((u) => u.type);
		expect(order.indexOf("engine_turn_effect", 1)).toBeLessThan(order.indexOf("tool_call"));
	});

	it("a second incoming row while the turn is anchored isn't a turn prompt; the outgoing view is Message to", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A" }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(incoming("m1"));
		await parent.c.handler.sessionUpdate(incoming("m2"));
		await parent.c.handler.sessionUpdate(outgoing("m3"));
		const rows = got.filter((u) => u.type === "session_message") as Array<{ messageId: string; promptsTurn?: boolean; direction?: string }>;
		expect(rows.map((r) => [r.messageId, r.promptsTurn === true, r.direction])).toEqual([
			["m1", true, "from"],
			["m2", false, "from"],
			["m3", false, "to"],
		]);
	});

	it("opened mid-turn: adopts the open turn from the replay's last incoming row", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(incoming("m1"));
		await parent.c.handler.sessionUpdate(call("t1"));
		const { got } = await openTab(parent);
		expect(effects(got)).toEqual(["start:msg:m1:"]);
		got.length = 0;
		await parent.c.handler.sessionUpdate(call("t2"));
		expect(effects(got)).toEqual([]);
	});

	it("opened mid-turn with the launch row dropped: no anchor and none later", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(incoming("m1"));
		for (let i = 0; i < 1001; i++) await parent.c.handler.sessionUpdate(call(`t${i}`));
		const { got } = await openTab(parent);
		expect(effects(got)).toEqual(["start:noAnchor:"]);
		got.length = 0;
		await parent.c.handler.sessionUpdate(incoming("late"));
		await parent.c.handler.sessionUpdate(call("t-more"));
		expect(effects(got)).toEqual([]);
	});
});

describe("R9 Stop in a mirror tab", () => {
	it("sends one session/cancel with the child's ID on the parent's connection when stoppable; nothing when not", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ capabilities: { cancel: {} }, state: { state: "running" } }));
		const { tab } = await openTab(parent);
		await tab.cancel(C);
		expect(parent.notify).toHaveBeenCalledTimes(1);
		expect(parent.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: C });
		await parent.c.handler.sessionUpdate(sub({ capabilities: { cancel: null } }));
		parent.notify.mockClear();
		await tab.cancel(C);
		expect(parent.notify).not.toHaveBeenCalled();
	});
});

describe("R17 the banner's folder (client half)", () => {
	it("a child cwd equal to the sent parent cwd through a symlink is the same folder; a different one isn't", async () => {
		// A real folder and a symlink to it, so the check runs on any OS
		// (macOS's /tmp -> /private/tmp doesn't exist on Linux CI).
		const fs = await import("node:fs");
		const os = await import("node:os");
		const path = await import("node:path");
		const real = fs.mkdtempSync(path.join(os.tmpdir(), "r17-"));
		const link = `${real}-link`;
		fs.symlinkSync(real, link);
		const parent = running(P);
		parent.c.sentSessionCwd = link;
		await parent.c.handler.sessionUpdate(sub({ cwd: real, state: { state: "running" } }));
		await new Promise((r) => setTimeout(r, 20));
		const row = () => parent.client.getHelperRows().find((r) => r.sessionId === C)!;
		expect(row().sameFolder).toBe(true);
		await parent.c.handler.sessionUpdate(sub({ cwd: "/usr" }));
		await new Promise((r) => setTimeout(r, 20));
		expect(row().sameFolder).toBe(false);
		const tab = new AcpClient(plugin());
		await tab.attach(parent.client, C, { mode: "load" });
		expect(tab.getParentHelperRow()?.sameFolder).toBe(false);
		fs.rmSync(link);
		fs.rmSync(real, { recursive: true });
	});
});

describe("code review r1 L1-L3", () => {
	it("L1 a nested child's tab names its own parent child as the peer", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "subagent_update", sessionId: "G", title: "Grandchild", state: { state: "running" } }),
		);
		await parent.c.handler.sessionUpdate(
			frame("G", { sessionUpdate: "session_message", messageId: "g1", senderSessionId: C, content: [{ type: "text", text: "go" }] }),
		);
		const tab = new AcpClient(plugin());
		const got: SessionUpdate[] = [];
		(tab as unknown as Internals).handler.onSessionUpdate((u) => got.push(u));
		await tab.attach(parent.client, "G", { mode: "load" });
		await tab.loadSession("G", "/vault");
		const row = got.find((u) => u.type === "session_message") as { peerSessionId?: string };
		expect(row.peerSessionId).toBe(C);
	});

	it("smoke finding: a middle child's tab names its own child as the peer of messages to and from it", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "subagent_update", sessionId: "G", title: "Grandchild", state: { state: "running" } }),
		);
		await parent.c.handler.sessionUpdate(incoming("m0"));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "session_message", messageId: "m1", senderSessionId: C, recipientSessionId: "G", content: [{ type: "text", text: "go deep" }] }),
		);
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "session_message", messageId: "m2", senderSessionId: "G", recipientSessionId: C, content: [{ type: "text", text: "deep-done" }] }),
		);
		const { got } = await openTab(parent);
		const peers = got
			.filter((u) => u.type === "session_message")
			.map((u) => {
				const m = u as { messageId: string; direction?: string; peerSessionId?: string };
				return `${m.messageId}:${m.direction}:${m.peerSessionId}`;
			});
		expect(peers).toEqual(["m0:from:" + P, "m1:to:G", "m2:from:G"]);
	});

	it("L2 a successful close ends the children's open calls", async () => {
		const parent = running(P);
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.client.closeSession(P);
		expect(got.find((u) => u.type === "helper_calls_ended")).toMatchObject({ childIds: [C], endedBy: "open" });
	});

	it("L3 an empty first incoming frame writes no row and doesn't anchor; the named frame after it does", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A" }));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(frame(C, { sessionUpdate: "session_message", messageId: "m1" }));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "session_message", messageId: "m1", senderSessionId: P, recipientSessionId: C }),
		);
		const rows = got.filter((u) => u.type === "session_message") as Array<{ direction?: string; promptsTurn?: boolean }>;
		expect(rows[0].direction).toBeUndefined();
		expect(rows[1]).toMatchObject({ direction: "from", promptsTurn: true });
		expect(effects(got)).toEqual(["start:noAnchor:", "anchor:msg:m1:"]);
	});
});

describe("code review r2 N1: a saving open records the baseline", () => {
	it("an open the panel marked as saving notes the drop count at its take; one that doesn't save notes nothing", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		for (let i = 0; i < 1003; i++) await parent.c.handler.sessionUpdate(call(`t${i}`));
		const blockedTab = new AcpClient(plugin());
		blockedTab.setMirrorOpenSaves(false);
		await blockedTab.attach(parent.client, C, { mode: "load" });
		await blockedTab.loadSession(C, "/vault");
		expect(parent.c.handler.getMirrorHistoryFacts(C)?.savedTakeDropped).toBeNull();
		blockedTab.releaseView();
		const savingTab = new AcpClient(plugin());
		savingTab.setMirrorOpenSaves(true);
		await savingTab.attach(parent.client, C, { mode: "load" });
		await savingTab.loadSession(C, "/vault");
		expect(parent.c.handler.getMirrorHistoryFacts(C)).toMatchObject({ dropped: 3, savedTakeDropped: 3 });
	});
});

describe("spec delta r3 L3 (I526 note): a replay that throws closes its load window", () => {
	it("closes the replay count, removes the route, records no baseline, and a second load settles", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ state: { state: "running" } }));
		for (let i = 0; i < 1003; i++) await parent.c.handler.sessionUpdate(call(`t${i}`));
		const tab = new AcpClient(plugin());
		tab.setMirrorOpenSaves(true);
		const th = (tab as unknown as Internals).handler;
		const spy = vi.spyOn(th, "routedMirrorItem").mockImplementationOnce(() => {
			throw new Error("boom");
		});
		await tab.attach(parent.client, C, { mode: "load" });
		await expect(tab.loadSession(C, "/vault")).rejects.toThrow("boom");
		const internals = th as unknown as { loadsOutstanding: Map<string, number> };
		const parentRoutes = (parent.c.handler as unknown as { routes: Map<string, AcpHandler> }).routes;
		expect(internals.loadsOutstanding.has(C)).toBe(false);
		expect(parentRoutes.has(C)).toBe(false);
		expect(parent.c.handler.getMirrorHistoryFacts(C)?.savedTakeDropped).toBeNull();
		spy.mockRestore();
		const again = await tab.loadSession(C, "/vault");
		expect(again.sessionId).toBe(C);
		expect(internals.loadsOutstanding.has(C)).toBe(false);
		expect(parentRoutes.get(C)).toBe(th);
		expect(parent.c.handler.getMirrorHistoryFacts(C)).toMatchObject({ dropped: 3, savedTakeDropped: 3 });
	});
});

describe("Claude Code Helpers U20: New chat with a working acp child", () => {
	it("the respawn reports Stopped 1 once, empties the rows and settles the child's held request", async () => {
		const { retireLiveSession } = await import("../../services/retire-live-session");
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "Write marker", state: { state: "running" } }));
		const answer = parent.c.handler.requestPermission({
			sessionId: C,
			toolCall: { toolCallId: "t9", title: "Bash" },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
		} as unknown as acp.RequestPermissionRequest);
		expect(parent.client.countWorkingHelpers()).toBe(1);
		const stopped = vi.fn();
		const outcome = await retireLiveSession("respawn", {
			closeLiveSession: () => Promise.resolve(),
			respawn: () => parent.client.disconnect(),
			warn: () => {},
			countWorkingHelpers: () => parent.client.countWorkingHelpers(),
			onHelpersStopped: stopped,
		});
		expect(outcome).toBe("respawned");
		expect(stopped).toHaveBeenCalledTimes(1);
		expect(stopped).toHaveBeenCalledWith(1);
		expect(parent.client.getHelperRows()).toEqual([]);
		expect(parent.client.countWorkingHelpers()).toBe(0);
		await expect(answer).resolves.toMatchObject({ outcome: { outcome: "cancelled" } });
	});
});

describe("smoke finding: an approval from a session this connection doesn't know", () => {
	it("shows in the tab, labelled, so the turn can't hang (claude-agent-acp 0.89.x child-session form)", async () => {
		const parent = running(P);
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		void parent.c.handler.requestPermission({
			sessionId: "afda5435-0000-0000-0000-000000000000",
			toolCall: { toolCallId: "t-old", title: "echo hello > marker.txt" },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
		} as unknown as acp.RequestPermissionRequest);
		await Promise.resolve();
		const asked = got.find((u) => u.type === "tool_call" && (u as { permissionRequest?: unknown }).permissionRequest) as
			| { sessionId: string; title?: string }
			| undefined;
		expect(asked?.sessionId).toBe(P);
		expect(asked?.title).toContain("wants to: echo hello > marker.txt");
	});

	const stray = (toolCallId: string, title?: string) =>
		({
			sessionId: "afda5435-0000-0000-0000-000000000000",
			toolCall: { toolCallId, ...(title ? { title } : {}) },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
		}) as unknown as acp.RequestPermissionRequest;
	const pm = (parent: ReturnType<typeof running>) =>
		(parent.client as unknown as { permissionManager: { respond(id: string, o: string): void; cancelExcept(ids: string[]): void } }).permissionManager;
	const askedRow = (got: SessionUpdate[]) =>
		got.find((u) => u.type === "tool_call" && (u as { permissionRequest?: unknown }).permissionRequest) as unknown as {
			title?: string;
			permissionRequest: { requestId: string };
		};

	it("spec delta L7: answering it reaches the agent; parent Stop's cancelExcept settles another", async () => {
		const parent = running(P);
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		const answer = parent.c.handler.requestPermission(stray("t-a", "echo a"));
		await Promise.resolve();
		pm(parent).respond(askedRow(got).permissionRequest.requestId, "a");
		await expect(answer).resolves.toMatchObject({ outcome: { outcome: "selected", optionId: "a" } });
		const second = parent.c.handler.requestPermission(stray("t-b", "echo b"));
		await Promise.resolve();
		pm(parent).cancelExcept([]);
		await expect(second).resolves.toMatchObject({ outcome: { outcome: "cancelled" } });
	});

	it("spec delta M3: one the agent withdraws is settled cancelled, before or after it reaches the manager", async () => {
		const parent = running(P);
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		const ctl = new AbortController();
		const answer = parent.c.handler.requestPermission(stray("t-w", "echo w"), ctl.signal);
		await Promise.resolve();
		ctl.abort();
		await expect(answer).resolves.toMatchObject({ outcome: { outcome: "cancelled" } });
		const settled = got.filter(
			(u) => u.type === "tool_call_update" && (u as { permissionRequest?: { isCancelled?: boolean } }).permissionRequest?.isCancelled,
		);
		expect(settled).toHaveLength(1);
		expect(settled[0]).toMatchObject({ sessionId: P, permissionRequest: { isActive: false } });
		const gone = new AbortController();
		gone.abort();
		await expect(parent.c.handler.requestPermission(stray("t-x", "echo x"), gone.signal)).resolves.toMatchObject({
			outcome: { outcome: "cancelled" },
		});
	});

	it("spec delta L4: one with no tool title says the session asks for approval", async () => {
		const parent = running(P);
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		void parent.c.handler.requestPermission(stray("t-n"));
		await Promise.resolve();
		expect(askedRow(got).title).toBe("Session afda5435 asks for approval");
	});
});

describe("I528 a nested child's reply with Claude Code's tools-used tag", () => {
	it("the middle child's tab shows the grandchild's report, not the tag", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "subagent_update", sessionId: "G", title: "Grandchild", state: { state: "running" } }),
		);
		await parent.c.handler.sessionUpdate(incoming("m0"));
		await parent.c.handler.sessionUpdate(
			frame(C, {
				sessionUpdate: "session_message",
				messageId: "g:reply",
				senderSessionId: "G",
				recipientSessionId: C,
				content: [{ type: "text", text: "<tools-used-before-summary>Bash</tools-used-before-summary>\n\ndeep-done" }],
			}),
		);
		const { got } = await openTab(parent);
		const reply = got.find((u) => u.type === "session_message" && (u as { messageId: string }).messageId === "g:reply") as
			| { direction?: string; peerSessionId?: string; text?: string }
			| undefined;
		expect(reply).toMatchObject({ direction: "from", peerSessionId: "G" });
		expect(reply?.text).toBe("deep-done");
	});

	it("a middle child's tab already open when the reply arrives shows the report, not the tag", async () => {
		const parent = running(P);
		await parent.c.handler.sessionUpdate(sub({ title: "A", state: { state: "running" } }));
		await parent.c.handler.sessionUpdate(
			frame(C, { sessionUpdate: "subagent_update", sessionId: "G", title: "Grandchild", state: { state: "running" } }),
		);
		await parent.c.handler.sessionUpdate(incoming("m0"));
		const { got } = await openTab(parent);
		got.length = 0;
		await parent.c.handler.sessionUpdate(
			frame(C, {
				sessionUpdate: "session_message",
				messageId: "g:reply",
				senderSessionId: "G",
				recipientSessionId: C,
				content: [{ type: "text", text: "<tools-used-before-summary>Bash</tools-used-before-summary>\n\ndeep-done" }],
			}),
		);
		const reply = got.find((u) => u.type === "session_message" && (u as { messageId: string }).messageId === "g:reply") as
			| { direction?: string; peerSessionId?: string; text?: string }
			| undefined;
		expect(reply).toMatchObject({ direction: "from", peerSessionId: "G" });
		expect(reply?.text).toBe("deep-done");
	});
});
