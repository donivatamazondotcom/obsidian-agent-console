/**
 * I544 P5 option (a) (D8): one global Auto-allow (`globalAutoAllow`) for every
 * agent without its own Mode menu: Kiro CLI (V2 and V3, built-in and custom
 * kiro-cli launches), OpenCode and every custom agent. The built-in Claude
 * Code, Codex, Gemini CLI and Antigravity CLI agents keep their Mode menu
 * (I536). One function decides it for the permission manager and the chip.
 *
 * The switch is mirrored into the per-agent `autoAllowPermissions` flags, so
 * a 2.6.0 device on the same synced file (which drops unknown keys) keeps the
 * user's choice and this build can recompute it (item 7).
 *
 * The I536 D4 carry-over of the 2.5.x global toggle is unchanged.
 *
 * Specs: [[I544 fix plan]] § P5, [[I536 fix plan – D4 carry-over delta]].
 */
import { describe, expect, it } from "vitest";

import { relaunchConfig } from "../../acp/kiro-v3";
import {
	agentHasOwnPermissionMode,
	autoAllowPatch,
	carryOverLegacyAutoAllow,
	deriveAutoAllowChipState,
	globalAutoAllowFromAgentFlags,
	isAutoAllowOn,
	type AutoAllowSettings,
} from "../auto-allow";

function settings(
	flags: { global?: boolean; kiro?: boolean; opencode?: boolean; custom?: (boolean | undefined)[] } = {},
): AutoAllowSettings {
	return {
		globalAutoAllow: flags.global === true,
		claude: { id: "claude-code-acp", displayName: "Claude Code" },
		codex: { id: "codex-acp", displayName: "Codex" },
		gemini: { id: "gemini-cli", displayName: "Gemini CLI" },
		antigravity: { id: "antigravity-cli", displayName: "Antigravity CLI" },
		kiro: { id: "kiro-cli", displayName: "Kiro CLI", autoAllowPermissions: flags.kiro },
		opencode: { id: "opencode-acp", displayName: "OpenCode", autoAllowPermissions: flags.opencode },
		customAgents: (flags.custom ?? []).map((on, i) => ({
			id: i === 0 ? "custom-agent" : `custom-agent-${i + 1}`,
			displayName: `Custom ${i + 1}`,
			autoAllowPermissions: on,
		})),
	};
}

const OWN_MODE = ["claude-code-acp", "codex-acp", "gemini-cli", "antigravity-cli"];
const noKiro = () => false;

describe("agentHasOwnPermissionMode (D8)", () => {
	it("is true for the built-in Claude Code, Codex, Gemini CLI and Antigravity", () => {
		for (const id of OWN_MODE) expect(agentHasOwnPermissionMode(settings(), { id })).toBe(true);
	});

	it("is false for every Kiro launch, OpenCode and custom agents", () => {
		const s = settings({ custom: [undefined] });
		const v3 = { id: "kiro-cli", kiroEngine: "v3" as const };
		expect(agentHasOwnPermissionMode(s, v3)).toBe(false);
		expect(agentHasOwnPermissionMode(s, { id: "kiro-cli", kiroEngine: "v2" })).toBe(false);
		expect(agentHasOwnPermissionMode(s, relaunchConfig({ id: "kiro-cli", kiroEngine: "v3" } as never))).toBe(false);
		expect(agentHasOwnPermissionMode(s, { id: "custom-agent", kiroEngine: "v3" })).toBe(false);
		expect(agentHasOwnPermissionMode(s, { id: "opencode-acp" })).toBe(false);
		expect(agentHasOwnPermissionMode(s, { id: "custom-agent" })).toBe(false);
	});
});

describe("isAutoAllowOn (D8: one global switch)", () => {
	it("on for Kiro V2, Kiro V3, a custom kiro-cli agent, OpenCode and a plain custom agent when the switch is on", () => {
		const s = settings({ global: true, custom: [undefined, undefined] });
		for (const launch of [
			{ id: "kiro-cli", kiroEngine: "v2" as const },
			{ id: "kiro-cli", kiroEngine: "v3" as const },
			{ id: "custom-agent", kiroEngine: "v3" as const },
			{ id: "opencode-acp" },
			{ id: "custom-agent-2" },
		]) {
			expect(isAutoAllowOn(s, launch)).toBe(true);
		}
	});

	it("off for the same launches when the switch is off, even with per-agent flags true", () => {
		const s = settings({ kiro: true, opencode: true, custom: [true] });
		for (const launch of [
			{ id: "kiro-cli", kiroEngine: "v3" as const },
			{ id: "opencode-acp" },
			{ id: "custom-agent" },
		]) {
			expect(isAutoAllowOn(s, launch)).toBe(false);
		}
	});

	it("off for the built-in own-mode agents with the switch on", () => {
		const s = settings({ global: true });
		for (const id of OWN_MODE) expect(isAutoAllowOn(s, { id })).toBe(false);
	});

	it("a custom agent that runs Claude Code's adapter is covered (it is a custom agent)", () => {
		const s = settings({ global: true, custom: [undefined] });
		const withClaude = { ...s, customAgents: [{ ...s.customAgents[0], displayName: "Claude via adapter" }] };
		expect(isAutoAllowOn(withClaude, { id: "custom-agent" })).toBe(true);
	});

	it("an unknown id (a deleted custom agent) and a null launch are off", () => {
		const s = settings({ global: true });
		expect(isAutoAllowOn(s, { id: "gone" })).toBe(false);
		expect(isAutoAllowOn(s, null)).toBe(false);
	});

	it("only a strict true turns it on", () => {
		const s = settings();
		(s as { globalAutoAllow: unknown }).globalAutoAllow = "true";
		expect(isAutoAllowOn(s, { id: "opencode-acp" })).toBe(false);
	});
});

describe("autoAllowPatch (D8: the switch and its mirror)", () => {
	it("writes the switch and every per-agent flag", () => {
		const s = settings({ global: true, kiro: true, opencode: true, custom: [true, undefined] });
		const off = autoAllowPatch(s, false);
		expect(off.globalAutoAllow).toBe(false);
		expect(off.kiro.autoAllowPermissions).toBe(false);
		expect(off.opencode.autoAllowPermissions).toBe(false);
		expect(off.customAgents.map((a) => a.autoAllowPermissions)).toEqual([false, false]);
		const on = autoAllowPatch(settings({ custom: [undefined] }), true);
		expect(on.globalAutoAllow).toBe(true);
		expect(on.opencode.autoAllowPermissions).toBe(true);
		expect(on.customAgents[0].autoAllowPermissions).toBe(true);
		// Pure.
		expect(s.opencode.autoAllowPermissions).toBe(true);
	});
});

describe("globalAutoAllowFromAgentFlags (item 7: the flags 2.6.0 applied)", () => {
	it("on when OpenCode or a non-Kiro custom agent is on", () => {
		expect(globalAutoAllowFromAgentFlags(settings({ opencode: true }), noKiro)).toBe(true);
		expect(globalAutoAllowFromAgentFlags(settings({ custom: [false, true] }), noKiro)).toBe(true);
	});
	it("off when only Kiro's flag or a Kiro-launch custom agent's flag is on, or none", () => {
		expect(globalAutoAllowFromAgentFlags(settings({ kiro: true }), noKiro)).toBe(false);
		expect(globalAutoAllowFromAgentFlags(settings({ custom: [true] }), (id) => id === "custom-agent")).toBe(false);
		expect(globalAutoAllowFromAgentFlags(settings(), noKiro)).toBe(false);
	});
});

describe("carryOverLegacyAutoAllow (D4 delta, Kiro delta)", () => {
	it("D4-T1/K-T3: legacy true carries OpenCode and non-Kiro custom agents; Kiro and Kiro custom agents get nothing", () => {
		const s = settings({ custom: [undefined, undefined] });
		const isKiro = (id: string) => id === "custom-agent-2";
		const r = carryOverLegacyAutoAllow(
			{ autoAllowPermissions: true, kiro: {}, opencode: {}, customAgents: [{}, {}] },
			s,
			false,
			isKiro,
		);
		expect(r.changed).toBe(true);
		expect(r.markNow).toBe(true);
		expect(r.settings.kiro.autoAllowPermissions).toBeUndefined();
		expect(r.settings.opencode.autoAllowPermissions).toBe(true);
		expect(r.settings.customAgents.map((a) => a.autoAllowPermissions)).toEqual([true, undefined]);
		for (const key of ["claude", "codex", "gemini", "antigravity", "kiro"] as const) {
			expect(r.settings[key]).toBe(s[key]);
		}
		// Pure: the input is not mutated.
		expect(s.opencode.autoAllowPermissions).toBeUndefined();
	});

	it("D4-T2: legacy absent, false, or a fresh install → no change, marker set", () => {
		for (const raw of [{}, { autoAllowPermissions: false }, { autoAllowPermissions: "true" }]) {
			const s = settings();
			const r = carryOverLegacyAutoAllow(raw, s, false, noKiro);
			expect(r).toEqual({ settings: s, changed: false, markNow: true });
		}
	});

	it("D4-T3: already carried on this device → no change, no marker write", () => {
		const s = settings();
		expect(carryOverLegacyAutoAllow({ autoAllowPermissions: true }, s, true, noKiro)).toEqual({
			settings: s,
			changed: false,
			markNow: false,
		});
	});

	it("D4-T5: a 2.5.x-shaped file seen by a device with no marker carries over (documented limitation)", () => {
		const r = carryOverLegacyAutoAllow({ autoAllowPermissions: true, kiro: { id: "kiro-cli" } }, settings(), false, noKiro);
		expect(r.changed).toBe(true);
		expect(r.settings.opencode.autoAllowPermissions).toBe(true);
	});

	it("D4-T6: data a 2.6.0 device already wrote (a per-agent boolean present, Kiro's included) is never overwritten", () => {
		for (const raw of [
			{ autoAllowPermissions: true, kiro: { autoAllowPermissions: false } },
			{ autoAllowPermissions: true, opencode: { autoAllowPermissions: false } },
			{ autoAllowPermissions: true, customAgents: [{ autoAllowPermissions: false }] },
		]) {
			const s = settings({ custom: [false] });
			const r = carryOverLegacyAutoAllow(raw, s, false, noKiro);
			expect(r).toEqual({ settings: s, changed: false, markNow: true });
		}
	});
});

describe("deriveAutoAllowChipState (what ChatPanel passes to the composer)", () => {
	it("hidden until initialize says what the tab runs, whatever the launch", () => {
		expect(
			deriveAutoAllowChipState(settings({ global: true }), { launchKnown: false, launch: { id: "opencode-acp" } }),
		).toEqual({ show: false });
	});
	it("D8: shown for a Kiro V3 and V2 tab and OpenCode with the switch on; hidden for built-in Claude Code and no launch", () => {
		const s = settings({ global: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "kiro-cli", kiroEngine: "v3" } })).toEqual({ show: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "kiro-cli", kiroEngine: "v2" } })).toEqual({ show: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "opencode-acp" } })).toEqual({ show: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "claude-code-acp" } })).toEqual({ show: false });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: null })).toEqual({ show: false });
	});
	it("hidden with the switch off", () => {
		expect(deriveAutoAllowChipState(settings({ opencode: true }), { launchKnown: true, launch: { id: "opencode-acp" } })).toEqual({ show: false });
	});
});
