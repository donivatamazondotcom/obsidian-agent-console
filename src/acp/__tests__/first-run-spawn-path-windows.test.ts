/**
 * First-run card § 1 (T5c, Windows): the spawn env carries exactly one PATH
 * key, the shared helper's output (inherited entries first, then the
 * registry PATH), so `where` in detection and the spawn can't resolve
 * different binaries. Before this change an inherited `Path` key rode along
 * next to the registry-built `PATH`.
 *
 * Seam: the real `AcpClient.initialize` up to `spawn`. Faked: `spawn`
 * (records the env, then throws), `Platform.isWin`, and the registry read
 * `getFullWindowsPath` (R2, R4). Literals (R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type AgentClientPlugin from "../../plugin";

const spawnEnvs: NodeJS.ProcessEnv[] = [];

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, Platform: { isWin: true, isMacOS: false, isLinux: false, isDesktop: true, isMobile: false } };
});

vi.mock("child_process", () => {
	const spawn = (_c: string, _a: string[], opts: { env: NodeJS.ProcessEnv }) => {
		spawnEnvs.push(opts.env);
		throw new Error("SPAWNED (test sentinel)");
	};
	return { spawn, default: { spawn } };
});

vi.mock("../../utils/platform", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../utils/platform")>();
	return { ...actual, getFullWindowsPath: () => "C:\\inh;C:\\reg" };
});

import { AcpClient } from "../acp-client";

const saved = { PATH: process.env.PATH, Path: process.env.Path };
beforeEach(() => {
	spawnEnvs.length = 0;
	process.env.PATH = "C:\\inh";
	process.env.Path = "C:\\stale";
});
afterEach(() => {
	process.env.PATH = saved.PATH;
	if (saved.Path === undefined) delete process.env.Path;
	else process.env.Path = saved.Path;
});

describe("first-run card: Windows spawn env", () => {
	it("has one PATH key: inherited entries, then the registry", async () => {
		const plugin = {
			settings: { windowsWslMode: false, nodePath: "" },
			manifest: { version: "0.0.0-test" },
			isAutoAllowOn: () => false,
			app: { secretStorage: { getSecret: () => null } },
		} as unknown as AgentClientPlugin;
		await new AcpClient(plugin)
			.initialize({ id: "a", displayName: "A", command: "agent-a", args: [], workingDirectory: "C:\\vault" })
			.catch(() => null);
		expect(spawnEnvs).toHaveLength(1);
		const keys = Object.keys(spawnEnvs[0]).filter((k) => k.toLowerCase() === "path");
		expect(keys).toEqual(["PATH"]);
		expect(spawnEnvs[0].PATH).toBe("C:\\inh;C:\\reg");
	});
});
