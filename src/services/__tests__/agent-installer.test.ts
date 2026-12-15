import { describe, it, expect } from "vitest";
import { prepareShimSpawn } from "../../utils/platform";
import {
	buildInstallArgs,
	buildInstallEnv,
	summarizeInstallFailure,
	installAgent,
	type InstallProcess,
	type InstallSpawn,
} from "../agent-installer";

/**
 * A fake spawn that registers the handlers synchronously (as installAgent
 * attaches them in the Promise executor), then emits a scripted sequence on a
 * microtask so the handlers are in place first.
 */
function fakeSpawn(script: {
	stdout?: string[];
	stderr?: string[];
	close?: number | null;
	error?: Error;
	throwOnSpawn?: boolean;
}): InstallSpawn {
	return () => {
		if (script.throwOnSpawn) {
			throw new Error("spawn npm ENOENT");
		}
		const dataCbs: ((c: string) => void)[] = [];
		const errCbs: ((c: string) => void)[] = [];
		let closeCb: ((code: number | null) => void) | null = null;
		let errorCb: ((e: Error) => void) | null = null;
		const proc: InstallProcess = {
			stdout: { on: (_e, cb) => dataCbs.push(cb as (c: string) => void) },
			stderr: { on: (_e, cb) => errCbs.push(cb as (c: string) => void) },
			on: (e, cb) => {
				if (e === "close") closeCb = cb as (code: number | null) => void;
				if (e === "error") errorCb = cb as (err: Error) => void;
			},
		};
		queueMicrotask(() => {
			for (const s of script.stdout ?? []) dataCbs.forEach((cb) => cb(s));
			for (const s of script.stderr ?? []) errCbs.forEach((cb) => cb(s));
			if (script.error) errorCb?.(script.error);
			else closeCb?.(script.close ?? 0);
		});
		return proc;
	};
}

describe("agent-installer pure helpers", () => {
	it("buildInstallArgs targets a global @latest install", () => {
		expect(buildInstallArgs("@scope/pkg")).toEqual({
			command: "npm",
			args: ["install", "-g", "@scope/pkg@latest"],
		});
	});

	it("summarizeInstallFailure maps the known failure shapes to plain guidance", () => {
		expect(summarizeInstallFailure(127, "npm: command not found")).toMatch(
			/Couldn't find npm/i,
		);
		expect(
			summarizeInstallFailure(1, "npm ERR! Error: EACCES permission denied"),
		).toMatch(/permission/i);
		expect(summarizeInstallFailure(1, "request to registry ETIMEDOUT")).toMatch(
			/network/i,
		);
		expect(summarizeInstallFailure(1, "some other failure")).toMatch(
			/didn't finish/i,
		);
	});
});

describe("installAgent (injected spawn)", () => {
	it("resolves ok on a clean exit and streams output", async () => {
		const chunks: string[] = [];
		const result = await installAgent("@scope/pkg", {
			env: {},
			onOutput: (c) => chunks.push(c),
			spawnFn: fakeSpawn({ stdout: ["added 1 package\n"], close: 0 }),
		});
		expect(result).toEqual({ ok: true, exitCode: 0 });
		expect(chunks.join("")).toContain("added 1 package");
	});

	it("resolves not-ok with permission guidance on an EACCES exit", async () => {
		const result = await installAgent("@scope/pkg", {
			env: {},
			spawnFn: fakeSpawn({
				stderr: ["npm ERR! Error: EACCES permission denied"],
				close: 1,
			}),
		});
		expect(result.ok).toBe(false);
		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/permission/i);
	});

	it("resolves not-ok (no throw) when the spawn throws", async () => {
		const result = await installAgent("@scope/pkg", {
			env: {},
			spawnFn: fakeSpawn({ throwOnSpawn: true }),
		});
		expect(result.ok).toBe(false);
		expect(result.exitCode).toBeNull();
		expect(result.message).toMatch(/npm|Node/i);
	});

	it("resolves not-ok on an error event", async () => {
		const result = await installAgent("@scope/pkg", {
			env: {},
			spawnFn: fakeSpawn({ error: new Error("spawn npm ENOENT") }),
		});
		expect(result.ok).toBe(false);
		expect(result.exitCode).toBeNull();
		expect(result.message).toMatch(/npm|Node/i);
	});
});

/**
 * First-run card § 1: the installer's `npm` runs with the same search PATH
 * the spawn builds (`buildAgentSearchPath`, global inputs), so the `npm`
 * probe and the install look in the same places (T16 buildInstallEnv).
 * Seam: the public `buildInstallEnv` / `installAgent`; faked: the spawn
 * function, recording the env it is given (R2, R4). Literals (R5).
 */
describe("first-run card: install env from the shared search PATH", () => {
	const inputs = { envPath: undefined, nodePath: "/opt/node/bin/node", wslMode: false };

	it("buildInstallEnv puts the global nodePath directory in the install PATH", async () => {
		const env = await buildInstallEnv(inputs);
		expect(env.PATH?.split(":")[0]).toBe("/opt/node/bin");
	});

	it("installAgent with searchInputs spawns npm with that PATH", async () => {
		let seen: NodeJS.ProcessEnv | undefined;
		const spawnFn: InstallSpawn = (cmd, args, opts) => {
			seen = opts.env;
			return fakeSpawn({ close: 0 })(cmd, args, opts);
		};
		const result = await installAgent("@scope/pkg", { searchInputs: inputs, spawnFn });
		expect(result.ok).toBe(true);
		expect(seen?.PATH?.split(":")[0]).toBe("/opt/node/bin");
	});
});

describe("installAgent on Windows spawns npm through the shell (I405)", () => {
	// Node can't spawn `npm` on Windows without a shell: there is only
	// `npm.cmd`, which needs one (ENOENT without, EINVAL for `npm.cmd`).
	it("Windows: shell on, the package argument quoted for cmd", async () => {
		const { Platform } = await import("obsidian");
		const was = Platform.isWin;
		(Platform as { isWin: boolean }).isWin = true;
		try {
			let seen: { command: string; args: string[]; shell?: boolean } | undefined;
			const spawnFn: InstallSpawn = (command, args, opts) => {
				seen = { command, args, shell: opts.shell };
				return fakeSpawn({ close: 0 })(command, args, opts);
			};
			const result = await installAgent("@scope/pkg", { env: {}, spawnFn });
			expect(result.ok).toBe(true);
			expect(seen).toEqual({ command: "npm", args: ["install", "-g", "@scope/pkg@latest"], shell: true });
		} finally {
			(Platform as { isWin: boolean }).isWin = was;
		}
	});

	it("macOS and Linux: no shell, arguments unchanged", async () => {
		const { Platform } = await import("obsidian");
		const was = Platform.isWin;
		(Platform as { isWin: boolean }).isWin = false;
		try {
			let shell: boolean | undefined = true;
			const spawnFn: InstallSpawn = (command, args, opts) => {
				shell = opts.shell;
				return fakeSpawn({ close: 0 })(command, args, opts);
			};
			await installAgent("@scope/pkg", { env: {}, spawnFn });
			expect(shell).toBeFalsy();
		} finally {
			(Platform as { isWin: boolean }).isWin = was;
		}
	});
});

describe("Windows install failures and escaping (I405)", () => {
	it("cmd's not-recognized message maps to the no-npm guidance", () => {
		const out = "'npm' is not recognized as an internal or external command,\r\noperable program or batch file.";
		expect(summarizeInstallFailure(1, out)).toMatch(/Couldn't find npm/);
		expect(summarizeInstallFailure(9009, out)).toMatch(/Couldn't find npm/);
	});

	it("prepareShimSpawn on Windows: shell on, args through escapeShellArgWindows", async () => {
		const { Platform } = await import("obsidian");
		const was = Platform.isWin;
		(Platform as { isWin: boolean }).isWin = true;
		try {
			expect(prepareShimSpawn("npm", ["install", "a b"])).toEqual({
				command: "npm",
				args: ["install", '"a b"'],
				shell: true,
			});
		} finally {
			(Platform as { isWin: boolean }).isWin = was;
		}
	});
});
