/**
 * I495 release check, pure part: classify every key of an upstream Agent Client
 * save or of upstream's settings types against src/services/import/agentClientShape.ts.
 * Used by check-upstream.check.ts (`npm run check:agent-client-import`).
 */
import ts from "typescript";
import {
	AGENT_CONTAINERS,
	CUSTOM_AGENT_FIELDS,
	IGNORED_PATHS,
	IGNORED_PRESETS,
	LEGACY_AGENT_FIELDS,
	LEGACY_KEYS,
	MAPPED_PATHS,
	MAPPED_PRESETS,
	NESTED_CONTAINERS,
	PRESET_ENTRY_FIELDS,
	UPSTREAM_DEFAULT_AGENT_ID,
	type MappedPreset,
} from "../../src/services/import/agentClientShape";

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

const mappedPathSet = new Set(MAPPED_PATHS.map((m) => m.path));
const presetFieldSet = new Set<string>([
	...PRESET_ENTRY_FIELDS.mapped,
	...Object.keys(PRESET_ENTRY_FIELDS.ignored),
]);
const legacyAgentFieldSet = new Set<string>([
	...presetFieldSet,
	...Object.keys(LEGACY_AGENT_FIELDS),
]);
const customFieldSet = new Set<string>([
	...CUSTOM_AGENT_FIELDS.mapped,
	...Object.keys(CUSTOM_AGENT_FIELDS.ignored),
]);
const knownPresetIds = new Set([
	...Object.keys(MAPPED_PRESETS),
	...Object.keys(IGNORED_PRESETS),
]);
const legacyAgentKeys = new Set(
	Object.values(MAPPED_PRESETS)
		.map((p) => p.legacyKey)
		.filter((k): k is NonNullable<typeof k> => !!k),
);

function isIgnoredPath(path: string): boolean {
	return Object.keys(IGNORED_PATHS).some(
		(p) => path === p || path.startsWith(`${p}.`),
	);
}

/** Classify one non-agent dotted path; returns an error string or null. */
function classifyPath(path: string): string | null {
	if (mappedPathSet.has(path) || isIgnoredPath(path)) return null;
	if (path in LEGACY_KEYS) return null;
	return `unclassified key \`${path}\``;
}

/**
 * Every key of a saved data.json that agentClientShape.ts doesn't list.
 * Walks top-level keys, nested objects, each `presetAgents.<id>` entry and its
 * fields, legacy agent objects and each `customAgents[]` entry's fields.
 * `env[]` entries are part of the mapped `env` field and aren't walked.
 */
export function unclassifiedFixtureKeys(raw: Record<string, unknown>): string[] {
	const errors: string[] = [];
	for (const [key, value] of Object.entries(raw)) {
		if (key === "presetAgents") {
			if (!isObj(value)) continue;
			for (const [id, entry] of Object.entries(value)) {
				if (!knownPresetIds.has(id)) {
					errors.push(`unclassified preset id \`presetAgents.${id}\``);
					continue;
				}
				if (!isObj(entry)) continue;
				for (const field of Object.keys(entry)) {
					if (!presetFieldSet.has(field)) {
						errors.push(`unclassified preset field \`presetAgents.${id}.${field}\``);
					}
				}
			}
			continue;
		}
		if (key === "customAgents") {
			if (!Array.isArray(value)) continue;
			value.forEach((entry, i) => {
				if (!isObj(entry)) return;
				for (const field of Object.keys(entry)) {
					if (!customFieldSet.has(field)) {
						errors.push(`unclassified custom agent field \`customAgents[${i}].${field}\``);
					}
				}
			});
			continue;
		}
		if (legacyAgentKeys.has(key as "claude")) {
			if (!isObj(value)) continue;
			for (const field of Object.keys(value)) {
				if (!legacyAgentFieldSet.has(field)) {
					errors.push(`unclassified legacy agent field \`${key}.${field}\``);
				}
			}
			continue;
		}
		if ((NESTED_CONTAINERS as readonly string[]).includes(key) && isObj(value)) {
			for (const child of Object.keys(value)) {
				const e = classifyPath(`${key}.${child}`);
				if (e) errors.push(e);
			}
			continue;
		}
		const e = classifyPath(key);
		if (e) errors.push(e);
	}
	return errors;
}

// ---------------------------------------------------------------------------
// Upstream source (TypeScript AST)
// ---------------------------------------------------------------------------

export interface UpstreamPreset {
	presetId: string;
	defaultDisplayName: string;
	defaultCommand: string;
	defaultArgs: string[];
}

export interface UpstreamShape {
	/** Dotted leaf paths of `AgentClientPluginSettings` (type literals expanded). */
	settingsPaths: string[];
	/** Fields of `PresetAgentUserSettings` (with `BaseAgentSettings`). */
	presetEntryFields: string[];
	/** Fields of `BaseAgentSettings` (custom agents). */
	customAgentFields: string[];
	/** `PRESET_AGENTS` in registry order. */
	presets: UpstreamPreset[];
	/** Source text of `DEFAULT_SETTINGS.defaultAgentId`. */
	defaultAgentIdExpr: string | null;
}

function propName(name: ts.PropertyName): string {
	return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : name.getText();
}

function interfaceMembers(
	file: ts.SourceFile,
	name: string,
): ts.NodeArray<ts.TypeElement> | null {
	let found: ts.InterfaceDeclaration | null = null;
	file.forEachChild((n) => {
		if (ts.isInterfaceDeclaration(n) && n.name.text === name) found = n;
	});
	return found ? (found as ts.InterfaceDeclaration).members : null;
}

function leafPaths(members: ts.NodeArray<ts.TypeElement>, prefix: string): string[] {
	const out: string[] = [];
	for (const m of members) {
		if (!ts.isPropertySignature(m) || !m.name) continue;
		const path = prefix ? `${prefix}.${propName(m.name)}` : propName(m.name);
		if (m.type && ts.isTypeLiteralNode(m.type)) {
			out.push(...leafPaths(m.type.members, path));
		} else {
			out.push(path);
		}
	}
	return out;
}

function stringOf(e: ts.Expression | undefined): string | null {
	return e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;
}

function findVariable(file: ts.SourceFile, name: string): ts.Expression | null {
	let init: ts.Expression | null = null;
	const visit = (n: ts.Node) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) {
			init = n.initializer ?? null;
		}
		n.forEachChild(visit);
	};
	visit(file);
	return init;
}

function unwrap(e: ts.Expression): ts.Expression {
	let cur = e;
	while (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur)) {
		cur = cur.expression;
	}
	return cur;
}

/** Parse upstream's settings shape from the three source files at a tag. */
export function extractUpstreamShape(src: {
	pluginTs: string;
	agentTs: string;
	presetAgentsTs: string;
}): UpstreamShape {
	const parse = (name: string, text: string) =>
		ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
	const plugin = parse("plugin.ts", src.pluginTs);
	const agent = parse("agent.ts", src.agentTs);
	const presetsFile = parse("preset-agents.ts", src.presetAgentsTs);

	const settings = interfaceMembers(plugin, "AgentClientPluginSettings");
	const base = interfaceMembers(agent, "BaseAgentSettings");
	const preset = interfaceMembers(agent, "PresetAgentUserSettings");
	const fields = (m: ts.NodeArray<ts.TypeElement> | null) =>
		m ? leafPaths(m, "") : [];

	const presets: UpstreamPreset[] = [];
	const list = findVariable(presetsFile, "PRESET_AGENTS");
	if (list && ts.isArrayLiteralExpression(unwrap(list))) {
		for (const el of (unwrap(list) as ts.ArrayLiteralExpression).elements) {
			if (!ts.isObjectLiteralExpression(el)) continue;
			const get = (k: string) =>
				el.properties.find(
					(p): p is ts.PropertyAssignment =>
						ts.isPropertyAssignment(p) && propName(p.name) === k,
				)?.initializer;
			const args = get("defaultArgs");
			presets.push({
				presetId: stringOf(get("presetId")) ?? "",
				defaultDisplayName: stringOf(get("defaultDisplayName")) ?? "",
				defaultCommand: stringOf(get("defaultCommand")) ?? "",
				defaultArgs:
					args && ts.isArrayLiteralExpression(args)
						? args.elements.map((a) => stringOf(a) ?? "")
						: [],
			});
		}
	}

	let defaultAgentIdExpr: string | null = null;
	const defaults = findVariable(plugin, "DEFAULT_SETTINGS");
	if (defaults && ts.isObjectLiteralExpression(unwrap(defaults))) {
		const prop = (unwrap(defaults) as ts.ObjectLiteralExpression).properties.find(
			(p): p is ts.PropertyAssignment =>
				ts.isPropertyAssignment(p) && propName(p.name) === "defaultAgentId",
		);
		defaultAgentIdExpr = prop ? prop.initializer.getText() : null;
	}

	return {
		settingsPaths: settings ? leafPaths(settings, "") : [],
		presetEntryFields: [...new Set([...fields(base), ...fields(preset)])],
		customAgentFields: fields(base),
		presets,
		defaultAgentIdExpr,
	};
}

export interface AgentDefaults {
	displayName: string;
	command: string;
	args: readonly string[];
}

/**
 * Errors for an upstream shape: unclassified typed paths, preset ids or entry
 * fields; mapped paths or presets that no longer exist upstream; mapped
 * presets whose upstream defaults differ from Agent Console's; and a changed
 * upstream default agent.
 */
export function upstreamShapeErrors(
	shape: UpstreamShape,
	agentConsoleDefaults: Readonly<Record<MappedPreset["slot"], AgentDefaults>>,
): string[] {
	const errors: string[] = [];
	if (shape.settingsPaths.length === 0) {
		errors.push("could not read AgentClientPluginSettings from upstream src/plugin.ts");
	}
	if (shape.presets.length === 0) {
		errors.push("could not read PRESET_AGENTS from upstream src/services/preset-agents.ts");
	}
	const typed = new Set(shape.settingsPaths);
	for (const path of shape.settingsPaths) {
		const top = path.split(".")[0];
		if ((AGENT_CONTAINERS as readonly string[]).includes(top)) continue;
		const e = classifyPath(path);
		if (e) errors.push(`${e} (upstream type)`);
	}
	for (const m of MAPPED_PATHS) {
		if (!typed.has(m.path)) {
			errors.push(`mapped key \`${m.path}\` no longer exists upstream (moved or removed)`);
		}
	}
	for (const f of shape.presetEntryFields) {
		if (!presetFieldSet.has(f)) errors.push(`unclassified preset field \`${f}\` (upstream type)`);
	}
	for (const f of shape.customAgentFields) {
		if (!customFieldSet.has(f)) {
			errors.push(`unclassified custom agent field \`${f}\` (upstream type)`);
		}
	}
	const ids = shape.presets.map((p) => p.presetId);
	for (const id of ids) {
		if (!knownPresetIds.has(id)) errors.push(`unclassified preset id \`${id}\` (upstream registry)`);
	}
	for (const [id, mapped] of Object.entries(MAPPED_PRESETS)) {
		const p = shape.presets.find((x) => x.presetId === id);
		if (!p) {
			if (shape.presets.length > 0) {
				errors.push(`mapped preset \`${id}\` no longer exists upstream`);
			}
			continue;
		}
		const ours = agentConsoleDefaults[mapped.slot];
		if (
			p.defaultDisplayName !== ours.displayName ||
			p.defaultCommand !== ours.command ||
			p.defaultArgs.join("\u0000") !== ours.args.join("\u0000")
		) {
			errors.push(
				`upstream defaults for \`${id}\` (${JSON.stringify([p.defaultDisplayName, p.defaultCommand, p.defaultArgs])}) differ from Agent Console's \`${mapped.slot}\` (${JSON.stringify([ours.displayName, ours.command, ours.args])}); the "left at defaults" rule depends on them matching`,
			);
		}
	}
	if (shape.presets.length > 0 && ids[0] !== UPSTREAM_DEFAULT_AGENT_ID) {
		errors.push(
			`upstream's first preset is \`${ids[0]}\`, but UPSTREAM_DEFAULT_AGENT_ID is \`${UPSTREAM_DEFAULT_AGENT_ID}\``,
		);
	}
	if (shape.defaultAgentIdExpr !== "PRESET_AGENTS[0].presetId") {
		errors.push(
			`upstream DEFAULT_SETTINGS.defaultAgentId is \`${shape.defaultAgentIdExpr ?? "missing"}\`, expected \`PRESET_AGENTS[0].presetId\``,
		);
	}
	return errors;
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function cmpSemver(a: string, b: string): number {
	const pa = SEMVER.exec(a)!.slice(1).map(Number);
	const pb = SEMVER.exec(b)!.slice(1).map(Number);
	for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
	return 0;
}

/** Highest plain X.Y.Z tag (pre-releases excluded), or null. */
export function latestStableTag(tags: readonly string[]): string | null {
	const stable = tags.filter((t) => SEMVER.test(t)).sort(cmpSemver);
	return stable.length > 0 ? stable[stable.length - 1] : null;
}

const FIXTURE_NAME = /^agent-client-(\d+\.\d+\.\d+)(-legacy)?\.json$/;

/** Upstream tag a fixture file is named for, or null when the name doesn't fit. */
export function fixtureTag(fileName: string): string | null {
	return FIXTURE_NAME.exec(fileName)?.[1] ?? null;
}

/** Newest tag among fixture file names. */
export function newestFixtureTag(fileNames: readonly string[]): string | null {
	return latestStableTag(
		fileNames.map(fixtureTag).filter((t): t is string => t !== null),
	);
}
