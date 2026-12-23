/**
 * Pure helper functions for agent session management.
 * Extracted from useSession hook for reusability and testability.
 */

import type { AgentClientPluginSettings } from "../plugin";
import {
	isKiroCliCommand,
	readKiroEngineSetting,
	resolveKiroEngine,
	type InitialSessionTools,
	KIRO_HELPER_DELIVERY_LIMIT,
	type KiroEngine,
} from "../acp/kiro-v3";
import type {
	BaseAgentSettings,
	ClaudeAgentSettings,
	GeminiAgentSettings,
	AntigravityAgentSettings,
	CodexAgentSettings,
	KiroSessionToolsSettings,
} from "../types/agent";
import type { ChatSession, SavedSessionInfo } from "../types/session";
import type { AgentCandidate } from "./agent-detection";
import { toAgentConfig } from "./settings-normalizer";
import { builtInAgentIds, builtInAgentSettings } from "./builtin-agents";
import { agentLaunchKey } from "../utils/agent-launch-key";
import {
	resolveAgentWorkingDirectory,
	type ResolvedAgentWorkingDirectory,
} from "../utils/working-directory";

// ============================================================================
// Types
// ============================================================================

/**
 * Agent information for display.
 * (Inlined from SwitchAgentUseCase)
 */
export interface AgentDisplayInfo {
	/** Unique agent ID */
	id: string;
	/** Display name for UI */
	displayName: string;
}

// ============================================================================
// Helper Functions (Inlined from SwitchAgentUseCase)
// ============================================================================

/**
 * Get the default agent ID from settings (for new views).
 */
export function getDefaultAgentId(settings: AgentClientPluginSettings): string {
	return settings.defaultAgentId || settings.claude.id;
}

/**
 * Get list of all available agents from settings.
 */
export function getAvailableAgentsFromSettings(
	settings: AgentClientPluginSettings,
): AgentDisplayInfo[] {
	return [
		...builtInAgentSettings(settings).map((agent) => ({
			id: agent.id,
			displayName: agent.displayName || agent.id,
		})),
		...settings.customAgents.map((agent) => ({
			id: agent.id,
			displayName: agent.displayName || agent.id,
		})),
	];
}

/**
 * Build the agent-detection candidate list (id + command) from the SINGLE
 * agent-enumeration source ({@link getAvailableAgentsFromSettings}), so the set
 * of agents detection probes can never drift from the set the landing
 * "New chat with an agent" picker offers.
 *
 * This covers every built-in AND every custom agent. Before I171, the probe in
 * plugin.ts hardcoded its own built-in-only candidate list, so custom agents
 * were never detection candidates and the detection-gated picker
 * (deriveAgentPickerOptions) always filtered them out — same class of bug as
 * I167 (a second hardcoded built-in list drifting from the enumeration source).
 *
 * Blank-command agents are dropped here (detectAvailableAgents also skips them,
 * but excluding them keeps the candidate list honest). Pure — unit-testable
 * without a plugin/Obsidian harness.
 */
export function buildAgentDetectionCandidates(
	settings: AgentClientPluginSettings,
): AgentCandidate[] {
	return getAvailableAgentsFromSettings(settings)
		.map((a) => {
			const agentSettings = findAgentSettings(settings, a.id);
			const command = agentSettings?.command ?? "";
			return { id: a.id, command };
		})
		.filter((c) => c.id.length > 0 && c.command.trim().length > 0);
}

/**
 * Build the option list for the "Default agent" settings dropdown from the
 * single agent-enumeration source ({@link getAvailableAgentsFromSettings}), so
 * the dropdown can never drift from the header agent picker. Each option is
 * `{ id, label }` where the label is `"<Display Name> (<id>)"`. Deduplicates by
 * id (a custom agent whose id collides with a built-in yields one option — the
 * dropdown value must be unique), keeping the first occurrence.
 *
 * Pure + exported so the enumeration is unit-testable without a SettingsTab /
 * Obsidian harness. See I167 (OpenCode built-in absent from the Default-agent
 * dropdown) — the bug was a second, hardcoded built-in list in SettingsTab.
 */
export function agentOptionsFromSettings(
	settings: AgentClientPluginSettings,
): { id: string; label: string }[] {
	const seen = new Set<string>();
	return getAvailableAgentsFromSettings(settings)
		.filter((a) => a.id && a.id.length > 0)
		.map(({ id, displayName }) => ({
			id,
			label: `${displayName} (${id})`,
		}))
		.filter(({ id }) => {
			if (seen.has(id)) return false;
			seen.add(id);
			return true;
		});
}

/**
 * Index of the agent that is the tab's *current* selection, for marking the
 * switch-agent menu (I105). Returns the FIRST entry whose id matches, so a
 * duplicate id (e.g. a custom agent colliding a built-in id) can never produce
 * two checkmarks — at most one row is marked. Returns -1 when there is no
 * agentId or no match (nothing checked), never marking a non-current row.
 *
 * Configured agents are NOT de-duplicated here: a user-configured agent must
 * stay visible in the menu even when its id collides a built-in. The collision
 * is a settings smell (the built-in shadows it in findAgentSettings); surfacing
 * it is better than silently hiding the user's agent.
 */
export function indexOfCurrentAgent(
	agents: AgentDisplayInfo[],
	agentId: string | null | undefined,
): number {
	if (!agentId) return -1;
	return agents.findIndex((agent) => agent.id === agentId);
}

/**
 * All agent ids currently in use EXCEPT the custom agent at `excludeIndex`
 * (pass -1 to exclude none). Includes every built-in id (I313) plus every other
 * custom agent's id. Used to validate a custom agent id for uniqueness (I105
 * prevention) so a custom agent can't be saved with an id that collides a
 * built-in (where findAgentSettings would shadow it) or another custom agent.
 */
export function collectAgentIdsExcept(
	settings: AgentClientPluginSettings,
	excludeIndex: number,
): string[] {
	const ids = builtInAgentIds(settings);
	settings.customAgents.forEach((agent, i) => {
		if (i !== excludeIndex) ids.push(agent.id);
	});
	return ids;
}

/**
 * Resolve a unique agent id from a desired candidate against the set of taken
 * ids. Returns the candidate unchanged when free; otherwise appends `-2`, `-3`,
 * … until unique (same suffix style as the auto-generated custom-agent ids).
 * Pure — the UI decides whether to surface that the id was adjusted (I105).
 */
export function resolveUniqueAgentId(
	candidate: string,
	takenIds: Iterable<string>,
): string {
	const taken = new Set(takenIds);
	if (!taken.has(candidate)) return candidate;
	let counter = 2;
	let next = `${candidate}-${counter}`;
	while (taken.has(next)) {
		counter += 1;
		next = `${candidate}-${counter}`;
	}
	return next;
}

/**
 * Get the currently active agent information from settings.
 */
export function getCurrentAgent(
	settings: AgentClientPluginSettings,
	agentId?: string,
): AgentDisplayInfo {
	const activeId = agentId || getDefaultAgentId(settings);
	const agents = getAvailableAgentsFromSettings(settings);
	return (
		agents.find((agent) => agent.id === activeId) || {
			id: activeId,
			displayName: activeId,
		}
	);
}

// ============================================================================
// Helper Functions (Inlined from ManageSessionUseCase)
// ============================================================================

/**
 * Find agent settings by ID from plugin settings.
 */
export function findAgentSettings(
	settings: AgentClientPluginSettings,
	agentId: string,
): BaseAgentSettings | null {
	const builtIn = builtInAgentSettings(settings).find(
		(agent) => agent.id === agentId,
	);
	if (builtIn) return builtIn;
	// Search in custom agents
	const customAgent = settings.customAgents.find(
		(agent) => agent.id === agentId,
	);
	return customAgent || null;
}

/**
 * Resolve the working directory a NEW chat with `agentId` should launch in.
 *
 * Looks up the agent's per-agent default, then applies the standard precedence
 * (per-agent default → global default → vault root) via
 * `resolveAgentWorkingDirectory`. An unknown `agentId` is treated as having no
 * per-agent default (falls back to global → vault).
 *
 * This is the single resolver shared by the mount-time cwd resolution and the
 * agent-switch path (I131), so both agree on which directory a fresh session
 * with a given agent uses. Pure and total — never throws.
 *
 * @param settings   Plugin settings (source of per-agent + global defaults).
 * @param agentId    The agent the new chat will use.
 * @param vaultRoot  The vault base path — the final fallback.
 * @param dirExists  Existence predicate (injectable for tests).
 */
export function resolveCwdForAgent(
	settings: AgentClientPluginSettings,
	agentId: string,
	vaultRoot: string,
	dirExists?: (p: string) => boolean,
): ResolvedAgentWorkingDirectory {
	const agentSettings = findAgentSettings(settings, agentId);
	return resolveAgentWorkingDirectory(
		agentSettings?.defaultWorkingDirectory ?? "",
		settings.defaultWorkingDirectory,
		vaultRoot,
		dirExists,
	);
}

/**
 * Kiro CLI engine for an agent: the built-in Kiro agent's setting or a custom
 * agent's, v2 (no Kiro rewrite) for everything else. The one place that maps
 * an agent id to its engine for a NEW launch. A running tab reads
 * `session.kiroEngine`, the engine it was launched with, never this live
 * setting (I235).
 *
 * A custom agent follows Default only when its command is kiro-cli, so a
 * custom Claude or Codex agent never gets the V3 launch rewrite. A pinned
 * "v3" is honored on any command.
 */
export function resolveAgentKiroEngine(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
): KiroEngine {
	if (agentId === settings.kiro.id) return resolveKiroEngine(settings.kiro);
	const custom = settings.customAgents.find((a) => a.id === agentId);
	if (!custom) return "v2";
	if (
		readKiroEngineSetting(custom) === "default" &&
		!isKiroCliCommand(custom.command)
	) {
		return "v2";
	}
	return resolveKiroEngine(custom);
}

/**
 * Defaults for the Kiro V3 session tools when no pick is stored (I419):
 * Local sessions is on; Session awareness, Session messaging and the
 * Conductor skill are off.
 */
export const KIRO_SESSION_TOOL_DEFAULTS: Required<KiroSessionToolsSettings> = {
	awareness: false,
	local: true,
	messaging: false,
	conductor: false,
};

/** A remembered Kiro session tool (Cloud sessions is never remembered). */
export type SessionToolKey = keyof KiroSessionToolsSettings;

/**
 * Kiro V3's config-option id for each remembered session tool (I479). The
 * composer shows these options; a user pick is saved under the key.
 */
export const SESSION_TOOL_CONFIG_IDS: Record<SessionToolKey, string> = {
	awareness: "sessionToolsAwareness",
	local: "sessionToolsLocal",
	messaging: "sessionToolsMessaging",
	conductor: "sessionToolsConductor",
};

/** The remembered session tool a config-option id stands for, if any. */
export function sessionToolKeyForConfigId(
	configId: string,
): SessionToolKey | undefined {
	return (Object.keys(SESSION_TOOL_CONFIG_IDS) as SessionToolKey[]).find(
		(k) => SESSION_TOOL_CONFIG_IDS[k] === configId,
	);
}

/**
 * A session tool's state in a live session (I480): the value Kiro reports
 * for its config option when the session has that option; otherwise the
 * value Agent Console stated on `session/new` (`statedTools`).
 */
export function sessionToolOn(
	session: Pick<ChatSession, "configOptions" | "statedTools">,
	key: SessionToolKey,
): boolean {
	const option = session.configOptions?.find(
		(o) => o.id === SESSION_TOOL_CONFIG_IDS[key],
	);
	if (option) return option.currentValue === "on";
	return session.statedTools?.[key] === true;
}

/**
 * Whether Kiro offers its Conductor skill in this session (I481): it does
 * only with Conductor, Session awareness, Local sessions and Session
 * messaging all on (kiro-cli 3.12.1-nightly.2 probe). With no Conductor
 * option the Kiro build has no Conductor skill, so this is false.
 */
export function conductorOffered(
	session: Pick<ChatSession, "configOptions" | "statedTools">,
): boolean {
	const conductor = session.configOptions?.find(
		(o) => o.id === SESSION_TOOL_CONFIG_IDS.conductor,
	);
	if (!conductor || conductor.currentValue !== "on") return false;
	return (
		sessionToolOn(session, "awareness") &&
		sessionToolOn(session, "local") &&
		sessionToolOn(session, "messaging")
	);
}

/**
 * Whether a chat's system instruction carries the helper sessions block
 * (I480, I481): Local sessions is on, Kiro doesn't offer its Conductor
 * skill, and the tab isn't a helper.
 */
export function sendsHelperBlock(
	session: Pick<ChatSession, "configOptions" | "statedTools">,
	isHelperTab: boolean,
): boolean {
	return (
		!isHelperTab &&
		sessionToolOn(session, "local") &&
		!conductorOffered(session)
	);
}

/**
 * Each session tool's effective value: the stored value when there is one,
 * else its default. The one decision both the `session/new` resolver and the
 * Settings toggles read (I419).
 */
export function effectiveKiroSessionTools(
	tools: KiroSessionToolsSettings | undefined,
): Required<KiroSessionToolsSettings> {
	return {
		awareness: tools?.awareness ?? KIRO_SESSION_TOOL_DEFAULTS.awareness,
		local: tools?.local ?? KIRO_SESSION_TOOL_DEFAULTS.local,
		messaging: tools?.messaging ?? KIRO_SESSION_TOOL_DEFAULTS.messaging,
		conductor: tools?.conductor ?? KIRO_SESSION_TOOL_DEFAULTS.conductor,
	};
}

/**
 * Kiro V3 session tools to state on a NEW session for an agent, read from
 * live settings at call time ([[Agent-Spawned Sessions]] § Slice (a)).
 * Empty unless the agent resolves to V3 and, for a custom agent, its command
 * is kiro-cli (the same rule that shows the toggle), so a hidden saved toggle
 * never reaches a non-Kiro agent pinned to V3.
 */
export function resolveAgentSessionTools(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
): InitialSessionTools {
	if (resolveAgentKiroEngine(settings, agentId) !== "v3") return {};
	let tools;
	if (agentId === settings.kiro.id) {
		tools = settings.kiro.kiroSessionTools;
	} else {
		const custom = settings.customAgents.find((a) => a.id === agentId);
		if (!custom || !isKiroCliCommand(custom.command)) return {};
		tools = custom.kiroSessionTools;
	}
	const on = effectiveKiroSessionTools(tools);
	return {
		...(on.awareness ? { awareness: true } : {}),
		...(on.local ? { local: true } : {}),
		...(on.messaging ? { messaging: true } : {}),
		...(on.conductor ? { conductor: true } : {}),
	};
}

/**
 * Whether a new chat that states these tools gets the helper sessions block
 * (the Settings prompt preview, I479 § 2): Local sessions is on and the
 * four Conductor switches are not all on (§ 5).
 */
export function statedToolsSendHelperBlock(tools: InitialSessionTools): boolean {
	const conductor =
		tools.conductor === true &&
		tools.awareness === true &&
		tools.messaging === true;
	return tools.local === true && !conductor;
}

/**
 * The agent's resolved session tools with a released tab's own values on
 * top (I479 § 1, I325): `true` adds a tool, `false` removes it, because
 * `InitialSessionTools` carries only `true`.
 */
export function overlaySessionTools(
	base: InitialSessionTools,
	over: KiroSessionToolsSettings | undefined,
): InitialSessionTools {
	if (!over) return base;
	const out: InitialSessionTools = { ...base };
	for (const key of Object.keys(over) as SessionToolKey[]) {
		if (over[key] === true) out[key] = true;
		else if (over[key] === false) delete out[key];
	}
	return out;
}

/**
 * The session tools that actually go on `session/new`
 * ([[Obsidian System Prompt – helper sessions block]] § 2): none unless the
 * agent takes picks as inputs (Kiro V3) and at least one tool is on. The
 * helper-sessions system prompt block is gated on this result.
 */
export function statedSessionTools(
	picksAsInputs: boolean,
	tools: InitialSessionTools,
): InitialSessionTools {
	if (!picksAsInputs) return {};
	const any =
		tools.awareness === true ||
		tools.local === true ||
		tools.messaging === true ||
		tools.conductor === true;
	return any ? tools : {};
}

/**
 * One session-tools toggle's write (§ Slice (a) UI): set `key` to `on`,
 * keeping the others. Off is stored as `false` so it wins over a default
 * of on (I419).
 */
export function setKiroSessionTool(
	tools: KiroSessionToolsSettings | undefined,
	key: keyof KiroSessionToolsSettings,
	on: boolean,
): KiroSessionToolsSettings {
	return { ...tools, [key]: on };
}

/**
 * The settings update that remembers one composer session-tool pick for
 * an agent (I479 § 1): the built-in Kiro agent's or a custom kiro-cli
 * agent's `kiroSessionTools`. Null for any other agent.
 */
export function rememberSessionToolPick(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
	key: SessionToolKey,
	on: boolean,
): Partial<Pick<AgentClientPluginSettings, "kiro" | "customAgents">> | null {
	if (agentId === settings.kiro.id) {
		return {
			kiro: {
				...settings.kiro,
				kiroSessionTools: setKiroSessionTool(
					settings.kiro.kiroSessionTools,
					key,
					on,
				),
			},
		};
	}
	const index = settings.customAgents.findIndex((a) => a.id === agentId);
	if (index < 0 || !isKiroCliCommand(settings.customAgents[index].command)) {
		return null;
	}
	const customAgents = settings.customAgents.slice();
	const entry = customAgents[index];
	customAgents[index] = {
		...entry,
		kiroSessionTools: setKiroSessionTool(entry.kiroSessionTools, key, on),
	};
	return { customAgents };
}

/**
 * Whether an agent's V3 engine comes from the Default setting rather than a
 * V3 picked by name (I302). Only then may a kiro-cli too old for V3 relaunch
 * on V2 instead of showing D3's error. Mirrors `resolveAgentKiroEngine`: a
 * custom agent follows Default only on a kiro-cli command.
 */
export function followsKiroDefault(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
): boolean {
	if (resolveAgentKiroEngine(settings, agentId) !== "v3") return false;
	if (agentId === settings.kiro.id) {
		return readKiroEngineSetting(settings.kiro) === "default";
	}
	const custom = settings.customAgents.find((a) => a.id === agentId);
	if (!custom) return false;
	return (
		readKiroEngineSetting(custom) === "default" &&
		isKiroCliCommand(custom.command)
	);
}

/**
 * Whether this agent's launch is a Kiro launch, i.e. its launch config gets
 * `kiroEngine` from `buildAgentConfigWithApiKey`: built-in Kiro, a custom
 * agent whose engine resolves to V3 (a kiro-cli command, or a V3 pin), or a
 * custom kiro-cli agent pinned to V2. Kiro launches have their own
 * permission control, so they get no Auto-allow (I536).
 */
export function isKiroLaunchAgent(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
): boolean {
	return (
		resolveAgentKiroEngine(settings, agentId) === "v3" ||
		pinsKiroV2(settings, agentId)
	);
}

/**
 * Whether a V2-resolved agent is a Kiro launch that gets `--agent-engine=v2`
 * (I270): the built-in Kiro agent (any command, like V3), or a custom agent
 * whose command is kiro-cli. Every other agent resolves to "v2" too but is
 * not Kiro, so it gets no flag. A stored `engine: "v2"` alone doesn't count:
 * a custom agent can keep one after its command changed to another agent,
 * and the flag would break that launch.
 */
export function pinsKiroV2(
	settings: Pick<AgentClientPluginSettings, "kiro" | "customAgents">,
	agentId: string,
): boolean {
	if (agentId === settings.kiro.id) return true;
	const custom = settings.customAgents.find((a) => a.id === agentId);
	if (!custom) return false;
	return isKiroCliCommand(custom.command);
}

/**
 * Launch key a NEW launch of this agent would have, from settings alone, or
 * null when the agent isn't configured (I260). Reads the same command and
 * engine `buildAgentConfigWithApiKey` launches with, through the one shared
 * `agentLaunchKey`, so it matches the key `AcpClient.getLaunchKey()` writes.
 */
export function resolveAgentLaunchKey(
	settings: AgentClientPluginSettings,
	agentId: string,
): string | null {
	const agentSettings = findAgentSettings(settings, agentId);
	if (!agentSettings) return null;
	return agentLaunchKey({
		command: agentSettings.command,
		kiroEngine: resolveAgentKiroEngine(settings, agentId),
	});
}

/**
 * Build AgentConfig with API key injection intent for known agents.
 *
 * For built-in agents, attaches an `apiKey` intent (secretId + envVarName)
 * to the config. AcpClient.initialize() resolves the secret value from
 * Obsidian's secret storage just before spawn.
 *
 * Custom agents pass through unchanged (they manage env vars directly).
 */
export function buildAgentConfigWithApiKey(
	settings: AgentClientPluginSettings,
	agentSettings: BaseAgentSettings,
	agentId: string,
	workingDirectory: string,
) {
	const baseConfig = toAgentConfig(agentSettings, workingDirectory);

	if (agentId === settings.claude.id) {
		const claudeSettings = agentSettings as ClaudeAgentSettings;
		return {
			...baseConfig,
			apiKey: {
				secretId: claudeSettings.apiKeySecretId,
				envVarName: "ANTHROPIC_API_KEY",
			},
		};
	}
	if (agentId === settings.codex.id) {
		const codexSettings = agentSettings as CodexAgentSettings;
		return {
			...baseConfig,
			apiKey: {
				secretId: codexSettings.apiKeySecretId,
				envVarName: "OPENAI_API_KEY",
			},
		};
	}
	if (agentId === settings.gemini.id) {
		const geminiSettings = agentSettings as GeminiAgentSettings;
		return {
			...baseConfig,
			apiKey: {
				secretId: geminiSettings.apiKeySecretId,
				envVarName: "GEMINI_API_KEY",
			},
		};
	}
	if (agentId === settings.antigravity.id) {
		// Optional key: unlike Gemini CLI, pass nothing when no secret is set,
		// so a signed-in launch (or an env-field key) is left alone.
		const secretId = (agentSettings as AntigravityAgentSettings).apiKeySecretId;
		return secretId
			? { ...baseConfig, apiKey: { secretId, envVarName: "GEMINI_API_KEY" } }
			: baseConfig;
	}

	const kiroEngine = resolveAgentKiroEngine(settings, agentId);
	if (kiroEngine === "v3") {
		return {
			...baseConfig,
			kiroEngine: "v3" as const,
			// §4 Message cap on every V3 launch (I480 D6): a chat can turn
			// Local sessions or Session messaging on mid-chat.
			kiroDeliveryLimit: KIRO_HELPER_DELIVERY_LIMIT,
			// I302: Default may fall back to V2 on a kiro-cli without V3.
			...(followsKiroDefault(settings, agentId)
				? { kiroEngineFollowsDefault: true as const }
				: {}),
		};
	}
	// I270: V2 is pinned too. Without the flag kiro-cli follows Kiro's own
	// engine setting and a "V2" chat can run V3.
	if (pinsKiroV2(settings, agentId)) {
		return { ...baseConfig, kiroEngine: "v2" as const };
	}

	// Custom agents — no API key injection
	return baseConfig;
}

// ============================================================================
// Initial State
// ============================================================================

/**
 * Create initial session state.
 */
export function createInitialSession(
	agentId: string,
	agentDisplayName: string,
	workingDirectory: string,
): ChatSession {
	return {
		sessionId: null,
		state: "disconnected",
		agentId,
		agentDisplayName,
		authMethods: [],
		availableCommands: undefined,
		modes: undefined,
		models: undefined,
		createdAt: new Date(),
		lastActivityAt: new Date(),
		workingDirectory,
	};
}

// ============================================================================
// Tab Persistence (I59)
// ============================================================================

/**
 * Resolve the sessionId to persist for a tab.
 *
 * A restored id always survives while its tab is inert. A live id supersedes
 * that restored id after reconnect. For a deliberately fresh tab, however,
 * eager acquisition may create a live session before any transcript exists;
 * keep that id runtime-only until the first message so restart does not create
 * an orphan tab slice or a false "history not stored locally" recovery state.
 */
/**
 * Which kept id (restored or released, from `useLazySession.keptSessionId`)
 * may stand as the persisted side of {@link resolveSessionIdForSave} (I236).
 *
 * - An id restored from disk always may: it already has a saved session.
 * - An id kept by an idle release (I209) may only once the tab has
 *   messages. A fresh eager tab released before its first message has no
 *   saved session or transcript, so persisting its id would restore a tab
 *   pointing at nothing.
 */
export function keptIdForSave(
	keptId: string | null,
	restoredId: string | null,
	hasMessages: boolean,
): string | null {
	if (keptId === null) return null;
	if (keptId === restoredId || hasMessages) return keptId;
	return null;
}

/**
 * The history record id a tab persists (I269). Once the tab has reported its
 * binding, that report is the authority, including "no record" after a reset
 * (New chat, agent switch, hard reload), so the id the tab was restored with
 * can't leak onto the new chat. Before the first report, the restore source's
 * id stands in.
 */
export function resolveRecordIdForSave(
	reported: { has: boolean; id: string | null },
	restored: string | null,
): string {
	if (reported.has) return reported.id ?? "";
	return restored ?? "";
}

/**
 * Record a tab's binding report (I269). From the first report on, the report
 * map is the authority for saves, and the restore-source id is dropped. A
 * remount of the same tab (error-boundary retry) then binds through its
 * restored session id, which stays paired with the restored messages; the
 * report itself is never fed back in, because it may belong to a newer chat
 * than the restored session and messages.
 */
export function applyRecordIdReport(
	reports: Map<string, string | null>,
	restored: Map<string, string>,
	tabId: string,
	recordId: string | null,
): void {
	reports.set(tabId, recordId);
	restored.delete(tabId);
}

/**
 * The value whose change triggers a tab-state save: every tab's session id and
 * history record id (I57, I269). A record id minted, adopted or dropped
 * without a session-id change still saves.
 */
export function buildTabIdentitySignature(
	sessionIds: ReadonlyMap<string, string | null>,
	recordIds: ReadonlyMap<string, string | null>,
): string {
	const ids = new Set([...sessionIds.keys(), ...recordIds.keys()]);
	return Array.from(ids)
		.map(
			(id) =>
				`${id}:${sessionIds.get(id) ?? ""}:${recordIds.get(id) ?? ""}`,
		)
		.join("||");
}

export function resolveSessionIdForSave(
	liveId: string | null,
	persistedId: string | null,
	hasMessages = true,
): string | null {
	if (liveId !== null && (persistedId !== null || hasMessages)) return liveId;
	return persistedId;
}

/**
 * Decide the saved-session record to rewrite when a tab is renamed (I73).
 *
 * Resolves the tab's sessionId (live, falling back to persisted — same
 * contract as {@link resolveSessionIdForSave}). If a saved session exists
 * for that id, returns the record with the new title and a bumped
 * updatedAt; otherwise returns null (no resolvable session, or a tab whose
 * session is not in history — nothing to sync).
 *
 * I73: handleRenameTab previously read the live sessionId map only, so a
 * restored-but-not-reconnected tab (live id null, persisted id present)
 * skipped the history-title write and the rename was lost from session
 * history on the next reload.
 */
export function resolveRenamedSessionWrite(
	liveId: string | null,
	persistedId: string | null,
	savedSessions: SavedSessionInfo[],
	newTitle: string,
	now: string,
): SavedSessionInfo | null {
	const sessionId = resolveSessionIdForSave(liveId, persistedId);
	if (!sessionId) return null;
	const saved = savedSessions.find((s) => s.sessionId === sessionId);
	if (!saved) return null;
	return { ...saved, title: newTitle, updatedAt: now };
}

/**
 * [[Agent-Spawned Sessions]] §2 helper branch: the view drops a tab's
 * session-map entries that still name the helper it left, so the §1 holder
 * lookup can't find it. An entry that names another session stays.
 * `maps[0]` is the live map (set to null); later maps are deleted from.
 */
export function clearHelperSessionEntries(
	maps: ReadonlyArray<Map<string, string | null>>,
	tabId: string,
	helperId: string,
): void {
	maps.forEach((map, i) => {
		if (map.get(tabId) !== helperId) return;
		if (i === 0) map.set(tabId, null);
		else map.delete(tabId);
	});
}

/**
 * I433: a reset started a new chat in the tab, so the view drops the tab's
 * session-map entries and the §1 lookup stops finding the old chat there.
 * The live entry goes to null and the persisted one is deleted, as
 * `clearHelperSessionEntries` does.
 */
export function clearTabSessionEntries(
	live: Map<string, string | null>,
	persisted: Map<string, string | null>,
	tabId: string,
): void {
	live.set(tabId, null);
	persisted.delete(tabId);
}

/** The client side of a reset (I433), the `AcpClient` methods it uses. */
export interface ResetHoldClient {
	isAttached(): boolean;
	getSessionId(): string | null;
	forgetSessionId(sessionId: string): void;
}

/**
 * I433: ChatPanel's `onReset` steps. An unattached client forgets the session
 * it held (an agent switch keeps the old process until the next initialize),
 * then the view clears the tab's entries. An attached tab's departure runs
 * its own branch, so its client keeps its session.
 */
export function releaseSessionHoldOnReset(ports: {
	client: ResetHoldClient;
	onSessionReset?: () => void;
}): void {
	if (!ports.client.isAttached()) {
		const id = ports.client.getSessionId();
		if (id !== null) ports.client.forgetSessionId(id);
	}
	ports.onSessionReset?.();
}
