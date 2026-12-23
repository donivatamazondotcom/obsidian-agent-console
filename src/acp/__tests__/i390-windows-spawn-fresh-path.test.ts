/**
 * I390 (Windows, after the first-run card's shared search PATH): the agent
 * spawn and the in-plugin installer re-read the registry PATH, and an
 * agent's `Path=` environment row overrides the inherited PATH whatever the
 * key's case (Windows names are case-insensitive; `Path` is how Windows
 * itself spells it).
 *
 * Seam: the real `toAgentConfig` + `AcpClient.initialize` up to `spawn`,
 * and the public `buildInstallEnv`. Faked: `spawn` (records the env, then
 * throws), `Platform.isWin`, and `execSync` answering `reg query` (R2, R4).
 * The registry changes between calls, as an installer would change it
 * while Obsidian runs. Literals (R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type AgentClientPlugin from "../../plugin";

const { spawnEnvs, registry } = vi.hoisted(() => ({
	spawnEnvs: [] as NodeJS.ProcessEnv[],
	registry: { user: "C:\\old" },
}));

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		Platform: { isWin: true, isMacOS: false, isLinux: false, isDesktop: true, isMobile: false },
	};
});

vi.mock("child_process", () => {
	const spawn = (_c: string, _a: string[], opts: { env: NodeJS.ProcessEnv }) => {
		spawnEnvs.push(opts.env);
		throw new Error("SPAWNED (test sentinel)");
	};
	const execSync = (cmd: string) =>
		cmd.includes("HKCU")
			? `\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_SZ    ${registry.user}\r\n`
			: "\r\nHKEY_LOCAL_MACHINE\\...\\Environment\r\n    Path    REG_SZ    C:\\Windows\r\n";
	const execFile = () => undefined;
	return { spawn, execSync, execFile, default: { spawn, execSync, execFile } };
});

import { AcpClient } from "../acp-client";
import { toAgentConfig } from "../../services/settings-normalizer";
import { buildInstallEnv } from "../../services/agent-installer";
import { clearWindowsPathCache } from "../../utils/platform";
import type { BaseAgentSettings } from "../../types/agent";

const plugin = {
	settings: { windowsWslMode: false, nodePath: "" },
	manifest: { version: "0.0.0-test" },
	isAutoAllowOn: () => false,
	app: { secretStorage: { getSecret: () => null } },
} as unknown as AgentClientPlugin;

function agent(env: Array<{ key: string; value: string }>): BaseAgentSettings {
	return { id: "a", displayName: "A", command: "agent-a", args: [], env } as unknown as BaseAgentSettings;
}

async function spawnEnvFor(env: Array<{ key: string; value: string }>) {
	spawnEnvs.length = 0;
	await new AcpClient(plugin)
		.initialize(toAgentConfig(agent(env), "C:\\vault"))
		.catch(() => null);
	expect(spawnEnvs).toHaveLength(1);
	return spawnEnvs[0];
}

function pathKeys(env: NodeJS.ProcessEnv): string[] {
	return Object.keys(env).filter((k) => k.toLowerCase() === "path");
}

const saved = { PATH: process.env.PATH, Path: process.env.Path };
beforeEach(() => {
	clearWindowsPathCache();
	registry.user = "C:\\old";
	process.env.PATH = "C:\\inh";
	delete process.env.Path;
});
afterEach(() => {
	clearWindowsPathCache();
	process.env.PATH = saved.PATH;
	if (saved.Path === undefined) delete process.env.Path;
	else process.env.Path = saved.Path;
});

describe("I390: Windows spawn and install see a PATH added after launch", () => {
	it("a second spawn finds a folder added to the registry after the first", async () => {
		expect((await spawnEnvFor([])).PATH).toBe("C:\\inh;C:\\Windows;C:\\old");
		registry.user = "C:\\old;C:\\agy";
		expect((await spawnEnvFor([])).PATH).toBe("C:\\inh;C:\\Windows;C:\\old;C:\\agy");
	});

	it("the installer finds a folder added to the registry after an earlier read", async () => {
		expect((await buildInstallEnv()).PATH).toBe("C:\\inh;C:\\Windows;C:\\old");
		registry.user = "C:\\old;C:\\npm";
		expect((await buildInstallEnv()).PATH).toBe("C:\\inh;C:\\Windows;C:\\old;C:\\npm");
	});
});

describe("I390: an agent's Path= row overrides the inherited PATH on Windows", () => {
	it("honors a Path= row (Windows spelling) with one PATH key", async () => {
		const env = await spawnEnvFor([{ key: "Path", value: "C:\\override-marker" }]);
		expect(pathKeys(env)).toEqual(["PATH"]);
		expect(env.PATH).toBe("C:\\override-marker;C:\\Windows;C:\\old");
	});

	it("the last PATH-like row wins whatever its case", async () => {
		const env = await spawnEnvFor([
			{ key: "PATH", value: "C:\\first" },
			{ key: "Path", value: "C:\\second" },
		]);
		expect(pathKeys(env)).toEqual(["PATH"]);
		expect(env.PATH).toBe("C:\\second;C:\\Windows;C:\\old");
	});
});
