/**
 * First-run card § 1 (T5c): the agent spawn builds its PATH with the shared
 * `buildAgentSearchPath`, in the spawn's order: the agent's env PATH (in
 * place of the inherited one), then the login-shell PATH prepended, then the
 * `nodePath` directory prepended. Detection resolves with the same helper,
 * so the two can't look in different places.
 *
 * Seam: the real `AcpClient.initialize` → `doInitialize`, up to the `spawn`
 * call. Faked: `child_process.spawn` (records the env, then throws a
 * sentinel) and `getShellPath` (a fixed login-shell PATH), as in the I388
 * suite (R2, R4). The assertion is on the env the process gets (R3); the
 * expected PATH is a literal (R5).
 */
import { describe, expect, it, vi } from "vitest";
import type AgentClientPlugin from "../../plugin";

const spawnEnvs: NodeJS.ProcessEnv[] = [];

vi.mock("child_process", () => {
	const spawn = (_command: string, _args: string[], opts: { env: NodeJS.ProcessEnv }) => {
		spawnEnvs.push(opts.env);
		throw new Error("SPAWNED (test sentinel)");
	};
	return { spawn, default: { spawn } };
});

vi.mock("../../utils/paths", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../utils/paths")>();
	return { ...actual, getShellPath: () => Promise.resolve("/shell/bin:/agent/bin") };
});

import { AcpClient } from "../acp-client";
import { buildAgentSearchPath } from "../../utils/paths";

function makeClient(nodePath: string): AcpClient {
	const plugin = {
		settings: { windowsWslMode: false, nodePath },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
		app: { secretStorage: { getSecret: () => null } },
	} as unknown as AgentClientPlugin;
	return new AcpClient(plugin);
}

describe("first-run card: the spawn PATH", () => {
	it("is the agent's env PATH, then the shell PATH, then nodePath, prepended in that order", async () => {
		spawnEnvs.length = 0;
		const client = makeClient("/opt/node/bin/node");
		await client
			.initialize({
				id: "a",
				displayName: "A",
				command: "agent-a",
				args: [],
				workingDirectory: "/vault",
				env: { PATH: "/agent/bin", FOO: "bar" },
			})
			.catch(() => null);
		expect(spawnEnvs).toHaveLength(1);
		expect(spawnEnvs[0].PATH).toBe("/opt/node/bin:/shell/bin:/agent/bin");
		expect(spawnEnvs[0].FOO).toBe("bar");
	});

	it("matches what detection's helper builds for the same inputs with the shell PATH", async () => {
		spawnEnvs.length = 0;
		const client = makeClient("");
		await client
			.initialize({
				id: "a",
				displayName: "A",
				command: "agent-a",
				args: [],
				workingDirectory: "/vault",
				env: { PATH: "/agent/bin" },
			})
			.catch(() => null);
		const expected = await buildAgentSearchPath(
			{ envPath: "/agent/bin", nodePath: "", wslMode: false },
			{ includeShellPath: true, shellPath: () => Promise.resolve("/shell/bin:/agent/bin") },
		);
		expect(spawnEnvs[0].PATH).toBe(expected);
	});
});
