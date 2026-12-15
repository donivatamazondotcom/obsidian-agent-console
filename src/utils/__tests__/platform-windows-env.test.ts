/**
 * I390 (review round 1): the env every Windows agent launch, in-plugin
 * install, agent terminal and Auto-detect lookup runs with.
 *
 * Only the OS boundary is faked: `child_process.execSync` answers the two
 * `reg query` calls. Assertions are on the env the child process would get.
 *
 * Windows facts these tests encode:
 *  - the inherited key is usually `Path`, not `PATH`, and names are
 *    case-insensitive, so two keys differing only in case are ambiguous;
 *  - a new process's PATH is system entries, then user entries;
 *  - only REG_EXPAND_SZ values expand `%VAR%`.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { vi } from "vitest";

const { execSyncMock } = vi.hoisted(() => ({ execSyncMock: vi.fn() }));

vi.mock("obsidian", () => {
	const m = { Platform: { isMacOS: false, isWin: true } };
	return { ...m, default: m };
});

vi.mock("child_process", () => {
	const execSync = (...args: unknown[]) => execSyncMock(...args);
	const execFile = vi.fn();
	return { execSync, execFile, default: { execSync, execFile } };
});

import {
	clearWindowsPathCache,
	getEnhancedWindowsEnv,
	setEnvVar,
} from "../platform";

type Reg = { value: string; type?: "REG_SZ" | "REG_EXPAND_SZ" };

function registry(system: Reg, user: Reg | null) {
	execSyncMock.mockImplementation((cmd: string) => {
		const r = cmd.includes("HKCU") ? user : system;
		if (!r) throw new Error("ERROR: The system was unable to find the value");
		return `\r\nHKEY\\...\\Environment\r\n    Path    ${r.type ?? "REG_EXPAND_SZ"}    ${r.value}\r\n`;
	});
}

const pathKeys = (env: NodeJS.ProcessEnv) =>
	Object.keys(env).filter((k) => k.toLowerCase() === "path");

describe("I390: getEnhancedWindowsEnv on a Windows-shaped env", () => {
	const saved = { ...process.env };

	beforeEach(() => {
		execSyncMock.mockReset();
		clearWindowsPathCache();
		process.env.SystemRoot = "C:\\Windows";
		process.env.LOCALAPPDATA = "C:\\Users\\alice\\AppData\\Local";
	});

	afterEach(() => {
		process.env = { ...saved };
		clearWindowsPathCache();
	});

	it("merges into an inherited `Path` key and leaves exactly one PATH key", () => {
		registry({ value: "C:\\Windows\\system32" }, { value: "C:\\Users\\alice\\AppData\\Local\\agy\\bin" });

		const env = getEnhancedWindowsEnv({ Path: "C:\\Windows\\system32;C:\\Tools", FOO: "1" });

		expect(pathKeys(env)).toEqual(["PATH"]);
		expect(env.PATH).toBe(
			"C:\\Windows\\system32;C:\\Tools;C:\\Users\\alice\\AppData\\Local\\agy\\bin",
		);
		expect(env.FOO).toBe("1");
	});

	it("puts system entries before user entries, as Windows does", () => {
		registry(
			{ value: "C:\\Python312;C:\\Windows\\system32", type: "REG_SZ" },
			{ value: "%LOCALAPPDATA%\\Microsoft\\WindowsApps" },
		);

		const env = getEnhancedWindowsEnv({});

		expect(env.PATH).toBe(
			"C:\\Python312;C:\\Windows\\system32;C:\\Users\\alice\\AppData\\Local\\Microsoft\\WindowsApps",
		);
	});

	it("expands %VAR% only in REG_EXPAND_SZ values, case-insensitively", () => {
		registry(
			{ value: "%systemroot%\\system32", type: "REG_EXPAND_SZ" },
			{ value: "%LOCALAPPDATA%\\literal", type: "REG_SZ" },
		);

		const env = getEnhancedWindowsEnv({});

		expect(env.PATH).toBe("C:\\Windows\\system32;%LOCALAPPDATA%\\literal");
	});

	it("leaves an unknown %VAR% as written", () => {
		registry({ value: "%AGY_HOME%\\bin;C:\\Windows" }, null);

		expect(getEnhancedWindowsEnv({}).PATH).toBe("%AGY_HOME%\\bin;C:\\Windows");
	});

	it("still uses the system PATH when the user has no user PATH", () => {
		registry({ value: "C:\\Windows\\system32" }, null);

		expect(getEnhancedWindowsEnv({}).PATH).toBe("C:\\Windows\\system32");
	});

	it("re-reads the registry when fresh, and uses the cached copy otherwise", () => {
		registry({ value: "C:\\Windows" }, null);
		expect(getEnhancedWindowsEnv({}).PATH).toBe("C:\\Windows");

		// An installer adds a user PATH entry after the first read.
		registry({ value: "C:\\Windows" }, { value: "C:\\Users\\alice\\AppData\\Local\\agy\\bin" });

		expect(getEnhancedWindowsEnv({}).PATH).toBe("C:\\Windows");
		expect(getEnhancedWindowsEnv({}, { fresh: true }).PATH).toBe(
			"C:\\Windows;C:\\Users\\alice\\AppData\\Local\\agy\\bin",
		);
	});

	it("remembers a failed registry read instead of retrying every call", () => {
		execSyncMock.mockImplementation(() => {
			throw new Error("Access is denied.");
		});
		const base = { Path: "C:\\Windows" };

		const first = getEnhancedWindowsEnv(base);
		const second = getEnhancedWindowsEnv(base);

		expect(first.PATH).toBe("C:\\Windows");
		expect(pathKeys(second)).toEqual(["PATH"]);
		expect(execSyncMock).toHaveBeenCalledTimes(1);
	});

	it("keeps an agent's PATH= override over Obsidian's inherited Path", () => {
		registry({ value: "C:\\Windows\\system32" }, null);

		// Launch order: { ...process.env, ...config.env }
		const env = getEnhancedWindowsEnv({ Path: "C:\\Windows", PATH: "C:\\Override" });

		expect(pathKeys(env)).toEqual(["PATH"]);
		expect(env.PATH).toBe("C:\\Override;C:\\Windows\\system32");
	});

	it("keeps a good cached PATH when a later fresh read fails", () => {
		registry({ value: "C:\\Windows" }, { value: "C:\\Users\\alice\\bin" });
		expect(getEnhancedWindowsEnv({}).PATH).toBe("C:\\Windows;C:\\Users\\alice\\bin");

		execSyncMock.mockImplementation(() => {
			throw new Error("Access is denied.");
		});

		expect(getEnhancedWindowsEnv({}, { fresh: true }).PATH).toBe(
			"C:\\Windows;C:\\Users\\alice\\bin",
		);
		expect(getEnhancedWindowsEnv({}).PATH).toBe("C:\\Windows;C:\\Users\\alice\\bin");
	});

	it("leaves one PATH key when the registry can't be read", () => {
		execSyncMock.mockImplementation(() => {
			throw new Error("Access is denied.");
		});

		const env = getEnhancedWindowsEnv({ Path: "C:\\Windows" });
		env.PATH = `C:\\node;${env.PATH}`; // what launch does with an absolute nodePath

		expect(pathKeys(env)).toEqual(["PATH"]);
		expect(env.PATH).toBe("C:\\node;C:\\Windows");
	});
});

describe("I390: setEnvVar on Windows", () => {
	it("replaces a case-variant key instead of adding a second one", () => {
		const env: NodeJS.ProcessEnv = { PATH: "C:\\Windows", FOO: "1" };

		setEnvVar(env, "Path", "C:\\Agent");

		expect(pathKeys(env)).toEqual(["Path"]);
		expect(env.Path).toBe("C:\\Agent");
		expect(env.FOO).toBe("1");
	});
});
