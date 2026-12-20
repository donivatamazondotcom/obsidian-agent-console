/**
 * I492: closing a tab that joined another chat's Kiro process (§8, an adopt
 * attach for a session that is not a linked helper) while its agent runs a
 * shell command must not break that command.
 *
 * Kiro keeps running the turn on the parent's process after the tab closes,
 * so it keeps sending `terminal/output`, `terminal/wait_for_exit` and
 * `terminal/release` for the command's terminal on the parent's connection.
 * Those requests must still reach the terminal the command runs in, and the
 * command must not be killed.
 *
 * Seams: real AcpClients (section8Tab, as in
 * helper-sessions-b3-close-actions.test.ts) whose agent wire is faked, the
 * real close route `retireClosedTabClient`, and a real TerminalManager whose
 * `child_process.spawn` returns a fake child (as in
 * chat-timestamps-terminal-timing.test.ts). Requests enter on the parent's
 * handler, the object the SDK calls for the connection (R2, R4). Assertions
 * are on what Kiro gets back and on the child (R3). Literals (R5).
 *
 * Issue: [[I492 Closing a joined chat mid-turn fails its running shell command]].
 */
import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import type * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

class FakeChild extends EventEmitter {
	stdout = new EventEmitter();
	stderr = new EventEmitter();
	kill = vi.fn();
}
const children: FakeChild[] = [];

vi.mock("child_process", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	const spawn = () => {
		const child = new FakeChild();
		children.push(child);
		return child;
	};
	return { ...actual, spawn, default: { ...actual, spawn } };
});

import { Platform } from "obsidian";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ProcessOps } from "../../acp/process-teardown";
import { retireClosedTabClient } from "../../services/retire-live-session";

type TerminalSurface = {
	createTerminal: (p: acp.CreateTerminalRequest) => Promise<acp.CreateTerminalResponse>;
	terminalOutput: (p: acp.TerminalOutputRequest) => Promise<acp.TerminalOutputResponse>;
	waitForTerminalExit: (
		p: acp.WaitForTerminalExitRequest,
	) => Promise<acp.WaitForTerminalExitResponse>;
};

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: ProcessOps;
	handler: TerminalSurface & {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		resetProcessTracking: () => void;
		isWorkingHereStoppable: (id: string) => boolean;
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

function pluginStub() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false, nodePath: "" },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(pluginStub());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const notify = vi.fn((_method: string, _params: unknown) => Promise.resolve());
	c.connection = {
		agent: { request: vi.fn(() => Promise.resolve({})), notify },
	};
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, notify };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const tstart = (id: string) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: id } },
});
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const cancelsFor = (notify: ReturnType<typeof running>["notify"], id: string) =>
	notify.mock.calls.filter(
		([method, params]) =>
			method === "session/cancel" && (params as { sessionId?: string }).sessionId === id,
	).length;

/** A tab §8 attached: the session is on P's process but not a linked helper. */
async function section8Tab() {
	const parent = running("P");
	const tab = new AcpClient(pluginStub());
	await tab.attach(parent.client, "U", { tabId: "tab-U" });
	return { parent, tab };
}

const KEEP = { kind: "keep", reason: "no-session" } as const;

async function command(wire: TerminalSurface, sessionId: string) {
	const { terminalId } = await wire.createTerminal({
		sessionId,
		command: "sleep 30",
	} as acp.CreateTerminalRequest);
	const child = children[children.length - 1];
	child.stdout.emit("data", Buffer.from(`${sessionId} out\n`));
	return { terminalId, child };
}

const output = (wire: TerminalSurface, sessionId: string, terminalId: string) =>
	wire.terminalOutput({ sessionId, terminalId } as acp.TerminalOutputRequest);

beforeEach(() => {
	vi.spyOn(process, "kill").mockImplementation(() => true);
	(Platform as unknown as { isDesktopApp: boolean }).isDesktopApp = true;
	children.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe("I492: closing a §8-joined tab mid-command", () => {
	it("Kiro can still read the running command's output on the parent's connection after the tab closes", async () => {
		const { parent, tab } = await section8Tab();
		const wire = parent.c.handler;
		const { terminalId } = await wire.createTerminal({
			sessionId: "U",
			command: "sleep 30",
		} as acp.CreateTerminalRequest);
		expect(children).toHaveLength(1);
		children[0].stdout.emit("data", Buffer.from("half done\n"));
		// Control: while the tab is open the poll is answered.
		await expect(
			wire.terminalOutput({ sessionId: "U", terminalId } as acp.TerminalOutputRequest),
		).resolves.toMatchObject({ output: "half done\n" });

		const retired = await retireClosedTabClient(tab, KEEP, () => {});
		expect(retired).toEqual({ releasedHelperId: "U" });

		// Kiro's next poll for the command, still on P's connection.
		await expect(
			wire.terminalOutput({ sessionId: "U", terminalId } as acp.TerminalOutputRequest),
		).resolves.toMatchObject({ output: "half done\n", exitStatus: null });
		expect(children[0].kill).not.toHaveBeenCalled();
	});

	it("Kiro's wait_for_exit sent after the tab closes resolves with the command's real exit", async () => {
		const { parent, tab } = await section8Tab();
		const wire = parent.c.handler;
		const { terminalId } = await wire.createTerminal({
			sessionId: "U",
			command: "sleep 30",
		} as acp.CreateTerminalRequest);

		await retireClosedTabClient(tab, KEEP, () => {});

		const exit = wire.waitForTerminalExit({
			sessionId: "U",
			terminalId,
		} as acp.WaitForTerminalExitRequest);
		children[0].emit("exit", 0, null);
		await expect(exit).resolves.toMatchObject({ exitCode: 0 });
	});

	it("T3: closed before its load, the command still answers", async () => {
		const { parent, tab } = await section8Tab();
		const wire = parent.c.handler;
		const { terminalId, child } = await command(wire, "U");
		await retireClosedTabClient(tab, KEEP, () => {});
		await expect(output(wire, "U", terminalId)).resolves.toMatchObject({ output: "U out\n" });
		expect(child.kill).not.toHaveBeenCalled();
	});

	it("T4: after its load the tab borrows the session's terminals (timing shows)", async () => {
		const { parent, tab } = await section8Tab();
		await tab.loadSession("U", "/vault");
		const { terminalId } = await command(parent.c.handler, "U");
		expect(tab.getTerminalTiming(terminalId)).not.toBeNull();
	});

	it("T5a: New chat after the load kills the command and cancels the working turn", async () => {
		const { parent, tab } = await section8Tab();
		await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
		await tab.loadSession("U", "/vault");
		const { child } = await command(parent.c.handler, "U");
		await tab.disconnect();
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
		expect(cancelsFor(parent.notify, "U")).toBe(1);
	});

	it("T5b: New chat before the load kills the command and cancels the working turn", async () => {
		const { parent, tab } = await section8Tab();
		await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
		const { child } = await command(parent.c.handler, "U");
		await tab.disconnect();
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
		expect(cancelsFor(parent.notify, "U")).toBe(1);
	});

	it("T5b idle: New chat before the load with no open turn kills the command and sends no cancel", async () => {
		const { parent, tab } = await section8Tab();
		const { child } = await command(parent.c.handler, "U");
		await tab.disconnect();
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
		expect(cancelsFor(parent.notify, "U")).toBe(0);
	});

	it("T6: the parent's process reset kills the command", async () => {
		const { parent, tab } = await section8Tab();
		const { child } = await command(parent.c.handler, "U");
		await retireClosedTabClient(tab, KEEP, () => {});
		parent.c.handler.resetProcessTracking();
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
	});

	it("T7: a second join after the close reads the first command's output", async () => {
		const { parent, tab } = await section8Tab();
		const { terminalId } = await command(parent.c.handler, "U");
		await retireClosedTabClient(tab, KEEP, () => {});
		const again = new AcpClient(pluginStub());
		await again.attach(parent.client, "U", { tabId: "tab-U2" });
		await again.loadSession("U", "/vault");
		await expect(output(parent.c.handler, "U", terminalId)).resolves.toMatchObject({
			output: "U out\n",
		});
		expect(again.getTerminalTiming(terminalId)).not.toBeNull();
	});

	it("T8: the parent's process counts the §8 command as live, open or closed, until it exits", async () => {
		const { parent, tab } = await section8Tab();
		expect(parent.client.hasLiveTerminals()).toBe(false);
		const { child } = await command(parent.c.handler, "U");
		expect(parent.client.hasLiveTerminals()).toBe(true);
		await retireClosedTabClient(tab, KEEP, () => {});
		expect(parent.client.hasLiveTerminals()).toBe(true);
		child.emit("exit", 0, null);
		expect(parent.client.hasLiveTerminals()).toBe(false);
	});

	it("T9: a command started before the join answers while joined and after the close", async () => {
		const parent = running("P");
		const wire = parent.c.handler;
		const { terminalId, child } = await command(wire, "U");
		const tab = new AcpClient(pluginStub());
		await tab.attach(parent.client, "U", { tabId: "tab-U" });
		await tab.loadSession("U", "/vault");
		await expect(output(wire, "U", terminalId)).resolves.toMatchObject({ output: "U out\n" });
		await retireClosedTabClient(tab, KEEP, () => {});
		await expect(output(wire, "U", terminalId)).resolves.toMatchObject({ output: "U out\n" });
		expect(child.kill).not.toHaveBeenCalled();
	});

	it("T10: Stop in the parent chat leaves a §8 session's command running", async () => {
		const parent = running("P");
		const wire = parent.c.handler;
		const own = await command(wire, "P");
		const other = await command(wire, "U");
		await parent.client.cancel("P");
		expect(own.child.kill).toHaveBeenCalledWith("SIGTERM");
		expect(other.child.kill).not.toHaveBeenCalled();
		await expect(output(wire, "U", other.terminalId)).resolves.toMatchObject({
			output: "U out\n",
		});
	});

	it("T11: the working row's Stop cancels the session and kills its command", async () => {
		const parent = running("P");
		const wire = parent.c.handler;
		await wire.sessionUpdate(upd("U", tstart("t1")));
		expect(wire.isWorkingHereStoppable("U")).toBe(true);
		const { child } = await command(wire, "U");
		await parent.client.stopWorkingHere("U");
		expect(cancelsFor(parent.notify, "U")).toBe(1);
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
	});

	it("T12: a helper's command sent before its link stays answerable, and the parent's Stop leaves it", async () => {
		const parent = running("P");
		const wire = parent.c.handler;
		const { terminalId, child } = await command(wire, "H");
		await wire.sessionUpdate(upd("P", linkOutput("H")));
		await expect(output(wire, "H", terminalId)).resolves.toMatchObject({ output: "H out\n" });
		await parent.client.cancel("P");
		expect(child.kill).not.toHaveBeenCalled();
	});

	it("T13: Stop in the joined tab after its load kills the session's command", async () => {
		const { parent, tab } = await section8Tab();
		await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
		await tab.loadSession("U", "/vault");
		const { child } = await command(parent.c.handler, "U");
		await tab.cancel("U");
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
	});

	it("T14: a chat closed mid-command and reopened stops the command with its Stop (I491)", async () => {
		const { parent, tab } = await section8Tab();
		await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
		await tab.loadSession("U", "/vault");
		const { child } = await command(parent.c.handler, "U");
		await retireClosedTabClient(tab, KEEP, () => {});
		expect(child.kill).not.toHaveBeenCalled();
		const again = new AcpClient(pluginStub());
		await again.attach(parent.client, "U", { tabId: "tab-U2" });
		await again.loadSession("U", "/vault");
		await again.deliverAdoptQueue(again.getAttachEpoch());
		await again.cancel("U");
		expect(child.kill).toHaveBeenCalledWith("SIGTERM");
		expect(cancelsFor(parent.notify, "U")).toBe(1);
	});
});
