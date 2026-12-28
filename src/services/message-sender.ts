/**
 * Message Service
 *
 * Pure functions for prompt preparation and sending.
 * Extracted from SendMessageUseCase for better separation of concerns.
 *
 * Responsibilities:
 * - Process mentions (@[[note]] syntax)
 * - Add auto-mention for active note
 * - Convert mentions to file paths
 * - Send prompt to agent via AcpClient
 * - Handle authentication errors with retry logic
 */

import type { ChatIdMention } from "../resolvers/chat-id-mentions";
import type { AcpClient } from "../acp/acp-client";
import { getLogger } from "../utils/logger";
import type {
	IVaultAccess,
	NoteMetadata,
	EditorPosition,
} from "../services/vault-service";
import type { AcpError } from "../types/errors";
import {
	isAuthRequiredError,
	toAcpError,
	isEmptyResponseError,
} from "../utils/error-utils";
import type { AuthenticationMethod, TurnStopKind } from "../types/session";
import type {
	PromptContent,
	ImagePromptContent,
	ResourcePromptContent,
	ResourceLinkPromptContent,
} from "../types/chat";
import {
	extractMentionedNotes,
	type IMentionService,
} from "../utils/mention-parser";
import type { TitleStrategy } from "../types/title-strategy";
import { TITLE_RUBRIC } from "../utils/system-instructions";
import {
	composeObsidianSystemPrompt,
	DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
	type ObsidianSystemPromptSettings,
} from "../utils/obsidian-system-prompt";
import { convertWindowsPathToWsl } from "../utils/platform";
import { buildFileUri } from "../utils/paths";
import {
	buildContextBlocks,
	takeLeadingContextBlock,
} from "./context-builder";
import { takeLeadingCarryOverBlock } from "./carry-over-builder";
import {
	takeLeadingAttachedFile,
	takeTrailingAttachedFile,
} from "../acp/kiro-v3";
import {
	fileMentionUris,
	takeLeadingFileMention,
	takeTrailingContextBlock,
	takeTrailingFileMention,
} from "../acp/claude-code-replay";
import {
	escapeRegExp,
	takeLeadingSentence,
	takeLeadingWrappedBlock,
} from "../utils/injected-blocks";
import { KIRO_DEFAULT_MODE_IDS } from "../resolvers/kiro-ask-hint";

// ============================================================================
// Types
// ============================================================================

/**
 * Input for preparing a prompt
 */
export interface PreparePromptInput {
	/** User's message text (may contain @mentions) */
	message: string;

	/** Attached images */
	images?: ImagePromptContent[];

	/** Attached file references (resource links) */
	resourceLinks?: ResourceLinkPromptContent[];

	/** Currently active note (for auto-mention feature) */
	activeNote?: NoteMetadata | null;

	/** Vault base path for converting mentions to absolute paths */
	vaultBasePath: string;

	/** Whether auto-mention is temporarily disabled */
	isAutoMentionDisabled?: boolean;

	/** Whether to convert paths to WSL format (Windows + WSL mode) */
	convertToWsl?: boolean;

	/** Whether agent supports embeddedContext capability */
	supportsEmbeddedContext?: boolean;

	/** Maximum characters per mentioned note (default: 10000) */
	maxNoteLength?: number;

	/** Maximum characters for selection (default: 10000) */
	maxSelectionLength?: number;

	/**
	 * First message of the CHAT (title rubric). See resolvers/first-message.ts.
	 */
	isFirstMessage?: boolean;

	/**
	 * First message of this AGENT SESSION: send the system instruction (I265).
	 * True on a new chat and on a fallback's fresh session. Defaults to
	 * `isFirstMessage` when unset.
	 */
	sendsSystemInstruction?: boolean;

	/**
	 * Earlier conversation for a session that doesn't have it (agent switch,
	 * fallback). Placed right after the system instruction, before context
	 * and the user's text (I265).
	 */
	carryOverBlocks?: PromptContent[];

	/** Session working directory (cwd) for the host-context briefing; falls back to vaultBasePath when unset. */
	workingDirectory?: string;

	/** True vault root for the host-context vault-collaboration gate; falls back to vaultBasePath. */
	vaultRootPath?: string;

	/** Host-context briefing settings (block selection + raw-edit escape). */
	obsidianSystemPrompt?: ObsidianSystemPromptSettings;

	/**
	 * Session title strategy (F03). When `agent-suggested` and this is the
	 * first message, buildSystemInstructions appends the title rubric asking
	 * the agent to emit a `<title>…</title>` marker. Any other value (or
	 * undefined) injects no rubric. See [[ACP AI Session Rename]].
	 */
	titleStrategy?: TitleStrategy;

	/**
	 * English name of the user's reply language (slice #4), or null/undefined
	 * when English. When set on the first message: the Obsidian system prompt
	 * gains a "reply in {language}" block, and the agent-suggested title rubric
	 * gains a "write the title in {language}" line. Resolved at the call site
	 * from the active locale (i18n getReplyLanguage) so this service and its
	 * composers stay decoupled from i18n runtime state.
	 */
	replyLanguageName?: string | null;

	/**
	 * Send the helper-sessions block with this system instruction
	 * (`sendsHelperBlock` on the receiving session, I480, I481;
	 * [[Obsidian System Prompt – helper sessions block]]).
	 */
	helperSessionsOn?: boolean;

	// --- Context Note Lifecycle (new system) ---
	// When contextNotes is provided, buildContextBlocks is used instead of autoMention.

	/** Crystallized context notes for this chat (replaces activeNote when present) */
	contextNotes?: import("../types/context").ContextNote[];

	/**
	 * Vault paths of the notes referenced in the message that attach this turn
	 * ([[Wikilink Note References in the Composer]]): Channel 3 inlines exactly
	 * these. `[]` inlines nothing. Unset falls back to parsing the at-form
	 * `@[[…]]` references from `message`, as before.
	 */
	mentionPaths?: readonly string[];

	/** Current selection from the last active markdown editor */
	selectionContext?: {
		path: string;
		fromLine: number;
		toLine: number;
		text: string;
	} | null;
}

/**
 * Result of preparing a prompt
 */
export interface PreparePromptResult {
	/** Content for UI display (original text + images) */
	displayContent: PromptContent[];

	/** Content to send to agent (processed text + images) */
	agentContent: PromptContent[];

	/**
	 * Vault-relative paths whose body reached the agent in this prompt
	 * (Channel 1 hydration or a Channel 3 inline). The caller marks these
	 * `hydrated` only after the send succeeds ([[ACP Context Note Hydration]]
	 * H6). Set on the context-notes path only.
	 */
	hydratedPaths?: string[];

	/** Auto-mention context metadata (if auto-mention is active) */
	autoMentionContext?: {
		noteName: string;
		notePath: string;
		selection?: {
			fromLine: number;
			toLine: number;
		};
	};
}

/**
 * Input for sending a prepared prompt
 */
export interface SendPreparedPromptInput {
	/** Current session ID */
	sessionId: string;

	/** The prepared agent content (from preparePrompt) */
	agentContent: PromptContent[];

	/** The display content (for error reporting) */
	displayContent: PromptContent[];

	/** Available authentication methods */
	authMethods: AuthenticationMethod[];
}

/**
 * Result of sending a prompt
 */
export interface SendPromptResult {
	/** Whether the prompt was sent successfully */
	success: boolean;

	/** The display content */
	displayContent: PromptContent[];

	/** The agent content sent */
	agentContent: PromptContent[];

	/** Error information if sending failed */
	error?: AcpError;

	/** Whether authentication is required */
	requiresAuth?: boolean;

	/** Whether the prompt was successfully sent after retry */
	retriedSuccessfully?: boolean;

	/** How the turn ended, on success ([[Tab Attention States]]). */
	stopKind?: TurnStopKind;
}

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_MAX_NOTE_LENGTH = 10000; // Legacy autoMention paths only

/**
 * All-or-nothing size gate for note bodies on the live path
 * ([[ACP Context Note Hydration]] H3, H10): a note ≤ this many characters is
 * sent whole; a larger one is sent reference-only. Never truncates.
 */
export const DEFAULT_HYDRATION_MAX_LENGTH = 16000;

/** Body of a reference-only mention (note over the hydration gate). */
const MENTION_REFERENCE_ONLY_HINT =
	"The user mentioned this note. It is too large to include inline. Use the Read tool to examine its content when relevant.";
export const DEFAULT_MAX_SELECTION_LENGTH = 10000; // Default maximum characters for selection

// System-instruction strings now live in utils/system-instructions.ts so the
// label-deriver (deriveTabLabel) can strip any that leak to the head of a
// replayed first user message (F4/TS-I02) using the same source of truth.
// TITLE_RUBRIC is re-exported here for back-compat with existing importers.
export { TITLE_RUBRIC };

// ============================================================================
// Shared Helper Functions
// ============================================================================

/**
 * Processed note data ready for formatting.
 */
interface ProcessedNote {
	content: string;
	absolutePath: string;
	uri: string;
	lastModified: string;
	wasTruncated: boolean;
	originalLength: number;
}

/**
 * Read a note, truncate if needed, and resolve its absolute path.
 */
async function processNote(
	file: { path: string; stat: { mtime: number } },
	vaultBasePath: string,
	vaultAccess: IVaultAccess,
	convertToWsl: boolean,
	maxNoteLength: number,
): Promise<ProcessedNote | null> {
	try {
		const content = await vaultAccess.readNote(file.path);

		let absolutePath = vaultBasePath
			? `${vaultBasePath}/${file.path}`
			: file.path;

		if (convertToWsl) {
			absolutePath = convertWindowsPathToWsl(absolutePath);
		}

		const wasTruncated = content.length > maxNoteLength;
		const processedContent = wasTruncated
			? content.substring(0, maxNoteLength)
			: content;

		return {
			content: processedContent,
			absolutePath,
			uri: buildFileUri(absolutePath),
			lastModified: new Date(file.stat.mtime).toISOString(),
			wasTruncated,
			originalLength: content.length,
		};
	} catch (error) {
		getLogger().error(`Failed to read note ${file.path}:`, error);
		return null;
	}
}

/**
 * Read selected text from a note and truncate if needed.
 */
async function readSelection(
	notePath: string,
	selection: { from: EditorPosition; to: EditorPosition },
	vaultAccess: IVaultAccess,
	maxSelectionLength: number,
): Promise<{
	text: string;
	wasTruncated: boolean;
	originalLength: number;
} | null> {
	try {
		const content = await vaultAccess.readNote(notePath);
		const lines = content.split("\n");
		const selectedLines = lines.slice(
			selection.from.line,
			selection.to.line + 1,
		);
		const fullText = selectedLines.join("\n");
		const wasTruncated = fullText.length > maxSelectionLength;

		return {
			text: wasTruncated
				? fullText.substring(0, maxSelectionLength)
				: fullText,
			wasTruncated,
			originalLength: fullText.length,
		};
	} catch (error) {
		getLogger().error(`Failed to read selection from ${notePath}:`, error);
		return null;
	}
}

/**
 * Build auto-mention prefix string for session/load recovery.
 * Format: "@[[note name]]:from-to\n" or "@[[note name]]\n"
 *
 * Returns empty string when the user message starts with "/" to avoid
 * corrupting ACP slash-command recognition at the text-block level.
 * Agents detect slash commands by matching "/" at character 0 of a
 * text ContentBlock's text field; the prefix would push "/" off char 0.
 * The resource-block channel (autoMentionBlocks) still carries the
 * note context for slash-command turns — see the ACP spec at
 * https://agentclientprotocol.com/protocol/slash-commands which allows
 * resource blocks alongside slash-command text blocks.
 */
function buildAutoMentionPrefix(
	activeNote: NoteMetadata | null | undefined,
	isDisabled: boolean | undefined,
	message: string,
): string {
	if (!activeNote || isDisabled) return "";
	if (message.startsWith("/")) return "";
	if (activeNote.selection) {
		return `@[[${activeNote.name}]]:${activeNote.selection.from.line + 1}-${activeNote.selection.to.line + 1}\n`;
	}
	return `@[[${activeNote.name}]]\n`;
}

/**
 * Build system prompt instruction strings for Obsidian-flavored Markdown.
 *
 * Returns the three Obsidian-formatting hints (wikilinks, table spacing, LaTeX
 * math delimiters) on the first message of each session, and an empty array
 * thereafter. Always-on plugin behavior — no settings gate.
 *
 * These hints LEAD the prompt (they govern output formatting throughout the
 * reply, so head position is fine). The F03 title rubric is intentionally NOT
 * returned here — it is positioned separately, immediately before the user
 * message, via {@link buildTitleRubric} (I111). See that function for why.
 *
 * Rationale: the plugin only runs in Obsidian, so all three hints are
 * universally applicable; the cost is ~150 tokens on message #1 of a session.
 *
 * Exported for unit testing (pure function).
 */
export function buildObsidianSystemPrompt(
	input: PreparePromptInput,
): string | null {
	if (!(input.sendsSystemInstruction ?? input.isFirstMessage)) return null;
	return composeObsidianSystemPrompt(
		input.obsidianSystemPrompt ?? DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
		{
			cwd: input.workingDirectory ?? input.vaultBasePath,
			vaultRoot: input.vaultRootPath ?? input.vaultBasePath,
			replyLanguageName: input.replyLanguageName ?? null,
			helperSessions: input.helperSessionsOn === true,
		},
	);
}

function wrapSystemInstruction(text: string): string {
	return `<obsidian_system_instruction>\n${text}\n</obsidian_system_instruction>`;
}

// ============================================================================
// Helper status (b3 delta-3 §14)
// ============================================================================

/** At most this many helpers are named in the status block. */
export const HELPER_STATUS_MAX_NAMED = 10;

/** Names at most HELPER_STATUS_MAX_NAMED, without `<` or `>`, then "and ‹n› more". */
function helperStatusList(helpers: readonly { sessionId: string; title: string }[]): string {
	const named = helpers
		.slice(0, HELPER_STATUS_MAX_NAMED)
		.map((h) => `${h.title.replace(/[<>]/g, "")} (${h.sessionId})`);
	const rest = helpers.length - named.length;
	return rest > 0 ? `${named.join(", ")}, and ${rest} more` : named.join(", ");
}

/**
 * [[Agent-Spawned Sessions – b3 delta-3, earlier helpers after a restart]]
 * §14: the one block that tells a chat's agent which helpers it started are
 * not running in its current Kiro process. States no cause (Decision 23).
 * I415 fix (a) §3: and which helpers ended a turn it started without
 * messaging it, with no prediction. Titles lose `<` and `>` so one can't
 * close the block. Null when both lists are empty.
 */
export function buildHelperStatusBlock(
	notRunning: readonly { sessionId: string; title: string }[],
	noReplies: readonly { sessionId: string; title: string }[] = [],
): string | null {
	const parts: string[] = [];
	if (notRunning.length > 0) {
		parts.push(
			`These helper sessions you started earlier in this chat are not running in your current Kiro process: ${helperStatusList(notRunning)}. ` +
				"A result they hadn't sent you won't arrive. Don't wait for them. " +
				"Before you message one, ask the user, because a message restarts it.",
		);
	}
	if (noReplies.length > 0) {
		parts.push(
			`These helper sessions ended a turn you started without messaging you: ${helperStatusList(noReplies)}.`,
		);
	}
	if (parts.length === 0) return null;
	return `<obsidian_helper_status>\n${parts.join(" ")}\n</obsidian_helper_status>`;
}

/**
 * I544 P1: the per-turn line that tells a chat's agent to start helpers on
 * this chat's agent. Kiro takes no ACP system prompt, so a Switch agent pick
 * or a restored chat never gets a new system instruction; this line follows
 * the mode instead. Null for Kiro's default agent or no mode id.
 */
export function buildHelperAgentBlock(modeId: string | null | undefined): string | null {
	const id = (modeId ?? "").replace(/[<>"`]/g, "").trim();
	if (id === "" || KIRO_DEFAULT_MODE_IDS.has(id)) return null;
	return (
		"<obsidian_helper_agent>\n" +
		`When you call \`create_session\`, pass \`agent: "${id}"\` unless the user asked for another agent, ` +
		"and tell helpers that start helpers to do the same, because a helper started without `agent` runs Kiro's default agent, which asks before every tool.\n" +
		"</obsidian_helper_agent>"
	);
}

/**
 * I512 §1: the block that tells the agent the Kiro session ID of each chat
 * the user named by chat ID. Titles lose `<` and `>` so one can't close the
 * block. Null when there are none.
 */
export function buildChatIdBlock(mentions: readonly ChatIdMention[]): string | null {
	if (mentions.length === 0) return null;
	const parts = mentions.map((m) => {
		const title = m.title.replace(/[<>]/g, "").trim();
		const chat = title ? `${title} (chat ID ${m.chatId})` : `chat ID ${m.chatId}`;
		return `${chat} is session ${m.sessionId}`;
	});
	return (
		"<obsidian_chat_ids>\n" +
		`Chat IDs in this message and the Kiro session each chat runs as: ${parts.join("; ")}. ` +
		"Kiro's session tools, such as send_message, take the session ID.\n" +
		"</obsidian_chat_ids>"
	);
}

function isLeadingSystemOrCarryOver(block: PromptContent): boolean {
	if (block.type !== "text") {
		// A carry-over sent as an embedded resource (agent switch).
		return (
			block.type === "resource" &&
			typeof block.resource?.text === "string" &&
			takeLeadingCarryOverBlock(block.resource.text) !== null
		);
	}
	return (
		(block.text.startsWith("<obsidian_system_instruction>") &&
			block.text.trimEnd().endsWith("</obsidian_system_instruction>")) ||
		takeLeadingCarryOverBlock(block.text) !== null
	);
}

/**
 * §14 What: the prepared prompt with the status block placed right after
 * the leading system-instruction and carry-over items, before context,
 * mentions and the user's words. A null block returns the prompt unchanged.
 */
export function withHelperStatus(
	prepared: PreparePromptResult,
	block: string | null,
): PreparePromptResult {
	if (!block) return prepared;
	const content = prepared.agentContent;
	let at = 0;
	while (at < content.length && isLeadingSystemOrCarryOver(content[at])) at++;
	return {
		...prepared,
		agentContent: [
			...content.slice(0, at),
			{ type: "text" as const, text: block },
			...content.slice(at),
		],
	};
}

// ============================================================================
// Replay stripping (I222 / I228) — inverse of the builders in this file
// ============================================================================

/** Wrapper tags this file emits (system instruction, mentions, opened note). */
const SENDER_BLOCK_TAGS = [
	"obsidian_system_instruction",
	"obsidian_helper_status",
	"obsidian_helper_agent",
	"obsidian_chat_ids",
	"obsidian_mentioned_note",
	"obsidian_opened_note",
] as const;

/** Bare sentences this file emits: the title rubric (buildTitleRubric) and the
 * legacy auto-mention hints (buildAutoMentionResource). */
const SENDER_BARE_SENTENCES: readonly RegExp[] = [
	new RegExp(`^${escapeRegExp(TITLE_RUBRIC)}(?: Write the title in [^.\\n]+\\.)?`),
	/^The user has opened the note .+? in Obsidian\. This may or may not be related to the current conversation\. If it seems relevant, consider using the Read tool to examine its content\./,
	/^The user has selected lines \d+-\d+ in .+?\. If relevant, use the Read tool to examine the specific lines\./,
	/^The user has selected lines \d+-\d+ in the above note\. This is what they are currently focusing on\./,
];

/**
 * Remove ONE complete leading block this file injected, or return null.
 * Inverse of `wrapSystemInstruction`, the mention/opened-note wrappers and the
 * bare title rubric / auto-mention hints built above and below.
 */
export function takeLeadingSenderBlock(text: string): string | null {
	const wrapped = takeLeadingWrappedBlock(text, SENDER_BLOCK_TAGS);
	if (wrapped !== null) return wrapped;
	for (const re of SENDER_BARE_SENTENCES) {
		const rest = takeLeadingSentence(text, re);
		if (rest !== null) return rest;
	}
	return null;
}

/**
 * Strip every plugin-injected block from replayed user text (I222 / I228).
 *
 * The single composition of the per-builder strippers, applied once at the
 * trust boundary (message-state's `user_message_chunk` case). Removes complete
 * injected blocks from the head of the text, where every builder places them,
 * and resource links from the tail (attachments follow the user's words).
 * Resource links come back as `resource_link` chips, in each agent's replay
 * shape: Kiro V3 `<attached_file>` blocks and Claude Code `[@name](uri)`
 * mentions (I242). Claude's trailing `<context ref>` serialization of an
 * embedded resource is removed when its URI matches a chip: one in
 * `knownUris` (chips already on the message), one taken here, or a mention
 * still in the text (I268).
 * The user's own words are never touched. Pure and total.
 */
export function stripInjectedPromptText(
	text: string,
	knownUris: ReadonlySet<string> = new Set(),
): {
	text: string;
	links: ResourceLinkPromptContent[];
} {
	const links: ResourceLinkPromptContent[] = [];
	let rest = text;
	for (;;) {
		const file = takeLeadingAttachedFile(rest) ?? takeLeadingFileMention(rest);
		if (file) {
			links.push(file.link);
			rest = file.rest;
			continue;
		}
		const next =
			takeLeadingSenderBlock(rest) ??
			takeLeadingContextBlock(rest) ??
			takeLeadingCarryOverBlock(rest);
		if (next === null) break;
		rest = next;
	}
	const known = new Set([
		...knownUris,
		...links.map((l) => l.uri),
		...fileMentionUris(rest),
	]);
	for (
		let next = takeTrailingContextBlock(rest, known);
		next !== null;
		next = takeTrailingContextBlock(rest, known)
	) {
		rest = next;
	}
	const tail: ResourceLinkPromptContent[] = [];
	const takeTrailing = (t: string) =>
		takeTrailingAttachedFile(t) ?? takeTrailingFileMention(t);
	for (let file = takeTrailing(rest); file; file = takeTrailing(rest)) {
		tail.unshift(file.link);
		rest = file.rest;
	}
	return { text: rest, links: [...links, ...tail] };
}

// I223 / I242 placeholder rule now lives with the title resolver (I224).
export { isPlaceholderAgentTitle } from "../resolvers/session-title";

/**
 * Build the F03 title rubric (or null), positioned as the FINAL instruction
 * immediately before the user message — NOT in the leading system-instruction
 * block (I111).
 *
 * Recency matters for this rubric specifically: it asks the agent to emit a
 * `<title>…</title>` marker as the very FIRST content of its reply. When the
 * rubric led the prompt, a large injected context/mention note sat between it
 * and the user's question, so on tool-first / code-work prompts the agent led
 * with prose instead of the marker — the head buffer abandoned and the
 * prompt-derived interim label was kept (root-caused from the raw session
 * store, 2026-06-27). Placing the rubric last (closest to where the model
 * starts generating) maximizes the chance the marker leads the reply.
 *
 * Fires only on the first message under the `agent-suggested` strategy — same
 * gate as before, just a different position. Exported for unit testing.
 */
export function buildTitleRubric(input: PreparePromptInput): string | null {
	if (!input.isFirstMessage) return null;
	if (input.titleStrategy !== "agent-suggested") return null;
	// Slice #4: the language line is governed by the SAME respondInLanguage
	// toggle as the reply-language block (spec D2 — one toggle, both effects).
	// replyLanguageName is resolved from locale; the toggle gates whether we
	// steer at all. Default on when the setting is absent (matches the block
	// default), so a pre-feature input still localizes.
	const respondInLanguage =
		input.obsidianSystemPrompt?.blocks?.respondInLanguage ?? true;
	const lang = respondInLanguage ? input.replyLanguageName : null;
	return lang
		? `${TITLE_RUBRIC} Write the title in ${lang}.`
		: TITLE_RUBRIC;
}

function buildAgentMessageText(
	message: string,
	autoMentionPrefix: string,
	contextBlocks?: string[],
): string {
	const userMessage = autoMentionPrefix + message;

	// Skip context blocks on slash-command turns to avoid colliding with
	// the ACP command-detection rule (agents detect '/' at the start of
	// a text ContentBlock). This is the fallback path for agents that
	// don't support embeddedContext resource blocks; agents with
	// embeddedContext receive note context through the separate resource
	// ContentBlock path in preparePrompt, which stays spec-compliant
	// alongside slash commands.
	const isSlashCommand = message.startsWith("/");
	const includeContext = !isSlashCommand && contextBlocks && contextBlocks.length > 0;

	return [
		...(includeContext ? [contextBlocks.join("\n")] : []),
		...(userMessage ? [userMessage] : []),
	].join("\n\n");
}

/**
 * Build display content array (message + images + resource links).
 */
function buildDisplayContent(input: PreparePromptInput): PromptContent[] {
	return [
		...(input.message
			? [{ type: "text" as const, text: input.message }]
			: []),
		...(input.images || []),
		...(input.resourceLinks || []),
	];
}

/**
 * Build auto-mention context metadata for UI.
 *
 * Returns metadata describing the auto-mentioned note for display as a
 * UI badge. The caller is responsible for deciding whether the badge
 * should reflect what was actually sent: agents that support
 * embeddedContext receive the auto-mention as a Resource block even on
 * slash-command turns (badge applies), while the text-context fallback
 * path drops the note context on slash commands (badge should be
 * skipped at the call site).
 */
function buildAutoMentionContext(
	activeNote: NoteMetadata | null | undefined,
	isDisabled: boolean | undefined,
): PreparePromptResult["autoMentionContext"] {
	if (!activeNote || isDisabled) return undefined;
	return {
		noteName: activeNote.name,
		notePath: activeNote.path,
		selection: activeNote.selection
			? {
					fromLine: activeNote.selection.from.line + 1,
					toLine: activeNote.selection.to.line + 1,
				}
			: undefined,
	};
}

/**
 * Resolve absolute path with optional WSL conversion.
 */
function resolveAbsolutePath(
	relativePath: string,
	vaultBasePath: string,
	convertToWsl: boolean,
): string {
	let absolutePath = vaultBasePath
		? `${vaultBasePath}/${relativePath}`
		: relativePath;
	if (convertToWsl) {
		absolutePath = convertWindowsPathToWsl(absolutePath);
	}
	return absolutePath;
}

// ============================================================================
// Prompt Preparation Functions
// ============================================================================

/**
 * Prepare a prompt for sending to the agent.
 *
 * Processes the message by:
 * - Building context blocks for mentioned notes
 * - Adding auto-mention context for active note
 * - Creating agent content with context + user message + images + resource links
 *
 * When agent supports embeddedContext capability, mentioned notes are sent
 * as Resource content blocks. Otherwise, they are embedded as XML text.
 */
export async function preparePrompt(
	input: PreparePromptInput,
	vaultAccess: IVaultAccess,
	mentionService: IMentionService,
): Promise<PreparePromptResult> {
	// --- New context-notes system (when contextNotes is provided) ---
	if (input.contextNotes !== undefined) {
		return preparePromptWithContextNotes(input, vaultAccess, mentionService);
	}

	// --- Legacy autoMention system (fallback) ---
	// Step 1: Extract all mentioned notes from the message
	const mentionedNotes = extractMentionedNotes(input.message, mentionService);

	// Step 2: Build context based on agent capabilities
	if (input.supportsEmbeddedContext) {
		return preparePromptWithEmbeddedContext(
			input,
			vaultAccess,
			mentionedNotes,
		);
	} else {
		return preparePromptWithTextContext(input, vaultAccess, mentionedNotes);
	}
}

/**
 * Prepare prompt using the new context-notes system (crystallized notes + selection).
 * Replaces the autoMention path when contextNotes is provided.
 */
async function preparePromptWithContextNotes(
	input: PreparePromptInput,
	vaultAccess: IVaultAccess,
	mentionService: IMentionService,
): Promise<PreparePromptResult> {
	// Channel 3 — @[[mentions]] use the all-or-nothing hydration gate
	// ([[ACP Context Note Hydration]] H10): a note ≤ gate is inlined whole, a
	// larger one is sent reference-only. No truncation on this path; the
	// legacy 10K `maxNoteLength` applies only to the legacy autoMention paths.
	const gate = DEFAULT_HYDRATION_MAX_LENGTH;
	const delivered = new Set<string>();
	let mentionedNotes: Array<{ file: ReturnType<IMentionService["getAllFiles"]>[number] | undefined }>;
	if (input.mentionPaths !== undefined) {
		const files = mentionService.getAllFiles();
		mentionedNotes = input.mentionPaths.map((path) => ({
			file: files.find((f) => f.path === path),
		}));
	} else {
		mentionedNotes = extractMentionedNotes(input.message, mentionService);
	}
	const mentionBlocks: PromptContent[] = [];

	for (const { file } of mentionedNotes) {
		if (!file) continue;
		const note = await processNote(
			file,
			input.vaultBasePath,
			vaultAccess,
			input.convertToWsl ?? false,
			Number.POSITIVE_INFINITY,
		);
		if (!note) continue;

		if (note.content.length <= gate) {
			delivered.add(file.path);
			if (input.supportsEmbeddedContext) {
				mentionBlocks.push({
					type: "resource",
					resource: { uri: note.uri, mimeType: "text/markdown", text: note.content },
					annotations: { audience: ["assistant"], priority: 1.0, lastModified: note.lastModified },
				});
			} else {
				mentionBlocks.push({
					type: "text",
					text: `<obsidian_mentioned_note ref="${note.uri}">\n${note.content}\n</obsidian_mentioned_note>`,
				});
			}
		} else if (input.supportsEmbeddedContext) {
			mentionBlocks.push({
				type: "resource_link",
				uri: note.uri,
				name: file.path.split("/").pop()?.replace(/\.md$/, "") ?? file.path,
				mimeType: "text/markdown",
			});
		} else {
			mentionBlocks.push({
				type: "text",
				text: `<obsidian_mentioned_note ref="${note.uri}">\n${MENTION_REFERENCE_ONLY_HINT}\n</obsidian_mentioned_note>`,
			});
		}
	}

	// Channel 1 — first-appearance hydration (H1–H3, H8, H9). An unhydrated
	// pill ≤ gate embeds its body once. A pill whose note was inlined by a
	// mention this turn is already delivered, so it stays reference-only (H8).
	// A read failure falls back to reference-only and never blocks the send.
	const contextNotes = input.contextNotes ?? [];
	const hydrationBodies = new Map<string, string>();
	for (const n of contextNotes) {
		if (n.hydrated === true || delivered.has(n.path)) continue;
		let body: string;
		try {
			body = await vaultAccess.readNote(n.path);
		} catch {
			continue;
		}
		if (body.length === 0 || body.length > gate) continue;
		hydrationBodies.set(n.path, body);
		delivered.add(n.path);
	}

	const contextBlocks = buildContextBlocks({
		contextNotes,
		selection: input.selectionContext ?? null,
		useEmbeddedContext: input.supportsEmbeddedContext ?? false,
		vaultPath: input.vaultBasePath,
		convertToWsl: input.convertToWsl ?? false,
		hydrationBodies,
	});

	// Build display content (what the user sees in the chat)
	const displayContent: PromptContent[] = [];
	if (input.message) {
		displayContent.push({ type: "text", text: input.message });
	}
	if (input.images) {
		displayContent.push(...input.images);
	}

	// System instructions (Obsidian formatting hints + F03 title rubric) as
	// leading text blocks — same as the embedded/text-context paths. Without
	// this the real send path (which always provides contextNotes) sent no
	// system instructions at all, so the title rubric never reached the agent
	// and no <title> marker was ever emitted (T52 root cause, 2026-06-25).
	const briefing = buildObsidianSystemPrompt(input);
	const systemBlocks: PromptContent[] = briefing
		? [{ type: "text" as const, text: wrapSystemInstruction(briefing) }]
		: [];

	// F03/I111: the title rubric is positioned LAST — immediately before the
	// user message — not in the leading systemBlocks, so an injected context/
	// mention note can't bury it far from where the agent starts generating.
	const titleRubric = buildTitleRubric(input);
	const titleRubricBlocks: PromptContent[] = titleRubric
		? [{ type: "text" as const, text: titleRubric }]
		: [];

	// Build agent content (formatting hints + context + mentions + title rubric + user message + images + resource links)
	const agentContent: PromptContent[] = [
		...systemBlocks,
		...(input.carryOverBlocks ?? []),
		...contextBlocks,
		...mentionBlocks,
		...titleRubricBlocks,
		...(input.message ? [{ type: "text" as const, text: input.message }] : []),
		...(input.images ?? []),
		...(input.resourceLinks ?? []),
	];

	return {
		displayContent,
		agentContent,
		// No autoMentionContext in the new system — the ContextStrip handles display
		hydratedPaths: [...delivered],
	};
}

/**
 * Prepare prompt using embedded Resource format (for embeddedContext-capable agents).
 */
async function preparePromptWithEmbeddedContext(
	input: PreparePromptInput,
	vaultAccess: IVaultAccess,
	mentionedNotes: Array<{
		noteTitle: string;
		file: { path: string; stat: { mtime: number } } | undefined;
	}>,
): Promise<PreparePromptResult> {
	const maxNoteLen = input.maxNoteLength ?? DEFAULT_MAX_NOTE_LENGTH;
	const resourceBlocks: ResourcePromptContent[] = [];

	// Build Resource blocks for each mentioned note
	for (const { file } of mentionedNotes) {
		if (!file) continue;

		const note = await processNote(
			file,
			input.vaultBasePath,
			vaultAccess,
			input.convertToWsl ?? false,
			maxNoteLen,
		);
		if (!note) continue;

		const text = note.wasTruncated
			? note.content +
				`\n\n[Note: Truncated from ${note.originalLength} to ${maxNoteLen} characters]`
			: note.content;

		resourceBlocks.push({
			type: "resource",
			resource: { uri: note.uri, mimeType: "text/markdown", text },
			annotations: {
				audience: ["assistant"],
				priority: 1.0,
				lastModified: note.lastModified,
			},
		});
	}

	// Build auto-mention Resource block. Sent on slash-command turns too
	// because Resource blocks are separate ContentBlocks — they don't
	// interfere with ACP's "/" at char 0 detection on the user-message
	// text block. Only buildAutoMentionPrefix needs the slash guard.
	// See https://agentclientprotocol.com/protocol/slash-commands which
	// allows resource blocks alongside slash-command text blocks.
	const autoMentionBlocks: PromptContent[] = [];
	if (input.activeNote && !input.isAutoMentionDisabled) {
		const autoMentionResource = await buildAutoMentionResource(
			input.activeNote,
			input.vaultBasePath,
			vaultAccess,
			input.convertToWsl ?? false,
			input.maxSelectionLength ?? DEFAULT_MAX_SELECTION_LENGTH,
		);
		autoMentionBlocks.push(...autoMentionResource);
	}

	const autoMentionPrefix = buildAutoMentionPrefix(
		input.activeNote,
		input.isAutoMentionDisabled,
		input.message,
	);

	// Build system prompt instructions (first message only)
	const briefing = buildObsidianSystemPrompt(input);
	const systemBlocks: PromptContent[] = briefing
		? [{ type: "text" as const, text: wrapSystemInstruction(briefing) }]
		: [];

	// F03/I111: title rubric positioned last, immediately before the user
	// message (see buildTitleRubric) — not buried in the leading systemBlocks.
	const titleRubric = buildTitleRubric(input);
	const titleRubricBlocks: PromptContent[] = titleRubric
		? [{ type: "text" as const, text: titleRubric }]
		: [];

	const agentContent: PromptContent[] = [
		...systemBlocks,
		...(input.carryOverBlocks ?? []),
		...resourceBlocks,
		...autoMentionBlocks,
		...titleRubricBlocks,
		...(input.message || autoMentionPrefix
			? [
					{
						type: "text" as const,
						text: autoMentionPrefix + input.message,
					},
				]
			: []),
		...(input.images || []),
		...(input.resourceLinks || []),
	];

	return {
		displayContent: buildDisplayContent(input),
		agentContent,
		autoMentionContext: buildAutoMentionContext(
			input.activeNote,
			input.isAutoMentionDisabled,
		),
	};
}

/**
 * Prepare prompt using XML text format (fallback for agents without embeddedContext).
 */
async function preparePromptWithTextContext(
	input: PreparePromptInput,
	vaultAccess: IVaultAccess,
	mentionedNotes: Array<{
		noteTitle: string;
		file: { path: string; stat: { mtime: number } } | undefined;
	}>,
): Promise<PreparePromptResult> {
	const maxNoteLen = input.maxNoteLength ?? DEFAULT_MAX_NOTE_LENGTH;
	const contextBlocks: string[] = [];

	// Build XML context blocks for each mentioned note
	for (const { file } of mentionedNotes) {
		if (!file) continue;

		const note = await processNote(
			file,
			input.vaultBasePath,
			vaultAccess,
			input.convertToWsl ?? false,
			maxNoteLen,
		);
		if (!note) continue;

		const truncationNote = note.wasTruncated
			? `\n\n[Note: This note was truncated. Original length: ${note.originalLength} characters, showing first ${maxNoteLen} characters]`
			: "";

		contextBlocks.push(
			`<obsidian_mentioned_note ref="${note.absolutePath}">\n${note.content}${truncationNote}\n</obsidian_mentioned_note>`,
		);
	}

	// Build auto-mention XML context
	if (input.activeNote && !input.isAutoMentionDisabled) {
		const autoMentionContextBlock = await buildAutoMentionTextContext(
			input.activeNote.path,
			input.vaultBasePath,
			vaultAccess,
			input.convertToWsl ?? false,
			input.activeNote.selection,
			input.maxSelectionLength ?? DEFAULT_MAX_SELECTION_LENGTH,
		);
		contextBlocks.push(autoMentionContextBlock);
	}

	// Build system prompt instructions (first message only)
	const briefing = buildObsidianSystemPrompt(input);
	if (briefing) {
		contextBlocks.push(wrapSystemInstruction(briefing));
	}

	// F03/I111: title rubric appended LAST so it lands immediately before the
	// user message in the combined text (recency) — see buildTitleRubric.
	const titleRubric = buildTitleRubric(input);
	if (titleRubric) {
		contextBlocks.push(
			`<obsidian_system_instruction>\n${titleRubric}\n</obsidian_system_instruction>`,
		);
	}

	const autoMentionPrefix = buildAutoMentionPrefix(
		input.activeNote,
		input.isAutoMentionDisabled,
		input.message,
	);

	const agentMessageText = buildAgentMessageText(
		input.message,
		autoMentionPrefix,
		contextBlocks,
	);

	// Legacy text path (no contextNotes; real sends never take it): the
	// instruction is folded into one text with the context, so the earlier
	// conversation keeps its old place at the head.
	const agentContent: PromptContent[] = [
		...(input.carryOverBlocks ?? []),
		...(agentMessageText
			? [{ type: "text" as const, text: agentMessageText }]
			: []),
		...(input.images || []),
		...(input.resourceLinks || []),
	];

	return {
		displayContent: buildDisplayContent(input),
		agentContent,
		// Skip the badge on slash-command turns because the text-context
		// block was also dropped (see buildAgentMessageText). Keeping the
		// badge state consistent with what was actually sent to the agent
		// avoids a misleading "context attached" indicator on a turn that
		// shipped no context.
		autoMentionContext: input.message.startsWith("/")
			? undefined
			: buildAutoMentionContext(
					input.activeNote,
					input.isAutoMentionDisabled,
				),
	};
}

/**
 * Build Resource content blocks for auto-mentioned note.
 */
async function buildAutoMentionResource(
	activeNote: NoteMetadata,
	vaultPath: string,
	vaultAccess: IVaultAccess,
	convertToWsl: boolean,
	maxSelectionLength: number,
): Promise<PromptContent[]> {
	const absolutePath = resolveAbsolutePath(
		activeNote.path,
		vaultPath,
		convertToWsl,
	);
	const uri = buildFileUri(absolutePath);

	if (activeNote.selection) {
		const fromLine = activeNote.selection.from.line + 1;
		const toLine = activeNote.selection.to.line + 1;

		const sel = await readSelection(
			activeNote.path,
			activeNote.selection,
			vaultAccess,
			maxSelectionLength,
		);
		if (!sel) {
			return [
				{
					type: "text",
					text: `The user has selected lines ${fromLine}-${toLine} in ${uri}. If relevant, use the Read tool to examine the specific lines.`,
				},
			];
		}

		const text = sel.wasTruncated
			? sel.text +
				`\n\n[Note: Truncated from ${sel.originalLength} to ${maxSelectionLength} characters]`
			: sel.text;

		return [
			{
				type: "resource",
				resource: { uri, mimeType: "text/markdown", text },
				annotations: {
					audience: ["assistant"],
					priority: 0.8,
					lastModified: new Date(activeNote.modified).toISOString(),
				},
			},
			{
				type: "text",
				text: `The user has selected lines ${fromLine}-${toLine} in the above note. This is what they are currently focusing on.`,
			},
		];
	}

	return [
		{
			type: "text",
			text: `The user has opened the note ${uri} in Obsidian. This may or may not be related to the current conversation. If it seems relevant, consider using the Read tool to examine its content.`,
		},
	];
}

/**
 * Build XML text context from auto-mentioned note (fallback format).
 */
async function buildAutoMentionTextContext(
	notePath: string,
	vaultPath: string,
	vaultAccess: IVaultAccess,
	convertToWsl: boolean,
	selection: { from: EditorPosition; to: EditorPosition } | undefined,
	maxSelectionLength: number,
): Promise<string> {
	const absolutePath = resolveAbsolutePath(notePath, vaultPath, convertToWsl);

	if (selection) {
		const fromLine = selection.from.line + 1;
		const toLine = selection.to.line + 1;

		const sel = await readSelection(
			notePath,
			selection,
			vaultAccess,
			maxSelectionLength,
		);
		if (!sel) {
			return `<obsidian_opened_note selection="lines ${fromLine}-${toLine}">The user opened the note ${absolutePath} in Obsidian and is focusing on lines ${fromLine}-${toLine}. This may or may not be related to the current conversation. If it seems relevant, consider using the Read tool to examine the specific lines.</obsidian_opened_note>`;
		}

		const truncationNote = sel.wasTruncated
			? `\n\n[Note: The selection was truncated. Original length: ${sel.originalLength} characters, showing first ${maxSelectionLength} characters]`
			: "";

		return `<obsidian_opened_note selection="lines ${fromLine}-${toLine}">
The user opened the note ${absolutePath} in Obsidian and selected the following text (lines ${fromLine}-${toLine}):

${sel.text}${truncationNote}

This is what the user is currently focusing on.
</obsidian_opened_note>`;
	}

	return `<obsidian_opened_note>The user opened the note ${absolutePath} in Obsidian. This may or may not be related to the current conversation. If it seems relevant, consider using the Read tool to examine the content.</obsidian_opened_note>`;
}

// ============================================================================
// Prompt Sending Functions
// ============================================================================

/**
 * Send a prepared prompt to the agent.
 */
export async function sendPreparedPrompt(
	input: SendPreparedPromptInput,
	agentClient: AcpClient,
): Promise<SendPromptResult> {
	try {
		const outcome = await agentClient.sendPrompt(
			input.sessionId,
			input.agentContent,
		);

		return {
			success: true,
			stopKind: outcome?.stopKind ?? "unknown",
			displayContent: input.displayContent,
			agentContent: input.agentContent,
		};
	} catch (error) {
		return await handleSendError(
			error,
			input.sessionId,
			input.agentContent,
			input.displayContent,
			input.authMethods,
			agentClient,
		);
	}
}

// ============================================================================
// Error Handling Functions
// ============================================================================

/**
 * Handle errors that occur during prompt sending.
 *
 * Error handling strategy:
 * 1. "empty response text" errors are ignored (not real errors)
 * 2. -32000 (Authentication Required) triggers authentication retry
 * 3. All other errors are converted to AcpError and displayed directly
 */
async function handleSendError(
	error: unknown,
	sessionId: string,
	agentContent: PromptContent[],
	displayContent: PromptContent[],
	authMethods: AuthenticationMethod[],
	agentClient: AcpClient,
): Promise<SendPromptResult> {
	// Check for "empty response text" error - ignore silently
	if (isEmptyResponseError(error)) {
		return {
			success: true,
			displayContent,
			agentContent,
		};
	}

	// Only attempt authentication retry for -32000 (Authentication Required).
	// I317: Kiro also sends service errors (throttling, usage limits) on
	// -32000; those carry data.errorType and must not trigger a login.
	if (isAuthRequiredError(error)) {
		// Check if authentication methods are available
		if (authMethods && authMethods.length > 0) {
			// Try automatic authentication retry if only one method available
			if (authMethods.length === 1) {
				const retryResult = await retryWithAuthentication(
					sessionId,
					agentContent,
					displayContent,
					authMethods[0].id,
					agentClient,
				);

				if (retryResult) {
					return retryResult;
				}
			}

			// Multiple auth methods or retry failed - let user choose
			return {
				success: false,
				displayContent,
				agentContent,
				requiresAuth: true,
				error: toAcpError(error, sessionId),
			};
		}

		// No auth methods available - still show the error
		// This is not an error condition, agent just doesn't support auth
	}

	// For all other errors, convert to AcpError and display directly
	// The agent's error message is preserved and shown to the user
	return {
		success: false,
		displayContent,
		agentContent,
		error: toAcpError(error, sessionId),
	};
}

/**
 * Retry sending prompt after authentication.
 */
async function retryWithAuthentication(
	sessionId: string,
	agentContent: PromptContent[],
	displayContent: PromptContent[],
	authMethodId: string,
	agentClient: AcpClient,
): Promise<SendPromptResult | null> {
	try {
		const authSuccess = await agentClient.authenticate(authMethodId);

		if (!authSuccess) {
			return null;
		}

		const outcome = await agentClient.sendPrompt(sessionId, agentContent);

		return {
			success: true,
			stopKind: outcome?.stopKind ?? "unknown",
			displayContent,
			agentContent,
			retriedSuccessfully: true,
		};
	} catch (retryError) {
		// Convert retry error to AcpError
		return {
			success: false,
			displayContent,
			agentContent,
			error: toAcpError(retryError, sessionId),
		};
	}
}
