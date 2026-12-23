/**
 * I478 slice 1 §1–2: a tab's own agent process ending on its own is reported
 * to the tab (`onOwnProcessExited`), once, after the client state is
 * cleared; never for a process that didn't initialize or for a deliberate
 * teardown. `ownProcessEndedRowWritten` is true only when the handler's
 * teardown ended a live engine-started turn of this client's own session
 * (the case `endSyntheticTurn` writes a `process_ended` row in this tab).
 *
 * Seams (R2): the public `AcpHandler.resetProcessTracking` (its return
 * value) and `AcpClient.onOwnProcessExited`, with the reconcile point
 * `reconcileProcessGone` driven as the process `exit` / `close` handlers and
 * `connection.closed` drive it (same seam as the #286 tests). The OS kill is
 * stubbed at `killOwnProcess`'s boundary (`processOps`). Literals (R5).
 *
 * Spec: [[I478 fix plan – slice 1 spec]].
 */
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildProcess } from "child_process";
import { AcpClient, type OwnProcessExit } from "../acp-client";
import { AcpHandler } from "../acp-handler";
import { PromptConnectionClosedError } from "../load-error";
import { PermissionManager } from "../permission-handler";
import type AgentClientPlugin from "../../plugin";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function fakeTerminals() {
	return {
		createTerminal: vi.fn(() => "term-1"),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		killAllTerminals: vi.fn(),
		hasLiveTerminals: vi.fn(() => false),
	};
}

function makeHandler(current: string | null, v3 = true) {
	const received: SessionUpdate[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, () => true);
	handler = new AcpHandler(
		perm,
		fakeTerminals() as unknown as Terminals,
		() => "/w",
		() => current,
		logger,
		() => "posix",
		() => v3,
		() => v3,
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, received };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

describe("I478 AcpHandler.resetProcessTracking reports an own process_ended row", () => {
	it("is false after a completed prompt on Kiro V3 (an idle engine-turn entry is no row) (U16)", () => {
		const { handler } = makeHandler("s1");
		const settle = handler.reportPromptStart("s1");
		settle();
		expect(handler.resetProcessTracking("exited")).toBe(false);
	});

	it("is true when the own session's engine-started turn is live at exit", async () => {
		const { handler, received } = makeHandler("s1");
		await handler.sessionUpdate(upd("s1", tstart("t1")));
		expect(handler.resetProcessTracking("exited")).toBe(true);
		const ends = received.filter(
			(u) => u.type === "engine_turn_effect" && u.effect === "end",
		);
		expect(ends).toHaveLength(1);
	});

	it("is false when only a linked helper's turn was live, the parent idle (U18)", async () => {
		const { handler } = makeHandler("s1");
		await handler.sessionUpdate(upd("s1", linkOutput("c-h1", "h1")));
		await handler.sessionUpdate(upd("h1", tstart("th")));
		expect(handler.resetProcessTracking("exited")).toBe(false);
	});

	it("is false for a teardown the plugin did, even with a live turn", async () => {
		const { handler } = makeHandler("s1");
		await handler.sessionUpdate(upd("s1", tstart("t1")));
		expect(handler.resetProcessTracking("ended-by-plugin")).toBe(false);
	});

	it("is false on an agent that isn't Kiro V3", () => {
		const { handler } = makeHandler("s1", false);
		expect(handler.resetProcessTracking("exited")).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AcpClient
// ---------------------------------------------------------------------------

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	isInitializedFlag: boolean;
	currentSessionId: string | null;
	reconcileProcessGone: (proc: ChildProcess) => void;
	watchConnectionClosed: (connection: { closed: Promise<void> }, proc: ChildProcess) => void;
	recordConnectionLoss: (
		proc: ChildProcess,
		agent: { id: string; name: string },
		reason: unknown,
	) => void;
	processOps: unknown;
	handler: AcpHandler;
};

function makeClient(): { client: AcpClient; c: Internals; events: string[]; exits: OwnProcessExit[]; lossErrors: Array<{ suggestion?: string }> } {
	const plugin = {
		settings: {},
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const c = client as unknown as Internals;
	// The OS boundary: no real signal reaches a real pid (teardown signals
	// through process.kill, stubbed in beforeEach).
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	const events: string[] = [];
	const exits: OwnProcessExit[] = [];
	const lossErrors: Array<{ suggestion?: string }> = [];
	client.onSessionUpdate((u) => {
		if (u.type === "process_error") {
			events.push("process_error");
			lossErrors.push(u.error as { suggestion?: string });
		}
	});
	client.onOwnProcessExited((e) => {
		events.push("exit");
		exits.push({ ...e, initializedAtEmit: client.isInitialized() } as OwnProcessExit);
	});
	return { client, c, events, exits, lossErrors };
}

function fakeProc(pid: number): ChildProcess {
	return { pid, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
}

function makeLive(c: Internals, proc: ChildProcess, sessionId = "sess-1") {
	c.agentProcess = proc;
	c.connection = { agent: {} };
	c.isInitializedFlag = true;
	c.currentSessionId = sessionId;
}

describe("I478 AcpClient.onOwnProcessExited", () => {
	beforeEach(() => {
		vi.spyOn(process, "kill").mockImplementation(() => true);
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("an initialized live process ending emits once, with the old id, after the state is cleared (U1)", () => {
		const { c, exits } = makeClient();
		const proc = fakeProc(4242);
		makeLive(c, proc);
		c.reconcileProcessGone(proc);
		expect(exits).toEqual([
			{
				sessionId: "sess-1",
				connectionLost: false,
				ownProcessEndedRowWritten: false,
				initializedAtEmit: false,
			},
		]);
	});

	it("a recorded connection loss: process_error first, then the exit with connectionLost (U2)", () => {
		const { c, events, exits } = makeClient();
		const proc = fakeProc(4243);
		makeLive(c, proc);
		c.recordConnectionLoss(proc, { id: "claude-code", name: "Claude Code" }, new Error("boom"));
		c.reconcileProcessGone(proc);
		expect(events).toEqual(["process_error", "exit"]);
		expect(exits[0]?.connectionLost).toBe(true);
	});

	it("slice 2 U28: an initialized process's loss banner carries the restart hint", () => {
		const { c, lossErrors } = makeClient();
		const proc = fakeProc(4250);
		makeLive(c, proc);
		c.recordConnectionLoss(proc, { id: "claude-code", name: "Claude Code" }, new Error("boom"));
		c.reconcileProcessGone(proc);
		expect(lossErrors[0]?.suggestion).toBe("Your next message restarts it.");
	});

	it("slice 2 U28: a loss during the initialize handshake has no hint", () => {
		const { c, lossErrors } = makeClient();
		const proc = fakeProc(4251);
		makeLive(c, proc);
		c.isInitializedFlag = false;
		c.recordConnectionLoss(proc, { id: "claude-code", name: "Claude Code" }, new Error("boom"));
		c.reconcileProcessGone(proc);
		expect(lossErrors[0]?.suggestion).toBeUndefined();
	});

	it("a process that never initialized emits nothing (U3)", () => {
		const { c, exits } = makeClient();
		const proc = fakeProc(4244);
		makeLive(c, proc);
		c.isInitializedFlag = false;
		c.reconcileProcessGone(proc);
		expect(exits).toEqual([]);
	});

	it("a superseded process (deliberate kill already replaced it) emits nothing (U4)", () => {
		const { c, exits } = makeClient();
		const old = fakeProc(4245);
		makeLive(c, fakeProc(4246));
		c.reconcileProcessGone(old);
		expect(exits).toEqual([]);
	});

	it("exit, close and connection.closed all firing emit once (U5)", async () => {
		const { c, exits } = makeClient();
		const proc = fakeProc(4247);
		makeLive(c, proc);
		let close: () => void = () => {};
		const closed = new Promise<void>((r) => {
			close = r;
		});
		c.watchConnectionClosed({ closed }, proc);
		c.reconcileProcessGone(proc); // exit
		c.reconcileProcessGone(proc); // close
		close();
		await closed;
		await Promise.resolve();
		expect(exits).toHaveLength(1);
	});

	it("a live own engine-started turn at exit reports its row as written", async () => {
		const { c, exits } = makeClient();
		const proc = fakeProc(4248);
		makeLive(c, proc, "s1");
		// The client's own handler, as the V3 engine would feed it.
		const h = c.handler as unknown as { isKiroV3: () => boolean };
		h.isKiroV3 = () => true;
		await c.handler.sessionUpdate(upd("s1", tstart("t1")));
		c.reconcileProcessGone(proc);
		expect(exits[0]?.ownProcessEndedRowWritten).toBe(true);
	});

	it("the unsubscribe stops delivery", () => {
		const { client, c } = makeClient();
		const seen: OwnProcessExit[] = [];
		const off = client.onOwnProcessExited((e) => seen.push(e));
		off();
		const proc = fakeProc(4249);
		makeLive(c, proc);
		c.reconcileProcessGone(proc);
		expect(seen).toEqual([]);
	});
});

describe("I478 AcpClient.sendPrompt classifies a closed connection at the acp/ edge", () => {
	function promptClient(aborted: boolean) {
		const plugin = {
			settings: { windowsWslMode: false },
			manifest: { version: "0.0.0-test" },
			isAutoAllowOn: () => false,
		} as unknown as AgentClientPlugin;
		const client = new AcpClient(plugin);
		const controller = new AbortController();
		if (aborted) controller.abort(new Error("ACP connection closed"));
		const request = vi.fn(async () => {
			throw new Error("ACP connection closed");
		});
		(client as unknown as { connection: unknown }).connection = {
			agent: { request, notify: vi.fn() },
			signal: controller.signal,
		};
		return client;
	}

	it("a rejection after the SDK closed the connection is a PromptConnectionClosedError", async () => {
		const error = await promptClient(true)
			.sendPrompt("s1", [{ type: "text", text: "hi" }])
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(PromptConnectionClosedError);
		expect((error as Error).message).toBe("ACP connection closed");
	});

	it("a rejection on an open connection is passed through", async () => {
		const error = await promptClient(false)
			.sendPrompt("s1", [{ type: "text", text: "hi" }])
			.catch((e: unknown) => e);
		expect(error).not.toBeInstanceOf(PromptConnectionClosedError);
	});
});

describe("I478 SDK contract: the connection's signal aborts before a pending request rejects (L5)", () => {
	it("a peer closing its stream rejects the pending prompt with the signal already aborted", async () => {
		// The agent side: a readable we close (its stdout ending) and a
		// writable that swallows requests and never answers.
		let closeAgentOut!: () => void;
		const readable = new ReadableStream<acp.AnyMessage>({
			start(controller) {
				closeAgentOut = () => controller.close();
			},
		});
		const writable = new WritableStream<acp.AnyMessage>({ write() {} });
		const connection = acp.client({ name: "i478-test" }).connect({ readable, writable });
		const pending = connection.agent.request(acp.methods.agent.session.prompt, {
			sessionId: "s1",
			prompt: [{ type: "text", text: "hi" }],
		});
		let abortedAtReject: boolean | null = null;
		const settled = pending.then(
			() => "resolved",
			() => {
				abortedAtReject = connection.signal.aborted;
				return "rejected";
			},
		);
		closeAgentOut();
		expect(await settled).toBe("rejected");
		expect(abortedAtReject).toBe(true);
	});
});
