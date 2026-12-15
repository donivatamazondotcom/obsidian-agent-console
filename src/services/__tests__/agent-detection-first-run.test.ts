/**
 * First-run card (design C) § 1: the detection facts behind the card.
 *
 * T5 / T5b: an absolute configured command counts as found only when the
 * file exists (Windows also accepts `path + ext` for each PATHEXT entry);
 * WSL mode skips the check. Per-agent `onResult` reports each answer as it
 * lands; each candidate's search PATH and node dir reach the resolver.
 * T4: `cliOnly`, `nodeAvailable` and `pathMissing`: default vs user-set
 * command, WSL empty, the smoke markers, and fail-soft rejections.
 * T5e: the `npm` probe is one resolver call.
 *
 * Seam: the exported detection functions, called as the plugin calls them.
 * Faked: the command resolver and the file-existence check, both injected
 * boundaries (R2, R4). Expected values are literals (R5).
 */
import { describe, expect, it, vi } from "vitest";
import {
	detectAvailableAgents,
	detectCliOnlyAgents,
	detectNodeAvailable,
	detectPathMissingAgents,
	detectReadyAgents,
	parseDetectionMarkers,
	NO_DETECTION_MARKERS,
	type FirstRunProbeAgent,
} from "../agent-detection";

const none = () => Promise.resolve(null);

describe("T5: absolute commands must exist", () => {
	it("a missing absolute path is not found; an existing one is", async () => {
		const exists = (p: string) => p === "/opt/bin/claude-agent-acp";
		const resolve = vi.fn(none);
		const found = await detectAvailableAgents(
			[
				{ id: "claude-code-acp", command: "/opt/bin/claude-agent-acp" },
				{ id: "codex-acp", command: "/gone/codex-acp" },
			],
			resolve,
			{ checkExistence: true, exists, isWin: false },
		);
		expect(found).toEqual(new Set(["claude-code-acp"]));
		expect(resolve).not.toHaveBeenCalled();
	});

	it("T5b: checkExistence false (WSL) keeps today's as-is answer", async () => {
		const found = await detectAvailableAgents(
			[{ id: "codex-acp", command: "/gone/codex-acp" }],
			(c) => Promise.resolve(c),
			{ checkExistence: false, exists: () => false },
		);
		expect(found).toEqual(new Set(["codex-acp"]));
	});

	it("T5b: on Windows an extensionless shim with a .cmd sibling is found", async () => {
		const exists = (p: string) => p === "C:\\npm\\claude-agent-acp.CMD";
		const found = await detectAvailableAgents(
			[{ id: "claude-code-acp", command: "C:\\npm\\claude-agent-acp" }],
			none,
			{ checkExistence: true, exists, isWin: true, pathExt: ".COM;.EXE;.BAT;.CMD" },
		);
		expect(found).toEqual(new Set(["claude-code-acp"]));
	});

	it("on macOS the PATHEXT fallback doesn't apply", async () => {
		const exists = (p: string) => p === "/opt/bin/claude.CMD";
		const found = await detectAvailableAgents(
			[{ id: "claude-code-acp", command: "/opt/bin/claude" }],
			none,
			{ checkExistence: true, exists, isWin: false, pathExt: ".CMD" },
		);
		expect(found.size).toBe(0);
	});
});

describe("per-agent results and search inputs", () => {
	it("onResult reports each agent as its probe lands, rejections as not found", async () => {
		const results: [string, boolean][] = [];
		await detectAvailableAgents(
			[
				{ id: "a", command: "a" },
				{ id: "b", command: "b" },
				{ id: "c", command: "c" },
			],
			(c) =>
				c === "a"
					? Promise.resolve("/bin/a")
					: c === "b"
						? Promise.resolve(null)
						: Promise.reject(new Error("boom")),
			{ onResult: (id, found) => results.push([id, found]) },
		);
		expect(results.sort()).toEqual([
			["a", true],
			["b", false],
			["c", false],
		]);
	});

	it("passes each candidate's search PATH and node dir to the resolver", async () => {
		const resolve = vi.fn(none);
		await detectAvailableAgents(
			[{ id: "a", command: "a", searchPath: "/env/bin", nodeDir: "/node" }],
			resolve,
		);
		expect(resolve).toHaveBeenCalledWith("a", {
			searchPath: "/env/bin",
			nodeDir: "/node",
		});
	});
});

const CLAUDE: FirstRunProbeAgent = {
	id: "claude-code-acp",
	configured: "claude-agent-acp",
	defaultCommand: "claude-agent-acp",
	cliProbe: "claude",
	searchPath: "/s",
};
const CODEX: FirstRunProbeAgent = {
	id: "codex-acp",
	configured: "codex-acp",
	defaultCommand: "codex-acp",
	cliProbe: "codex",
};
const KIRO: FirstRunProbeAgent = {
	id: "kiro-cli",
	configured: "kiro-cli",
	defaultCommand: "kiro-cli",
};

describe("T4: cliOnly", () => {
	const cliResolves = (c: string) =>
		Promise.resolve(c === "claude" || c === "codex" ? `/bin/${c}` : null);

	it("reports a built-in whose adapter is missing and whose CLI resolves", async () => {
		const out = await detectCliOnlyAgents({
			agents: [CLAUDE, CODEX, KIRO],
			ready: new Set(["codex-acp"]),
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve: cliResolves,
		});
		expect(out).toEqual(new Set(["claude-code-acp"]));
	});

	it("probes the CLI with the agent's own search PATH", async () => {
		const resolve = vi.fn(cliResolves);
		await detectCliOnlyAgents({
			agents: [CLAUDE],
			ready: new Set(),
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve,
		});
		expect(resolve).toHaveBeenCalledWith("claude", { searchPath: "/s", nodeDir: undefined });
	});

	it("a user-set command gets no CLI probe", async () => {
		const resolve = vi.fn(cliResolves);
		const out = await detectCliOnlyAgents({
			agents: [{ ...CLAUDE, configured: "/opt/my/claude-agent-acp" }],
			ready: new Set(),
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve,
		});
		expect(out.size).toBe(0);
		expect(resolve).not.toHaveBeenCalled();
	});

	it("is empty in WSL mode", async () => {
		const out = await detectCliOnlyAgents({
			agents: [CLAUDE],
			ready: new Set(),
			wslMode: true,
			markers: NO_DETECTION_MARKERS,
			resolve: cliResolves,
		});
		expect(out.size).toBe(0);
	});

	it("a rejecting CLI probe counts as not found", async () => {
		const out = await detectCliOnlyAgents({
			agents: [CLAUDE],
			ready: new Set(),
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve: () => Promise.reject(new Error("shell died")),
		});
		expect(out.size).toBe(0);
	});

	it(".force-cli-only reports Claude Code and Codex minus the listed ready ids; .force-no-agents wins", async () => {
		const cliOnly = parseDetectionMarkers({ ".force-cli-only": "codex-acp\n" });
		const out = await detectCliOnlyAgents({
			agents: [CLAUDE, CODEX, KIRO],
			ready: new Set(["codex-acp"]),
			wslMode: false,
			markers: cliOnly,
			resolve: none,
		});
		expect(out).toEqual(new Set(["claude-code-acp"]));

		const both = parseDetectionMarkers({
			".force-cli-only": "",
			".force-no-agents": "",
		});
		const empty = await detectCliOnlyAgents({
			agents: [CLAUDE, CODEX],
			ready: new Set(),
			wslMode: false,
			markers: both,
			resolve: none,
		});
		expect(empty.size).toBe(0);
	});
});

describe("T4: ready with markers", () => {
	it(".force-cli-only reports the listed ids as ready without probing", async () => {
		const resolve = vi.fn(none);
		const out = await detectReadyAgents([{ id: "kiro-cli", command: "kiro-cli" }], {
			markers: parseDetectionMarkers({ ".force-cli-only": "kiro-cli gemini-cli" }),
			resolve,
		});
		expect(out).toEqual(new Set(["kiro-cli", "gemini-cli"]));
		expect(resolve).not.toHaveBeenCalled();
	});

	it(".force-no-agents wins over .force-cli-only", async () => {
		const out = await detectReadyAgents([{ id: "kiro-cli", command: "kiro-cli" }], {
			markers: parseDetectionMarkers({
				".force-cli-only": "kiro-cli",
				".force-no-agents": "",
			}),
			resolve: (c) => Promise.resolve(c),
		});
		expect(out.size).toBe(0);
	});

	it("without markers probes normally", async () => {
		const out = await detectReadyAgents([{ id: "kiro-cli", command: "kiro-cli" }], {
			markers: NO_DETECTION_MARKERS,
			resolve: (c) => Promise.resolve(`/bin/${c}`),
		});
		expect(out).toEqual(new Set(["kiro-cli"]));
	});
});

describe("T4 / T5e: nodeAvailable", () => {
	it("is one npm probe with the global search inputs", async () => {
		const resolve = vi.fn((c: string) => Promise.resolve(c === "npm" ? "/bin/npm" : null));
		const ok = await detectNodeAvailable({
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve,
			searchPath: "/g",
		});
		expect(ok).toBe(true);
		expect(resolve).toHaveBeenCalledTimes(1);
		expect(resolve).toHaveBeenCalledWith("npm", { searchPath: "/g", nodeDir: undefined });
	});

	it("is false in WSL mode, under .force-no-node, and when the probe rejects", async () => {
		const yes = () => Promise.resolve("/bin/npm");
		expect(
			await detectNodeAvailable({ wslMode: true, markers: NO_DETECTION_MARKERS, resolve: yes }),
		).toBe(false);
		expect(
			await detectNodeAvailable({
				wslMode: false,
				markers: parseDetectionMarkers({ ".force-no-node": "", ".force-cli-only": "" }),
				resolve: yes,
			}),
		).toBe(false);
		expect(
			await detectNodeAvailable({
				wslMode: false,
				markers: NO_DETECTION_MARKERS,
				resolve: () => Promise.reject(new Error("x")),
			}),
		).toBe(false);
	});

	it(".force-cli-only reports Node available without probing", async () => {
		const resolve = vi.fn(none);
		expect(
			await detectNodeAvailable({
				wslMode: false,
				markers: parseDetectionMarkers({ ".force-cli-only": "" }),
				resolve,
			}),
		).toBe(true);
		expect(resolve).not.toHaveBeenCalled();
	});
});

describe("T4: pathMissing", () => {
	it("reports a missing absolute command and whether the default resolves", async () => {
		const out = await detectPathMissingAgents({
			agents: [
				{ ...CLAUDE, configured: "/old/mac/claude-agent-acp" },
				{ ...CODEX, configured: "/gone/codex-acp" },
				{ ...KIRO, configured: "/here/kiro-cli" },
			],
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve: (c) => Promise.resolve(c === "claude-agent-acp" ? "/bin/x" : null),
			exists: (p) => p === "/here/kiro-cli",
			isWin: false,
		});
		expect(out).toEqual(
			new Map([
				["claude-code-acp", { configured: "/old/mac/claude-agent-acp", defaultResolves: true }],
				["codex-acp", { configured: "/gone/codex-acp", defaultResolves: false }],
			]),
		);
	});

	it("skips bare commands and is empty in WSL mode", async () => {
		const bare = await detectPathMissingAgents({
			agents: [CLAUDE],
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve: none,
			exists: () => false,
		});
		expect(bare.size).toBe(0);
		const wsl = await detectPathMissingAgents({
			agents: [{ ...CLAUDE, configured: "/gone" }],
			wslMode: true,
			markers: NO_DETECTION_MARKERS,
			resolve: none,
			exists: () => false,
		});
		expect(wsl.size).toBe(0);
	});

	it("a rejecting default probe settles as not resolving", async () => {
		const out = await detectPathMissingAgents({
			agents: [{ ...CLAUDE, configured: "/gone" }],
			wslMode: false,
			markers: NO_DETECTION_MARKERS,
			resolve: () => Promise.reject(new Error("x")),
			exists: () => false,
		});
		expect(out.get("claude-code-acp")).toEqual({ configured: "/gone", defaultResolves: false });
	});

	it(".force-path-missing lines replace the probe, using the configured command", async () => {
		const out = await detectPathMissingAgents({
			agents: [CLAUDE, CODEX],
			wslMode: false,
			markers: parseDetectionMarkers({
				".force-path-missing": "claude-code-acp 1\ncodex-acp 0\n\n",
			}),
			resolve: none,
			exists: () => true,
		});
		expect(out).toEqual(
			new Map([
				["claude-code-acp", { configured: "claude-agent-acp", defaultResolves: true }],
				["codex-acp", { configured: "codex-acp", defaultResolves: false }],
			]),
		);
	});

	it(".force-cli-only reports no missing paths", async () => {
		const out = await detectPathMissingAgents({
			agents: [{ ...CLAUDE, configured: "/gone" }],
			wslMode: false,
			markers: parseDetectionMarkers({ ".force-cli-only": "" }),
			resolve: none,
			exists: () => false,
		});
		expect(out.size).toBe(0);
	});
});

describe("parseDetectionMarkers", () => {
	it("reads every marker; absent files are off", () => {
		expect(parseDetectionMarkers({})).toEqual(NO_DETECTION_MARKERS);
		const m = parseDetectionMarkers({
			".force-install-ok": "",
			".force-slow-detect": "",
		});
		expect(m.installOk).toBe(true);
		expect(m.slowDetect).toBe(true);
		expect(m.noAgents).toBe(false);
	});
});
