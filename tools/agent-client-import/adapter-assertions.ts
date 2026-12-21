/**
 * I495 release check, adapter part: run an upstream-shaped data.json through
 * the import and assert that every mapped key lands where agentClientShape.ts
 * says, with the value it says. Then probe each mapped key with values that
 * differ from Agent Console's defaults, so a key the adapter never reads fails
 * even when the real save left it at a default.
 *
 * `runImport` is injected (the check passes the real adapter; the unit test
 * passes a broken one to prove the probes catch it).
 */
import {
	CUSTOM_AGENT_FIELDS,
	DEFAULT_AGENT_TRANSLATION,
	IGNORED_PRESETS,
	MAPPED_PATHS,
	MAPPED_PRESETS,
	PRESET_ENTRY_FIELDS,
	UPSTREAM_DEFAULT_AGENT_ID,
	type MappedPath,
	type MappedPreset,
} from "../../src/services/import/agentClientShape";
import { resolveImportedDefaultAgentId } from "../../src/resolvers/import-agent-merge";
import { builtInAgentIds } from "../../src/services/builtin-agents";
import type { AgentClientPluginSettings } from "../../src/plugin";

type Raw = Record<string, unknown>;
/** Runs the import of `raw` over `current` (default: Agent Console's defaults, setup not complete). */
export type RunImport = (
	raw: Raw,
	current?: AgentClientPluginSettings,
) => Promise<AgentClientPluginSettings>;

/** Agent Console slots of ignored presets that have one (must stay untouched). */
const IGNORED_PRESET_SLOTS: Readonly<Record<string, keyof AgentClientPluginSettings>> = {
	"kiro-cli": "kiro",
	"antigravity-cli": "antigravity",
};

const PRESET_FIELD_PROBES: Readonly<Record<string, readonly unknown[]>> = {
	displayName: ["Probe A", "Probe B"],
	command: ["/probe/a", "/probe/b"],
	args: [["--probe-a"], ["--probe-b"]],
	env: [[{ key: "PROBE", value: "a" }], [{ key: "PROBE", value: "b" }]],
	apiKeySecretId: ["probe-key-a", "probe-key-b"],
};
const PLAINTEXT_PROBES = ["plain-a", "plain-b"];

const isObj = (v: unknown): v is Raw =>
	typeof v === "object" && v !== null && !Array.isArray(v);

function get(o: unknown, path: string): unknown {
	return path.split(".").reduce<unknown>((cur, k) => (isObj(cur) ? cur[k] : undefined), o);
}

function set(o: Raw, path: string, value: unknown): void {
	const keys = path.split(".");
	let cur: Raw = o;
	for (const k of keys.slice(0, -1)) {
		if (!isObj(cur[k])) cur[k] = {};
		cur = cur[k] as Raw;
	}
	cur[keys[keys.length - 1]] = value;
}

function has(o: unknown, path: string): boolean {
	const keys = path.split(".");
	const parent = keys.length > 1 ? get(o, keys.slice(0, -1).join(".")) : o;
	return isObj(parent) && keys[keys.length - 1] in parent;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Where a mapped preset's source entry lives in this file, if anywhere. */
function entryPath(raw: Raw, presetId: string, p: MappedPreset): string | null {
	if (isObj(raw.presetAgents) && isObj(raw.presetAgents[presetId])) {
		return `presetAgents.${presetId}`;
	}
	if (p.legacyKey && isObj(raw[p.legacyKey])) return p.legacyKey;
	return null;
}

/** The value Agent Console should hold for a mapped preset field. */
function expectedPresetField(
	field: string,
	value: unknown,
	p: MappedPreset,
	defaults: AgentClientPluginSettings,
): unknown {
	const slot = defaults[p.slot] as unknown as Raw;
	if (field === "args" && Array.isArray(value) && value.length === 0) return slot.args;
	return value;
}

function expectedDefaultAgent(
	raw: Raw,
	merged: AgentClientPluginSettings,
	defaults: AgentClientPluginSettings,
): string {
	const sourceCustomIds = Array.isArray(raw.customAgents)
		? raw.customAgents.map((a) => (isObj(a) && typeof a.id === "string" ? a.id : ""))
		: [];
	return resolveImportedDefaultAgentId({
		sourceId:
			(typeof raw.defaultAgentId === "string" && raw.defaultAgentId) ||
			(typeof raw.activeAgentId === "string" ? raw.activeAgentId : ""),
		currentId: defaults.defaultAgentId,
		available: [...builtInAgentIds(defaults), ...merged.customAgents.map((a) => a.id)],
		setupCompleted: defaults.hasCompletedSetup === true,
		upstreamDefaultId: UPSTREAM_DEFAULT_AGENT_ID,
		consoleDefaultId: defaults.defaultAgentId,
		translate: DEFAULT_AGENT_TRANSLATION,
		sourceCustomIds,
	}).id;
}

/**
 * I498: a set-up vault whose every mapped preference differs from upstream's
 * default (each path's last probe value).
 */
function setUpVault(defaults: AgentClientPluginSettings): AgentClientPluginSettings {
	const s = structuredClone(defaults) as unknown as Raw;
	s.hasCompletedSetup = true;
	for (const mp of MAPPED_PATHS) {
		if (mp.path === "defaultAgentId") continue;
		set(s, mp.target, mp.probes[mp.probes.length - 1]);
	}
	return s as unknown as AgentClientPluginSettings;
}

/**
 * I498: a re-import over a set-up vault writes a mapped preference only when
 * the source has it at a value other than upstream's default.
 */
async function checkReimport(
	label: string,
	raw: Raw,
	runImport: RunImport,
	defaults: AgentClientPluginSettings,
	probed?: MappedPath,
): Promise<string[]> {
	const errors: string[] = [];
	const current = setUpVault(defaults);
	// The probed path's current value is upstream's default, which always
	// differs from the probe, so "a changed value isn't carried" fails.
	if (probed && probed.path !== "defaultAgentId") {
		set(current as unknown as Raw, probed.target, probed.upstreamDefault);
	}
	const merged = (await runImport(structuredClone(raw), structuredClone(current))) as unknown as Raw;
	for (const mp of MAPPED_PATHS) {
		if (mp.path === "defaultAgentId") continue;
		const changed = has(raw, mp.path) && !same(get(raw, mp.path), mp.upstreamDefault);
		const expected = changed ? get(raw, mp.path) : get(current, mp.target);
		const actual = get(merged, mp.target);
		if (!same(actual, expected)) {
			errors.push(
				`${label} (re-import): \`${mp.path}\` = ${JSON.stringify(get(raw, mp.path))} (upstream default ${JSON.stringify(mp.upstreamDefault)}) should leave \`${mp.target}\` as ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
			);
		}
	}
	return errors;
}

/** One check of a raw file: every mapped key present lands as expected. */
async function checkOnce(
	label: string,
	raw: Raw,
	runImport: RunImport,
	defaults: AgentClientPluginSettings,
	probed?: MappedPath,
): Promise<string[]> {
	const errors: string[] = await checkReimport(label, raw, runImport, defaults, probed);
	const merged = await runImport(structuredClone(raw));
	const m = merged as unknown as Raw;

	for (const mp of MAPPED_PATHS) {
		if (!has(raw, mp.path)) continue;
		const expected =
			mp.path === "defaultAgentId"
				? expectedDefaultAgent(raw, merged, defaults)
				: get(raw, mp.path);
		const actual = get(m, mp.target);
		if (!same(actual, expected)) {
			errors.push(
				`${label}: \`${mp.path}\` = ${JSON.stringify(get(raw, mp.path))} should land on \`${mp.target}\` as ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
			);
		}
	}

	for (const [presetId, p] of Object.entries(MAPPED_PRESETS)) {
		const at = entryPath(raw, presetId, p);
		if (!at) continue;
		const entry = get(raw, at) as Raw;
		const slot = m[p.slot] as Raw;
		for (const field of PRESET_ENTRY_FIELDS.mapped) {
			if (!(field in entry)) continue;
			if (field === "apiKeySecretId" && !p.keyed) continue;
			if (field === "apiKeySecretId" && !entry[field] && entry.apiKey) continue;
			const expected = expectedPresetField(field, entry[field], p, defaults);
			if (!same(slot[field], expected)) {
				errors.push(
					`${label}: \`${at}.${field}\` = ${JSON.stringify(entry[field])} should land on \`${p.slot}.${field}\`, got ${JSON.stringify(slot[field])}`,
				);
			}
		}
		if (p.keyed && typeof entry.apiKey === "string" && entry.apiKey.trim() && !entry.apiKeySecretId) {
			if (slot.apiKeySecretId !== p.plaintextSecretId) {
				errors.push(
					`${label}: plaintext \`${at}.apiKey\` should become \`${p.slot}.apiKeySecretId\` = ${p.plaintextSecretId}, got ${JSON.stringify(slot.apiKeySecretId)}`,
				);
			}
		}
	}

	for (const [presetId, slotKey] of Object.entries(IGNORED_PRESET_SLOTS)) {
		if (!(presetId in IGNORED_PRESETS)) continue;
		if (!same(m[slotKey], (defaults as unknown as Raw)[slotKey])) {
			errors.push(`${label}: ignored preset \`${presetId}\` changed Agent Console's \`${slotKey}\``);
		}
	}

	if (Array.isArray(raw.customAgents)) {
		const builtIns = new Set(builtInAgentIds(defaults));
		for (const src of raw.customAgents) {
			if (!isObj(src) || typeof src.id !== "string" || builtIns.has(src.id)) continue;
			const got = merged.customAgents.find((a) => a.id === src.id) as unknown as Raw | undefined;
			if (!got) {
				errors.push(`${label}: custom agent \`${src.id}\` was not imported`);
				continue;
			}
			for (const field of CUSTOM_AGENT_FIELDS.mapped) {
				if (!(field in src)) continue;
				if (!same(got[field], src[field])) {
					errors.push(
						`${label}: custom agent \`${src.id}\` field \`${field}\` = ${JSON.stringify(src[field])}, got ${JSON.stringify(got[field])}`,
					);
				}
			}
		}
	}
	return errors;
}

/**
 * Check a fixture as saved, then once per probe value of every mapped key
 * present in it.
 */
export async function adapterErrors(
	name: string,
	fixture: Raw,
	runImport: RunImport,
	defaults: AgentClientPluginSettings,
): Promise<string[]> {
	const errors = await checkOnce(name, fixture, runImport, defaults);

	// Every mapped path is probed, present in the save or not, so an optional
	// key no fixture holds (windowsWslDistribution) is still checked.
	for (const mp of MAPPED_PATHS) {
		for (const probe of mp.probes) {
			if (same(probe, get(defaults, mp.target))) {
				errors.push(`probe for \`${mp.path}\` equals Agent Console's default; fix agentClientShape.ts`);
				continue;
			}
			if (mp.path !== "defaultAgentId" && same(probe, mp.upstreamDefault)) {
				errors.push(`probe for \`${mp.path}\` equals upstream's default; fix agentClientShape.ts`);
				continue;
			}
			const copy = structuredClone(fixture);
			set(copy, mp.path, probe);
			errors.push(...(await checkOnce(`${name} (probe ${mp.path}=${JSON.stringify(probe)})`, copy, runImport, defaults, mp)));
		}
	}

	for (const [presetId, p] of Object.entries(MAPPED_PRESETS)) {
		const at = entryPath(fixture, presetId, p);
		if (!at) continue;
		const entry = get(fixture, at) as Raw;
		for (const field of PRESET_ENTRY_FIELDS.mapped) {
			if (!(field in entry)) continue;
			if (field === "apiKeySecretId" && !p.keyed) continue;
			for (const probe of PRESET_FIELD_PROBES[field]) {
				const copy = structuredClone(fixture);
				set(copy, `${at}.${field}`, probe);
				errors.push(...(await checkOnce(`${name} (probe ${at}.${field})`, copy, runImport, defaults)));
			}
		}
		if (p.keyed && "apiKey" in entry && !entry.apiKeySecretId) {
			for (const probe of PLAINTEXT_PROBES) {
				const copy = structuredClone(fixture);
				set(copy, `${at}.apiKey`, probe);
				errors.push(...(await checkOnce(`${name} (probe ${at}.apiKey)`, copy, runImport, defaults)));
			}
		}
	}

	if (Array.isArray(fixture.customAgents) && fixture.customAgents.length > 0) {
		for (const field of ["displayName", "command", "args", "env"] as const) {
			for (const probe of PRESET_FIELD_PROBES[field]) {
				const copy = structuredClone(fixture);
				const first = (copy.customAgents as Raw[])[0];
				if (!isObj(first)) continue;
				first[field] = probe;
				errors.push(...(await checkOnce(`${name} (probe customAgents[0].${field})`, copy, runImport, defaults)));
			}
		}
	}
	return errors;
}
