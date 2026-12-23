/**
 * I388 — a closed tab's AcpClient never starts an agent.
 *
 * Seam: the real `AcpClient.initialize` → `doInitialize`, up to the
 * `spawn` call. Faked: only `child_process.spawn` (records the call, then
 * throws a sentinel so nothing runs past it) and `getShellPath` (held open
 * by the test to land a close inside the launch's await window) (R2, R4).
 * The assertion sits on the process boundary: how many times `spawn` ran
 * (R3). Expected values are literals (R5).
 *
 * Spec: [[I388 Closing a tab while it reconnects leaves an agent running]].
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type AgentClientPlugin from "../../plugin";

const spawnCalls: string[] = [];
let shellPathGate: Promise<string | null> = Promise.resolve(null);

vi.mock("child_process", () => {
	const spawn = (command: string) => {
		spawnCalls.push(command);
		throw new Error("SPAWNED (test sentinel)");
	};
	return { spawn, default: { spawn } };
});

vi.mock("../../utils/paths", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../utils/paths")>();
	return { ...actual, getShellPath: () => shellPathGate };
});

import { AcpClient, type AgentConfig } from "../acp-client";
import { isInitializeSuperseded } from "../../utils/error-utils";

function makeClient(): AcpClient {
	const plugin = {
		settings: { windowsWslMode: false, nodePath: "" },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
		app: { secretStorage: { getSecret: () => null } },
	} as unknown as AgentClientPlugin;
	return new AcpClient(plugin);
}

function makeConfig(id: string): AgentConfig {
	return {
		id,
		displayName: id,
		command: `agent-${id}`,
		args: [],
		workingDirectory: "/vault",
	};
}

function holdShellPath() {
	let release!: () => void;
	shellPathGate = new Promise((resolve) => {
		release = () => resolve(null);
	});
	return release;
}

const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

beforeEach(() => {
	spawnCalls.length = 0;
	shellPathGate = Promise.resolve(null);
});

describe("I388 a retired AcpClient never spawns", () => {
	it("T3a: initialize on a retired client rejects as superseded and never spawns", async () => {
		const client = makeClient();
		client.retire();
		const err = await settle(client.initialize(makeConfig("test-agent")));
		expect((err as Error).name).toBe("ClientRetiredError");
		expect(isInitializeSuperseded(err)).toBe(true);
		expect(spawnCalls).toEqual([]);
	});

	it("T3b: a tab closed while the launch waits on the shell PATH never spawns", async () => {
		const client = makeClient();
		const release = holdShellPath();
		const pending = settle(client.initialize(makeConfig("test-agent")));
		await new Promise((r) => setTimeout(r, 0));
		client.retire();
		await client.disconnect();
		release();
		const err = await pending;
		expect((err as Error).name).toBe("ClientRetiredError");
		expect(spawnCalls).toEqual([]);
	});

	it("T3c: a disconnect alone during the same wait supersedes the launch", async () => {
		const client = makeClient();
		const release = holdShellPath();
		const pending = settle(client.initialize(makeConfig("test-agent")));
		await new Promise((r) => setTimeout(r, 0));
		await client.disconnect();
		release();
		const err = await pending;
		expect((err as Error).name).toBe("InitializeSupersededError");
		expect(spawnCalls).toEqual([]);
	});

	it("T3d control: a live client still spawns, and retire() twice is harmless", async () => {
		const client = makeClient();
		const err = await settle(client.initialize(makeConfig("test-agent")));
		expect((err as Error).message).toBe("SPAWNED (test sentinel)");
		expect(spawnCalls).toEqual(["agent-test-agent"]);
		client.retire();
		client.retire();
		expect(client.isRetired()).toBe(true);
	});

	it("T3f: two different agents starting together spawn only the newer one", async () => {
		const client = makeClient();
		const release = holdShellPath();
		const first = settle(client.initialize(makeConfig("test-agent")));
		const second = settle(client.initialize(makeConfig("test-agent-2")));
		await new Promise((r) => setTimeout(r, 0));
		release();
		const [errA, errB] = await Promise.all([first, second]);
		expect((errA as Error).name).toBe("InitializeSupersededError");
		expect((errB as Error).message).toBe("SPAWNED (test sentinel)");
		expect(spawnCalls).toEqual(["agent-test-agent-2"]);
	});
});
