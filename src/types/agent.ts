/**
 * Domain Models for Agent Configuration
 *
 * These types represent agent settings and configuration,
 * independent of the plugin infrastructure. They define
 * the core concepts of agent identity, capabilities, and
 * connection parameters.
 */

// ============================================================================
// Environment Configuration
// ============================================================================

/**
 * Environment variable for agent process.
 *
 * Used to pass configuration and credentials to agent processes
 * via environment variables (e.g., API keys, paths, feature flags).
 */
export interface AgentEnvVar {
	/** Environment variable name (e.g., "ANTHROPIC_API_KEY") */
	key: string;

	/** Environment variable value */
	value: string;
}

// ============================================================================
// Agent Configuration
// ============================================================================

/**
 * Base configuration shared by all agent types.
 *
 * Defines the common properties needed to launch and communicate
 * with any ACP-compatible agent, regardless of the specific
 * implementation (Claude Code, Gemini CLI, custom agents, etc.).
 */
export interface BaseAgentSettings {
	/** Unique identifier for this agent (e.g., "claude", "gemini", "custom-1") */
	id: string;

	/** Human-readable display name shown in UI */
	displayName: string;

	/** Command to execute (full path to executable or command name) */
	command: string;

	/** Command-line arguments passed to the agent */
	args: string[];

	/** Environment variables for the agent process */
	env: AgentEnvVar[];

	/**
	 * Per-agent default working directory new chats with this agent launch in.
	 * Blank/undefined → fall through to the global default working directory,
	 * then the vault root. See Configurable Working Directory spec (granularity C).
	 */
	defaultWorkingDirectory?: string;
}

/**
 * Configuration for Gemini CLI agent.
 *
 * Extends base settings with Gemini-specific requirements.
 * The API key (GEMINI_API_KEY) is stored in Obsidian's secret storage
 * and referenced by ID. Empty string means no API key is configured.
 */
export interface GeminiAgentSettings extends BaseAgentSettings {
	/** Secret storage ID containing the Gemini API key (GEMINI_API_KEY) */
	apiKeySecretId: string;
}

/**
 * Configuration for Claude Code agent.
 *
 * Extends base settings with Claude-specific requirements.
 * The API key (ANTHROPIC_API_KEY) is stored in Obsidian's secret storage
 * and referenced by ID. Empty string means no API key is configured.
 */
export interface ClaudeAgentSettings extends BaseAgentSettings {
	/** Secret storage ID containing the Anthropic API key (ANTHROPIC_API_KEY) */
	apiKeySecretId: string;
}

/**
 * Configuration for Codex CLI agent.
 *
 * Extends base settings with Codex-specific requirements.
 * The API key (OPENAI_API_KEY) is stored in Obsidian's secret storage
 * and referenced by ID. Empty string means no API key is configured.
 */
export interface CodexAgentSettings extends BaseAgentSettings {
	/** Secret storage ID containing the OpenAI API key (OPENAI_API_KEY) */
	apiKeySecretId: string;
}

/**
 * Configuration for custom ACP-compatible agents.
 *
 * Uses only the base settings, allowing users to configure
 * any agent that implements the Agent Client Protocol.
 */
export interface CustomAgentSettings extends BaseAgentSettings {
	/**
	 * Kiro CLI engine for a custom agent whose command is kiro-cli. Present
	 * only when an engine is pinned; absent means Default, which a kiro-cli
	 * command follows (V3) and any other command ignores.
	 */
	engine?: "v2" | "v3";
	/**
	 * Kiro V3 session tools this agent states on `session/new` (only when its
	 * command is kiro-cli and it runs V3): the user's last picks in the
	 * composer (I479). Absent means every tool uses its default
	 * (`KIRO_SESSION_TOOL_DEFAULTS`).
	 * See [[Agent-Spawned Sessions]] § Slice (a).
	 */
	kiroSessionTools?: KiroSessionToolsSettings;
	/**
	 * I536: Agent Console answers this agent's permission requests for it
	 * (once each, when the agent offers a one-time allow). Only agents with
	 * no permission mode of their own carry it (`resolvers/auto-allow.ts`).
	 */
	autoAllowPermissions?: boolean;
}

/**
 * Kiro V3 session tools as the user last picked them in the composer (I479).
 * `true` and `false` are kept; an absent key uses
 * `KIRO_SESSION_TOOL_DEFAULTS` (I419).
 */
export interface KiroSessionToolsSettings {
	/** Kiro's "Session awareness" (`sessionTools.awareness`). */
	awareness?: boolean;
	/** Kiro's "Local sessions" (`sessionTools.local`): start helpers. */
	local?: boolean;
	/** Kiro's "Session messaging" (`sessionTools.messaging`). */
	messaging?: boolean;
	/** Kiro's "Conductor skill" (`sessionTools.conductor`). */
	conductor?: boolean;
}

/**
 * Configuration for the Kiro CLI agent.
 *
 * Kiro CLI authenticates through the user's Kiro account sign-in,
 * not an API key, so it needs no apiKeySecretId and uses only the
 * base settings.
 */
export interface KiroAgentSettings extends BaseAgentSettings {
	/**
	 * Which kiro-cli ACP server to launch. "default" follows
	 * DEFAULT_KIRO_ENGINE (V3); "v2" and "v3" pin an engine. Chosen by the
	 * user, never inferred: both servers negotiate the same ACP protocol version.
	 */
	engine: "default" | "v2" | "v3";
	/** Kiro V3 session tools stated on `session/new` (the last composer picks). Absent means the defaults. */
	kiroSessionTools?: KiroSessionToolsSettings;
	/**
	 * I536: Agent Console answers this agent's permission requests for it
	 * (once each, when the agent offers a one-time allow). Only agents with
	 * no permission mode of their own carry it (`resolvers/auto-allow.ts`).
	 */
	autoAllowPermissions?: boolean;
}

/**
 * Configuration for the OpenCode agent.
 *
 * OpenCode is an open-source, single-binary ACP agent. It authenticates and
 * chooses its model backend through its own config (`~/.config/opencode/`),
 * not an API key here, so it needs no apiKeySecretId and uses only the base
 * settings — the plugin configures only the ACP launch, never the model.
 */
export interface OpenCodeAgentSettings extends BaseAgentSettings {
	/**
	 * I536: Agent Console answers this agent's permission requests for it
	 * (once each, when the agent offers a one-time allow). Only agents with
	 * no permission mode of their own carry it (`resolvers/auto-allow.ts`).
	 */
	autoAllowPermissions?: boolean;
}

/**
 * Configuration for the Antigravity CLI agent (`agy acp`).
 *
 * Antigravity CLI signs in through its own cached login (run `agy` once).
 * The API key is optional: when a secret is chosen it is passed as
 * GEMINI_API_KEY, which Google recommends for third-party clients. Empty
 * means no key, and the launch environment is left as it is.
 */
export interface AntigravityAgentSettings extends BaseAgentSettings {
	/** Secret storage ID for an optional Gemini API key (GEMINI_API_KEY). */
	apiKeySecretId: string;
}
