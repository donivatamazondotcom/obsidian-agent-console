/**
 * Domain Models for Chat Messages
 *
 * These types are independent of the Agent Client Protocol (ACP) library.
 * They represent the core domain concepts of this plugin and remain stable
 * even if the underlying protocol changes. The Adapter layer handles conversion
 * between these domain types and ACP protocol types.
 */

// ============================================================================
// Core Types
// ============================================================================

/**
 * Message role in a conversation.
 * - assistant: AI agent's messages
 * - user: User's messages
 * - system: a row the plugin wrote (Agent-Spawned Sessions §11). Holds
 *   exactly one `system_note` or `session_notification` item.
 */
export type Role = "assistant" | "user" | "system";

/**
 * The fact a `system_note` row states. `engine_turn` is the anchor of a turn
 * the engine started (it is a turn prompt, `isTurnPrompt`); the others are
 * plain rows. Stored as written, so a later build's kind still loads.
 */
export type SystemNoteKind =
	| "engine_turn"
	| "detached"
	| "loaded_again"
	| "queue_dropped"
	| "action_stopped"
	| "attach_failed"
	| "now_runs_in"
	| "helpers_stopped"
	| "process_ended"
	/** b3 §6: a `create_session` request rejected at the helper limit. */
	| "helper_limit_rejected"
	/** b3 §6: a helper linked with no reservation, over the limit. */
	| "helper_unasked"
	/** b3 §8: a session no tab holds is working on this tab's process. */
	| "session_working_here"
	/** I500: that row, rewritten when the session's turn ended (`workingEnded`). */
	| "session_working_ended"
	/** I415 fix (a): a helper ended a turn this chat started without messaging it. */
	| "helper_no_reply"
	/** [[Claude Code sub-agent tabs]] §2: a continued sub-agent's tab shows only new work. */
	| "subagent_continued";

/** The helper's task on a `create_session` approval (b3 §6). */
export interface SpawnTask {
	prompt: string;
	agent?: string;
	model?: string;
}

/**
 * I544 P5 (D8): Kiro V3's measured reason for an ask, read from
 * `_meta.kiro.consent` (`acp/kiro-session-parsers.ts` `readKiroAsk`).
 * `askRule` and `protectedPath` are never answered by Auto-allow.
 */
export type KiroAsk =
	| "askRule"
	| "protectedPath"
	| "spawn"
	| "notSaveable"
	| "kiroOwn"
	| "noRule"
	| "other"
	/** A Kiro request with no consent record, so a re-ask still replaces the reason. */
	| "none";

/**
 * I549: one file Kiro V3's end-of-turn "Review changes" asks about
 * (`_meta.kiro.files`), with the diffs this chat already holds for it.
 * `diffs` is filled by the transcript writer when the ask arrives.
 */
export interface ReviewFile {
	path: string;
	toolCallId?: string;
	diffs?: DiffContent[];
}

/**
 * Status of a tool call execution.
 */
export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed";

/**
 * Categories of tool operations.
 */
export type ToolKind =
	| "read" // Reading files or data
	| "edit" // Modifying existing content
	| "delete" // Removing files or data
	| "move" // Moving or renaming
	| "search" // Searching through content
	| "execute" // Running commands or scripts
	| "think" // Agent reasoning/planning
	| "fetch" // Fetching external resources
	| "switch_mode" // Changing operation mode
	| "other"; // Other operations

// ============================================================================
// Tool Call Content Types
// ============================================================================

/**
 * Content that can be included in a tool call result: diffs, terminal
 * output, and standard ACP content blocks (I459 C1, #386).
 */
export type ToolCallContent = DiffContent | TerminalContent | ToolResultItem;

/**
 * A standard ACP content block a tool returned as its result (text, image,
 * audio, link or embedded resource). Rendered by `ToolResultContent`.
 */
export interface ToolResultItem {
	type: "content";
	content: ToolResultBlock;
}

/**
 * Domain form of an ACP `ContentBlock` inside a tool result.
 *
 * Image and audio `data` is base64. It is absent only on a block restored
 * from a transcript whose save left it out under the media caps (I459 C4);
 * `omittedBytes` then holds the size that was left out, for the placeholder.
 * An embedded blob keeps only its decoded size, never its bytes.
 */
export type ToolResultBlock =
	| { type: "text"; text: string }
	| { type: "image"; mimeType: string; data?: string; omittedBytes?: number }
	| { type: "audio"; mimeType: string; data?: string; omittedBytes?: number }
	| {
			type: "resource_link";
			uri: string;
			name: string;
			title?: string;
			mimeType?: string;
			size?: number;
	  }
	| {
			type: "resource";
			resource:
				| { kind: "text"; uri: string; text: string; mimeType?: string }
				| { kind: "blob"; uri: string; mimeType?: string; size: number };
	  };

/**
 * Represents a file modification with before/after content.
 */
export interface DiffContent {
	type: "diff";
	path: string;
	newText: string;
	oldText?: string | null; // null or undefined for new files
}

/**
 * Reference to a terminal session created by a tool call.
 */
export interface TerminalContent {
	type: "terminal";
	terminalId: string;
}

// ============================================================================
// Supporting Types
// ============================================================================

/**
 * Location information for tool operations (e.g., which file/line was affected).
 */
export interface ToolCallLocation {
	path: string;
	line?: number | null; // null if the entire file is affected
}

/**
 * User's choice for permission requests.
 */
export interface PermissionOption {
	optionId: string;
	name: string;
	kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
	/**
	 * Kiro V3 (S5): the scope choices a persistent option offers before it's
	 * sent. Absent for one-time choices and agents that send no consent context.
	 */
	scopeOffer?: PermissionScopeOffer;
	/**
	 * I544: on a Kiro V3 `allow_always` option, Always allow can only last this
	 * chat, because Kiro sent no workspace root (with or without a pattern).
	 * Rides on the option so it survives every rebuild of the request.
	 */
	alwaysLastsOneChat?: true;
}

/** What the user can pick for a persistent Kiro V3 permission choice. */
export interface PermissionScopeOffer {
	/** "This vault" is offered (the server sent a workspace root). */
	workspace: boolean;
	/** The exact command or file the request is about. */
	resource: string;
	/** Kiro's suggested pattern for shell commands, e.g. "npm run *". */
	pattern?: string;
}

/** The user's pick for a persistent Kiro V3 permission choice. */
export interface PermissionScopeChoice {
	/** "workspace" = this vault, across chats; "session" = this chat only. */
	scope: "workspace" | "session";
	match: "exact" | "pattern";
}

/**
 * Active permission request information.
 * Derived from messages by scanning for tool_call content with isActive permission.
 */
export interface ActivePermission {
	/** Permission request ID */
	requestId: string;
	/** Tool call ID that triggered the request */
	toolCallId: string;
	/** Available permission options */
	options: PermissionOption[];
}

/**
 * Entry in an agent's plan/task list.
 */
export interface PlanEntry {
	content: string;
	status: "pending" | "in_progress" | "completed";
	priority: "high" | "medium" | "low";
}

/**
 * Tool call information for permission requests.
 * Contains details about the operation being requested for user approval.
 */
export interface ToolCallInfo {
	toolCallId: string;
	title?: string | null;
	status?: ToolCallStatus | null;
	kind?: ToolKind | null;
	content?: ToolCallContent[] | null;
	locations?: ToolCallLocation[] | null;
	rawInput?: { [k: string]: unknown }; // Tool's input parameters
	rawOutput?: { [k: string]: unknown }; // Tool's output data
}

// ============================================================================
// Chat Message
// ============================================================================

/**
 * A single message in the chat history.
 *
 * Messages can contain multiple content blocks of different types
 * (text, images, tool calls, etc.) to represent rich conversations.
 */
export interface ChatMessage {
	id: string;
	role: Role;
	content: MessageContent[];
	/**
	 * Creation time. Kept as is for its existing readers (export file name,
	 * per-message times in the export); never rendered as a stamp, because
	 * chats imported from the Agent view hold load times here.
	 */
	timestamp: Date;
	/** True when the message is queued but not yet sent (optimistic display). */
	pending?: boolean;
	// Chat Timestamps: times are epoch ms; null means unknown (replayed
	// history, a value the load edge couldn't trust). Absent on chats saved
	// before the feature. Set on prompts (user messages) only.
	/** When the prompt was sent to the agent. */
	sentAt?: number | null;
	/** When this prompt's turn ended. Absent while the turn runs. */
	turnEndedAt?: number | null;
	/** How this prompt's turn ended. */
	turnEndKind?: TurnEndKind;
	/** Time during the turn when at least one permission was pending. */
	turnWaitMs?: number | null;
	/** Agent working time: end minus send minus wait, never below 0. */
	turnMs?: number | null;
}

/** How a turn ended, for its end stamp. */
export type TurnEndKind = "done" | "failed" | "stopped";

/**
 * Time fields every content item can carry (Chat Timestamps). Epoch ms;
 * null means unknown.
 */
export interface ContentTiming {
	/** When the item first arrived (text: when its first chunk arrived). */
	arrivedAt?: number | null;
	/**
	 * True when the item arrived more than the gap threshold after the
	 * turn's last live update. Decided once, at arrival.
	 */
	gapBefore?: boolean;
}

/**
 * Different types of content that can appear in a message.
 *
 * This union type represents all possible content blocks:
 * - text: Plain text from user or agent
 * - agent_thought: Agent's internal reasoning (often collapsed in UI)
 * - image: Visual content (base64 encoded)
 * - resource_link: Reference to a file the agent can access (URI only)
 * - tool_call: Agent's tool execution with results
 * - plan: Agent's task breakdown
 * - permission_request: Request for user approval
 * - terminal: Reference to a terminal session
 * - system_note / session_notification: rows the plugin wrote (system role)
 */
export type MessageContent = (
	| {
			type: "text";
			text: string;
	  }
	| {
			type: "text_with_context";
			text: string;
			autoMentionContext?: {
				noteName: string;
				notePath: string;
				selection?: {
					fromLine: number;
					toLine: number;
				};
			};
	  }
	| {
			type: "agent_thought";
			text: string;
	  }
	| {
			type: "image";
			data: string; // Base64 encoded image data
			mimeType: string; // e.g., "image/png"
			uri?: string; // Optional source URI
	  }
	| {
			type: "resource_link";
			uri: string; // Resource URI (e.g., "file:///path/to/file.pdf")
			name: string; // Human-readable file name
			mimeType?: string; // e.g., "application/pdf"
			size?: number; // File size in bytes
	  }
	| {
			type: "tool_call";
			toolCallId: string;
			title?: string | null;
			status: ToolCallStatus;
			kind?: ToolKind;
			content?: ToolCallContent[];
			locations?: ToolCallLocation[];
			rawInput?: { [k: string]: unknown };
			rawOutput?: { [k: string]: unknown };
			permissionRequest?: {
				requestId: string;
				options: PermissionOption[];
				selectedOptionId?: string;
				isCancelled?: boolean;
				isActive?: boolean;
			};
			// Chat Timestamps (epoch ms; null = unknown).
			/** When the call first appeared. */
			startedAt?: number | null;
			/** Set once, on the first completed or failed status, or by the turn-end closer. */
			endedAt?: number | null;
			/** When its permission was asked. Kept here, not in permissionRequest, which merges replace whole. */
			requestedAt?: number | null;
			/** When its permission was answered. */
			answeredAt?: number | null;
			/** Its own request-to-answer time. */
			waitMs?: number | null;
			/** True when a turn end closed it while still open. Wins at render. */
			interrupted?: boolean;
			/**
			 * I503: an interrupted call a rejoin continued. Its first finished
			 * status ends it (no time when a wait was open at the close).
			 * Cleared at the turn end.
			 */
			reopened?: boolean;
			/**
			 * b3: the session that asked, on a request row shown under another
			 * session (a helper's request in its parent's chat). Never one of
			 * this chat's own calls.
			 */
			askedBy?: string;
			/**
			 * [[Claude Code Helpers]] §3: how a mirrored child's call was
			 * closed (its own `idle`, the parent's close, the process end).
			 * Read before the parent prompt's end kind.
			 */
			endedBy?: "stopped" | "open";
			/** b3 §6: on a `create_session` request row, the helper's task. */
			spawnTask?: SpawnTask;
			/** I549: on a Kiro "Review changes" row, the files it covers. */
			reviewFiles?: ReviewFile[];
			/** I544 P3: Kiro V3's end-of-turn review (Autopilot decides it). */
			kiroTurnApproval?: boolean;
			/** I544 P5: why Kiro V3 asks (`readKiroAsk`); the card line reads it. */
			kiroAsk?: KiroAsk;
	  }
	| {
			type: "plan";
			entries: PlanEntry[];
	  }
	| {
			type: "permission_request";
			toolCall: ToolCallInfo;
			options: PermissionOption[];
			selectedOptionId?: string;
			isCancelled?: boolean;
			isActive?: boolean;
	  }
	| {
			type: "terminal";
			terminalId: string;
	  }
	| {
			/** A row the plugin wrote; `text` is shown as stored (§11). */
			type: "system_note";
			noteKind: SystemNoteKind;
			text: string;
			/**
			 * `helper_no_reply`: the helper the row is about (its Open helper).
			 * `session_working_here` (I420 part 1 §4): the working session,
			 * whose name in the row opens that chat.
			 */
			helperSessionId?: string;
			/** `session_working_here`: the name as written into `text`. */
			helperLabel?: string;
			/**
			 * `engine_turn` (I503): the engine turn this anchor starts, so a
			 * rejoin continues it instead of writing another. `now_runs_in`
			 * (I518): the engine turn the row was written in, so a rejoin in
			 * the same turn writes no second row. Absent on rows written before
			 * these builds.
			 */
			turnId?: string;
			/**
			 * `session_working_ended` (I500): how the session's turn ended, as
			 * the engine or the process reported it. Stored as written, so a
			 * later build's value still loads (the row then shows `text`).
			 */
			workingEnded?: string;
	  }
	| {
			/** A message another session sent this one (`_kiro/session/notify`, §4). */
			type: "session_notification";
			callerSessionId: string | null;
			/** Resolved when the row is written: tab label, engine title, short ID. */
			senderLabel: string;
			severity: string | null;
			text: string;
			notifyId: string | null;
			/**
			 * [[Claude Code Helpers]] §4: an ACP session message. `to`: this
			 * session sent it to `callerSessionId`; `other`: the peer isn't
			 * known. Absent: a message from `callerSessionId` (a Kiro notify,
			 * or a row written by an older build).
			 */
			direction?: "from" | "to" | "other";
			/** §4: the ACP message ID the row is keyed by. */
			messageId?: string;
			/** Sub-agent tabs §4: the row anchors a mirror tab's turn. */
			promptsTurn?: boolean;
	  }
) &
	ContentTiming;
/**
 * Attached file for ChatInput.
 *
 * Two kinds:
 * - "image": Base64 embedded image (from paste or D&D with image capability)
 * - "file": File reference by path (D&D non-image, or D&D image without capability)
 */
export interface AttachedFile {
	id: string;
	kind: "image" | "file";
	mimeType: string;

	/** Base64-encoded data (only for kind === "image") */
	data?: string;

	/** File name for display (only for kind === "file") */
	name?: string;

	/** Absolute file path (only for kind === "file") */
	path?: string;

	/** File size in bytes (only for kind === "file", for display + resource_link) */
	size?: number;

	/**
	 * Why a file that could have gone inline went as a file link instead. Set
	 * at intake only when an image the composer would embed went as a file
	 * because the agent can't take images; drives the chip's explanation.
	 * Display-only: never sent to the agent.
	 */
	sentAsFile?: "agent-no-images";
}

/**
 * ChatInput component state that can be shared between views.
 * Used for broadcast-prompt command.
 */
export interface ChatInputState {
	/** Text content in the input field */
	text: string;
	/** Attached files (images and non-image files) */
	files: AttachedFile[];
}

/**
 * A message queued to auto-send when the current streaming turn completes
 * (queue-next-message feature, GitHub #82).
 *
 * Runtime-only — never persisted. The composer text remains the single
 * source of truth and is persisted for free by the per-tab draft-preservation
 * feature ({@link ChatInputState}). A queued message therefore degrades to a
 * plain preserved draft across any boundary that destroys the turn it was
 * waiting on (close/reopen, restart). v1 scope is text + already-staged
 * attachments captured at queue time.
 */
export interface QueuedMessage {
	/** Trimmed message text captured at queue time. */
	content: string;
	/** Attachments staged at queue time (in-memory; not persisted). */
	attachments?: AttachedFile[];
	/**
	 * Set when this message is a DETACHED send — an agent-emitted interactive
	 * surface action (A2UI-I08), not composer text. Carries the originating
	 * surfaceId. Two consequences the composer depends on:
	 *
	 *  1. The flush must NOT clear the composer (D8: an action send never
	 *     touches an unsent draft).
	 *  2. A failed acquisition RELEASES the slot instead of holding it — there
	 *     is no composer text to retry from, so holding would strand the
	 *     surface as pending with the composer blocked.
	 */
	detachedSurfaceId?: string;
}
/**
 * Prompt Content Types
 *
 * Types representing content that can be included in a prompt sent to the agent.
 * These correspond to ACP ContentBlock types but are defined independently
 * to maintain domain layer isolation.
 */

/**
 * Text content in a prompt
 */
export interface TextPromptContent {
	type: "text";
	text: string;
}

/**
 * Image content in a prompt
 *
 * Images are sent as Base64-encoded data with their MIME type.
 * Supported MIME types: image/png, image/jpeg, image/gif, image/webp
 */
export interface ImagePromptContent {
	type: "image";
	/** Base64-encoded image data (without data: prefix) */
	data: string;
	/** MIME type of the image */
	mimeType: string;
}

/**
 * Annotations for resource content (ACP spec compliant)
 *
 * Provides hints to the agent about how to use or prioritize the resource.
 */
export interface ResourceAnnotations {
	/** Intended audience(s) for this resource */
	audience?: ("user" | "assistant")[];
	/** Importance (0.0 = least important, 1.0 = most important) */
	priority?: number;
	/** Last modified timestamp (ISO 8601) */
	lastModified?: string;
}

/**
 * Embedded resource content in a prompt
 *
 * Used when agent supports embeddedContext capability.
 * Contains file content with URI and metadata.
 * This allows the agent to receive structured context about referenced files.
 */
export interface ResourcePromptContent {
	type: "resource";
	resource: {
		/** Resource URI (e.g., "file:///path/to/note.md") */
		uri: string;
		/** MIME type of the resource */
		mimeType: string;
		/** Text content of the resource */
		text: string;
	};
	/** Optional annotations for the resource */
	annotations?: ResourceAnnotations;
}

/**
 * Resource link content in a prompt
 *
 * References a file by URI without embedding its contents.
 * The agent is expected to access the file itself.
 * No prompt capability is required (unlike image/audio/resource).
 */
export interface ResourceLinkPromptContent {
	type: "resource_link";
	/** Resource URI (e.g., "file:///path/to/document.pdf") */
	uri: string;
	/** Human-readable file name */
	name: string;
	/** MIME type of the resource */
	mimeType?: string;
	/** File size in bytes */
	size?: number;
}

/**
 * Union type for all prompt content types
 */
export type PromptContent =
	| TextPromptContent
	| ImagePromptContent
	| ResourcePromptContent
	| ResourceLinkPromptContent;
