import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
	extractUpstreamShape,
	latestStableTag,
	newestFixtureTag,
	unclassifiedFixtureKeys,
	upstreamShapeErrors,
} from "../upstream-shape";
import { adapterErrors, type RunImport } from "../adapter-assertions";
import type { App } from "obsidian";
import { createAgentClientAdapter } from "../../../src/services/import/agentClientAdapter";
import { DEFAULT_SETTINGS } from "../../../src/services/settings-normalizer";
import { MAPPED_PATHS } from "../../../src/services/import/agentClientShape";
import type { AgentClientPluginSettings } from "../../../src/plugin";

const fixture = (name: string) =>
	JSON.parse(
		readFileSync(path.resolve(__dirname, "../fixtures", name), "utf8"),
	) as Record<string, unknown>;

describe("I495 fixture key scan", () => {
	it("real saves are fully classified", () => {
		for (const f of [
			"agent-client-0.10.6-legacy.json",
			"agent-client-0.11.0.json",
			"agent-client-0.12.0.json",
			"agent-client-0.13.3.json",
		]) {
			expect(unclassifiedFixtureKeys(fixture(f))).toEqual([]);
		}
	});

	it("fails on an unclassified top-level key, preset id, preset field and nested key", () => {
		const raw = fixture("agent-client-0.13.3.json");
		raw.brandNewSetting = true;
		(raw.presetAgents as Record<string, unknown>)["new-agent"] = { id: "new-agent" };
		((raw.presetAgents as Record<string, Record<string, unknown>>)["claude-code-acp"]).model = "x";
		(raw.exportSettings as Record<string, unknown>).includeVideo = true;
		(raw.customAgents as Record<string, unknown>[])[0].icon = "x";
		expect(unclassifiedFixtureKeys(raw).sort()).toEqual(
			[
				"unclassified key `brandNewSetting`",
				"unclassified preset id `presetAgents.new-agent`",
				"unclassified preset field `presetAgents.claude-code-acp.model`",
				"unclassified key `exportSettings.includeVideo`",
				"unclassified custom agent field `customAgents[0].icon`",
			].sort(),
		);
	});

	it("an ignored prefix covers its children", () => {
		const raw = { sessionHistoryFilters: { anything: 1 }, floatingWindowSize: { width: 1 } };
		expect(unclassifiedFixtureKeys(raw)).toEqual([]);
	});

	it("fails on an unknown field in a legacy agent object", () => {
		const raw = fixture("agent-client-0.10.6-legacy.json");
		(raw.claude as Record<string, unknown>).model = "x";
		expect(unclassifiedFixtureKeys(raw)).toEqual([
			"unclassified legacy agent field `claude.model`",
		]);
	});
});

const PLUGIN_TS = `
export interface AgentClientPluginSettings {
	presetAgents: Record<string, PresetAgentUserSettings>;
	customAgents: CustomAgentSettings[];
	defaultAgentId: string;
	debugMode: boolean;
	exportSettings: { defaultFolder: string; includeAudios: boolean };
	sessionHistoryFilters: { currentVaultOnly: boolean };
	EXTRA
}
const DEFAULT_SETTINGS: AgentClientPluginSettings = {
	defaultAgentId: DEFAULT_ID,
} as AgentClientPluginSettings;
`;
const AGENT_TS = `
export interface BaseAgentSettings { id: string; displayName: string; command: string; args: string[]; env: AgentEnvVar[]; enabled?: boolean; }
export interface PresetAgentUserSettings extends BaseAgentSettings { apiKeySecretId: string; }
`;
const PRESETS_TS = (first: string, geminiArgs: string) => `
export const PRESET_AGENTS: readonly PresetAgentDefinition[] = [
	${first}
	{ presetId: "codex-acp", defaultDisplayName: "Codex", defaultCommand: "codex-acp", defaultArgs: [] },
	{ presetId: "gemini-cli", defaultDisplayName: "Gemini CLI", defaultCommand: "gemini", defaultArgs: [${geminiArgs}] },
	{ presetId: "opencode", defaultDisplayName: "OpenCode", defaultCommand: "opencode", defaultArgs: ["acp"] },
];
`;
const CLAUDE = `{ presetId: "claude-code-acp", defaultDisplayName: "Claude Code", defaultCommand: "claude-agent-acp", defaultArgs: [] },`;

function shape(opts: { extra?: string; first?: string; geminiArgs?: string; defaultExpr?: string } = {}) {
	return extractUpstreamShape({
		pluginTs: PLUGIN_TS.replace("EXTRA", opts.extra ?? "").replace(
			"DEFAULT_ID",
			opts.defaultExpr ?? "PRESET_AGENTS[0].presetId",
		),
		agentTs: AGENT_TS,
		presetAgentsTs: PRESETS_TS(opts.first ?? CLAUDE, opts.geminiArgs ?? `"--experimental-acp"`),
	});
}

/** Mapped paths the small sample doesn't declare, which upstreamShapeErrors reports as moved. */
const MISSING_FROM_SAMPLE = (errors: string[]) =>
	errors.filter((e) => !e.startsWith("mapped key"));

describe("I495 upstream source cross-check", () => {
	it("extracts typed paths, entry fields, presets and the default-agent expression", () => {
		const s = shape();
		expect(s.settingsPaths).toEqual([
			"presetAgents",
			"customAgents",
			"defaultAgentId",
			"debugMode",
			"exportSettings.defaultFolder",
			"exportSettings.includeAudios",
			"sessionHistoryFilters.currentVaultOnly",
		]);
		expect(s.presetEntryFields).toEqual(["id", "displayName", "command", "args", "env", "enabled", "apiKeySecretId"]);
		expect(s.presets.map((p) => p.presetId)).toEqual(["claude-code-acp", "codex-acp", "gemini-cli", "opencode"]);
		expect(s.defaultAgentIdExpr).toBe("PRESET_AGENTS[0].presetId");
		expect(MISSING_FROM_SAMPLE(upstreamShapeErrors(s, DEFAULT_SETTINGS))).toEqual([]);
	});

	it("reports a mapped key that is gone upstream", () => {
		expect(upstreamShapeErrors(shape(), DEFAULT_SETTINGS)).toContain(
			"mapped key `autoMentionActiveNote` no longer exists upstream (moved or removed)",
		);
	});

	it("fails on an unclassified typed key", () => {
		expect(MISSING_FROM_SAMPLE(upstreamShapeErrors(shape({ extra: "brandNew: string;" }), DEFAULT_SETTINGS))).toEqual([
			"unclassified key `brandNew` (upstream type)",
		]);
	});

	it("fails when a mapped preset's upstream defaults drift from Agent Console's", () => {
		const errors = MISSING_FROM_SAMPLE(upstreamShapeErrors(shape({ geminiArgs: `"--acp"` }), DEFAULT_SETTINGS));
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/upstream defaults for `gemini-cli`/);
	});

	it("fails when the first preset or the default-agent expression changes", () => {
		const reordered = MISSING_FROM_SAMPLE(
			upstreamShapeErrors(
				shape({ first: `{ presetId: "kiro-cli", defaultDisplayName: "Kiro", defaultCommand: "kiro-cli", defaultArgs: ["acp"] },${CLAUDE}` }),
				DEFAULT_SETTINGS,
			),
		);
		expect(reordered).toEqual([
			"upstream's first preset is `kiro-cli`, but UPSTREAM_DEFAULT_AGENT_ID is `claude-code-acp`",
		]);
		expect(MISSING_FROM_SAMPLE(upstreamShapeErrors(shape({ defaultExpr: `"kiro-cli"` }), DEFAULT_SETTINGS))).toEqual([
			"upstream DEFAULT_SETTINGS.defaultAgentId is `\"kiro-cli\"`, expected `PRESET_AGENTS[0].presetId`",
		]);
	});
});

/**
 * I498: a sample upstream plugin.ts that types every mapped path and gives
 * each the literal default agentClientShape.ts pins (or an override).
 */
function fullShape(override: Record<string, string> = {}) {
	const leaf = (v: unknown) => (v === undefined ? "undefined" : JSON.stringify(v));
	const top: string[] = [];
	const nested: Record<string, string[]> = {};
	const types: string[] = [];
	const nestedTypes: Record<string, string[]> = {};
	for (const m of MAPPED_PATHS) {
		const [head, sub] = m.path.split(".");
		const text = m.path in override ? override[m.path] : leaf(m.upstreamDefault);
		if (sub === undefined) {
			types.push(`${head}: unknown;`);
			if (text !== "OMIT") top.push(`${head}: ${m.path === "defaultAgentId" ? "PRESET_AGENTS[0].presetId" : text},`);
		} else {
			(nestedTypes[head] ??= []).push(`${sub}: unknown;`);
			if (text !== "OMIT") (nested[head] ??= []).push(`${sub}: ${text},`);
		}
	}
	for (const [head, t] of Object.entries(nestedTypes)) types.push(`${head}: { ${t.join(" ")} };`);
	for (const [head, v] of Object.entries(nested)) top.push(`${head}: { ${v.join(" ")} },`);
	return extractUpstreamShape({
		pluginTs: `export interface AgentClientPluginSettings { presetAgents: unknown; customAgents: unknown; ${types.join(" ")} }
const DEFAULT_SETTINGS: AgentClientPluginSettings = { ${top.join(" ")} };`,
		agentTs: AGENT_TS,
		presetAgentsTs: PRESETS_TS(CLAUDE, `"--experimental-acp"`),
	});
}

describe("I498 upstream preference defaults cross-check", () => {
	it("passes when upstream's literal defaults match the pinned ones", () => {
		const s = fullShape();
		expect(s.mappedDefaults["exportSettings.defaultFolder"]).toEqual({ readable: true, value: "Agent Client" });
		expect(s.mappedDefaults["displaySettings.fontSize"]).toEqual({ readable: true, value: null });
		expect(s.mappedDefaults.windowsWslDistribution).toEqual({ readable: true, value: undefined });
		expect(upstreamShapeErrors(s, DEFAULT_SETTINGS)).toEqual([]);
	});

	it("fails when upstream changes a default", () => {
		expect(upstreamShapeErrors(fullShape({ "exportSettings.frontmatterTag": `"ac"` }), DEFAULT_SETTINGS)).toEqual([
			"mapped key `exportSettings.frontmatterTag`: upstream default is \"ac\", but agentClientShape.ts pins \"agent-client\"; update upstreamDefault (the re-import rule depends on it)",
		]);
		expect(upstreamShapeErrors(fullShape({ windowsWslDistribution: `"Ubuntu"` }), DEFAULT_SETTINGS)).toEqual([
			"mapped key `windowsWslDistribution`: upstream default is \"Ubuntu\", but agentClientShape.ts pins undefined; update upstreamDefault (the re-import rule depends on it)",
		]);
	});

	it("fails when a default is missing or isn't a plain literal", () => {
		const errors = upstreamShapeErrors(fullShape({ nodePath: "OMIT", debugMode: "isDev()" }), DEFAULT_SETTINGS);
		expect(errors).toEqual([
			"mapped key `debugMode`: could not read a literal default from upstream DEFAULT_SETTINGS; check upstreamDefault in agentClientShape.ts by hand",
			"mapped key `nodePath`: could not read a literal default from upstream DEFAULT_SETTINGS; check upstreamDefault in agentClientShape.ts by hand",
		]);
	});
});

describe("I495 tags", () => {
	it("latest stable skips pre-releases and sorts numerically", () => {
		expect(latestStableTag(["0.9.4", "0.13.3", "0.13.10-preview.1", "0.13.10", "frc"])).toBe("0.13.10");
		expect(newestFixtureTag(["agent-client-0.10.6-legacy.json", "agent-client-0.13.3.json", "notes.md"])).toBe("0.13.3");
	});
});

describe("I495 adapter probes", () => {
	it("a mapped key the adapter doesn't read fails the probe even when the save holds the default", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		expect(raw.debugMode).toBe(false);
		// An "import" that copies everything the fixture sets except debugMode.
		const broken: RunImport = async (r) =>
			({
				...structuredClone(DEFAULT_SETTINGS),
				debugMode: false,
				defaultAgentId: r.defaultAgentId,
			}) as unknown as AgentClientPluginSettings;
		const errors = await adapterErrors("0.13.3", raw, broken, DEFAULT_SETTINGS);
		expect(errors.some((e) => e.includes("(probe debugMode=true)"))).toBe(true);
	});

	it("I498: an import that copies a preference left at upstream's default over a set-up vault fails the re-import check", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const real: RunImport = async (r, base) => {
			const app = {
				vault: { configDir: "c", adapter: { exists: async () => true, read: async () => JSON.stringify(r) } },
				secretStorage: { getSecret: () => null, setSecret: () => {}, listSecrets: () => [] },
			} as unknown as App;
			const current = structuredClone(base ?? DEFAULT_SETTINGS);
			const adapter = createAgentClientAdapter({ app, migrateKey: (_d, _f, id) => id, getCurrentSettings: () => current });
			return { ...current, ...(await adapter.apply((await adapter.preview())!)) };
		};
		expect((await adapterErrors("0.13.3", raw, real, DEFAULT_SETTINGS)).filter((e) => e.includes("re-import"))).toEqual([]);
		// The pre-I498 behavior: debugMode copied as the source has it, whatever it is.
		const copiesAtDefault: RunImport = async (r, base) => ({
			...(await real(r, base)),
			debugMode: r.debugMode === true,
		});
		const errors = await adapterErrors("0.13.3", raw, copiesAtDefault, DEFAULT_SETTINGS);
		expect(errors.some((e) => e.startsWith("0.13.3 (re-import): `debugMode`"))).toBe(true);
	});

	it("I498: an import that never carries a changed preference on re-import fails the probe runs", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const app = {
			vault: { configDir: "c", adapter: { exists: async () => true, read: async () => JSON.stringify(raw) } },
			secretStorage: { getSecret: () => null, setSecret: () => {}, listSecrets: () => [] },
		} as unknown as App;
		const real: RunImport = async (r, base) => {
			const current = structuredClone(base ?? DEFAULT_SETTINGS);
			const a = createAgentClientAdapter({
				app: { ...app, vault: { ...app.vault, adapter: { exists: async () => true, read: async () => JSON.stringify(r) } } } as unknown as App,
				migrateKey: (_d, _f, id) => id,
				getCurrentSettings: () => current,
			});
			return { ...current, ...(await a.apply((await a.preview())!)) };
		};
		// On a set-up vault, keeps the current debugMode whatever the source says.
		const neverCarries: RunImport = async (r, base) => {
			const out = await real(r, base);
			return base?.hasCompletedSetup ? { ...out, debugMode: base.debugMode } : out;
		};
		const errors = await adapterErrors("0.13.3", raw, neverCarries, DEFAULT_SETTINGS);
		expect(errors.some((e) => e.startsWith("0.13.3 (probe debugMode=true) (re-import): `debugMode`"))).toBe(true);
	});
});
