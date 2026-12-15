/**
 * statedSessionTools ([[Obsidian System Prompt – helper sessions block]] T2):
 * the session tools that actually go on session/new. The helper block is
 * gated on what this returns, not on the current setting.
 */
import { describe, it, expect } from "vitest";
import { statedSessionTools } from "../session-helpers";

describe("statedSessionTools (T2)", () => {
	it("states nothing when the agent doesn't take picks as inputs", () => {
		expect(statedSessionTools(false, { local: true, messaging: true })).toEqual({});
	});

	it("states nothing when no tool is on", () => {
		expect(statedSessionTools(true, {})).toEqual({});
		expect(statedSessionTools(true, { local: false })).toEqual({});
	});

	it("states the tools as given otherwise", () => {
		expect(statedSessionTools(true, { local: true })).toEqual({ local: true });
		expect(statedSessionTools(true, { awareness: true, messaging: true })).toEqual({
			awareness: true,
			messaging: true,
		});
	});
});
