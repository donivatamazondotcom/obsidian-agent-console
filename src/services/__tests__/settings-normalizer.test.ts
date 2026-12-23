import { describe, it, expect, vi } from "vitest";
import { normalizeRawSettings, DEFAULT_SETTINGS } from "../settings-normalizer";
import {
	normalizeAgentCapabilityCache,
	parseComputedFontSizePx,
} from "../settings-normalizer";

/**
 * Behavior-preserving tests for the raw → typed settings mapping extracted
 * from plugin.ts loadSettings (see [[Agent Console Settings Migration]]).
 *
 * The migrateKey callback is stubbed: by default it returns the current
 * secret id unchanged (no migration), mirroring the "already configured"
 * case. Specific tests assert the arguments it receives so the import
 * adapter can rely on the same wiring.
 */

// migrateKey stub: identity on currentSecretId (no migration side-effect).
const idKey = (
	_default: string,
	_fallback: string,
	current: string,
	_legacy: string,
	_label: string,
) => current;

describe("normalizeRawSettings — defaults", () => {
	it("empty raw yields the default agent set + default agent id", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.claude.id).toBe("claude-code-acp");
		expect(s.claude.command).toBe("claude-agent-acp");
		expect(s.codex.id).toBe("codex-acp");
		expect(s.gemini.id).toBe("gemini-cli");
		expect(s.gemini.args).toEqual(["--experimental-acp"]);
		expect(s.kiro.id).toBe("kiro-cli");
		expect(s.customAgents).toEqual([]);
		expect(s.defaultAgentId).toBe("claude-code-acp");
	});

	it("leaves fork-only fields at defaults regardless of source", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.restoreTabsOnStartup).toBe(true);
		expect(s.confirmCloseWithMultipleTabs).toBe(true);
		expect(s.perLeafTabStates).toBeUndefined();
		expect(s.legacySessionsMigrated).toBe(false);
		expect(s.settingsImportOfferShown).toBe(false);
		expect(s.savedSessions).toEqual([]);
		expect(s.lastUsedModels).toEqual({});
		expect(s.lastUsedModes).toEqual({});
	});

	it("defaults the export frontmatter tag to agent-console (post-rebrand, I102)", () => {
		// Guards against regressing to the legacy "agent-client" name, which
		// every other export default already abandoned (filenameTemplate,
		// imageCustomFolder). See [[I102 Frontmatter tag default still agent-client]].
		expect(DEFAULT_SETTINGS.exportSettings.frontmatterTag).toBe(
			"agent-console",
		);
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.exportSettings.frontmatterTag).toBe("agent-console");
	});

	it("never copies the fork-fixed agent id from raw", () => {
		const s = normalizeRawSettings(
			{ claude: { id: "test-spoofed", command: "x" } },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.claude.id).toBe("claude-code-acp");
		expect(s.claude.command).toBe("x");
	});
});

describe("normalizeRawSettings — legacy field migrations", () => {
	it("claudeCodeAcpCommandPath → claude.command", () => {
		const s = normalizeRawSettings(
			{ claudeCodeAcpCommandPath: "/usr/local/bin/claude" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.claude.command).toBe("/usr/local/bin/claude");
	});

	it("geminiCommandPath → gemini.command", () => {
		const s = normalizeRawSettings(
			{ geminiCommandPath: "/opt/gemini" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.gemini.command).toBe("/opt/gemini");
	});

	it("new command wins over legacy command path", () => {
		const s = normalizeRawSettings(
			{
				claude: { command: "/new/claude" },
				claudeCodeAcpCommandPath: "/old/claude",
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.claude.command).toBe("/new/claude");
	});

	it("activeAgentId → defaultAgentId (validated against available ids)", () => {
		const s = normalizeRawSettings(
			{ activeAgentId: "codex-acp" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.defaultAgentId).toBe("codex-acp");
	});

	it("invalid defaultAgentId falls back to the first available id", () => {
		const s = normalizeRawSettings(
			{ defaultAgentId: "test-missing" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.defaultAgentId).toBe("claude-code-acp");
	});

	it("autoMentionActiveNote → activeNoteAsDefaultContext", () => {
		const s = normalizeRawSettings(
			{ autoMentionActiveNote: false },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.activeNoteAsDefaultContext).toBe(false);
	});
});

describe("normalizeRawSettings — secret-key wiring (migrateKey)", () => {
	it("invokes migrateKey per credentialed agent with the expected ids", () => {
		const spy = vi.fn(
			(
				_d: string,
				_f: string,
				current: string,
				_l: string,
				_label: string,
			) => current,
		);
		normalizeRawSettings({}, DEFAULT_SETTINGS, spy);
		const labels = spy.mock.calls.map((c) => c[4]);
		expect(labels).toEqual(["Claude", "Codex", "Gemini"]); // not Kiro (no key)
		expect(spy).toHaveBeenCalledWith(
			"claude-api-key",
			"agent-client-claude-api-key",
			"",
			"",
			"Claude",
		);
		expect(spy).toHaveBeenCalledWith(
			"openai-api-key",
			"agent-client-openai-api-key",
			"",
			"",
			"Codex",
		);
		expect(spy).toHaveBeenCalledWith(
			"gemini-api-key",
			"agent-client-gemini-api-key",
			"",
			"",
			"Gemini",
		);
	});

	it("passes a source plaintext apiKey through to migrateKey (legacy path)", () => {
		const spy = vi.fn(() => "claude-api-key");
		const s = normalizeRawSettings(
			{ claude: { apiKey: "sk-plaintext" } },
			DEFAULT_SETTINGS,
			spy,
		);
		expect(spy).toHaveBeenCalledWith(
			"claude-api-key",
			"agent-client-claude-api-key",
			"",
			"sk-plaintext",
			"Claude",
		);
		expect(s.claude.apiKeySecretId).toBe("claude-api-key");
	});

	it("passes a source apiKeySecretId through as currentSecretId (by-reference path)", () => {
		const spy = vi.fn((_d: string, _f: string, current: string) => current);
		const s = normalizeRawSettings(
			{ gemini: { apiKeySecretId: "my-shared-gemini-key" } },
			DEFAULT_SETTINGS,
			spy,
		);
		expect(spy).toHaveBeenCalledWith(
			"gemini-api-key",
			"agent-client-gemini-api-key",
			"my-shared-gemini-key",
			"",
			"Gemini",
		);
		expect(s.gemini.apiKeySecretId).toBe("my-shared-gemini-key");
	});
});

describe("normalizeRawSettings — custom agents", () => {
	it("normalizes and de-duplicates custom agent ids", () => {
		const s = normalizeRawSettings(
			{
				customAgents: [
					{ id: "x", command: "a" },
					{ id: "x", command: "b" },
				],
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.customAgents.map((a) => a.id)).toEqual(["x", "x-2"]);
	});

	it("a valid custom agent id can be the default", () => {
		const s = normalizeRawSettings(
			{
				customAgents: [{ id: "custom-mine", command: "c" }],
				defaultAgentId: "custom-mine",
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.defaultAgentId).toBe("custom-mine");
	});
});

describe("normalizeRawSettings — titleStrategy (F03)", () => {
	it("empty raw (fresh install) defaults to agent-suggested (D1)", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.titleStrategy).toBe("agent-suggested");
	});

	it("pre-F03 upgrade (no titleStrategy key) lands on agent-suggested", () => {
		// Simulate an existing user's data.json that predates F03: it has
		// other settings but no titleStrategy. Upgrade must default to
		// agent-suggested, same as a fresh install.
		const s = normalizeRawSettings(
			{ chatViewLocation: "left", restoreTabsOnStartup: false },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.titleStrategy).toBe("agent-suggested");
	});

	it("preserves an explicit prompt-derived choice", () => {
		const s = normalizeRawSettings(
			{ titleStrategy: "prompt-derived" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.titleStrategy).toBe("prompt-derived");
	});

	it("preserves an explicit agent-timestamp choice", () => {
		const s = normalizeRawSettings(
			{ titleStrategy: "agent-timestamp" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.titleStrategy).toBe("agent-timestamp");
	});

	it("falls back to agent-suggested on an invalid value", () => {
		const s = normalizeRawSettings(
			{ titleStrategy: "nonsense" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.titleStrategy).toBe("agent-suggested");
	});
});

describe("normalizeRawSettings — hasCompletedSetup latch (T2 / D5)", () => {
	it("defaults hasCompletedSetup to false on a fresh install", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.hasCompletedSetup).toBe(false);
		expect(DEFAULT_SETTINGS.hasCompletedSetup).toBe(false);
	});

	it("preserves a tripped latch (forward-only, persists across loads)", () => {
		const s = normalizeRawSettings(
			{ hasCompletedSetup: true },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.hasCompletedSetup).toBe(true);
	});

	it("keeps every agent's Auto-allow off by default (security invariant, I536)", () => {
		const s = normalizeRawSettings({ customAgents: [{ id: "c1" }] }, DEFAULT_SETTINGS, idKey);
		expect(s.kiro.autoAllowPermissions).toBe(false);
		expect(s.opencode.autoAllowPermissions).toBe(false);
		expect(s.customAgents[0].autoAllowPermissions).toBe(false);
	});

	it("I536 T1: the legacy global key alone turns nothing on", () => {
		const s = normalizeRawSettings(
			{ autoAllowPermissions: true, customAgents: [{ id: "c1" }] },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.kiro.autoAllowPermissions).toBe(false);
		expect(s.opencode.autoAllowPermissions).toBe(false);
		expect(s.customAgents[0].autoAllowPermissions).toBe(false);
		expect("autoAllowPermissions" in s).toBe(false);
	});

	it("I536 T2: per-agent true round-trips for Kiro, OpenCode and a custom agent; only a strict true counts", () => {
		const raw = {
			kiro: { autoAllowPermissions: true },
			opencode: { autoAllowPermissions: true },
			customAgents: [{ id: "c1", autoAllowPermissions: true }, { id: "c2", autoAllowPermissions: "true" }],
		};
		const once = normalizeRawSettings(raw, DEFAULT_SETTINGS, idKey);
		const twice = normalizeRawSettings(
			JSON.parse(JSON.stringify(once)) as Record<string, unknown>,
			DEFAULT_SETTINGS,
			idKey,
		);
		for (const s of [once, twice]) {
			expect(s.kiro.autoAllowPermissions).toBe(true);
			expect(s.opencode.autoAllowPermissions).toBe(true);
			expect(s.customAgents.map((a) => a.autoAllowPermissions)).toEqual([true, false]);
		}
	});
});

describe("parseComputedFontSizePx — effective chat font size for placeholder", () => {
	it("parses an Obsidian computed '16px' value to 16", () => {
		expect(parseComputedFontSizePx("16px")).toBe(16);
	});

	it("parses fractional px and rounds to whole pixels", () => {
		expect(parseComputedFontSizePx("18.6px")).toBe(19);
		expect(parseComputedFontSizePx("13.2px")).toBe(13);
	});

	it("accepts a numeric value as-is (rounded)", () => {
		expect(parseComputedFontSizePx(20)).toBe(20);
		expect(parseComputedFontSizePx(15.4)).toBe(15);
	});

	it("does NOT clamp to the override range (true theme size wins)", () => {
		// --font-text-size can exceed the 10-30 manual-override range; the
		// displayed effective size must reflect reality, not be clamped.
		expect(parseComputedFontSizePx("34px")).toBe(34);
		expect(parseComputedFontSizePx("8px")).toBe(8);
	});

	it("returns null for unparseable / empty / non-positive values", () => {
		expect(parseComputedFontSizePx("")).toBeNull();
		expect(parseComputedFontSizePx("   ")).toBeNull();
		expect(parseComputedFontSizePx("auto")).toBeNull();
		expect(parseComputedFontSizePx(null)).toBeNull();
		expect(parseComputedFontSizePx(undefined)).toBeNull();
		expect(parseComputedFontSizePx(0)).toBeNull();
		expect(parseComputedFontSizePx(-5)).toBeNull();
	});
});

describe("normalizeRawSettings — language ([[Agent Console I18N]])", () => {
	it("missing language falls back to auto", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.language).toBe("auto");
	});

	it("valid language value is preserved", () => {
		const s = normalizeRawSettings(
			{ language: "ko" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.language).toBe("ko");
	});

	it("unknown language value is dropped to auto (trust boundary)", () => {
		const s = normalizeRawSettings(
			{ language: "klingon" },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.language).toBe("auto");
	});

	it("non-string language value is dropped to auto", () => {
		const s = normalizeRawSettings(
			{ language: 42 },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.language).toBe("auto");
	});
});

describe("normalizeRawSettings — pluginUpdateCheck cache (trust boundary)", () => {
	it("absent → undefined", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(s.pluginUpdateCheck).toBeUndefined();
	});

	it("a well-formed cache round-trips, keeping only known fields", () => {
		const raw = {
			pluginUpdateCheck: {
				checkedAt: 1_800_000_000_000,
				latestStable: "2.5.0",
				latestPrerelease: null,
				failedAt: 1_800_000_000_001,
				extra: "dropped",
			},
		};
		const s = normalizeRawSettings(raw, DEFAULT_SETTINGS, idKey);
		expect(s.pluginUpdateCheck).toEqual({
			checkedAt: 1_800_000_000_000,
			latestStable: "2.5.0",
			latestPrerelease: null,
			failedAt: 1_800_000_000_001,
		});
	});

	it("omits latestPrerelease / failedAt when they were never saved", () => {
		const s = normalizeRawSettings(
			{ pluginUpdateCheck: { checkedAt: 5, latestStable: null } },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.pluginUpdateCheck).toEqual({ checkedAt: 5, latestStable: null });
	});

	it.each([
		["not an object", "yesterday"],
		["an array", [1, 2]],
		["missing checkedAt", { latestStable: "2.5.0" }],
		["non-finite checkedAt", { checkedAt: Number.NaN, latestStable: "2.5.0" }],
		["string checkedAt", { checkedAt: "1", latestStable: "2.5.0" }],
		["numeric latestStable", { checkedAt: 1, latestStable: 250 }],
		["missing latestStable", { checkedAt: 1 }],
		["numeric latestPrerelease", { checkedAt: 1, latestStable: null, latestPrerelease: 2 }],
		["string failedAt", { checkedAt: 1, latestStable: null, failedAt: "now" }],
	])("drops a malformed cache (%s) and warns — never coerces", (_label, value) => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const s = normalizeRawSettings(
			{ pluginUpdateCheck: value },
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.pluginUpdateCheck).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});
});

describe("normalizeAgentCapabilityCache (I260)", () => {
	const caps = {
		listsSessions: true,
		restoresViaLoad: true,
		restoresViaResume: false,
		forks: true,
		closesSessions: false,
		deletesSessions: true,
		reportsModels: false,
	};

	it("keeps a well-formed entry", () => {
		const out = normalizeAgentCapabilityCache({
			"v2|claude-agent-acp": { capabilities: caps, learnedAt: "2026-11-01T00:00:00Z" },
		});
		expect(out["v2|claude-agent-acp"]?.capabilities).toEqual(caps);
	});

	it("drops an entry missing a capability, never coercing it to false", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const { forks: _omit, ...partial } = caps;
		void _omit;
		const out = normalizeAgentCapabilityCache({
			bad: { capabilities: partial, learnedAt: "2026-11-01T00:00:00Z" },
			good: { capabilities: caps, learnedAt: "2026-11-01T00:00:00Z" },
			noDate: { capabilities: caps },
		});
		expect(Object.keys(out)).toEqual(["good"]);
		expect(warn).toHaveBeenCalledTimes(2);
		warn.mockRestore();
	});

	it("drops an entry saved before I259 (no deletesSessions) and logs it", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const out = normalizeAgentCapabilityCache({
			"v3|kiro-cli": {
				capabilities: {
					listsSessions: true,
					restoresViaLoad: true,
					restoresViaResume: false,
					forks: true,
					closesSessions: true,
					reportsModels: false,
				},
				learnedAt: "2026-11-01T00:00:00Z",
			},
		});
		expect(out).toEqual({});
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	it("returns an empty cache for a non-object", () => {
		expect(normalizeAgentCapabilityCache([])).toEqual({});
		expect(normalizeAgentCapabilityCache("x")).toEqual({});
	});
});

describe("normalizeRawSettings maxSavedSessions (I202)", () => {
	const read = (raw: unknown) =>
		normalizeRawSettings({ maxSavedSessions: raw }, DEFAULT_SETTINGS, idKey)
			.maxSavedSessions;

	it("defaults to 100 when the key is missing", () => {
		expect(
			normalizeRawSettings({}, DEFAULT_SETTINGS, idKey).maxSavedSessions,
		).toBe(100);
	});

	it("keeps null (Unlimited) and every offered value", () => {
		expect(read(null)).toBeNull();
		for (const n of [25, 50, 100, 250, 500]) expect(read(n)).toBe(n);
	});

	it("falls back to the default for out-of-range or wrong-typed values", () => {
		for (const bad of [0, 7, -1, 100000, "50", true, {}]) {
			expect(read(bad)).toBe(100);
		}
	});
});
