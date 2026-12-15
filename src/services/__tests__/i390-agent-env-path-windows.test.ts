/**
 * I390: detection reads an agent's PATH row the way the Windows spawn does
 * (case-insensitive key, last row wins), so a `Path=` row changes both the
 * detection search PATH and the detection input key. Seam: the public
 * `agentEnvPath`. Faked: `Platform.isWin` (R2). Literals (R5).
 */
import { describe, expect, it, vi } from "vitest";

const { plat } = vi.hoisted(() => ({ plat: { isWin: true, isMacOS: false, isLinux: false } }));
vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, Platform: plat };
});

import { agentEnvPath } from "../builtin-agents";
import type { BaseAgentSettings } from "../../types/agent";

const agent = (env: Array<{ key: string; value: string }>) =>
	({ id: "a", displayName: "A", command: "a", args: [], env }) as unknown as BaseAgentSettings;

describe("I390: agentEnvPath", () => {
	it("on Windows reads a Path= row, last PATH-like row wins", () => {
		plat.isWin = true;
		expect(agentEnvPath(agent([{ key: "Path", value: "C:\\x" }]))).toBe("C:\\x");
		expect(
			agentEnvPath(agent([{ key: "Path", value: "C:\\x" }, { key: "PATH", value: "C:\\y" }])),
		).toBe("C:\\y");
	});

	it("elsewhere reads only the exact PATH key", () => {
		plat.isWin = false;
		expect(agentEnvPath(agent([{ key: "Path", value: "/x" }]))).toBeUndefined();
		expect(agentEnvPath(agent([{ key: "PATH", value: "/y" }]))).toBe("/y");
	});
});
