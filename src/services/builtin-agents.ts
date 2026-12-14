/**
 * The one hand-written list of built-in agents (I313).
 *
 * Every place that needs "all built-ins" — the agent pickers, settings
 * lookup, the custom-id uniqueness check, the normalizer's default-agent
 * check, ChatPanel's getting-started check and detection-cache key — derives
 * from {@link builtInAgentSettings}. Before this, each kept its own list and
 * a new built-in (OpenCode, #218) reached only some of them.
 *
 * Type-only imports keep this a leaf module, so the settings normalizer can
 * use it without an import cycle (session-helpers imports the normalizer).
 * Order is presentation order.
 */
import type { AgentClientPluginSettings } from "../plugin";
import type { BaseAgentSettings } from "../types/agent";

/** Settings keys of the built-in agents, in presentation order. */
export const BUILT_IN_AGENT_KEYS = [
	"claude",
	"codex",
	"gemini",
	"kiro",
	"opencode",
	"antigravity",
] as const;

export type BuiltInAgentKey = (typeof BUILT_IN_AGENT_KEYS)[number];

/** Every built-in agent's settings, in presentation order. */
export function builtInAgentSettings(
	settings: Pick<AgentClientPluginSettings, BuiltInAgentKey>,
): BaseAgentSettings[] {
	return BUILT_IN_AGENT_KEYS.map((key) => settings[key]);
}

/** Every built-in agent's id, in presentation order. */
export function builtInAgentIds(
	settings: Pick<AgentClientPluginSettings, BuiltInAgentKey>,
): string[] {
	return builtInAgentSettings(settings).map((agent) => agent.id);
}

/**
 * Every built-in's command, joined. ChatPanel resets agent detection when
 * this changes, so fixing a built-in's path clears a stale "not installed"
 * result (I-FRO5).
 */
export function builtInAgentCommandsKey(
	settings: Pick<AgentClientPluginSettings, BuiltInAgentKey>,
): string {
	return builtInAgentSettings(settings)
		.map((agent) => agent.command)
		.join("\u0000");
}

/** The settings fields an agent's detection result depends on. */
type DetectionInputSettings = Pick<
	AgentClientPluginSettings,
	BuiltInAgentKey | "customAgents" | "nodePath" | "windowsWslMode"
>;

/**
 * The PATH value an agent's env sets, as the spawn sees it: the exact `PATH`
 * key, last row wins (`toAgentConfig` folds rows into an object). Undefined
 * when the agent sets none.
 */
export function agentEnvPath(agent: BaseAgentSettings): string | undefined {
	let path: string | undefined;
	for (const row of agent.env) {
		if (row.key === "PATH") path = row.value;
	}
	return path;
}

/**
 * One agent's detection input key: its command, the PATH its env sets, the
 * global `nodePath` and WSL mode. A detection answer for the agent holds only
 * while this key is unchanged (first-run card § 6).
 */
export function agentDetectionInputKey(
	agent: BaseAgentSettings,
	settings: Pick<AgentClientPluginSettings, "nodePath" | "windowsWslMode">,
): string {
	return [
		agent.id,
		agent.command,
		agentEnvPath(agent) ?? "\u0002",
		settings.nodePath,
		settings.windowsWslMode ? "wsl" : "",
	].join("\u0001");
}

/**
 * Every configured agent's detection input key, joined — built-ins and
 * customs, since detection probes both (I171). The first-run store clears
 * detection when this string changes (I-FRO5), compared as a string because
 * custom agents are edited in place.
 */
export function detectionInputKey(settings: DetectionInputSettings): string {
	return [...builtInAgentSettings(settings), ...settings.customAgents]
		.map((agent) => agentDetectionInputKey(agent, settings))
		.join("\u0000");
}
