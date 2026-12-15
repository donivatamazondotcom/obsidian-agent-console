/**
 * I407: Settings Auto-detect searched Obsidian's inherited PATH only, so an
 * agent reachable only through its own `PATH=` env row or the Node.js path
 * folder showed "Not found" although it launched.
 *
 * Seam: `autoDetectCommand`, the function the Auto-detect click runs.
 * Faked: `obsidian.Platform` (the OS switch) and `child_process`
 * (`execFile` for the login shell / `where` / `wsl.exe`, `execSync` for the
 * Windows registry read), plus `fs/promises` so the macOS known-folders
 * fallback can't find a CLI installed on the test machine. The fake lookups find a command only when its
 * folder is on the PATH they are handed, so assertions are on the resolved
 * path (R3). Expected values are literals (R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { plat, execFileMock, execSyncMock } = vi.hoisted(() => ({
	plat: { isWin: false, isMacOS: true, isLinux: false },
	execFileMock: vi.fn(),
	execSyncMock: vi.fn(),
}));

vi.mock("obsidian", () => ({ Platform: plat, default: { Platform: plat } }));

vi.mock("child_process", () => {
	const execFile = (...args: unknown[]) => execFileMock(...args);
	const execSync = (...args: unknown[]) => execSyncMock(...args);
	return { execFile, execSync, default: { execFile, execSync } };
});

// The macOS known-folders fallback stats the real disk; make it find
// nothing so a CLI installed on the test machine can't answer.
vi.mock("fs/promises", async (orig) => {
	const real = await orig<typeof import("fs/promises")>();
	const missing = () => Promise.reject(new Error("ENOENT"));
	return { ...real, stat: missing, access: missing, default: { ...real, stat: missing, access: missing } };
});

import { autoDetectCommand, PATH_PROBE_START, PATH_PROBE_END } from "../paths";
import { clearWindowsPathCache } from "../platform";

type Cb = (e: Error | null, out: string) => void;

const savedPath = process.env.PATH;
const savedShell = process.env.SHELL;

function setPlatform(os: "mac" | "win") {
	plat.isWin = os === "win";
	plat.isMacOS = os === "mac";
	plat.isLinux = false;
}

/**
 * Fake interactive login shell: resolves `command -v <cmd>` against the
 * PATH it is given, with any `export PATH='<dir>':"$PATH"` in the -c string
 * applied first, as the real shell would.
 */
function fakeLoginShell(bins: Record<string, string | string[]>) {
	execFileMock.mockImplementation(
		(
			_file: string,
			args: string[],
			opts: { env?: NodeJS.ProcessEnv } | Cb,
			cb?: Cb,
		) => {
			const done = (typeof opts === "function" ? opts : cb) as Cb;
			const env =
				typeof opts === "function" ? process.env : (opts.env ?? process.env);
			const script = args[args.length - 1];
			const exported = /^export PATH='([^']*)':"\$PATH"; /.exec(script);
			const dirs = [
				...(exported ? [exported[1]] : []),
				...(env.PATH ?? "").split(":"),
			];
			const cmd = /command -v '([^']+)'/.exec(script)?.[1] ?? "";
			const homes = ([] as string[]).concat(bins[cmd] ?? []);
			const hit = dirs.find((d) => homes.includes(d));
			done(
				null,
				`${PATH_PROBE_START}${hit ? `${hit}/${cmd}` : ""}${PATH_PROBE_END}`,
			);
			return { stdin: { end: () => undefined } };
		},
	);
}

/**
 * Fake `where`: finds `<cmd>.exe` in the first PATH entry (in PATH order)
 * that is one of its folders.
 */
function fakeWhere(bins: Record<string, string | string[]>) {
	execFileMock.mockImplementation(
		(
			file: string,
			args: string[],
			opts: { env?: NodeJS.ProcessEnv },
			cb: Cb,
		) => {
			if (file !== "where") {
				cb(new Error(`unexpected ${file}`), "");
				return;
			}
			const homes = ([] as string[])
				.concat(bins[args[0]] ?? [])
				.map((d) => d.toLowerCase());
			const dir = (opts.env?.PATH ?? "")
				.split(";")
				.find((d) => homes.includes(d.toLowerCase()));
			if (dir) cb(null, `${dir}\\${args[0]}.exe\r\n`);
			else cb(new Error("INFO: Could not find files"), "");
		},
	);
}

function registryUserPath(value: string) {
	execSyncMock.mockImplementation((cmd: string) =>
		cmd.includes("HKCU")
			? `\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_SZ    ${value}\r\n`
			: `\r\nHKEY_LOCAL_MACHINE\\...\\Environment\r\n    Path    REG_SZ    C:\\Windows\\system32\r\n`,
	);
}

beforeEach(() => {
	execFileMock.mockReset();
	execSyncMock.mockReset();
	clearWindowsPathCache();
});

afterEach(() => {
	process.env.PATH = savedPath;
	process.env.SHELL = savedShell;
	clearWindowsPathCache();
	setPlatform("mac");
});

describe("I407: Auto-detect on macOS uses the agent's search PATH", () => {
	beforeEach(() => {
		setPlatform("mac");
		process.env.PATH = "/usr/bin:/bin";
		process.env.SHELL = "/bin/zsh";
	});

	it("finds an agent reachable only through its PATH= row", async () => {
		fakeLoginShell({ "claude-agent-acp": "/opt/agent/bin" });
		await expect(
			autoDetectCommand("claude-agent-acp", {
				envPath: "/opt/agent/bin:/usr/bin",
				nodePath: "",
				wslMode: false,
			}),
		).resolves.toBe("/opt/agent/bin/claude-agent-acp");
	});

	it("finds an agent reachable only through the Node.js path folder", async () => {
		fakeLoginShell({ "codex-acp": "/opt/node/bin" });
		await expect(
			autoDetectCommand("codex-acp", {
				envPath: undefined,
				nodePath: "/opt/node/bin/node",
				wslMode: false,
			}),
		).resolves.toBe("/opt/node/bin/codex-acp");
	});

	it("Node.js row inputs (nodePath cleared) find the shell's node, not the configured one", async () => {
		// node is in the configured folder AND on the shell PATH.
		fakeLoginShell({ node: ["/old/node/bin", "/usr/bin"] });
		await expect(
			autoDetectCommand("node", { envPath: undefined, nodePath: "", wslMode: false }),
		).resolves.toBe("/usr/bin/node");
		// Kept, the configured folder is searched first and wins: why the row clears it.
		await expect(
			autoDetectCommand("node", {
				envPath: undefined,
				nodePath: "/old/node/bin/node",
				wslMode: false,
			}),
		).resolves.toBe("/old/node/bin/node");
	});

	it("control: still null when the command is on none of those PATHs", async () => {
		fakeLoginShell({});
		await expect(
			autoDetectCommand("zz-i407-no-such-cmd", {
				envPath: "/opt/agent/bin",
				nodePath: "/opt/node/bin/node",
				wslMode: false,
			}),
		).resolves.toBeNull();
	});
});

describe("I407: Auto-detect on Windows uses the agent's search PATH", () => {
	beforeEach(() => {
		setPlatform("win");
		process.env.PATH = "C:\\Windows\\system32";
		registryUserPath("C:\\Users\\alice\\.local\\bin");
	});

	it("finds an agent reachable only through a Path= row", async () => {
		fakeWhere({ agy: "C:\\Tools\\agy" });
		await expect(
			autoDetectCommand("agy", {
				envPath: "C:\\Tools\\agy;C:\\Windows\\system32",
				nodePath: "",
				wslMode: false,
			}),
		).resolves.toBe("C:\\Tools\\agy\\agy.exe");
	});

	it("finds an agent reachable only through the Node.js path folder", async () => {
		fakeWhere({ gemini: "C:\\nodejs" });
		await expect(
			autoDetectCommand("gemini", {
				envPath: undefined,
				nodePath: "C:\\nodejs\\node.exe",
				wslMode: false,
			}),
		).resolves.toBe("C:\\nodejs\\gemini.exe");
	});

	it("Node.js row inputs (nodePath cleared) find the PATH's node, not the configured one", async () => {
		fakeWhere({ node: ["C:\\old-node", "C:\\Windows\\system32"] });
		await expect(
			autoDetectCommand("node", { envPath: undefined, nodePath: "", wslMode: false }),
		).resolves.toBe("C:\\Windows\\system32\\node.exe");
		await expect(
			autoDetectCommand("node", {
				envPath: undefined,
				nodePath: "C:\\old-node\\node.exe",
				wslMode: false,
			}),
		).resolves.toBe("C:\\old-node\\node.exe");
	});

	it("re-reads the registry on each click, so an agent installed since the last lookup is found", async () => {
		fakeWhere({ agy: "C:\\Users\\alice\\AppData\\Local\\agy\\bin" });
		const inputs = { envPath: undefined, nodePath: "", wslMode: false };
		await expect(autoDetectCommand("agy", inputs)).resolves.toBeNull();

		registryUserPath("C:\\Users\\alice\\AppData\\Local\\agy\\bin;C:\\Users\\alice\\.local\\bin");
		await expect(autoDetectCommand("agy", inputs)).resolves.toBe(
			"C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe",
		);
	});

	it("control: still null when the command is on none of those PATHs", async () => {
		fakeWhere({});
		await expect(
			autoDetectCommand("agy", {
				envPath: "C:\\Tools",
				nodePath: "C:\\nodejs\\node.exe",
				wslMode: false,
			}),
		).resolves.toBeNull();
	});

	it("WSL mode keeps the lookup inside WSL", async () => {
		execFileMock.mockImplementation((file: string, args: string[], _o: unknown, cb: Cb) => {
			if (file.endsWith("wsl.exe") && args.includes("Ubuntu-22.04")) {
				cb(null, "/home/alice/.local/bin/agy\n");
			} else cb(new Error(`unexpected ${file}`), "");
		});
		await expect(
			autoDetectCommand(
				"agy",
				{ envPath: "C:\\Tools", nodePath: "", wslMode: true },
				"Ubuntu-22.04",
			),
		).resolves.toBe("/home/alice/.local/bin/agy");
	});
});
