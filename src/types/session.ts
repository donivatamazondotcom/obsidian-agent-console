/**
 * Domain Models for Chat Sessions
 *
 * These types represent the state and lifecycle of an agent chat session,
 * independent of the ACP protocol implementation. They encapsulate connection
 * state, authentication, and session metadata.
 */

// ============================================================================
// Session State
// ============================================================================

/**
 * Represents the current state of a chat session.
 *
 * State transitions:
 * - initializing: Connection is being established
 * - authenticating: User authentication in progress
 * - ready: Session is ready to send/receive messages
 * - busy: Agent is processing a request
 * - error: An error occurred (connection failed, etc.)
 * - disconnected: Session has been closed
 */
export type SessionState =
	| "initializing" // Connection is being established
	| "authenticating" // User authentication in progress
	| "ready" // Ready to send/receive messages
	| "busy" // Agent is processing a request
	| "error" // An error occurred
	| "disconnected"; // Session has been closed

/**
 * How an agent turn ended, normalized from the ACP stop reason at the `acp/`
 * edge (`acp/stop-kind.ts`) so nothing outside `acp/` sees the SDK strings.
 * `unknown` covers a stop reason this build doesn't recognize.
 * See [[Tab Attention States]].
 */
export type TurnStopKind =
	| "endTurn"
	| "maxTokens"
	| "maxRequests"
	| "refusal"
	| "cancelled"
	| "unknown";

/**
 * One turn-end event: how it ended, and a monotonically rising counter.
 * `errorInfo` is the exact banner object a failed turn raised, so the tab
 * state can tell "this turn's error is still on screen" from any other error
 * by identity (I316, `resolvers/tab-state.ts` `hasFailedTurnBanner`).
 */
export interface TurnEnd {
	seq: number;
	outcome: TurnStopKind | "failed";
	/**
	 * The banner this record vouches for. A failed prompted turn sets it; an
	 * engine-started turn's end carries the previous record's, so the tab
	 * still reads failed while a failed prompt's banner is up
	 * ([[Agent-Spawned Sessions]] §3).
	 */
	errorInfo?: ErrorInfo;
	/** The turn was started by the engine, not the user (§3). */
	synthetic?: true;
}

/**
 * How the run that just ended closed ([[Agent-Spawned Sessions]] §3 A
 * message queued when the turn ends). Message state writes it in the same
 * step that turns `isSending` false, so ChatPanel's edge never reads the turn
 * before. A run is every turn from `isSending` true to false (a prompted turn
 * and the wake held behind it are one run).
 */
export interface TurnClose {
	/**
	 * The end was the engine's own `turn_end`, or the prompt's response or
	 * error. False for Stop, a process exit, a detach, retire, restore and
	 * the two resets.
	 */
	reported: boolean;
	/** The last turn's outcome; null for a reset. */
	outcome: TurnEnd["outcome"] | null;
	/** The run held a turn the user prompted. */
	prompted: boolean;
	/** The run's last turn was started by the engine. */
	synthetic: boolean;
	/** The tab was an attached helper tab when the run closed. */
	attached: boolean;
}

// ============================================================================
// Authentication
// ============================================================================

/**
 * Authentication method available for the session.
 *
 * Simplified from ACP's AuthMethod to domain concept.
 * Represents a way the user can authenticate with the agent
 * (e.g., API key, OAuth, etc.)
 */
export interface AuthenticationMethod {
	/** Unique identifier for this authentication method */
	id: string;

	/** Human-readable name (e.g., "API Key", "OAuth") */
	name: string;

	/** Optional description of the authentication method */
	description?: string | null;
}

// ============================================================================
// Slash Commands
// ============================================================================

/**
 * Represents a slash command available in the current session.
 *
 * Slash commands provide quick access to specific agent capabilities
 * and workflows (e.g., /web, /test, /plan). They are advertised by
 * the agent via the ACP protocol's `available_commands_update` notification.
 *
 * Commands can be invoked by users by typing `/` followed by the command
 * name and optional input in the chat input field.
 */
export interface SlashCommand {
	/** Command name (e.g., "web", "test", "plan") */
	name: string;

	/** Human-readable description of what the command does */
	description: string;

	/**
	 * Hint text to display when the command expects additional input.
	 * If null or undefined, the command does not require additional input.
	 *
	 * Example: "query to search for" for the /web command
	 */
	hint?: string | null;
}

// ============================================================================
// Session Mode
// ============================================================================

/**
 * Represents a mode available in the current session.
 *
 * Modes define how the agent behaves and processes requests.
 * For example, "build" mode for implementation tasks, "plan" mode for
 * architecture and design discussions.
 *
 * Modes are advertised by the agent in the NewSessionResponse and can
 * be changed during the session via the ACP protocol.
 */
/** DEPRECATED: Use SessionConfigOption instead. Kept for backward compatibility. */
export interface SessionMode {
	/** Unique identifier for this mode (e.g., "build", "plan") */
	id: string;

	/** Human-readable name for display */
	name: string;

	/** Optional description of what this mode does */
	description?: string;
}

/**
 * State of available modes in a session.
 *
 * Contains both the list of available modes and the currently active mode.
 * Updated via NewSessionResponse initially and current_mode_update notifications.
 */
/** DEPRECATED: Use SessionConfigOption instead. Kept for backward compatibility. */
export interface SessionModeState {
	/** List of modes available in this session */
	availableModes: SessionMode[];

	/** ID of the currently active mode */
	currentModeId: string;
}

// ============================================================================
// Model (Experimental)
// ============================================================================

/**
 * Represents an AI model available in a session.
 *
 * Models determine which AI model is used for responses.
 * This is an experimental feature and may change.
 */
/** DEPRECATED: Use SessionConfigOption instead. Kept for backward compatibility. */
export interface SessionModel {
	/** Unique identifier for this model (e.g., "claude-sonnet-4") */
	modelId: string;

	/** Human-readable name for display */
	name: string;

	/** Optional description of this model */
	description?: string;
}

/**
 * State of available models in a session.
 *
 * Contains both the list of available models and the currently active model.
 * Updated via NewSessionResponse initially.
 * Note: Unlike modes, there is no dedicated notification for model changes.
 */
/** DEPRECATED: Use SessionConfigOption instead. Kept for backward compatibility. */
export interface SessionModelState {
	/** List of models available in this session */
	availableModels: SessionModel[];

	/** ID of the currently active model */
	currentModelId: string;
}

/**
 * Context window usage and cost information for a session.
 * Reported by the agent via `usage_update` session notifications.
 */
export interface SessionUsage {
	/** Tokens currently in context */
	used: number;
	/** Total context window size in tokens */
	size: number;
	/** Cumulative session cost (optional — not all agents track this) */
	cost?: { amount: number; currency: string };
}

// ============================================================================
// Chat Session
// ============================================================================

/**
 * Represents a chat session with an AI agent.
 *
 * A session encapsulates:
 * - Connection state and readiness
 * - Authentication status and available methods
 * - Current agent configuration
 * - Session lifecycle metadata (creation time, last activity)
 * - Working directory for file operations
 *
 * Sessions are created when connecting to an agent and persist until
 * the user creates a new session or disconnects.
 */
export interface ChatSession {
	/** Unique identifier for this session (null if not yet created) */
	sessionId: string | null;

	/** Current state of the session */
	state: SessionState;

	/** ID of the active agent (claude, gemini, or custom agent ID) */
	agentId: string;

	/** Display name of the agent at session creation time */
	agentDisplayName: string;

	/** Available authentication methods for this session */
	authMethods: AuthenticationMethod[];

	/**
	 * Slash commands available in this session.
	 * Updated dynamically via ACP's `available_commands_update` notification.
	 */
	availableCommands?: SlashCommand[];

	/**
	 * DEPRECATED: Use configOptions instead. Kept for backward compatibility
	 * with agents that don't support configOptions.
	 */
	modes?: SessionModeState;
	/**
	 * A quick prompt asked this tab's first session to start in a mode the
	 * session doesn't offer (raw request, id or display name). Set when the
	 * session goes ready; cleared on the next session start or load. The queue flush
	 * reads it to return the prompt to the composer unsent.
	 * Spec: [[Agent Console Quick Prompt Agent and Mode]].
	 */
	unmetModeRequest?: string;

	/**
	 * The Kiro V3 session tools Agent Console stated on this session's
	 * session/new ([[Obsidian System Prompt – helper sessions block]] § 2).
	 * Written with `sessionId` by createSession; cleared when a start begins,
	 * after a load and on an agent switch (Agent Console didn't state that
	 * session's tools). The fallback for `sessionToolOn` when the session
	 * reports no config option for a tool (I480).
	 */
	statedTools?: KiroSessionToolsSettings;

	/**
	 * I459 B3: the request that bound this `sessionId` (new, load, resume or
	 * server fork) carried `systemPrompt` and wasn't retried without it, so
	 * the agent already has the Obsidian briefing and the first send leaves
	 * out `<obsidian_system_instruction>`. Written with `sessionId`; reset at
	 * every session start and agent switch, like `statedTools`.
	 */
	systemPromptDelivered?: boolean;

	/**
	 * I459 B3: a load or resume bound a session that has no briefing yet (its
	 * saved systemPrompt was refused, or a capable agent's session has no user
	 * message at all). The next send carries the in-prompt briefing without a
	 * new title or record; consumed at that send decision (B7).
	 */
	needsInPromptInstruction?: boolean;

	/**
	 * DEPRECATED: Use configOptions instead. Kept for backward compatibility
	 * with agents that don't support configOptions.
	 */
	models?: SessionModelState;

	/**
	 * Session configuration options (mode, model, thought_level, etc.).
	 * Supersedes legacy modes/models fields.
	 * When present, UI should use this instead of modes/models.
	 */
	configOptions?: SessionConfigOption[];

	/**
	 * Context window usage and cost information.
	 * Updated dynamically via ACP's `usage_update` notification.
	 * Agent sends this after each prompt response and on session load/resume.
	 */
	usage?: SessionUsage;

	/**
	 * Model identifier confirmed by the agent's response metadata.
	 * Populated from PromptResponse._meta.modelId after the first response.
	 * Used for header display when the legacy models field is absent (SDK 0.24+).
	 */
	confirmedModelId?: string;

	/**
	 * The model selection (config option value, else legacy currentModelId)
	 * when `confirmedModelId` arrived. The header ignores the confirmation
	 * once the selection changes (I258).
	 */
	confirmedUnder?: string;

	/**
	 * Prompt capabilities supported by the agent.
	 * Indicates which content types (image, audio, etc.) can be included in prompts.
	 * Set during initialization and persists for the session lifetime.
	 * (Convenience accessor - same as agentCapabilities.promptCapabilities)
	 */
	promptCapabilities?: PromptCapabilities;

	/**
	 * Raw agent capabilities from initialization (SDK-shaped bag).
	 * Carries loadSession, sessionCapabilities, mcpCapabilities, and
	 * promptCapabilities. Retained for prompt/MCP content capabilities; the
	 * UI MUST read {@link ChatSession.capabilities} for session/model decisions.
	 * Set during initialization and persists for the session lifetime.
	 */
	agentCapabilities?: RawAgentCapabilities;

	/**
	 * Normalized agent-capability record (total, explicit booleans).
	 * Derived once at the `acp/` edge from {@link RawAgentCapabilities}; this
	 * is the only capability shape the UI/logic reads for session-history and
	 * header decisions. Undefined before initialize resolves — consumers
	 * default to {@link NO_AGENT_CAPABILITIES}.
	 */
	capabilities?: AgentCapabilities;

	/**
	 * Information about the connected agent.
	 * Contains agent name, title, and version.
	 * Set during initialization and persists for the session lifetime.
	 */
	agentInfo?: AgentInfo;

	/**
	 * Kiro CLI engine the agent process was LAUNCHED with, recorded from
	 * {@link InitializeResult.kiroEngine}. Read this, never the live engine
	 * setting, for anything about the running tab (I235). Undefined before
	 * initialize resolves, and for a process that isn't kiro-cli (I250).
	 */
	kiroEngine?: "v2" | "v3";

	/**
	 * Whether the agent process is kiro-cli, recorded from
	 * {@link InitializeResult.kiroCli}. Undefined before initialize resolves
	 * and after an agent switch (I247).
	 */
	kiroCli?: boolean;

	/**
	 * Why this process runs V2 although its agent follows the Default (V3)
	 * engine, recorded from {@link InitializeResult.kiroEngineFallback}: the
	 * kiro-cli is too old for V3 (I302). The init result is the truth for its
	 * process, so a later V3 launch's undefined replaces it.
	 */
	kiroEngineFallback?: KiroEngineFallback;

	/** Timestamp when the session was created */
	createdAt: Date;

	/** Timestamp of the last activity in this session */
	lastActivityAt: Date;

	/** Working directory for agent file operations */
	workingDirectory: string;
}
/**
 * Domain Models for Session Updates
 *
 * These types represent session update events from the agent,
 * independent of the ACP protocol implementation. They use the same
 * type names as ACP's sessionUpdate values for consistency.
 *
 * The Adapter layer receives ACP notifications and converts them to
 * these domain types, which are then handled by the application layer.
 */

import type {
	PlanEntry,
	ToolCallContent,
	ToolCallLocation,
	ToolKind,
	ToolCallStatus,
	PermissionOption,
	SpawnTask,
	ReviewFile,
	KiroAsk,
} from "./chat";
import type { ErrorInfo, ProcessError } from "./errors";
import type { KiroSessionToolsSettings } from "./agent";

// ============================================================================
// Base Type
// ============================================================================

/**
 * Base interface for all session updates.
 * Contains the session ID that the update belongs to.
 */
interface SessionUpdateBase {
	/** The session ID this update belongs to */
	sessionId: string;
	/**
	 * True when the update arrived while a `session/load` was replaying
	 * history. Set by AcpHandler; message state gives replayed items no
	 * times (Chat Timestamps, Decision 8).
	 */
	replayed?: boolean;
	/**
	 * When the update arrived at the `acp/` edge, for an update delivered
	 * from the pending queue at adopt ([[Agent-Spawned Sessions]] §3 Times of
	 * queued items). Live updates don't carry it.
	 */
	arrivedAt?: number;
}

// ============================================================================
// Session Update Types
// ============================================================================

/**
 * Text chunk from agent's message stream.
 * Used for streaming text responses.
 */
export interface AgentMessageChunk extends SessionUpdateBase {
	type: "agent_message_chunk";
	text: string;
	/**
	 * I429: the agent's ID for the model output this chunk belongs to, when
	 * it sends one (Kiro V3 `_meta.kiro.replayId`). Read at the `acp/` edge.
	 */
	outputId?: string;
}

/**
 * Text chunk from agent's internal reasoning.
 * Used for streaming thought/reasoning content.
 */
export interface AgentThoughtChunk extends SessionUpdateBase {
	type: "agent_thought_chunk";
	text: string;
	/** I429: as on `AgentMessageChunk`. */
	outputId?: string;
}

/**
 * Text chunk from user's message during session/load.
 * Used for reconstructing user messages when loading a saved session.
 */
export interface UserMessageChunk extends SessionUpdateBase {
	type: "user_message_chunk";
	text: string;
	/**
	 * b3 §2 step 5: set on a replayed chunk, the ID of the user message it
	 * belongs to; message state gives a new message this ID.
	 */
	messageId?: string;
}

/**
 * New tool call event.
 * Creates a new tool call in the message history.
 */
export interface ToolCall extends SessionUpdateBase {
	type: "tool_call";
	toolCallId: string;
	title?: string;
	/**
	 * Optional, as in ACP. A missing status keeps the row's existing one;
	 * a new row defaults to pending (I356).
	 */
	status?: ToolCallStatus;
	kind?: ToolKind;
	content?: ToolCallContent[];
	locations?: ToolCallLocation[];
	rawInput?: { [k: string]: unknown };
	/** Tool's raw output payload (e.g. error details on failure). */
	rawOutput?: { [k: string]: unknown };
	permissionRequest?: {
		requestId: string;
		options: PermissionOption[];
		selectedOptionId?: string;
		isCancelled?: boolean;
		isActive?: boolean;
	};
	/** When PermissionManager asked for this call's permission (epoch ms). */
	requestedAt?: number;
	/** When the permission was answered (epoch ms). Cancel paths set none. */
	answeredAt?: number;
	/**
	 * b3: the session that asked, set only when the request's row is shown
	 * under another session (a helper's request in its parent's chat). Such
	 * a row is never one of the tab's own calls.
	 */
	askedBy?: string;
	/** b3 §6: on a `create_session` request row, the helper's task. */
	spawnTask?: SpawnTask;
	/** I549: on a Kiro V3 "Review changes" request row, the files it covers. */
	reviewFiles?: ReviewFile[];
	/** I544 P3: Kiro's end-of-turn review; set on every Kiro request row. */
	kiroTurnApproval?: boolean;
	/** I544 P5: why Kiro V3 asks; set on every Kiro request row with consent. */
	kiroAsk?: KiroAsk;
}

/**
 * Tool call update event.
 * Updates an existing tool call with new information.
 * Semantically identical to ToolCall for processing purposes.
 */
export interface ToolCallUpdate extends SessionUpdateBase {
	type: "tool_call_update";
	toolCallId: string;
	/**
	 * Chat Timestamps: this update carries the tool's output (codex-acp's
	 * output `_meta` keys). Set only by AcpHandler, the one place `_meta` is
	 * read; never saved.
	 */
	carriesOutput?: boolean;
	title?: string;
	status?: ToolCallStatus;
	kind?: ToolKind;
	content?: ToolCallContent[];
	locations?: ToolCallLocation[];
	rawInput?: { [k: string]: unknown };
	/** Tool's raw output payload (e.g. error details on failure). */
	rawOutput?: { [k: string]: unknown };
	permissionRequest?: {
		requestId: string;
		options: PermissionOption[];
		selectedOptionId?: string;
		isCancelled?: boolean;
		isActive?: boolean;
	};
	/** When PermissionManager asked for this call's permission (epoch ms). */
	requestedAt?: number;
	/** When the permission was answered (epoch ms). Cancel paths set none. */
	answeredAt?: number;
	/**
	 * [[Claude Code Helpers]] §3: a mirrored child's update names its asker,
	 * so a row first created by an update is marked too.
	 */
	askedBy?: string;
}

/**
 * Agent's execution plan.
 * Contains a list of tasks the agent intends to accomplish.
 */
export interface Plan extends SessionUpdateBase {
	type: "plan";
	entries: PlanEntry[];
}

/**
 * Update to available slash commands.
 * Sent when the agent's available commands change.
 */
export interface AvailableCommandsUpdate extends SessionUpdateBase {
	type: "available_commands_update";
	commands: SlashCommand[];
}

/**
 * Update to current session mode.
 * Sent when the agent switches to a different mode.
 */
export interface CurrentModeUpdate extends SessionUpdateBase {
	type: "current_mode_update";
	currentModeId: string;
}

/**
 * Session info update (title, timestamp).
 * Sent when the agent updates session metadata.
 */
export interface SessionInfoUpdate extends SessionUpdateBase {
	type: "session_info_update";
	title?: string | null;
	updatedAt?: string | null;
}

/**
 * Kiro V3 turn marker, read at the `acp/` edge from `session_info_update`
 * `_meta.kiro` ([[Agent-Spawned Sessions]] §3). Not part of the
 * {@link SessionUpdate} union yet: slice (b) PR b1 records markers in the
 * helper registry and the turn resolver only; b2 delivers them to tabs.
 */
export interface EngineTurnEvent {
	type: "engine_turn";
	phase: "start" | "end";
	turnId: string;
	/** On `end`: `end_turn`, `cancelled` or `error` (T17, T18). */
	stopReason?: string;
}

/**
 * How an engine-started turn's end was reported ([[Agent-Spawned Sessions]]
 * §3): a {@link TurnStopKind}, plus `error` for a `turn_end` with
 * `stopReason: "error"`. Normalized at the `acp/` edge.
 */
export type EngineStopKind = TurnStopKind | "error";

/**
 * Why the plugin's tracking of a process ended: it exited on its own
 * (`reconcileProcessGone`), or the plugin ended it (every other caller).
 */
export type TeardownCause = "exited" | "ended-by-plugin";

/**
 * The title a saved record gets when its chat has no user message yet
 * (`deriveSessionTitle`). Not a name Agent Console gave the chat, so the
 * chat name rule (I430 `deriveChatName`) skips it.
 */
export const UNTITLED_SESSION_TITLE = "Session";

/** Why a synthetic turn's UI ended. */
export type EngineTurnEndCause = "turn_end" | "stop" | "superseded" | "teardown";

/**
 * The turn resolver's effect for one session (§3 Reaching the tab): a
 * synthetic turn starts, its UI ends, or it settles (the I203 gate).
 */
export interface EngineTurnEffectUpdate extends SessionUpdateBase {
	type: "engine_turn_effect";
	effect: "start" | "end" | "settle" | "anchor";
	turnId: string;
	/** On `end`. */
	cause?: EngineTurnEndCause;
	/** On an `end` caused by the matching `turn_end`. */
	stopKind?: EngineStopKind;
	/** On an `end` caused by a teardown. */
	teardownCause?: TeardownCause;
	/** b3 §2 step 5, on a `start` for a helper's open turn: its `turn_start` time. */
	startedAt?: number;
	/** b3, with `startedAt`: the replayed prompt's message ID (no anchor). */
	promptId?: string;
	/** Sub-agent tabs §4, on a `start`: no anchor row yet. */
	noAnchor?: boolean;
	/** Sub-agent tabs §4, on an `end`: not observed (no stamp). */
	unobserved?: boolean;
	/** Sub-agent tabs §4, on an `anchor`: write the note first, at this time. */
	noteSentAt?: number;
}

/**
 * Sub-agent tabs §2: a mirror tab's history passed a bound before it was
 * opened; the row goes above the replay.
 */
export interface HistoryDroppedUpdate extends SessionUpdateBase {
	type: "history_dropped";
	count: number;
}

/**
 * [[Claude Code Helpers]] §4: an ACP `session_message` or
 * `session_message_chunk` on the tab's session, one message row keyed by
 * `messageId`. The handler decides the direction and the peer at the
 * `acp/` edge; fields the frame didn't carry are absent.
 */
export interface SessionMessageUpdate extends SessionUpdateBase {
	type: "session_message";
	messageId: string;
	/** Set when the frame named a sender or a recipient. */
	direction?: "from" | "to" | "other";
	/** The other session: the sender of a "from" row, the recipient of a "to" row. */
	peerSessionId?: string | null;
	/** The joined text of a `session_message` that carried content (replaces). */
	text?: string;
	/** A chunk's text (appends). */
	appendText?: string;
	/** Sub-agent tabs §4: the row anchors a mirror tab's turn. */
	promptsTurn?: boolean;
	/** Sub-agent tabs §4: the anchor's start time (its stamp's duration). */
	sentAt?: number;
}

/**
 * [[Claude Code Helpers]] §3: the listed children's open calls in this
 * transcript end. `endedBy` decides their label ("Stopped" or "Open at
 * turn end"). Applied before the queue, never wiped by a Stop.
 */
export interface HelperCallsEndedUpdate extends SessionUpdateBase {
	type: "helper_calls_ended";
	childIds: string[];
	endedBy: "stopped" | "open";
}

/** A `_kiro/session/notify` for the tab's session (§4). */
export interface SessionNotificationUpdate extends SessionUpdateBase {
	type: "session_notification";
	callerSessionId: string | null;
	severity: string | null;
	message: string;
	notifyId: string | null;
}

/**
 * b3 §6: a row about the helper limit, for the tab that shows the asking
 * session's approvals. `limit_rejected`: a `create_session` request was
 * answered `reject` at the limit. `unasked`: a helper linked with no
 * reservation and put the count over the limit. `count` is the working
 * helpers plus the reserved spawns (and, for `unasked`, the new helper).
 */
export interface HelperSpawnNoteUpdate extends SessionUpdateBase {
	type: "helper_spawn_note";
	note: "limit_rejected" | "unasked";
	count: number;
}

/**
 * I415 fix (a): a linked helper's live turn ended, with `stopReason`, while
 * it owed `sessionId` (its parent, shown by this tab) a reply: the parent
 * messaged it and it didn't message the parent back.
 */
export interface HelperNoReplyUpdate extends SessionUpdateBase {
	type: "helper_no_reply";
	helperSessionId: string;
	stopReason: string;
}

/**
 * b3 §8: a session outside the owned set is working on this tab's process
 * and no tab holds it. One row, "Session ‹title or short id› is working in
 * this tab's Kiro process.", with `rowId` as the message ID, so the panel
 * finds the row's Stop through the client while the turn lasts.
 */
export interface SessionWorkingHereUpdate extends SessionUpdateBase {
	type: "session_working_here";
	workingSessionId: string;
	/** The roster title, or null (the row shows the short ID). */
	title: string | null;
	rowId: string;
}

/**
 * I500: how a §8 working row's turn ended. `stopped`, `finished`, `error`
 * and `ended` come from the closing `turn_end`'s stop reason (`cancelled`,
 * `end_turn`, `error`, anything else); `process_ended` is the process
 * ending while the turn was open.
 */
export type WorkingEndKind = "stopped" | "finished" | "ended" | "error" | "process_ended";

/**
 * I500: the §8 working row `rowId` in this tab: its session's turn ended.
 * The tab rewrites the row in place to say how.
 */
export interface SessionWorkingEndedUpdate extends SessionUpdateBase {
	type: "session_working_ended";
	workingSessionId: string;
	rowId: string;
	ended: WorkingEndKind;
}

/** Kiro V3 approval bracket: `pending_interaction` / `interaction_resolved`. */
export interface EngineInteractionEvent {
	type: "engine_interaction";
	phase: "open" | "resolved";
	toolCallId: string;
}

/**
 * Context window and cost update for a session.
 * Sent periodically to report token usage and cost.
 */
export interface UsageUpdate extends SessionUpdateBase {
	type: "usage_update";
	/** Total context window size in tokens */
	size: number;
	/** Tokens currently in context */
	used: number;
	/** Cumulative session cost */
	cost?: { amount: number; currency: string } | null;
}

/**
 * Session configuration options have been updated.
 * Sent when the agent changes config options (mode, model, thought_level, etc.).
 * Supersedes legacy modes/models API.
 */
export interface ConfigOptionUpdate extends SessionUpdateBase {
	type: "config_option_update";
	configOptions: SessionConfigOption[];
}

/**
 * Process-level error event.
 * Emitted when the agent process encounters a system error
 * (spawn failure, command not found, etc.).
 */
export interface ProcessErrorUpdate extends SessionUpdateBase {
	type: "process_error";
	error: ProcessError;
}

// ============================================================================
// Config Option Types
// ============================================================================

/**
 * A session configuration option (e.g. mode, model, thought_level).
 * Part of the ACP configOptions API that supersedes legacy modes/models.
 */
export interface SessionConfigOption {
	id: string;
	name: string;
	description?: string | null;
	category?: string | null;
	type: "select";
	currentValue: string;
	options: SessionConfigSelectOption[] | SessionConfigSelectGroup[];
}

export interface SessionConfigSelectOption {
	value: string;
	name: string;
	description?: string | null;
}

export interface SessionConfigSelectGroup {
	group: string;
	name: string;
	options: SessionConfigSelectOption[];
}

/**
 * Flatten grouped or flat config select options into a single array.
 */
export function flattenConfigSelectOptions(
	options: SessionConfigSelectOption[] | SessionConfigSelectGroup[],
): SessionConfigSelectOption[] {
	if (options.length === 0) return [];
	if ("value" in options[0]) return options as SessionConfigSelectOption[];
	return (options as SessionConfigSelectGroup[]).flatMap((g) => g.options);
}

// ============================================================================
// Union Type
// ============================================================================

/**
 * Union of all session update types.
 *
 * These types correspond to ACP's SessionNotification.update.sessionUpdate values:
 * - agent_message_chunk: Text chunk from agent's response
 * - agent_thought_chunk: Text chunk from agent's reasoning
 * - user_message_chunk: Text chunk from user's message (session/load)
 * - tool_call: New tool call event
 * - tool_call_update: Update to existing tool call
 * - plan: Agent's task plan
 * - available_commands_update: Slash commands changed
 * - current_mode_update: Mode changed
 * - session_info_update: Session metadata changed
 * - usage_update: Context window and cost update
 * - config_option_update: Session config options changed
 *
 * All session update types include a sessionId field to identify which
 * session the update belongs to. This enables filtering/routing of updates
 * in multi-session scenarios.
 */
export interface ModelUpdate extends SessionUpdateBase {
	type: "model_update";
	modelId: string;
}

export type SessionUpdate =
	| AgentMessageChunk
	| AgentThoughtChunk
	| UserMessageChunk
	| ToolCall
	| ToolCallUpdate
	| Plan
	| AvailableCommandsUpdate
	| CurrentModeUpdate
	| SessionInfoUpdate
	| UsageUpdate
	| ConfigOptionUpdate
	| ProcessErrorUpdate
	| ModelUpdate
	| EngineTurnEffectUpdate
	| SessionNotificationUpdate
	| HelperSpawnNoteUpdate
	| HelperNoReplyUpdate
	| SessionWorkingHereUpdate
	| SessionWorkingEndedUpdate
	| SessionMessageUpdate
	| HelperCallsEndedUpdate
	| HistoryDroppedUpdate;

/**
 * Session metadata from session/list response.
 * Matches ACP SessionInfo type.
 */
export interface SessionInfo {
	/** Unique session identifier */
	sessionId: string;
	/** Working directory for the session */
	cwd: string;
	/** Human-readable session title */
	title?: string;
	/** ISO 8601 timestamp of last update */
	updatedAt?: string;
	/**
	 * Agent that owns this session. Populated on the unified Local view (mapped
	 * from `SavedSessionInfo.agentId`) so a row can render its agent badge and
	 * per-row actions resolve the agent from the row rather than the tab.
	 * Absent on raw agent `session/list` rows (server doesn't report it).
	 */
	agentId?: string;
}

/**
 * Result of session/list (unstable).
 */
export interface ListSessionsResult {
	/** Array of session metadata */
	sessions: SessionInfo[];
	/** Cursor for pagination (load more sessions) */
	nextCursor?: string;
}

/**
 * A per-agent cache of server-session metadata, mirrored on connect.
 *
 * `session/list` returns metadata only (id, cwd, title, updatedAt) — no
 * transcript — so this cache is cheap and faithful (Session History Source
 * Model Decision 1, "Mirror cheap, import explicit" tenet). It lets the Agent
 * view render last-synced rows when the tab's agent is not currently
 * connected, with a "synced N ago — connect to refresh" affordance. Never
 * presents stale data as current (the staleness corollary).
 */
export interface AgentSessionMetaCacheEntry {
	/** Cached server-session metadata from the last successful `session/list`. */
	sessions: SessionInfo[];
	/** ISO 8601 timestamp of the last successful sync. */
	syncedAt: string;
}

/**
 * Capabilities an agent launch reported at its last `initialize`, kept so a
 * tab that hasn't connected yet can still gate the Session history view on
 * what the agent can do (I260). Keyed by launch (see `agentLaunchKey`), never
 * by agent id: one agent id can launch differently (Kiro CLI V2 can't list
 * sessions, V3 can).
 */
export interface AgentCapabilityCacheEntry {
	/** The normalized record from that `initialize`. */
	capabilities: AgentCapabilities;
	/** ISO 8601 timestamp of the `initialize` that produced it. */
	learnedAt: string;
}

/**
 * Result of session operations (new, load, resume, fork).
 *
 * All session creation/restoration operations return the same structure:
 * a session ID with optional mode/model/config state.
 *
 * Note: modes and models are DEPRECATED in favor of configOptions.
 * They are kept for backward compatibility with agents that don't
 * support configOptions yet.
 */
/**
 * I459 B4: an Obsidian briefing as sent to an agent session as
 * `systemPrompt`, with the paths it was composed for.
 */
export interface SystemPromptText {
	text: string;
	cwd: string;
	vaultRoot: string;
}

export interface SessionResult {
	/** Unique session identifier */
	sessionId: string;

	/** DEPRECATED: Use configOptions instead. Kept for backward compatibility. */
	modes?: SessionModeState;

	/** DEPRECATED: Use configOptions instead. Kept for backward compatibility. */
	models?: SessionModelState;

	/** Session config options (supersedes modes/models) */
	configOptions?: SessionConfigOption[];

	/**
	 * Conversation updates (user, agent and thought chunks, tool calls) the
	 * agent replayed while `session/load` was in flight. Set by load only;
	 * undefined means not counted (resume, new, fork). Kiro V3 loads an id it
	 * never had with success and 0 here (I264).
	 */
	replayedConversationUpdates?: number;

	/**
	 * b3 §2 step 5: set by a helper's `session/load` when its replay ended
	 * inside an open turn: the ID of the last replayed user message after the
	 * last replayed `turn_end`. The open turn takes it as its prompt.
	 */
	openTurnPromptId?: string;

	/**
	 * I459 B6: the request that succeeded carried `systemPrompt`. False when
	 * the agent doesn't advertise it, no text was offered, the connection had
	 * a rejection on record, or the request was retried without the field.
	 */
	systemPromptSent?: boolean;
}

/**
 * A chat's public, stable ID: the `recordId` of its history record. Opaque:
 * new chats get a UUID, chats migrated before I269 keep their first agent
 * session id. Never parse it; URI-encode it in links. See
 * [[Agent Console Chat ID]].
 */
export type ChatId = string;

/**
 * Locally saved session metadata.
 *
 * Used when agent doesn't support session/list but supports load/resume/fork.
 * Saved to plugin settings via plugin.saveData().
 */
export interface SavedSessionInfo {
	/**
	 * Plugin-owned record id (I269). Stable for the life of the chat; also the
	 * stem of its message file (`sessions/{recordId}.json`). Migrated records
	 * use their first agent session id. Look a record up by agent id only
	 * through `sessionId` (`findSessionRecord`), never through this field.
	 */
	recordId: ChatId;
	/** The agent session id this chat currently runs as. A fallback changes it. */
	sessionId: string;
	/** Agent ID that created this session */
	agentId: string;
	/** Working directory for the session */
	cwd: string;
	/** Human-readable session title (first 50 chars of first user message) */
	title?: string;
	/** ISO 8601 timestamp of session creation */
	createdAt: string;
	/** ISO 8601 timestamp of last activity */
	updatedAt: string;
	/**
	 * ISO 8601 time of the chat's last saved turn (searchable tab list).
	 * Written only by `SessionStore.recordTurnSave` with `turnEnded: true`;
	 * renames, AI titles, context-note and debounced saves keep it. Absent on
	 * records saved before it existed (readers fall back to `updatedAt`).
	 */
	lastTurnAt?: string;
	/**
	 * I459 B4: the agent session id this record's chat got the Obsidian
	 * briefing as ACP `systemPrompt` at bind. A reconnect of that session
	 * that finds no saved text arms the in-prompt briefing instead of reading
	 * its history as already holding it. Written by `recordTurnSave`; dropped
	 * when the record moves to another session that didn't get it.
	 */
	systemPromptSessionId?: string;
	/**
	 * The title is the user's own rename ([[Agent-Spawned Sessions]] §2
	 * Label). Set by `SessionStore.renameSession`, cleared by nothing; an
	 * engine title never replaces a marked title.
	 */
	titleIsCustom?: boolean;
	/**
	 * Kiro engine of the session's latest saved turn (D2). Written only by
	 * `SessionStore.recordTurnSave`; a save without one keeps it. Read through
	 * `parseSessionEngine`. Absent on records saved before D2.
	 */
	kiroEngine?: "v2" | "v3";
	/**
	 * b3: the parent session this chat was linked to as a helper
	 * ([[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1).
	 * Set by `SessionStore.recordHelperLink`; cleared by a save that moves the
	 * record to another session.
	 */
	helperOf?: string;
	/**
	 * [[Claude Code sub-agent tabs]] §5: the record is a sub-agent's (an ACP
	 * child of this parent session). It opens read-only and never acquires a
	 * session; unlike `helperOf`, nothing wakes, marks stale or lists it.
	 */
	subagentOf?: string;
	/**
	 * b3: raised by one at every link and every release of the helper's tab;
	 * values never repeat. With `helperSynced`, says whether the record has
	 * caught up with the engine's copy (§2 "When the record is replaced").
	 */
	helperStale?: number;
	/**
	 * b3: the highest `helperStale` value a save caught up with (absent means
	 * 0). Only rises. The record is stale while `helperStale > helperSynced`.
	 */
	helperSynced?: number;
	/**
	 * b3 delta-3: links the view saw for this helper (both branches of the
	 * `linked` handler). Only rises. Tab releases don't touch it.
	 */
	helperLinks?: number;
	/**
	 * b3 delta-3: the `helperLinks` value at the user's Clear. The tray row
	 * stays hidden while `helperLinks ?? 0` still equals it.
	 */
	helperTrayHiddenAt?: number;
	/**
	 * b3 delta-3: the highest `helperLinks` value the parent's agent was told
	 * this helper isn't running (§14). Only rises.
	 */
	helperEndNoted?: number;
	/**
	 * b3 delta-3: session IDs this chat's record moved away from (fallbacks
	 * and turn-save moves), oldest first, at most 20, never the record's own
	 * `sessionId`. Roots for the chat's earlier helpers.
	 */
	priorSessionIds?: string[];
}
/**
 * Domain Models for Agent Initialization Results
 *
 * These types represent the result of agent initialization,
 * including capabilities, agent info, and authentication methods.
 * They are returned by AcpClient.initialize() and stored
 * in ChatSession for the session lifetime.
 */

// ============================================================================
// Agent Capabilities
// ============================================================================

/**
 * Capabilities for prompt content types.
 *
 * Describes which content types the agent supports in prompts.
 * All capabilities default to false if not specified.
 */
export interface PromptCapabilities {
	/** Agent supports image content in prompts */
	image?: boolean;

	/** Agent supports audio content in prompts */
	audio?: boolean;

	/** Agent supports embedded context (Resource) in prompts */
	embeddedContext?: boolean;
}

/**
 * MCP (Model Context Protocol) capabilities supported by the agent.
 */
export interface McpCapabilities {
	/** Agent supports connecting to MCP servers over HTTP */
	http?: boolean;

	/** Agent supports connecting to MCP servers over SSE (deprecated) */
	sse?: boolean;
}

/**
 * Session-related capabilities (unstable features).
 * From agentCapabilities.sessionCapabilities in initialize response.
 */
export interface SessionCapabilities {
	/** session/resume support (unstable) */
	resume?: Record<string, unknown>;
	/** session/fork support (unstable) */
	fork?: Record<string, unknown>;
	/** session/list support (unstable) */
	list?: Record<string, unknown>;
	/** session/close support (unstable) — used only inside `acp/` (F15) */
	close?: Record<string, unknown>;
	/** session/delete support — used only inside `acp/` (I259) */
	delete?: Record<string, unknown>;
	/**
	 * I459 B1: the agent takes client system-level instructions
	 * (`systemPrompt`) on session/new, load, resume and fork. Used only inside
	 * `acp/`; the rest of the app asks `AcpClient.takesSystemPrompt()`.
	 */
	systemPrompt?: Record<string, unknown>;
}

/**
 * Raw agent capabilities exactly as advertised over ACP `initialize`.
 *
 * This is the unnormalized SDK-shaped bag: optional fields, `undefined`
 * sub-capabilities, the whole external-variance surface. It is retained as
 * the carrier for prompt/MCP content capabilities, but the rest of the app
 * MUST NOT branch on its session-capability shape — it consumes the
 * normalized {@link AgentCapabilities} record instead. The single place that
 * maps this bag → the domain record is {@link AcpTypeConverter.toAgentCapabilities}.
 */
export interface RawAgentCapabilities {
	/** Whether the agent supports session/load for resuming sessions (stable) */
	loadSession?: boolean;

	/** Session management capabilities (unstable features) */
	sessionCapabilities?: SessionCapabilities;

	/** MCP connection capabilities */
	mcpCapabilities?: McpCapabilities;

	/** Prompt content type capabilities */
	promptCapabilities?: PromptCapabilities;
}

/**
 * Normalized, uniform agent-capability domain record.
 *
 * Produced ONCE at the `acp/` edge ({@link AcpTypeConverter.toAgentCapabilities})
 * from {@link RawAgentCapabilities}. Every field is a **total, explicit
 * boolean** — there is no `undefined`-means-something ambiguity. This is the
 * only capability shape the rest of the app reads; UI/logic never inspects
 * the raw SDK capability objects nor branches on agent id.
 *
 * Read-time resolvers (`deriveSessionHistoryView`) take
 * this record as input. See [[Agent Capability Normalization]].
 */
export interface AgentCapabilities {
	/** Agent advertises `session/list` (can enumerate server-side sessions). */
	listsSessions: boolean;

	/** Agent advertises `session/load` (restores a session by replaying history). */
	restoresViaLoad: boolean;

	/** Agent advertises `session/resume` (restores a session without replay). */
	restoresViaResume: boolean;

	/** Agent advertises `session/fork` (branches a new session from an existing one). */
	forks: boolean;

	/**
	 * Agent advertises `session/close` (frees one session's resources on a
	 * live process). Without it, a session lives until the process exits, so
	 * starting a fresh chat on the same process must respawn it instead
	 * (Kiro V2 keeps a full MCP set per session — I210).
	 */
	closesSessions: boolean;

	/**
	 * Agent advertises `session/delete` (removes a session from its
	 * `session/list`). Retirement deletes a session this process created and
	 * never sent to, so empty chats don't pile up in the Agent view (I259).
	 */
	deletesSessions: boolean;

	/**
	 * Agent reports model state the header can display.
	 *
	 * ACP SDK 0.14.1 exposes NO model capability in `initialize` (model
	 * selectors were dropped; model state, when present, arrives per-session).
	 * So this normalizes to `false` for every agent at this SDK version. It is
	 * kept as a total, explicit field and is the SINGLE wire-point to flip if
	 * the SDK reintroduces an initialize-time model capability — never by
	 * re-scattering raw reads across the UI.
	 */
	reportsModels: boolean;
}

/**
 * The normalized record for an agent that advertised no capabilities (or
 * before `initialize` has resolved). Every axis is `false`. Used as the
 * default so consumers always read a total record, never `undefined`.
 */
export const NO_AGENT_CAPABILITIES: AgentCapabilities = {
	listsSessions: false,
	restoresViaLoad: false,
	restoresViaResume: false,
	forks: false,
	closesSessions: false,
	deletesSessions: false,
	reportsModels: false,
};

// ============================================================================
// Agent Info
// ============================================================================

/**
 * Information about the agent implementation.
 *
 * Provided by the agent during initialization for identification
 * and debugging purposes.
 *
 * Note: This is distinct from the UI-level AgentDisplayInfo { id, displayName }
 * used in hooks/components for agent switching UI.
 */
export interface AgentInfo {
	/** Programmatic identifier for the agent */
	name: string;

	/** Human-readable display name */
	title?: string;

	/** Version string (e.g., "1.0.0") */
	version?: string;
}

// ============================================================================
// Initialize Result
// ============================================================================

/**
 * Result of initializing a connection to an agent.
 */
export interface InitializeResult {
	/** Available authentication methods */
	authMethods: AuthenticationMethod[];

	/** Protocol version supported by the agent (ACP uses number) */
	protocolVersion: number;

	/**
	 * Prompt capabilities supported by the agent.
	 * Indicates which content types can be included in prompts.
	 * (Convenience accessor - same as agentCapabilities.promptCapabilities)
	 */
	promptCapabilities?: PromptCapabilities;

	/**
	 * Raw agent capabilities from initialization (SDK-shaped bag).
	 * Contains loadSession, sessionCapabilities, mcpCapabilities, and
	 * promptCapabilities. Retained for prompt/MCP content capabilities.
	 */
	agentCapabilities?: RawAgentCapabilities;

	/**
	 * Normalized agent-capability record, produced at the `acp/` edge from
	 * {@link RawAgentCapabilities}. Total, explicit booleans — the uniform
	 * shape the rest of the app consumes (see {@link AgentCapabilities}).
	 */
	capabilities: AgentCapabilities;

	/**
	 * Information about the agent implementation.
	 * Contains name, title, and version.
	 */
	agentInfo?: AgentInfo;

	/**
	 * Kiro CLI engine this process was launched with: "v3" for a V3 launch,
	 * "v2" for any other kiro-cli launch, undefined when the process isn't
	 * kiro-cli (I250). Set exactly when {@link kiroCli} is true. Normalized
	 * once at the `acp/` edge from the launch config (I235).
	 */
	kiroEngine?: "v2" | "v3";

	/**
	 * Whether this process is kiro-cli: a V3 launch, or a kiro-cli /
	 * kiro-cli-chat launch command. Normalized once at the `acp/` edge from
	 * the launch config, never from the agent id (I247).
	 */
	kiroCli: boolean;

	/**
	 * Set when the agent follows the Default (V3) engine but the kiro-cli
	 * rejected `--agent-engine` (too old for V3), so this process was
	 * relaunched without it and runs V2 (I302). Normalized at the `acp/`
	 * edge from the launch config.
	 */
	kiroEngineFallback?: KiroEngineFallback;
}

/** Why a Kiro process runs V2 instead of its Default V3 (I302). */
export type KiroEngineFallback = "old-cli";

/**
 * How a lazy-owner wake ended (I387, `useLazySession.wakeNow`): connected,
 * failed to connect, replaced by a reset, or a bound session whose agent
 * process has exited.
 */
/**
 * `blocked`: a first-run card is visible and the start wasn't explicit, so
 * nothing started (design C § 6). Callers don't report it as a failure.
 */
export type WakeOutcome =
	| "ready"
	| "failed"
	| "superseded"
	| "agent-stopped"
	| "blocked";

/** The parent client's §12 data path (`getHelperRows`, `onHelperRowsChange`). */
export interface HelperRowsSource {
	getHelperRows(): HelperRowFacts[];
	onHelperRowsChange(callback: () => void): () => void;
}

/**
 * b3 §12: what a Helpers tray row reads about one linked helper, from the
 * registry and the managers that can hold its requests.
 */
export interface HelperRowFacts {
	sessionId: string;
	parentSessionId: string;
	title: string | null;
	reportedStatus: string | null;
	currentTurnId: string | null;
	openInteractions: number;
	/**
	 * I497: when the oldest open interaction opened (ms); null when none is
	 * open, or when any open one has no recorded time (age unknown).
	 */
	oldestInteractionOpenedAt: number | null;
	turnStartedAt: number | null;
	/**
	 * The helper's last `turn_end`, its stop reason normalized at the `acp/`
	 * edge by `toEngineStopKind` (I434), so the tray never reads raw strings.
	 */
	lastTurnEnd: { stopKind: EngineStopKind; at: number } | null;
	lastActivity: string | null;
	linkedAt: number | null;
	/** A request from the helper waits in a manager (the parent's or its tab's). */
	pending: boolean;
	/**
	 * For a helper started by a helper: the requesting helper's ID and its
	 * engine title (the UI resolves the name with the title rule, b3 delta-2).
	 */
	startedBy: { sessionId: string; engineTitle: string | null } | null;
	/** b3 §1: no tab shows the helper (no route, no attach in progress). */
	tabless: boolean;
	/**
	 * I504: a request from the helper waits in the process owner's own
	 * approval area (its line renders in the owner's message list), not in
	 * a joined chat's or the helper's own tab.
	 */
	heldByOwner: boolean;
	/**
	 * [[Claude Code Helpers]] §5: a helper tab can be opened for it. Omitted
	 * means true (every helper the registry lists has a transcript trait).
	 */
	openable?: boolean;
	/** §5: Stop can cancel it (`canCancel`). Omitted means true. */
	stoppable?: boolean;
	/** §2: the agent type, a tooltip line. */
	role?: string | null;
	/** §5: the agent reported no current state ("State unknown"). */
	observedUnknown?: boolean;
	/** §5: the last end was `idle` with no stop reason ("Idle"). */
	endedIdle?: boolean;
	/** Sub-agent tabs §4 Banner: the child works in the parent's folder. Omitted means true. */
	sameFolder?: boolean;
}

/** Where a helper's held request is, read from the parent client (b3 §12 Review). */
export type HelperRequestLocation =
	| {
			/** In the parent's approval area (its own manager). */
			kind: "parent";
			/** The helper's first held request's row (I546: it has its own buttons). */
			toolCallId: string;
	  }
	| { kind: "tab" }
	| {
			/** I504: in the approval area of the joined chat that started the helper. */
			kind: "chat";
			chatSessionId: string;
			toolCallId: string;
	  }
	| { kind: "none" };
