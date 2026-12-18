/**
 * I419: "Start helper sessions" is on by default for Kiro V3; "Message other
 * sessions" and "Find other sessions" stay off. An off toggle is stored as an
 * explicit `false`, so a user's off can be told apart from the default.
 *
 * - T1 `effectiveKiroSessionTools`: absent keys take the defaults; a stored
 *   value wins either way.
 * - T2 `readKiroSessionTools` keeps `false`, drops non-booleans, and is
 *   undefined only when no key is a boolean.
 * - T3 `setKiroSessionTool` writes `false` on off and keeps other keys.
 * - T4/T4b `resolveAgentSessionTools` states the effective `true` keys.
 *
 * Seam (R2): the public resolvers and the settings normalizer. Expected
 * values are written out (R5).
 */
import { describe, it, expect } from "vitest";
import {
	effectiveKiroSessionTools,
	KIRO_SESSION_TOOL_DEFAULTS,
	resolveAgentSessionTools,
	setKiroSessionTool,
} from "../session-helpers";
import {
	normalizeRawSettings,
	DEFAULT_SETTINGS,
	readKiroSessionTools,
} from "../settings-normalizer";

const idKey = (_d: string, _f: string, current: string) => current;

function settings(raw: Record<string, unknown> = {}) {
	return normalizeRawSettings(
		{ kiroEngineDefaultMigrated: true, ...raw },
		DEFAULT_SETTINGS,
		idKey,
	);
}

describe("effectiveKiroSessionTools (T1)", () => {
	it("uses the defaults when nothing is stored", () => {
		expect(KIRO_SESSION_TOOL_DEFAULTS).toEqual({
			awareness: false,
			local: true,
			messaging: false,
			conductor: false,
		});
		expect(effectiveKiroSessionTools(undefined)).toEqual({
			awareness: false,
			local: true,
			messaging: false,
			conductor: false,
		});
		expect(effectiveKiroSessionTools({})).toEqual({
			awareness: false,
			local: true,
			messaging: false,
			conductor: false,
		});
	});

	it("lets a stored false or true win over the default", () => {
		expect(effectiveKiroSessionTools({ local: false })).toEqual({
			awareness: false,
			local: false,
			messaging: false,
			conductor: false,
		});
		expect(effectiveKiroSessionTools({ awareness: true, messaging: true })).toEqual({
			awareness: true,
			local: true,
			messaging: true,
			conductor: false,
		});
	});
});

describe("readKiroSessionTools (T2)", () => {
	it("I479 T9: keeps conductor, and an old three-key shape reads unchanged", () => {
		expect(readKiroSessionTools({ conductor: true, local: false })).toEqual({
			conductor: true,
			local: false,
		});
		expect(
			readKiroSessionTools({ awareness: true, local: false, messaging: true }),
		).toEqual({ awareness: true, local: false, messaging: true });
	});

	it("keeps false values", () => {
		expect(readKiroSessionTools({ local: false })).toEqual({ local: false });
		expect(readKiroSessionTools({ local: false, awareness: true })).toEqual({
			local: false,
			awareness: true,
		});
	});

	it("drops non-booleans and is undefined only with no boolean key", () => {
		expect(readKiroSessionTools({ local: "no", messaging: 0 })).toBeUndefined();
		expect(readKiroSessionTools({})).toBeUndefined();
		expect(readKiroSessionTools({ messaging: false, other: true })).toEqual({
			messaging: false,
		});
	});

	it("survives a settings round trip", () => {
		const s = settings({ kiro: { kiroSessionTools: { local: false } } });
		expect(s.kiro.kiroSessionTools).toEqual({ local: false });
	});
});

describe("setKiroSessionTool (T3)", () => {
	it("writes false on off and keeps other keys", () => {
		expect(setKiroSessionTool(undefined, "local", false)).toEqual({ local: false });
		expect(setKiroSessionTool({ awareness: true }, "local", false)).toEqual({
			awareness: true,
			local: false,
		});
		expect(setKiroSessionTool({ local: false }, "local", true)).toEqual({ local: true });
	});
});

describe("resolveAgentSessionTools defaults (T4, T4b)", () => {
	it("states local for the built-in Kiro on V3 with nothing stored", () => {
		expect(resolveAgentSessionTools(settings(), settings().kiro.id)).toEqual({ local: true });
	});

	it("states nothing when local is stored off", () => {
		const s = settings({ kiro: { kiroSessionTools: { local: false } } });
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({});
	});

	it("states nothing on V2", () => {
		const s = settings({ kiro: { engine: "v2" } });
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({});
	});

	it("states nothing for a custom non-kiro agent, local for a custom kiro-cli agent", () => {
		const s = settings({
			customAgents: [
				{ id: "other", displayName: "Other", command: "claude", engine: "v3" },
				{ id: "kc", displayName: "KC", command: "kiro-cli" },
			],
		});
		expect(resolveAgentSessionTools(s, "other")).toEqual({});
		expect(resolveAgentSessionTools(s, "kc")).toEqual({ local: true });
	});

	it("adds local to a stored awareness-only or messaging-only set (T4b)", () => {
		const a = settings({ kiro: { kiroSessionTools: { awareness: true } } });
		expect(resolveAgentSessionTools(a, a.kiro.id)).toEqual({ awareness: true, local: true });
		const m = settings({ kiro: { kiroSessionTools: { messaging: true } } });
		expect(resolveAgentSessionTools(m, m.kiro.id)).toEqual({ local: true, messaging: true });
	});
});
