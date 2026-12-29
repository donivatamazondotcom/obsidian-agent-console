/**
 * I495: every Agent Client (upstream RAIT-09) settings key the import knows,
 * classified as mapped, ignored or legacy. The adapter reads the preset map
 * from here, and `npm run check:agent-client-import` fails on any key in an
 * upstream save or upstream's settings types that this file doesn't list.
 *
 * Upstream shape since 0.12.0 (commit 92e6f40b): built-in agents live under
 * `presetAgents[presetId]`; before that, under top-level `claude` / `codex` /
 * `gemini`. Upstream reads `presetAgents[presetId]`, then the legacy key, then
 * its registry defaults; the import follows the same order.
 */
import type { BuiltInAgentKey } from "../builtin-agents";

/** Upstream's own default agent (`PRESET_AGENTS[0].presetId`). Pinned by the release check. */
export const UPSTREAM_DEFAULT_AGENT_ID = "claude-code-acp";

export interface MappedPreset {
	/** Agent Console built-in slot the preset imports into. */
	slot: Extract<BuiltInAgentKey, "claude" | "codex" | "gemini" | "opencode">;
	/** Pre-0.12 top-level key holding the same agent, when there was one. */
	legacyKey?: "claude" | "codex" | "gemini";
	/** Whether the Agent Console slot has an `apiKeySecretId`. */
	keyed: boolean;
	/** Secret id the plaintext-key migration creates for this slot. */
	plaintextSecretId?: string;
}

/** Upstream preset id → Agent Console slot. The adapter iterates this. */
export const MAPPED_PRESETS: Readonly<Record<string, MappedPreset>> = {
	"claude-code-acp": {
		slot: "claude",
		legacyKey: "claude",
		keyed: true,
		plaintextSecretId: "claude-api-key",
	},
	"codex-acp": {
		slot: "codex",
		legacyKey: "codex",
		keyed: true,
		plaintextSecretId: "openai-api-key",
	},
	"gemini-cli": {
		slot: "gemini",
		legacyKey: "gemini",
		keyed: true,
		plaintextSecretId: "gemini-api-key",
	},
	// Upstream 0.12+ absorbs a custom agent with id `opencode` into this preset.
	opencode: { slot: "opencode", keyed: false },
};

/** Upstream preset ids the import skips, with the reason. */
export const IGNORED_PRESETS: Readonly<Record<string, string>> = {
	"kiro-cli":
		"Kiro CLI setup is Agent Console's own (engine, session tools); never overwritten by an import",
	"antigravity-cli":
		"not imported yet; Agent Console's Antigravity is a separate built-in (antigravity-acp)",
	"mistral-vibe": "no Agent Console counterpart",
	"hermes-agent": "no Agent Console counterpart",
	"pi-acp": "no Agent Console counterpart",
	"grok-build": "no Agent Console counterpart",
	"bob-acp": "no Agent Console counterpart",
};

/** Upstream id → Agent Console id for the default agent. */
export const DEFAULT_AGENT_TRANSLATION: Readonly<Record<string, string>> = {
	opencode: "opencode-acp",
};

/** Fields of a `presetAgents.<id>` entry (and of a legacy agent object). */
export const PRESET_ENTRY_FIELDS = {
	mapped: [
		"displayName",
		"command",
		"args",
		"env",
		"apiKeySecretId",
	] as const,
	ignored: {
		id: "forced to the preset id; never read from the file",
		enabled: "Agent Console has no per-agent enable toggle",
	} as Readonly<Record<string, string>>,
};

/** Extra field of a pre-0.12 legacy agent object (≤0.10.x). */
export const LEGACY_AGENT_FIELDS: Readonly<Record<string, string>> = {
	apiKey: "legacy plaintext key, moved to the keychain on import",
};

/** Fields of a `customAgents[]` entry. */
export const CUSTOM_AGENT_FIELDS = {
	mapped: ["id", "displayName", "command", "args", "env"] as const,
	ignored: {
		enabled: "Agent Console has no per-agent enable toggle",
	} as Readonly<Record<string, string>>,
};

/** Top-level keys that hold agents and are walked by the rules above. */
export const AGENT_CONTAINERS = ["presetAgents", "customAgents"] as const;

/** Pre-0.12 keys the import still reads or knowingly skips. */
export const LEGACY_KEYS: Readonly<Record<string, string>> = {
	claude: "pre-0.12 Claude Code settings (fallback for presetAgents)",
	codex: "pre-0.12 Codex settings (fallback for presetAgents)",
	gemini: "pre-0.12 Gemini CLI settings (fallback for presetAgents)",
	mistralVibe: "pre-0.12 Mistral Vibe settings; no Agent Console counterpart",
	claudeCodeAcpCommandPath:
		"old Claude command path, used when the command is empty",
	geminiCommandPath:
		"old Gemini command path, used when the command is empty",
	activeAgentId: "old name of defaultAgentId",
};

export interface MappedPath {
	/** Dotted upstream path. */
	path: string;
	/** Dotted Agent Console settings path the value lands on. */
	target: string;
	/**
	 * Probe values for the release check: each differs from Agent Console's
	 * default and is kept unchanged by the normalizer. One value when the type
	 * has only one non-default value (booleans, two-value enums).
	 */
	probes: readonly unknown[];
	/**
	 * I498: Agent Client's own default for the path (`DEFAULT_SETTINGS` in
	 * upstream src/plugin.ts; `undefined` = no default, the key is absent from
	 * a default save). A re-import skips a value equal to it. Pinned against
	 * upstream by the release check. For `defaultAgentId` it documents
	 * UPSTREAM_DEFAULT_AGENT_ID; the default agent has its own rule.
	 */
	upstreamDefault: unknown;
}

/** Upstream leaf paths the import copies, with where they land. */
export const MAPPED_PATHS: readonly MappedPath[] = [
	{
		path: "defaultAgentId",
		target: "defaultAgentId",
		probes: ["codex-acp", "gemini-cli"],
		upstreamDefault: UPSTREAM_DEFAULT_AGENT_ID,
	},
	{
		path: "autoMentionActiveNote",
		target: "activeNoteAsDefaultContext",
		probes: [false],
		upstreamDefault: true,
	},
	{
		path: "enableSystemNotifications",
		target: "enableSystemNotifications",
		probes: [false],
		upstreamDefault: true,
	},
	{
		path: "debugMode",
		target: "debugMode",
		probes: [true],
		upstreamDefault: false,
	},
	{
		path: "nodePath",
		target: "nodePath",
		probes: ["/probe/node-a", "/probe/node-b"],
		upstreamDefault: "",
	},
	{
		path: "windowsWslMode",
		target: "windowsWslMode",
		probes: [true],
		upstreamDefault: false,
	},
	{
		path: "windowsWslDistribution",
		target: "windowsWslDistribution",
		probes: ["Probe-A", "Probe-B"],
		upstreamDefault: undefined,
	},
	{
		path: "sendMessageShortcut",
		target: "sendMessageShortcut",
		probes: ["cmd-enter"],
		upstreamDefault: "enter",
	},
	{
		path: "exportSettings.defaultFolder",
		target: "exportSettings.defaultFolder",
		probes: ["Probe A", "Probe B"],
		upstreamDefault: "Agent Client",
	},
	{
		path: "exportSettings.filenameTemplate",
		target: "exportSettings.filenameTemplate",
		probes: ["probe_a_{date}", "probe_b_{date}"],
		upstreamDefault: "agent_client_{date}_{time}",
	},
	{
		path: "exportSettings.autoExportOnNewChat",
		target: "exportSettings.autoExportOnNewChat",
		probes: [true],
		upstreamDefault: false,
	},
	{
		path: "exportSettings.autoExportOnCloseChat",
		target: "exportSettings.autoExportOnCloseChat",
		probes: [true],
		upstreamDefault: false,
	},
	{
		path: "exportSettings.openFileAfterExport",
		target: "exportSettings.openFileAfterExport",
		probes: [false],
		upstreamDefault: true,
	},
	{
		path: "exportSettings.includeImages",
		target: "exportSettings.includeImages",
		probes: [false],
		upstreamDefault: true,
	},
	{
		path: "exportSettings.imageLocation",
		target: "exportSettings.imageLocation",
		probes: ["custom", "base64"],
		upstreamDefault: "obsidian",
	},
	{
		path: "exportSettings.imageCustomFolder",
		target: "exportSettings.imageCustomFolder",
		probes: ["Probe A", "Probe B"],
		upstreamDefault: "Agent Client",
	},
	{
		path: "exportSettings.frontmatterTag",
		target: "exportSettings.frontmatterTag",
		probes: ["probe-a", "probe-b"],
		upstreamDefault: "agent-client",
	},
	{
		path: "displaySettings.showEmojis",
		target: "displaySettings.showEmojis",
		probes: [false],
		upstreamDefault: true,
	},
	{
		path: "displaySettings.fontSize",
		target: "displaySettings.fontSize",
		probes: [12, 20],
		upstreamDefault: null,
	},
];

/** Objects whose children are listed in MAPPED_PATHS / IGNORED_PATHS. */
export const NESTED_CONTAINERS = ["exportSettings", "displaySettings"] as const;

/** Upstream paths the import skips (a path covers its children), with the reason. */
export const IGNORED_PATHS: Readonly<Record<string, string>> = {
	expandWikilinkContext: "no Agent Console counterpart",
	autoAllowPermissions:
		"Agent Console's Auto-allow is its own setting under Permissions, and an import never turns it on",
	promptInjection:
		"Agent Console has its own Obsidian system prompt settings",
	"exportSettings.includeAudios": "Agent Console exports no audio",
	"exportSettings.audioLocation": "Agent Console exports no audio",
	"exportSettings.audioCustomFolder": "Agent Console exports no audio",
	"displaySettings.autoCollapseDiffs": "no Agent Console counterpart",
	"displaySettings.diffCollapseThreshold": "no Agent Console counterpart",
	"displaySettings.maxNoteLength": "no Agent Console counterpart",
	"displaySettings.maxSelectionLength": "no Agent Console counterpart",
	chatViewLocation:
		"upstream's right-tab|right-split|editor-tab|editor-split have no Agent Console counterpart (right|left)",
	savedSessions: "per-vault session history; never imported",
	lastUsedModels: "per-vault session state; never imported",
	lastUsedModes: "per-vault session state; never imported",
	lastUsedConfigOptions: "per-vault session state; never imported",
	sessionHistoryFilters: "per-vault UI state; never imported",
	enableFloatingChat: "Agent Console has no floating chat",
	floatingButtonImage: "Agent Console has no floating chat",
	floatingWindowSize: "Agent Console has no floating chat",
	floatingWindowPosition: "Agent Console has no floating chat",
	floatingButtonPosition: "Agent Console has no floating chat",
};
