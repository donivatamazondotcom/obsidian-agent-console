/**
 * I536: Auto-allow is set per agent, and offered only where the agent has no
 * permission mode of its own. One function decides it for the permission
 * manager and the composer chip.
 *
 * D4 delta: the old global toggle is carried over once per device to Kiro,
 * OpenCode and custom agents.
 *
 * Specs: [[I536 fix plan – Auto-allow per agent]] (T3, T9, T11, T12),
 * [[I536 fix plan – D4 carry-over delta]] (D4-T1, T2, T3, T5, T6).
 */
import { describe, expect, it } from "vitest";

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
		opencode: { id: "opencode", displayName: "OpenCode", autoAllowPermissions: flags.opencode },
		customAgents: (flags.custom ?? []).map((on, i) => ({
			id: i === 0 ? "custom-agent" : `custom-agent-${i + 1}`,
			displayName: `Custom ${i + 1}`,
			autoAllowPermissions: on,
		})),
	};
}

const OWN_MODE = ["claude-code-acp", "codex-acp", "gemini-cli", "antigravity-cli"];

describe("agentHasOwnPermissionMode", () => {
	it("is true for Claude Code, Codex, Gemini CLI and Antigravity", () => {
		for (const id of OWN_MODE) expect(agentHasOwnPermissionMode(settings(), { id })).toBe(true);
	});
	it("T12 (reduced, D2 result): Kiro V2 and V3, built-in or custom, give the same answer (no own mode)", () => {
		const s = settings({ custom: [false] });
		for (const id of ["kiro-cli", "custom-agent"]) {
			expect(agentHasOwnPermissionMode(s, { id, kiroEngine: "v2" })).toBe(false);
			expect(agentHasOwnPermissionMode(s, { id, kiroEngine: "v3" })).toBe(false);
		}
	});
	it("is false for OpenCode and custom agents", () => {
		const s = settings({ custom: [false] });
		expect(agentHasOwnPermissionMode(s, { id: "opencode" })).toBe(false);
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
	it("T9: Kiro on → true; off or absent → false; Claude always false; null config → false", () => {
		expect(deriveAutoAllowChip(settings({ kiro: true }), { id: "kiro-cli", kiroEngine: "v3" })).toBe(true);
		expect(deriveAutoAllowChip(settings({ kiro: false }), { id: "kiro-cli" })).toBe(false);
		expect(deriveAutoAllowChip(settings(), { id: "kiro-cli" })).toBe(false);
		expect(deriveAutoAllowChip(settings({ kiro: true }), { id: "claude-code-acp" })).toBe(false);
		expect(deriveAutoAllowChip(settings({ kiro: true }), null)).toBe(false);
	});
	it("reads each agent's own flag: OpenCode and a custom agent independently of Kiro", () => {
		const s = settings({ kiro: false, opencode: true, custom: [false, true] });
		expect(isAutoAllowOn(s, { id: "opencode" })).toBe(true);
		expect(isAutoAllowOn(s, { id: "custom-agent" })).toBe(false);
		expect(isAutoAllowOn(s, { id: "custom-agent-2" })).toBe(true);
		expect(isAutoAllowOn(s, { id: "kiro-cli" })).toBe(false);
	});
	it("an unknown id (a deleted custom agent) is off", () => {
		expect(isAutoAllowOn(settings({ custom: [true] }), { id: "gone" })).toBe(false);
	});
	it("only a strict true turns it on", () => {
		const s = settings();
		(s.kiro as { autoAllowPermissions?: unknown }).autoAllowPermissions = "true";
		expect(isAutoAllowOn(s, { id: "kiro-cli" })).toBe(false);
	});
});

describe("carryOverLegacyAutoAllow (D4 delta)", () => {
	it("D4-T1: legacy true and no per-agent fields → Kiro, OpenCode and every custom agent on", () => {
		const s = settings({ custom: [undefined, undefined] });
		const r = carryOverLegacyAutoAllow({ autoAllowPermissions: true, kiro: {}, opencode: {}, customAgents: [{}, {}] }, s, false);
		expect(r.changed).toBe(true);
		expect(r.markNow).toBe(true);
		expect(r.settings.kiro.autoAllowPermissions).toBe(true);
		expect(r.settings.opencode.autoAllowPermissions).toBe(true);
		expect(r.settings.customAgents.map((a) => a.autoAllowPermissions)).toEqual([true, true]);
		for (const key of ["claude", "codex", "gemini", "antigravity"] as const) {
			expect(r.settings[key]).toBe(s[key]);
		}
		// Pure: the input is not mutated.
		expect(s.kiro.autoAllowPermissions).toBeUndefined();
	});
	it("D4-T2: legacy absent, false, or a fresh install → no change, marker set", () => {
		for (const raw of [{}, { autoAllowPermissions: false }, { autoAllowPermissions: "true" }]) {
			const s = settings();
			const r = carryOverLegacyAutoAllow(raw, s, false);
			expect(r).toEqual({ settings: s, changed: false, markNow: true });
		}
	});
	it("D4-T3: already carried on this device → no change, no marker write", () => {
		const s = settings();
		expect(carryOverLegacyAutoAllow({ autoAllowPermissions: true }, s, true)).toEqual({
			settings: s,
			changed: false,
			markNow: false,
		});
	});
	it("D4-T5: a 2.5.x-shaped file seen by a device with no marker carries over (documented limitation)", () => {
		const r = carryOverLegacyAutoAllow({ autoAllowPermissions: true, kiro: { id: "kiro-cli" } }, settings(), false);
		expect(r.changed).toBe(true);
		expect(r.settings.kiro.autoAllowPermissions).toBe(true);
	});
	it("D4-T6: data a 2.6.0 device already wrote (a per-agent boolean present) is never overwritten", () => {
		for (const raw of [
			{ autoAllowPermissions: true, kiro: { autoAllowPermissions: false } },
			{ autoAllowPermissions: true, opencode: { autoAllowPermissions: false } },
			{ autoAllowPermissions: true, customAgents: [{ autoAllowPermissions: false }] },
		]) {
			const s = settings({ custom: [false] });
			const r = carryOverLegacyAutoAllow(raw, s, false);
			expect(r).toEqual({ settings: s, changed: false, markNow: true });
		}
	});
});

describe("carriedOverAgents (D4-T7 list shape)", () => {
	it("with no custom agents: Kiro CLI and OpenCode", () => {
		expect(carriedOverAgents(settings())).toEqual({ names: ["Kiro CLI", "OpenCode"], more: 0 });
	});
	it("with two custom agents, all named", () => {
		expect(carriedOverAgents(settings({ custom: [true, true] }))).toEqual({
			names: ["Kiro CLI", "OpenCode", "Custom 1", "Custom 2"],
			more: 0,
		});
	});
	it("with five custom agents, three named and the rest counted", () => {
		expect(carriedOverAgents(settings({ custom: [true, true, true, true, true] }))).toEqual({
			names: ["Kiro CLI", "OpenCode", "Custom 1", "Custom 2", "Custom 3"],
			more: 2,
		});
	});
});

describe("autoAllowPatch (T5: the chip's Show permission requests)", () => {
	it("writes only the named agent's flag", () => {
		const s = settings({ kiro: true, opencode: true, custom: [true, true] });
		expect(autoAllowPatch(s, "kiro-cli", false)).toEqual({ kiro: { ...s.kiro, autoAllowPermissions: false } });
		const p = autoAllowPatch(s, "custom-agent-2", false);
		expect(p?.customAgents?.map((a) => a.autoAllowPermissions)).toEqual([true, false]);
	});
	it("is null for an own-mode or unknown agent", () => {
		expect(autoAllowPatch(settings(), "claude-code-acp", false)).toBeNull();
		expect(autoAllowPatch(settings(), "gone", false)).toBeNull();
	});
});

describe("deriveAutoAllowChipState (M1/L1: what ChatPanel passes to the composer)", () => {
	it("hidden until initialize says what the tab runs, whatever the launch", () => {
		expect(
			deriveAutoAllowChipState(settings({ kiro: true }), { launchKnown: false, launch: { id: "kiro-cli", kiroEngine: "v3" } }),
		).toEqual({ show: false, agentId: null });
	});
	it("shown with the launch's own agent, so a chat joined to another agent's process turns off the agent that answers", () => {
		const s = settings({ kiro: true, custom: [false] });
		// The tab's own agent is the custom one, but it runs built-in Kiro's process.
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "kiro-cli", kiroEngine: "v3" } })).toEqual({
			show: true,
			agentId: "kiro-cli",
		});
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "custom-agent" } })).toEqual({
			show: false,
			agentId: null,
		});
	});
	it("no launch, or an own-mode agent: hidden", () => {
		const s = settings({ kiro: true });
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: null }).show).toBe(false);
		expect(deriveAutoAllowChipState(s, { launchKnown: true, launch: { id: "claude-code-acp" } }).show).toBe(false);
	});
});
