/**
 * I390: Auto-detect can't find an agent installed while Obsidian is open
 * (Windows).
 *
 * Root cause (confirmed 2026-12-05 on a Windows PC: a restart of Obsidian
 * made Auto-detect find `agy`): on Windows, resolveCommandPath ran
 * `where <cmd>` with Obsidian's launch-time process PATH. An installer that
 * adds its folder to the user PATH in the registry after Obsidian started is
 * invisible to that probe. Agent launch already merges the registry PATH
 * (getEnhancedWindowsEnv); the lookup did not.
 *
 * A second gap on the same path: the user PATH in the registry is often
 * REG_EXPAND_SZ with `%VAR%` references (e.g. `%LOCALAPPDATA%\agy\bin`),
 * which `where` cannot use unexpanded.
 *
 * Only the OS boundary (`child_process`) is faked: `reg query` returns a
 * registry PATH, and a fake `where` finds `agy` only when the agy folder is
 * on the PATH it is handed — so the assertions are on the resolved path, not
 * on how the code called the mock.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { vi } from "vitest";

const { execFileMock, execSyncMock } = vi.hoisted(() => ({
	execFileMock: vi.fn(),
	execSyncMock: vi.fn(),
}));

vi.mock("obsidian", () => {
	const m = { Platform: { isMacOS: false, isWin: true } };
	return { ...m, default: m };
});

vi.mock("child_process", () => {
	const execFile = (...args: unknown[]) => execFileMock(...args);
	const execSync = (...args: unknown[]) => execSyncMock(...args);
	return { execFile, execSync, default: { execFile, execSync } };
});

import { buildAgentSearchPath, resolveCommandPath } from "../paths";
import { clearWindowsPathCache } from "../platform";

const AGY_DIR = "C:\\Users\\alice\\AppData\\Local\\agy\\bin";
const AGY_EXE = `${AGY_DIR}\\agy.exe`;
const STALE_PATH = "C:\\Windows\\system32;C:\\Windows";

function registryReturns(userPathValue: string, type = "REG_EXPAND_SZ") {
	execSyncMock.mockImplementation((cmd: string) => {
		if (cmd.includes("HKCU")) {
			return `\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    ${type}    ${userPathValue}\r\n`;
		}
		return `\r\nHKEY_LOCAL_MACHINE\\...\\Environment\r\n    Path    REG_EXPAND_SZ    C:\\Windows\\system32;C:\\Windows\r\n`;
	});
}

/** Fake `where`: finds agy only when AGY_DIR is on the PATH it is given. */
function whereFindsAgyOnItsPath() {
	execFileMock.mockImplementation(
		(
			_file: string,
			args: string[],
			opts: { env?: NodeJS.ProcessEnv } | undefined,
			cb: (e: Error | null, out: string) => void,
		) => {
			const path = (opts?.env ?? process.env).PATH ?? "";
			const onPath = path
				.split(";")
				.some((p) => p.toLowerCase() === AGY_DIR.toLowerCase());
			if (args[0] === "agy" && onPath) cb(null, `${AGY_EXE}\r\n`);
			else cb(new Error("INFO: Could not find files"), "");
		},
	);
}

describe("I390: Windows resolveCommandPath sees PATH added after launch", () => {
	const savedPath = process.env.PATH;
	const savedLocal = process.env.LOCALAPPDATA;

	beforeEach(() => {
		execFileMock.mockReset();
		execSyncMock.mockReset();
		clearWindowsPathCache();
		process.env.PATH = STALE_PATH;
		process.env.LOCALAPPDATA = "C:\\Users\\alice\\AppData\\Local";
	});

	afterEach(() => {
		process.env.PATH = savedPath;
		process.env.LOCALAPPDATA = savedLocal;
		clearWindowsPathCache();
	});

	it("finds an agent whose folder is only on the registry user PATH", async () => {
		registryReturns(`${AGY_DIR};C:\\Users\\alice\\.local\\bin`, "REG_SZ");
		whereFindsAgyOnItsPath();

		await expect(resolveCommandPath("agy")).resolves.toBe(AGY_EXE);
	});

	it("expands %VAR% references in the registry PATH", async () => {
		registryReturns("%LOCALAPPDATA%\\agy\\bin");
		whereFindsAgyOnItsPath();

		await expect(resolveCommandPath("agy")).resolves.toBe(AGY_EXE);
	});

	it("a plain lookup keeps the cached registry PATH after an install", async () => {
		// First lookup caches the registry PATH from before the install.
		registryReturns("C:\\Users\\alice\\.local\\bin", "REG_SZ");
		whereFindsAgyOnItsPath();
		await expect(resolveCommandPath("agy")).resolves.toBeNull();

		// The installer then adds agy's folder to the user PATH. A plain
		// lookup reuses the cache; Settings Auto-detect re-reads it
		// (autoDetectCommand, autodetect-search-path.test.ts, I407).
		registryReturns(`${AGY_DIR};C:\\Users\\alice\\.local\\bin`, "REG_SZ");

		await expect(resolveCommandPath("agy")).resolves.toBeNull();
	});

	it("still returns null when the agent is on neither PATH", async () => {
		registryReturns("C:\\Users\\alice\\.local\\bin", "REG_SZ");
		whereFindsAgyOnItsPath();

		await expect(resolveCommandPath("agy")).resolves.toBeNull();
	});
});

describe("I390: buildAgentSearchPath re-reads the registry for launch and install", () => {
	const inputs = { envPath: undefined, nodePath: "", wslMode: false };
	const env = { PATH: STALE_PATH } as NodeJS.ProcessEnv;

	beforeEach(() => {
		execSyncMock.mockReset();
		clearWindowsPathCache();
	});

	afterEach(() => {
		clearWindowsPathCache();
	});

	it("uses the cached registry PATH unless freshRegistry is set", async () => {
		registryReturns("C:\\Users\\alice\\.local\\bin", "REG_SZ");
		const before = await buildAgentSearchPath(inputs, {
			includeShellPath: false,
			env,
		});
		expect(before).toBe(
			"C:\\Windows\\system32;C:\\Windows;C:\\Users\\alice\\.local\\bin",
		);

		// An installer adds agy's folder to the user PATH while Obsidian runs.
		registryReturns(`${AGY_DIR};C:\\Users\\alice\\.local\\bin`, "REG_SZ");

		await expect(
			buildAgentSearchPath(inputs, { includeShellPath: false, env }),
		).resolves.toBe(before);
		await expect(
			buildAgentSearchPath(inputs, {
				includeShellPath: false,
				env,
				freshRegistry: true,
			}),
		).resolves.toBe(
			`C:\\Windows\\system32;C:\\Windows;${AGY_DIR};C:\\Users\\alice\\.local\\bin`,
		);
	});

	it("keeps an agent's PATH= override first, registry folders after", async () => {
		registryReturns(AGY_DIR, "REG_SZ");
		await expect(
			buildAgentSearchPath(
				{ envPath: "C:\\override-marker", nodePath: "", wslMode: false },
				{ includeShellPath: false, env, freshRegistry: true },
			),
		).resolves.toBe(
			`C:\\override-marker;C:\\Windows\\system32;C:\\Windows;${AGY_DIR}`,
		);
	});
});
