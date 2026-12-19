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
	handler: TerminalSurface;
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
	c.connection = {
		agent: { request: vi.fn(() => Promise.resolve({})), notify: vi.fn(() => Promise.resolve()) },
	};
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

/** A tab §8 attached: the session is on P's process but not a linked helper. */
async function section8Tab() {
	const parent = running("P");
	const tab = new AcpClient(pluginStub());
	await tab.attach(parent.client, "U", { tabId: "tab-U" });
	return { parent, tab };
}

const KEEP = { kind: "keep", reason: "no-session" } as const;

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
});
