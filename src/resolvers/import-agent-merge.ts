/**
 * I495: pure decisions for importing agents from another plugin's settings
 * over the user's current Agent Console settings.
 *
 * The rule is "only write what the source actually set": a field the source
 * left at Agent Console's default never overwrites the user's value, and a
 * built-in agent the source left wholly at defaults is not imported at all.
 */
import type { AgentEnvVar, BaseAgentSettings } from "../types/agent";

/** Agent fields an import may set. `apiKeySecretId` only on keyed slots. */
export type ImportableAgentField =
	| "displayName"
	| "command"
	| "args"
	| "env"
	| "apiKeySecretId";

/** The importable subset of a normalized agent entry. */
export interface ImportableAgent {
	displayName: string;
	command: string;
	args: string[];
	env: AgentEnvVar[];
	apiKeySecretId?: string;
}

function sameArgs(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameEnv(
	a: readonly AgentEnvVar[],
	b: readonly AgentEnvVar[],
): boolean {
	return (
		a.length === b.length &&
		a.every((v, i) => v.key === b[i].key && v.value === b[i].value)
	);
}

/**
 * Fields of a normalized source agent that differ from Agent Console's
 * defaults. Values are compared after normalization (the normalizer already
 * gave empty args their preset defaults): strings exactly, args and env
 * element by element in order. A non-empty legacy plaintext key counts as
 * setting `apiKeySecretId`. `defaultWorkingDirectory` is never a source field:
 * no upstream version has a per-agent working directory.
 */
export function sourceSetFields(
	source: ImportableAgent,
	defaults: ImportableAgent,
	hasPlaintextKey: boolean,
): ImportableAgentField[] {
	const fields: ImportableAgentField[] = [];
	if (source.displayName !== defaults.displayName) fields.push("displayName");
	if (source.command !== defaults.command) fields.push("command");
	if (!sameArgs(source.args, defaults.args)) fields.push("args");
	if (!sameEnv(source.env, defaults.env)) fields.push("env");
	if (
		"apiKeySecretId" in defaults &&
		((source.apiKeySecretId ?? "") !== (defaults.apiKeySecretId ?? "") ||
			hasPlaintextKey)
	) {
		fields.push("apiKeySecretId");
	}
	return fields;
}

/** `{ ...current, ...pick(source, fields) }`, so everything else stays the user's. */
export function mergeImportedAgent<T extends BaseAgentSettings>(
	current: T,
	source: ImportableAgent,
	fields: readonly ImportableAgentField[],
): T {
	const next = { ...current } as T & Record<string, unknown>;
	for (const field of fields) {
		const value = source[field];
		(next as Record<string, unknown>)[field] = Array.isArray(value)
			? value.map((v: unknown) =>
					typeof v === "object" && v !== null ? { ...v } : v,
				)
			: value;
	}
	return next;
}

/**
 * Custom agents merged by id.
 * - A source agent whose id is an Agent Console built-in id is skipped: the
 *   built-in always wins lookup, so the entry could never be reached.
 * - A source agent whose id the user already has updates that entry's
 *   displayName, command, args and env; an empty source args or env keeps the
 *   current value (upstream saves `[]` for fields never set). Every other field
 *   (working directory, fork-only fields) stays the current entry's.
 * - A new id is appended as the source has it.
 * - Current custom agents the source lacks are kept.
 * `importedCount` is the number of source agents added or updated.
 */
export function mergeImportedCustomAgents<T extends BaseAgentSettings>(
	current: readonly T[],
	source: readonly BaseAgentSettings[],
	builtInIds: readonly string[],
): { agents: T[]; importedCount: number } {
	const reserved = new Set(builtInIds);
	const agents = current.map((a) => ({ ...a }));
	let importedCount = 0;
	for (const src of source) {
		if (reserved.has(src.id)) continue;
		importedCount += 1;
		const index = agents.findIndex((a) => a.id === src.id);
		if (index === -1) {
			// I536: an import never turns Auto-allow on; the user sets it per
			// agent in Agent Console.
			const added = { ...src } as BaseAgentSettings & { autoAllowPermissions?: boolean };
			delete added.autoAllowPermissions;
			agents.push(added as T);
			continue;
		}
		const cur = agents[index];
		agents[index] = {
			...cur,
			displayName: src.displayName,
			command: src.command,
			args: src.args.length > 0 ? [...src.args] : cur.args,
			env: src.env.length > 0 ? src.env.map((e) => ({ ...e })) : cur.env,
		};
	}
	return { agents, importedCount };
}

export interface ImportedDefaultInput {
	/** Raw source id (`defaultAgentId || activeAgentId`), never the normalized one. */
	sourceId: string;
	/** The user's current default. */
	currentId: string;
	/** Agent ids available after the merge: built-ins, then merged custom agents. */
	available: readonly string[];
	/** Current `hasCompletedSetup`. */
	setupCompleted: boolean;
	/**
	 * The source plugin's own default id. Treated as unset once setup is
	 * complete, or before it when the current default isn't Agent Console's
	 * (I498: the same rule as other preferences).
	 */
	upstreamDefaultId: string;
	/** Agent Console's own default id. */
	consoleDefaultId: string;
	/** Source id → Agent Console id, applied unless a source custom agent owns the source id. */
	translate: Readonly<Record<string, string>>;
	/** Ids of the source's custom agents (before merge). */
	sourceCustomIds: readonly string[];
}

/**
 * The default agent an import leaves. `fromSource` is true only when the
 * source's own choice is used; then the caller writes it. Otherwise the current
 * default stays, unless it is no longer available, in which case the first
 * available id is used (the `ensureDefaultAgentId` fallback).
 */
export function resolveImportedDefaultAgentId(input: ImportedDefaultInput): {
	id: string;
	fromSource: boolean;
} {
	const { sourceId, currentId, available, setupCompleted } = input;
	const unset =
		!sourceId ||
		(sourceId === input.upstreamDefaultId &&
			(setupCompleted || currentId !== input.consoleDefaultId));
	if (!unset) {
		const translated =
			sourceId in input.translate &&
			!input.sourceCustomIds.includes(sourceId)
				? input.translate[sourceId]
				: sourceId;
		if (available.includes(translated)) {
			return { id: translated, fromSource: true };
		}
	}
	if (available.includes(currentId))
		return { id: currentId, fromSource: false };
	return { id: available[0] ?? currentId, fromSource: false };
}

export interface ImportedPreferenceInput {
	/** The source file has the key. */
	present: boolean;
	/** Agent Console accepts the value as is (the normalizer kept it). */
	valid: boolean;
	/** The raw source value equals the source plugin's own default. */
	atUpstreamDefault: boolean;
	/** Current `hasCompletedSetup`. */
	setupCompleted: boolean;
	/** The user's current value still equals Agent Console's default. */
	currentAtConsoleDefault: boolean;
}

/**
 * I498: whether an import writes one top-level preference. A missing or
 * invalid source value is never written. A value the source changed from its
 * own default is written. A value the source left at its default is written
 * only before setup is complete and only over a value the user hasn't changed
 * in Agent Console, so a first import keeps an Agent Client user's setup and a
 * re-import never resets the user's preferences.
 */
export function carryImportedPreference(input: ImportedPreferenceInput): boolean {
	if (!input.present || !input.valid) return false;
	if (!input.atUpstreamDefault) return true;
	return !input.setupCompleted && input.currentAtConsoleDefault;
}

/**
 * I498: a source key id this vault's keychain lacks never replaces a current
 * key id the keychain has. Otherwise the source id lands (and the preview
 * flags it "needs re-link").
 */
export function keepCurrentKeyLink(input: {
	sourceId: string;
	sourceInKeychain: boolean;
	currentId: string;
	currentInKeychain: boolean;
}): boolean {
	return (
		input.sourceId !== "" &&
		!input.sourceInKeychain &&
		input.currentId !== "" &&
		input.currentInKeychain
	);
}
