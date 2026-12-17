/**
 * I453 (upstream Agent Client #462): WSL agents don't start without a
 * readable ~/.profile.
 *
 * The WSL wrapper runs under `sh -c`, which is dash on Ubuntu. In a
 * non-interactive POSIX shell a failed `.` is a special-builtin error that
 * exits the shell, so `. ~/.profile 2>/dev/null;` with no profile ends the
 * wrapper before the agent command runs. The wrapper must source the profile
 * only when it is a readable regular file.
 *
 * The dash cases run the real wrapper string with a temp HOME. A stub
 * `probe-shell` stands in for the user's login shell so no host startup
 * files are read; it prints PROFILE_MARKER, which only a sourced profile
 * changes from "inherited" to "loaded".
 */

import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { buildWslShellWrapper, wrapCommandForWsl } from "../platform";

const PROFILE_GUARD = "if [ -f ~/.profile ] && [ -r ~/.profile ]; then";

describe("WSL profile loading (I453)", () => {
	it("the shell wrapper checks the profile before sourcing it", () => {
		const script = buildWslShellWrapper("which node");
		expect(script.startsWith(PROFILE_GUARD)).toBe(true);
	});

	it("the agent launch command carries the guarded wrapper", () => {
		const { args } = wrapCommandForWsl("claude", ["--acp"], "C:\\work");
		expect(args.slice(0, 2)).toEqual(["sh", "-c"]);
		expect(args[2].startsWith(PROFILE_GUARD)).toBe(true);
	});

	const isRoot = process.getuid?.() === 0;
	it.skipIf(!existsSync("/bin/dash")).each([
		["missing", "inherited"],
		["directory", "inherited"],
		["unreadable", "inherited"],
		["regular", "loaded"],
	])("runs the command under dash with a %s profile", (kind, expected) => {
		if (kind === "unreadable" && isRoot) return;
		const home = mkdtempSync(join(tmpdir(), "wsl profile "));
		try {
			const profile = join(home, ".profile");
			if (kind === "directory") mkdirSync(profile);
			if (kind === "unreadable" || kind === "regular") {
				writeFileSync(profile, "export PROFILE_MARKER=loaded\n");
			}
			if (kind === "unreadable") chmodSync(profile, 0o000);
			writeFileSync(
				join(home, "probe-shell"),
				'#!/bin/sh\nprintf "%s" "$PROFILE_MARKER"\n',
				{ mode: 0o700 },
			);
			const result = spawnSync(
				"/bin/dash",
				["-c", buildWslShellWrapper("true")],
				{
					cwd: home,
					env: {
						HOME: home,
						SHELL: "probe-shell",
						PATH: home,
						PROFILE_MARKER: "inherited",
					},
					encoding: "utf8",
					timeout: 5000,
				},
			);
			expect(result.error).toBeUndefined();
			expect(result.status).toBe(0);
			expect(result.stdout).toBe(expected);
		} finally {
			rmSync(home, { recursive: true, force: true });
		}
	});
});
