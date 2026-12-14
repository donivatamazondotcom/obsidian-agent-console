/**
 * First-run card (design C) § 1 Spawn PATH: detection resolves commands with
 * the PATH the agent spawn builds, so a card that blocks send rests on the
 * same lookup the spawn uses (T5c, T5d).
 *
 * Seam: the public `buildAgentSearchPath`, `withSearchPath` and
 * `resolveCommandPath` exports. Faked: `obsidian.Platform` (the OS switch),
 * `child_process.execFile` (the login shell / `where`), and the shell-PATH
 * and registry-PATH sources the helper takes as options (R2, R4). Expected
 * values are literals (R5).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { plat, execFileMock } = vi.hoisted(() => ({
	plat: { isWin: false, isMacOS: true, isLinux: false },
	execFileMock: vi.fn(),
}));

vi.mock("obsidian", () => ({ Platform: plat, default: { Platform: plat } }));

vi.mock("child_process", () => {
	const execFile = (...args: unknown[]) => execFileMock(...args);
	return { execFile, default: { execFile } };
});

import {
	buildAgentSearchPath,
	resolveCommandPath,
	withSearchPath,
	PATH_PROBE_START,
	PATH_PROBE_END,
} from "../paths";

function setPlatform(os: "mac" | "win") {
	plat.isWin = os === "win";
	plat.isMacOS = os === "mac";
	plat.isLinux = false;
}

beforeEach(() => {
	setPlatform("mac");
	execFileMock.mockReset();
});

describe("buildAgentSearchPath on macOS", () => {
	const noShell = () => Promise.resolve(null);

	it("uses the agent's env PATH in place of the inherited one", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: "/custom/bin", nodePath: "", wslMode: false },
			{ includeShellPath: false, env: { PATH: "/usr/bin:/bin" } },
		);
		expect(path).toBe("/custom/bin");
	});

	it("falls back to the inherited PATH when the agent sets none", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "", wslMode: false },
			{ includeShellPath: false, env: { PATH: "/usr/bin:/bin" } },
		);
		expect(path).toBe("/usr/bin:/bin");
	});

	it("prepends the login-shell PATH, deduped, when asked (the spawn)", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "", wslMode: false },
			{
				includeShellPath: true,
				env: { PATH: "/usr/bin:/bin" },
				shellPath: () => Promise.resolve("/opt/homebrew/bin:/usr/bin"),
			},
		);
		expect(path).toBe("/opt/homebrew/bin:/usr/bin:/bin");
	});

	it("T5d: detection (includeShellPath false) starts no login shell", async () => {
		const shellPath = vi.fn(noShell);
		await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "", wslMode: false },
			{ includeShellPath: false, env: { PATH: "/usr/bin" }, shellPath },
		);
		expect(shellPath).not.toHaveBeenCalled();
	});

	it("prepends an absolute nodePath's directory ahead of everything", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "/opt/node/bin/node", wslMode: false },
			{
				includeShellPath: true,
				env: { PATH: "/usr/bin" },
				shellPath: () => Promise.resolve("/opt/homebrew/bin"),
			},
		);
		expect(path).toBe("/opt/node/bin:/opt/homebrew/bin:/usr/bin");
	});

	it("ignores a bare nodePath", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "node", wslMode: false },
			{ includeShellPath: false, env: { PATH: "/usr/bin" } },
		);
		expect(path).toBe("/usr/bin");
	});
});

describe("buildAgentSearchPath on Windows", () => {
	beforeEach(() => setPlatform("win"));

	it("reads the inherited Path case-insensitively and merges the registry after it", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "", wslMode: false },
			{
				includeShellPath: true,
				env: { Path: "C:\\tools;C:\\Windows" },
				registryPath: () => "C:\\windows;C:\\Users\\me\\AppData\\Roaming\\npm",
				shellPath: () => Promise.reject(new Error("never on Windows")),
			},
		);
		expect(path).toBe(
			"C:\\tools;C:\\Windows;C:\\Users\\me\\AppData\\Roaming\\npm",
		);
	});

	it("puts the agent's env PATH first, then the registry", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: "C:\\mine", nodePath: "", wslMode: false },
			{
				includeShellPath: false,
				env: { Path: "C:\\inherited" },
				registryPath: () => "C:\\reg",
			},
		);
		expect(path).toBe("C:\\mine;C:\\reg");
	});

	it("prepends the nodePath directory with a semicolon", async () => {
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "C:\\node\\node.exe", wslMode: false },
			{ includeShellPath: false, env: { PATH: "C:\\a" }, registryPath: () => null },
		);
		expect(path).toBe("C:\\node;C:\\a");
	});

	it("in WSL mode skips the registry", async () => {
		const registryPath = vi.fn(() => "C:\\reg");
		const path = await buildAgentSearchPath(
			{ envPath: undefined, nodePath: "", wslMode: true },
			{ includeShellPath: true, env: { PATH: "C:\\a" }, registryPath },
		);
		expect(path).toBe("C:\\a");
		expect(registryPath).not.toHaveBeenCalled();
	});
});

describe("withSearchPath", () => {
	it("on Windows leaves exactly one PATH key", () => {
		setPlatform("win");
		const env = withSearchPath({ Path: "x", PATH: "y", HOME: "h" }, "z");
		expect(env).toEqual({ PATH: "z", HOME: "h" });
	});

	it("on macOS replaces PATH and keeps other keys", () => {
		const env = withSearchPath({ PATH: "y", HOME: "h" }, "z");
		expect(env).toEqual({ PATH: "z", HOME: "h" });
	});
});

describe("resolveCommandPath with search inputs", () => {
	function answer(stdout: string) {
		execFileMock.mockImplementation(
			(_cmd: string, _args: string[], _opts: unknown, cb: (e: null, out: string) => void) => {
				cb(null, stdout);
				return { stdin: { end: () => {} } };
			},
		);
	}

	it("runs the login-shell probe with the search PATH and exports nodeDir after the profile", async () => {
		answer(`${PATH_PROBE_START}/opt/node/bin/claude-agent-acp${PATH_PROBE_END}`);
		const found = await resolveCommandPath("claude-agent-acp", {
			searchPath: "/agent/bin:/usr/bin",
			nodeDir: "/opt/node/bin",
		});
		expect(found).toBe("/opt/node/bin/claude-agent-acp");
		const [, args, opts] = execFileMock.mock.calls[0] as [
			string,
			string[],
			{ env?: NodeJS.ProcessEnv },
		];
		expect(opts.env?.PATH).toBe("/agent/bin:/usr/bin");
		const script = args[args.length - 1];
		expect(script.startsWith(`export PATH='/opt/node/bin':"$PATH"; `)).toBe(true);
		expect(script).toContain("command -v 'claude-agent-acp'");
	});

	it("without options keeps today's probe (no env override, no export)", async () => {
		answer(`${PATH_PROBE_START}/usr/bin/claude${PATH_PROBE_END}`);
		await resolveCommandPath("claude");
		const [, args, opts] = execFileMock.mock.calls[0] as [
			string,
			string[],
			{ env?: NodeJS.ProcessEnv },
		];
		expect(opts.env).toBeUndefined();
		expect(args[args.length - 1].startsWith("printf")).toBe(true);
	});

	it("on Windows runs where with one PATH key set to the search PATH", async () => {
		setPlatform("win");
		answer("C:\\npm\\claude.cmd\r\n");
		const found = await resolveCommandPath("claude", { searchPath: "C:\\npm;C:\\Windows" });
		expect(found).toBe("C:\\npm\\claude.cmd");
		const [cmd, , opts] = execFileMock.mock.calls[0] as [
			string,
			string[],
			{ env?: NodeJS.ProcessEnv },
		];
		expect(cmd).toBe("where");
		const pathKeys = Object.keys(opts.env ?? {}).filter(
			(k) => k.toLowerCase() === "path",
		);
		expect(pathKeys).toEqual(["PATH"]);
		expect(opts.env?.PATH).toBe("C:\\npm;C:\\Windows");
	});
});
