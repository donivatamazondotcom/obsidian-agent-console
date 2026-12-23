/**
 * I536: Auto-allow is set per agent, and offered only where the agent has no
 * permission control of its own. One function decides it for the permission
 * manager and the composer chip.
 *
 * Kiro delta: Kiro's own control is its agent config (allowedTools,
 * toolsSettings) plus Always allow, on V2 and V3 (probe 2026-12-23), so every
 * Kiro launch (a launch config with `kiroEngine` set) has its own mode.
 *
 * D4 delta: the old global toggle is carried over once per device to OpenCode
 * and non-Kiro custom agents.
 *
 * Specs: [[I536 fix plan – Auto-allow per agent]] (T3, T9, T11),
 * [[I536 fix plan – D4 carry-over delta]] (D4-T1, T2, T3, T5, T6),
 * [[I536 fix plan – Kiro own control]] (K-T1, K-T2, K-T3).
 */
import { describe, expect, it } from "vitest";

import { relaunchConfig } from "../../acp/kiro-v3";
import {
	agentHasOwnPermissionMode,
	autoAllowPatch,
	carriedOverAgents,
	carryOverLegacyAutoAllow,
	deriveAutoAllowChip,
	deriveAutoAllowChipState,
	isAutoAllowOn,
	type AutoAllowSettings,
} from "../auto-allow";

function settings(
	flags: { kiro?: boolean; opencode?: boolean; custom?: (boolean | undefined)[] } = {},
): AutoAllowSettings {
	return {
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

describe("agentHasOwnPermissionMode", () => {
	it("is true for Claude Code, Codex, Gemini CLI and Antigravity", () => {
		for (const id of OWN_MODE) expect(agentHasOwnPermissionMode(settings(), { id })).toBe(true);
	});

	it("K-T1: every Kiro launch has its own mode – built-in V2/V3, custom kiro-cli, a non-kiro-cli V3 pin, the old-CLI V2 fallback", () => {
		const s = settings({ kiro: true, custom: [true] });
		const v3 = {
			id: "kiro-cli",
			displayName: "Kiro CLI",
			command: "kiro-cli",
			args: ["acp"],
			workingDirectory: "/v",
			kiroEngine: "v3" as const,
			kiroEngineFollowsDefault: true as const,
		};
		const fallback = relaunchConfig(v3);
		expect(fallback.kiroEngine).toBe("v2");
		for (const config of [
			{ id: "kiro-cli", kiroEngine: "v2" as const },
			{ id: "kiro-cli", kiroEngine: "v3" as const },
			{ id: "custom-agent", kiroEngine: "v3" as const },
			{ id: "custom-agent", kiroEngine: "v2" as const },
			fallback,
		]) {
			expect(agentHasOwnPermissionMode(s, config)).toBe(true);
			expect(isAutoAllowOn(s, config)).toBe(false);
		}
	});

	it("is false for OpenCode and custom agents that aren't a Kiro launch", () => {
		const s = settings({ custom: [false] });
		expect(agentHasOwnPermissionMode(s, { id: "opencode-acp" })).toBe(false);
		expect(agentHasOwnPermissionMode(s, { id: "custom-agent" })).toBe(false);
	});
});

describe("isAutoAllowOn / deriveAutoAllowChip", () => {
	it("T3: false for own-mode agents even with a hand-edited true", () => {
		const s = settings({ kiro: true }) as AutoAllowSettings & Record<string, { autoAllowPermissions?: boolean }>;
		for (const key of ["claude", "codex", "gemini", "antigravity"]) {
			(s[key] as { autoAllowPermissions?: boolean }).autoAllowPermissions = true;
		}
		for (const id of OWN_MODE) expect(isAutoAllowOn(s, { id })).toBe(false);
	});

	it("T9: OpenCode on → true; off or absent → false; Kiro and Claude always false; null config → false", () => {
		expect(deriveAutoAllowChip(settings({ opencode: true }), { id: "opencode-acp" })).toBe(true);
		expect(deriveAutoAllowChip(settings({ opencode: false }), { id: "opencode-acp" })).toBe(false);
		expect(deriveAutoAllowChip(settings(), { id: "opencode-acp" })).toBe(false);
		expect(deriveAutoAllowChip(settings({ kiro: true }), { id: "kiro-cli", kiroEngine: "v3" })).toBe(false);
		expect(deriveAutoAllowChip(settings({ opencode: true }), { id: "claude-code-acp" })).toBe(false);
		expect(deriveAutoAllowChip(settings({ opencode: true }), null)).toBe(false);
	});

	it("reads each agent's own flag: OpenCode and a custom agent independently", () => {
		const s = settings({ opencode: true, custom: [false, true] });
		expect(isAutoAllowOn(s, { id: "opencode-acp" })).toBe(true);
		expect(isAutoAllowOn(s, { id: "custom-agent" })).toBe(false);
		expect(isAutoAllowOn(s, { id: "custom-agent-2" })).toBe(true);
	});

	it("an unknown id (a deleted custom agent) is off", () => {
		expect(isAutoAllowOn(settings({ custom: [true] }), { id: "gone" })).toBe(false);
	});

	it("only a strict true turns it on", () => {
		const s = settings();
		(s.opencode as { autoAllowPermissions?: unknown }).autoAllowPermissions = "true";
		expect(isAutoAllowOn(s, { id: "opencode-acp" })).toBe(false);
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

describe("carriedOverAgents (the Notice's list; Kiro never named)", () => {
	it("with no custom agents: OpenCode", () => {
		expect(carriedOverAgents(settings(), noKiro)).toEqual({ names: ["OpenCode"], more: 0 });
	});
	it("with two custom agents, all named", () => {
		expect(carriedOverAgents(settings({ custom: [true, true] }), noKiro)).toEqual({
			names: ["OpenCode", "Custom 1", "Custom 2"],
			more: 0,
		});
	});
	it("K-T3: a Kiro custom agent is left out", () => {
		expect(carriedOverAgents(settings({ custom: [true, true] }), (id) => id === "custom-agent")).toEqual({
			names: ["OpenCode", "Custom 2"],
			more: 0,
		});
	});
	it("with five custom agents, three named and the rest counted", () => {
		expect(carriedOverAgents(settings({ custom: [true, true, true, true, true] }), noKiro)).toEqual({
			names: ["OpenCode", "Custom 1", "Custom 2", "Custom 3"],
			more: 2,
		});
	});
});

describe("autoAllowPatch (T5: the chip's Show permission requests)", () => {
	it("writes only the named agent's flag", () => {
		const s = settings({ opencode: true, custom: [true, true] });
		expect(autoAllowPatch(s, "opencode-acp", false)).toEqual({ opencode: { ...s.opencode, autoAllowPermissions: false } });
		const p = autoAllowPatch(s, "custom-agent-2", false);
		expect(p?.customAgents?.map((a) => a.autoAllowPermissions)).toEqual([true, false]);
	});
	it("is null for Kiro, an own-mode or an unknown agent", () => {
		expect(autoAllowPatch(settings(), "kiro-cli", false)).toBeNull();
		expect(autoAllowPatch(settings(), "claude-code-acp", false)).toBeNull();
		expect(autoAllowPatch(settings(), "gone", false)).toBeNull();
	});
});

describe("deriveAutoAllowChipState (what ChatPanel passes to the composer)", () => {
	it("hidden until initialize says what the tab runs, whatever the launch", () => {
		expect(
			deriveAutoAllowChipState(settings({ opencode: true }), { launchKnown: false, launch: { id: "opencode-acp" } }),
		).toEqual({ show: false, agentId: null });
	});
	it("shown with the launch's own agent, so a chat joined to another agent's process turns off the agent that answers", () => {
		const s = settings({ opencode: true, custom: [false] });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "opencode-acp" } })).toEqual({
			show: true,
			agentId: "opencode-acp",
		});
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "custom-agent" } })).toEqual({
			show: false,
			agentId: null,
		});
	});
	it("K-T2: a Kiro V3 launch with Kiro's flag set shows no chip; no launch or an own-mode agent: hidden", () => {
		const s = settings({ kiro: true, opencode: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "kiro-cli", kiroEngine: "v3" } }).show).toBe(false);
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: null }).show).toBe(false);
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "claude-code-acp" } }).show).toBe(false);
	});
});
