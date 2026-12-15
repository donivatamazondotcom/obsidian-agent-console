// smoke-test-spawn.sh: the flag checks and the non-isolated half of the mode
// guard run before any build, so they are tested against the real script in
// a throwaway git repo. Spec: [[Isolated smoke-test instances]] § Behavior.
//
// Containment: the script runs with a fake HOME and with stub `open`,
// `obsidian` and `npm` first on PATH, so even a missing guard (the red run)
// can't reach the user's Obsidian, its vault list or a real build. A real
// red run without these stubs opened obsidian://open?vault=ST-wt in the
// user's Obsidian (2026-11-16).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../smoke-test-spawn.sh");

describe("smoke-test-spawn.sh flags and non-isolated mode guard", () => {
	let repo: string;
	let script: string;
	let studio: string;
	let home: string;
	let bin: string;
	const stubLog = () => join(bin, "calls.log");
	const run = (...args: string[]) =>
		spawnSync("bash", [script, ...args], { encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` } });
	const stubCalls = () => (existsSync(stubLog()) ? readFileSync(stubLog(), "utf8") : "");

	beforeEach(() => {
		repo = mkdtempSync(join(tmpdir(), "smoke-spawn-iso-"));
		spawnSync("git", ["init", "-q", repo]);
		mkdirSync(join(repo, "tools/smoke-test"), { recursive: true });
		script = join(repo, "tools/smoke-test/smoke-test-spawn.sh");
		copyFileSync(SCRIPT, script);
		chmodSync(script, 0o755);
		mkdirSync(join(repo, ".trees/wt"), { recursive: true });
		// CI has no git identity; give the throwaway commit one.
		spawnSync("git", ["-C", repo, "-c", "user.name=smoke-test", "-c", "user.email=smoke-test@example.invalid", "commit", "-q", "--allow-empty", "-m", "x"]);
		spawnSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", ".trees/wt2"]);
		studio = join(repo, "tools/smoke-test/studios/ST-wt");
		home = join(repo, "fake-home");
		mkdirSync(join(home, "Library/Application Support/obsidian"), { recursive: true });
		writeFileSync(join(home, "Library/Application Support/obsidian/obsidian.json"), JSON.stringify({ vaults: {} }));
		bin = join(repo, "stub-bin");
		mkdirSync(bin);
		for (const name of ["open", "obsidian", "npm", "ps"]) {
			writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${join(bin, "calls.log")}"\nexit 1\n`);
			chmodSync(join(bin, name), 0o755);
		}
	});
	afterEach(() => rmSync(repo, { recursive: true, force: true }));

	it("rejects --isolated with --first-run, with the reason", () => {
		const r = run("wt", "--isolated", "--first-run");
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/--isolated can't be combined with --first-run/);
		expect(stubCalls()).toBe("");
	});

	it("refuses a non-isolated spawn of a studio with AC_SMOKE_RUN agent env rows", () => {
		const plug = join(studio, ".obsidian/plugins/agent-console");
		mkdirSync(plug, { recursive: true });
		writeFileSync(join(studio, ".obsidian/app.json"), "{}");
		writeFileSync(join(plug, "data.json"), JSON.stringify({ kiro: { env: [{ key: "AC_SMOKE_RUN", value: "st-wt" }] } }));
		const r = run("wt");
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/isolated/);
		expect(r.stdout + r.stderr).not.toMatch(/building plugin/);
		expect(stubCalls()).not.toMatch(/^open /m);
	});

	it("refuses a non-isolated spawn while the studio's isolated instance is running", () => {
		mkdirSync(studio, { recursive: true });
		const inst = join(repo, "tools/smoke-test/studios/.instances/ST-wt");
		writeFileSync(join(bin, "ps"), `#!/bin/sh\necho "/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=${inst}/userdata --x"\n`);
		const r = run("wt");
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/isolated instance is running/);
	});

	it("isolated redeploy: st reload when status says up, st up otherwise; never the user's Obsidian", () => {
		const wt = join(repo, ".trees/wt");
		for (const f of ["main.js", "styles.css", "manifest.json"]) writeFileSync(join(wt, f), "x");
		mkdirSync(join(wt, "node_modules"), { recursive: true });
		writeFileSync(join(bin, "npm"), `#!/bin/sh\necho "npm $*" >> "${join(bin, "calls.log")}"\nexit 0\n`);
		mkdirSync(join(studio, ".obsidian/plugins/agent-console"), { recursive: true });
		const stLog = join(repo, "st.log");
		const stub = join(repo, "st-stub");
		const writeSt = (status: string) => {
			writeFileSync(
				stub,
				`#!/bin/bash\nshift\necho "$*" >> "${stLog}"\ncase "$1" in\n status) echo "${status}" ;;\n eval) case "$3" in *getName*) echo '"ST-wt"' ;; *plugins*) echo true ;; *) echo '"ok"' ;; esac ;;\nesac\nexit 0\n`,
			);
			chmodSync(stub, 0o755);
		};
		const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}`, ST_TSX: stub };
		writeSt("ST-wt                            up pid 1 port 2 socket ok");
		let r = spawnSync("bash", [script, "wt", "--isolated"], { encoding: "utf8", timeout: 20_000, env });
		expect(r.status, r.stderr).toBe(0);
		expect(readFileSync(stLog, "utf8")).toMatch(/^reload wt$/m);
		expect(readFileSync(stLog, "utf8")).not.toMatch(/^up wt$/m);
		rmSync(stLog);
		writeSt("ST-wtx                           up pid 1 port 2 socket ok");
		r = spawnSync("bash", [script, "wt", "--isolated"], { encoding: "utf8", timeout: 20_000, env });
		expect(r.status, r.stderr).toBe(0);
		expect(readFileSync(stLog, "utf8")).toMatch(/^up wt$/m);
		expect(stubCalls()).not.toMatch(/^(open|obsidian) /m);
	});

	it("first-run card marker flags write their marker files on a redeploy (design C smoke markers)", () => {
		const wt = join(repo, ".trees/wt");
		for (const f of ["main.js", "styles.css", "manifest.json"]) writeFileSync(join(wt, f), "x");
		mkdirSync(join(wt, "node_modules"), { recursive: true });
		writeFileSync(join(bin, "npm"), `#!/bin/sh\necho "npm $*" >> "${join(bin, "calls.log")}"\nexit 0\n`);
		const plug = join(studio, ".obsidian/plugins/agent-console");
		mkdirSync(plug, { recursive: true });
		const stub = join(repo, "st-stub");
		writeFileSync(
			stub,
			`#!/bin/bash\nshift\ncase "$1" in\n status) echo "ST-wt                            up pid 1 port 2 socket ok" ;;\n eval) case "$3" in *getName*) echo '"ST-wt"' ;; *plugins*) echo true ;; *) echo '"ok"' ;; esac ;;\nesac\nexit 0\n`,
		);
		chmodSync(stub, 0o755);
		const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}`, ST_TSX: stub };
		const r = spawnSync(
			"bash",
			[script, "wt", "--isolated", "--cli-only=kiro-cli,opencode-acp", "--no-node", "--path-missing=gemini-cli:1,codex-acp:0", "--install-ok", "--slow-detect"],
			{ encoding: "utf8", timeout: 20_000, env },
		);
		expect(r.status, r.stderr).toBe(0);
		expect(readFileSync(join(plug, ".force-cli-only"), "utf8").trim().split(/\s+/)).toEqual(["kiro-cli", "opencode-acp"]);
		expect(existsSync(join(plug, ".force-no-node"))).toBe(true);
		expect(readFileSync(join(plug, ".force-path-missing"), "utf8").trim().split("\n")).toEqual(["gemini-cli 1", "codex-acp 0"]);
		expect(existsSync(join(plug, ".force-install-ok"))).toBe(true);
		expect(existsSync(join(plug, ".force-slow-detect"))).toBe(true);
		expect(stubCalls()).not.toMatch(/^(open|obsidian) /m);
	});

	it("rejects a malformed --path-missing entry before any build", () => {
		const r = run("wt", "--path-missing=gemini-cli");
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/--path-missing expects <id>:<0\|1> entries/);
		expect(stubCalls()).toBe("");
	});

	it("rejects an empty --path-missing under the shebang's bash", () => {
		const r = spawnSync("/bin/bash", [script, "wt", "--path-missing="], { encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` } });
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/--path-missing expects <id>:<0\|1> entries/);
		expect(stubCalls()).toBe("");
	});

	it("refuses a non-isolated spawn while the studio has isolated instance state", () => {
		mkdirSync(join(repo, "tools/smoke-test/studios/.instances/ST-wt"), { recursive: true });
		writeFileSync(join(repo, "tools/smoke-test/studios/.instances/ST-wt/state.json"), "{}");
		mkdirSync(studio, { recursive: true });
		const r = run("wt");
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/st\.ts down wt|smoke-test-teardown/);
		expect(stubCalls()).not.toMatch(/^(open|npm) /m);
	});
});
