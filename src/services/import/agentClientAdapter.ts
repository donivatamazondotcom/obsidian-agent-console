import type { App } from "obsidian";
import type { AgentClientPluginSettings } from "../../plugin";
import {
	DEFAULT_SETTINGS,
	normalizeRawSettings,
	obj,
	str,
	type MigrateKeyFn,
} from "../settings-normalizer";
import { builtInAgentIds } from "../builtin-agents";
import {
	carryImportedPreference,
	keepCurrentKeyLink,
	mergeImportedAgent,
	mergeImportedCustomAgents,
	resolveImportedDefaultAgentId,
	sourceSetFields,
	type ImportableAgent,
	type ImportableAgentField,
} from "../../resolvers/import-agent-merge";
import {
	DEFAULT_AGENT_TRANSLATION,
	MAPPED_PATHS,
	MAPPED_PRESETS,
	UPSTREAM_DEFAULT_AGENT_ID,
	type MappedPreset,
} from "./agentClientShape";
import type {
	ImportAgentPreview,
	ImportPreview,
	ImportSource,
} from "./ImportSource";

const SOURCE_ID = "agent-client";
const SOURCE_DISPLAY = "Agent Client";

export interface AgentClientAdapterDeps {
	app: App;
	/**
	 * Real key migrator used by apply() — inject the plugin's
	 * migrateLegacyApiKey (writes plaintext → secretStorage, collision-safe;
	 * returns an existing apiKeySecretId unchanged).
	 */
	migrateKey: MigrateKeyFn;
	/** Defaults to DEFAULT_SETTINGS; overridable for tests. */
	defaults?: AgentClientPluginSettings;
	/**
	 * The settings the import merges over (I495). Read on every preview and
	 * apply, never cached. Defaults to `defaults` when absent.
	 */
	getCurrentSettings?: () => AgentClientPluginSettings;
	/**
	 * I498: settles once first-run onboarding has written its detected
	 * default. Awaited before preview and apply read current settings.
	 */
	waitForFirstRunDefault?: () => Promise<void>;
}

type Slot = MappedPreset["slot"];

/** One resolved built-in from the source file. */
interface SourceAgent {
	presetId: string;
	preset: MappedPreset;
	/** The raw entry the source holds for this agent ({} when none). */
	entry: Record<string, unknown>;
}

type Raw = Record<string, unknown>;

/** Value at a dotted path, and whether the last key is present in its parent. */
function lookup(o: unknown, path: string): { present: boolean; value: unknown } {
	const keys = path.split(".");
	let cur: unknown = o;
	for (const k of keys.slice(0, -1)) cur = obj(cur)?.[k];
	const parent = obj(cur);
	const leaf = keys[keys.length - 1];
	return parent && leaf in parent
		? { present: true, value: parent[leaf] }
		: { present: false, value: undefined };
}

const sameValue = (a: unknown, b: unknown) =>
	JSON.stringify(a) === JSON.stringify(b);

/** A top-level preference the import writes (I498). */
interface CarriedPreference {
	/** Dotted Agent Console path: `key` or `exportSettings.key` etc. */
	target: string;
	value: unknown;
}

/**
 * Import source for the upstream RAIT-09 "agent-client" plugin. Reads
 * `<configDir>/plugins/agent-client/data.json` via the adapter API (not the
 * Vault note API — the file lives under .obsidian).
 *
 * Agent Client 0.12+ keeps built-in agents in `presetAgents[presetId]`; older
 * versions in top-level `claude` / `codex` / `gemini` (I495). Each built-in is
 * read in upstream's own order: `presetAgents[presetId]`, then the legacy key.
 * Only what the source set is written over the current settings.
 */
export function createAgentClientAdapter(
	deps: AgentClientAdapterDeps,
): ImportSource {
	const { app, migrateKey } = deps;
	const defaults = deps.defaults ?? DEFAULT_SETTINGS;
	const current = () => deps.getCurrentSettings?.() ?? defaults;
	const sourcePath = `${app.vault.configDir}/plugins/${SOURCE_ID}/data.json`;

	async function readRaw(): Promise<Record<string, unknown> | null> {
		try {
			if (!(await app.vault.adapter.exists(sourcePath))) return null;
			const parsed: unknown = JSON.parse(
				await app.vault.adapter.read(sourcePath),
			);
			return obj(parsed);
		} catch {
			// Fail soft: missing / unreadable / malformed must never throw into
			// first-run. Treat as "no source".
			return null;
		}
	}

	function sourceAgents(raw: Record<string, unknown>): SourceAgent[] {
		const presets = obj(raw.presetAgents) ?? {};
		return Object.entries(MAPPED_PRESETS).map(([presetId, preset]) => ({
			presetId,
			preset,
			entry:
				obj(presets[presetId]) ??
				(preset.legacyKey ? obj(raw[preset.legacyKey]) : null) ??
				{},
		}));
	}

	/**
	 * The raw file with each mapped built-in replaced by its resolved entry, so
	 * the shared normalizer (which reads `raw.claude` etc.) sees the right one.
	 */
	function sourceView(
		raw: Record<string, unknown>,
		agents: SourceAgent[],
	): Record<string, unknown> {
		const view: Record<string, unknown> = { ...raw };
		for (const { preset, entry } of agents) view[preset.slot] = entry;
		return view;
	}

	function importable(
		s: AgentClientPluginSettings,
		slot: Slot,
		keyed: boolean,
	): ImportableAgent {
		const a = s[slot] as ImportableAgent;
		const out: ImportableAgent = {
			displayName: a.displayName,
			command: a.command,
			args: a.args,
			env: a.env,
		};
		if (keyed) out.apiKeySecretId = a.apiKeySecretId ?? "";
		return out;
	}

	interface Plan {
		agents: {
			source: SourceAgent;
			fields: ImportableAgentField[];
			plaintext: string;
			/** I498: the source key id isn't in this keychain; the current working link stays. */
			keptKey: boolean;
		}[];
		preferences: CarriedPreference[];
		normalized: AgentClientPluginSettings;
		customAgents: AgentClientPluginSettings["customAgents"];
		customAgentCount: number;
		defaultAgent: { id: string; fromSource: boolean };
		currentDefault: string;
	}

	const inKeychain = (id: string) =>
		id !== "" && app.secretStorage.getSecret(id) !== null;

	function plan(raw: Record<string, unknown>, keyFn: MigrateKeyFn): Plan {
		const cur = current();
		const agents = sourceAgents(raw);
		const normalized = normalizeRawSettings(
			sourceView(raw, agents),
			defaults,
			keyFn,
		);
		const configured = agents
			.map((source) => {
				const plaintext = str(source.entry.apiKey, "").trim();
				const keyed = source.preset.keyed;
				let fields = sourceSetFields(
					importable(normalized, source.preset.slot, keyed),
					importable(defaults, source.preset.slot, keyed),
					keyed && plaintext.length > 0,
				);
				const sourceKeyId = str(source.entry.apiKeySecretId, "");
				const currentKeyId = keyed
					? ((cur[source.preset.slot] as ImportableAgent)
							.apiKeySecretId ?? "")
					: "";
				const keptKey =
					keyed &&
					fields.includes("apiKeySecretId") &&
					keepCurrentKeyLink({
						sourceId: sourceKeyId,
						sourceInKeychain: inKeychain(sourceKeyId),
						currentId: currentKeyId,
						currentInKeychain: inKeychain(currentKeyId),
					});
				if (keptKey) fields = fields.filter((f) => f !== "apiKeySecretId");
				return { source, fields, plaintext, keptKey };
			})
			.filter((a) => a.fields.length > 0);

		const builtIns = builtInAgentIds(defaults);
		const merged = mergeImportedCustomAgents(
			cur.customAgents,
			normalized.customAgents,
			builtIns,
		);
		const sourceCustomIds = Array.isArray(raw.customAgents)
			? raw.customAgents.map((a) => str(obj(a)?.id, "").trim())
			: [];
		const defaultAgent = resolveImportedDefaultAgentId({
			sourceId: str(raw.defaultAgentId, "") || str(raw.activeAgentId, ""),
			currentId: cur.defaultAgentId,
			available: [...builtIns, ...merged.agents.map((a) => a.id)],
			setupCompleted: cur.hasCompletedSetup === true,
			upstreamDefaultId: UPSTREAM_DEFAULT_AGENT_ID,
			consoleDefaultId: defaults.defaultAgentId,
			translate: DEFAULT_AGENT_TRANSLATION,
			sourceCustomIds,
		});
		const setupCompleted = cur.hasCompletedSetup === true;
		const preferences: CarriedPreference[] = [];
		for (const mp of MAPPED_PATHS) {
			if (mp.path === "defaultAgentId") continue; // its own rule, above
			const src = lookup(raw, mp.path);
			const value = lookup(normalized, mp.target).value;
			const carry = carryImportedPreference({
				present: src.present,
				valid: sameValue(value, src.value),
				atUpstreamDefault: sameValue(src.value, mp.upstreamDefault),
				setupCompleted,
				currentAtConsoleDefault: sameValue(
					lookup(cur, mp.target).value,
					lookup(defaults, mp.target).value,
				),
			});
			if (carry) preferences.push({ target: mp.target, value });
		}
		return {
			agents: configured,
			preferences,
			normalized,
			customAgents: merged.agents,
			customAgentCount: merged.importedCount,
			defaultAgent,
			currentDefault: cur.defaultAgentId,
		};
	}

	function keyStatusOf(
		entry: Record<string, unknown>,
		keyed: boolean,
	): ImportAgentPreview["keyStatus"] {
		if (!keyed) return "none";
		const secretId = str(entry.apiKeySecretId, "");
		if (secretId) {
			return app.secretStorage.getSecret(secretId) === null
				? "needs-relink"
				: "by-reference";
		}
		return str(entry.apiKey, "").trim() ? "will-migrate-plaintext" : "none";
	}

	return {
		id: SOURCE_ID,
		displayName: SOURCE_DISPLAY,

		async detect(): Promise<boolean> {
			return (await readRaw()) !== null;
		},

		async preview(): Promise<ImportPreview | null> {
			const raw = await readRaw();
			if (!raw) return null;
			await deps.waitForFirstRunDefault?.();
			// Dry normalization (identity key migrator — no secret writes).
			const dryKey: MigrateKeyFn = (_d, _f, currentId) => currentId;
			const p = plan(raw, dryKey);
			return {
				sourceId: SOURCE_ID,
				sourceDisplayName: SOURCE_DISPLAY,
				agents: p.agents.map(({ source, keptKey }) => {
					const n = p.normalized[source.preset.slot];
					return {
						key: source.preset.slot,
						displayName: n.displayName,
						command: n.command,
						// I498: the current key stays.
						keyStatus: keptKey
							? "kept"
							: keyStatusOf(source.entry, source.preset.keyed),
					};
				}),
				customAgentCount: p.customAgentCount,
				defaultAgentId: p.defaultAgent.id,
				raw,
			};
		},

		async apply(
			preview: ImportPreview,
		): Promise<Partial<AgentClientPluginSettings>> {
			// Re-plan with the REAL key migrator (writes plaintext → secretStorage,
			// collision-safe; ports apiKeySecretId by reference) and the settings
			// current now. Migration runs only for agents that are then merged.
			// Backstop: preview() already waited on the same promise, so this
			// only matters for a caller that applies without a fresh preview.
			await deps.waitForFirstRunDefault?.();
			const p = plan(preview.raw, migrateKey);
			const cur = current();
			const s = p.normalized;
			const slice: Partial<AgentClientPluginSettings> = {
				customAgents: p.customAgents,
			};
			// I498: only the preferences the source set. A nested object is
			// written whole (the caller merges shallowly), the user's other
			// leaves kept.
			const out = slice as Raw;
			for (const { target, value } of p.preferences) {
				const [head, leaf] = target.split(".");
				if (leaf === undefined) {
					out[head] = value;
					continue;
				}
				const nested = obj(out[head]) ?? {
					...(cur as unknown as Raw)[head] as Raw,
				};
				nested[leaf] = value;
				out[head] = nested;
			}
			for (const { source, fields } of p.agents) {
				const slot = source.preset.slot;
				const merged = mergeImportedAgent(
					cur[slot],
					importable(s, slot, source.preset.keyed),
					fields,
				);
				(slice as Record<string, unknown>)[slot] = merged;
			}
			const available = [
				...builtInAgentIds(defaults),
				...p.customAgents.map((a) => a.id),
			];
			if (
				p.defaultAgent.fromSource ||
				!available.includes(cur.defaultAgentId)
			) {
				slice.defaultAgentId = p.defaultAgent.id;
			}
			return slice;
		},
	};
}
