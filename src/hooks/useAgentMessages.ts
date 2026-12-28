import {
	decidePermissionCommand,
	type PermissionCommandResult,
} from "../resolvers/permission-command";
import {
	deriveSenderLabel,
	shortSessionId,
	type SenderLabelLookups,
} from "../resolvers/helper-tab";
import type { PermissionScopeChoice } from "../types/chat";
import type { LiveTurnClock } from "../types/chat-time";
/**
 * Sub-hook for managing chat messages, streaming, and permissions.
 *
 * Handles message state, RAF batching for streaming updates,
 * send/receive operations, and permission approve/reject.
 */

import * as React from "react";
const { useState, useCallback, useMemo, useRef, useEffect } = React;

import type {
	ChatMessage,
	MessageContent,
	ActivePermission,
	ImagePromptContent,
	ResourceLinkPromptContent,
	PromptContent,
	SystemNoteKind,
	TurnEndKind,
} from "../types/chat";
import type {
	ChatSession,
	EngineTurnEffectUpdate,
	SessionNotificationUpdate,
	SessionUpdate,
	TeardownCause,
	TurnClose,
	TurnEnd,
} from "../types/session";
import type { AcpClient } from "../acp/acp-client";
import type { IVaultAccess, NoteMetadata } from "../services/vault-service";
import type { ContextNote } from "../types/context";
import type { ISettingsAccess } from "../services/settings-service";
import type { ErrorInfo } from "../types/errors";
import type { IMentionService } from "../utils/mention-parser";
import {
	buildChatIdBlock,
	buildHelperAgentBlock,
	buildHelperStatusBlock,
	preparePrompt,
	sendPreparedPrompt,
	withHelperStatus,
	DEFAULT_MAX_SELECTION_LENGTH,
} from "../services/message-sender";
import type { HelperStatusPort } from "../services/helper-status-port";
import { sendsHelperBlock, sessionToolOn } from "../services/session-helpers";
import { readSessionModes } from "../resolvers/session-modes";
import { helperBlockEnabled } from "../utils/obsidian-system-prompt";
import type { ChatIdMentionPort } from "../resolvers/chat-id-mentions";
import {
	NO_REPLAY_FACTS,
	addReplayFact,
	decideQueueTarget,
	replayFactsOf,
	type ReplayFacts,
} from "../resolvers/replay-hold";
import { extractErrorMessage } from "../utils/error-utils";
import { classifyPromptError, type PromptErrorKind } from "../acp/load-error";
import { Platform } from "obsidian";
import {
	rebuildToolCallIndex,
	applySingleUpdate,
	createStreamContinuity,
	findActivePermission,
	findWaitingPermissions,
	selectOption,
	cancelActivePermissions,
	applyTurnEnd,
	appendNotifyRow,
	closeChildCalls,
	closeOpenCalls,
	upsertSessionMessageRow,
	createSystemNote,
	createTurnAnchor,
	reopenTurnAnchor,
	clearReopenedCalls,
	createWorkingHereNote,
	endWorkingRow,
	repeatsLastRow,
} from "../services/message-state";
import { TitleHeadBuffer } from "../utils/titleMarker";
import { decideTurnAnchor, lastTurnAnchor, type TurnAnchorRef } from "../resolvers/turn-prompt";
import { GAP_STAMP_THRESHOLD_MS } from "../utils/time-fields";
import {
	createDomFlushSchedulerDeps,
	createUpdateFlushScheduler,
	type UpdateFlushScheduler,
} from "../utils/update-flush-scheduler";
import { t, getReplyLanguage } from "../i18n";

/**
 * I203: how long a stop/steer waits for the cancelled prompt's answer before
 * the next turn may start anyway. Agents normally answer within milliseconds;
 * the bound only matters for agents that never answer (I107).
 */
export const CANCEL_SETTLE_TIMEOUT_MS = 2000;

/**
 * Chat Timestamps: live conversation updates that count as the agent doing
 * something (spec Open question 4). Usage, session-info, command, mode and
 * config updates don't, and neither does `user_message_chunk`, which only
 * arrives as a dropped live echo or as replay.
 */
function countsAsActivity(update: SessionUpdate): boolean {
	switch (update.type) {
		case "agent_message_chunk":
		case "agent_thought_chunk":
		case "tool_call":
		case "tool_call_update":
		case "plan":
			return true;
		default:
			return false;
	}
}

/** A batched update with the turn's last-update time from when it arrived. */
/**
 * [[Claude Code Helpers]] §6: a Stop's queue wipe keeps the items a helper
 * asked or ran (`askedBy`): parent Stop doesn't stop a helper.
 */
function keepHelperItems(queue: QueuedUpdate[]): QueuedUpdate[] {
	if (queue.length === 0) return queue;
	return queue.filter(
		(q) =>
			(q.update.type === "tool_call" || q.update.type === "tool_call_update") &&
			q.update.askedBy !== undefined,
	);
}

interface QueuedUpdate {
	update: SessionUpdate;
	lastUpdateBefore: number | null;
	/**
	 * When the text actually arrived, for a chunk the title head buffer held
	 * and released later. Unset: it arrived in this flush.
	 */
	arrivedAt?: number;
}

/**
 * Why a wait on a synthetic turn ended ([[Agent-Spawned Sessions]] §3 One
 * slot per kind of turn): its `turn_end` or a replacing turn (`ended`), Stop
 * (`stopped`, then the I203 gate), the process going (`process`), or a reset
 * owner clearing the slot (`cleared`).
 */
type SyntheticWaitResult = "ended" | "stopped" | "process" | "cleared";

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

/** The live engine-started turn, kept apart from the prompted turn's slot. */
interface SyntheticTurn {
	turnId: string;
	sessionId: string;
	/** The anchor's message ID: the synthetic prompt ID. */
	promptId: string;
	sentAt: number;
	/** The UI end is written; the slot waits for its settle. */
	uiEnded: boolean;
	uiEndedSignal: Promise<SyntheticWaitResult>;
	resolveUiEnded: (r: SyntheticWaitResult) => void;
	/** Resolves when the turn settles or the slot is cleared. */
	settled: Promise<SyntheticWaitResult>;
	resolveSettled: (r: SyntheticWaitResult) => void;
	/** Why the UI ended; the settle reports it. */
	endReason: SyntheticWaitResult;
	/** Set when the slot settles. */
	settleReason: SyntheticWaitResult | null;
}

/** How an engine-started turn's end is recorded (§3, the end table). */
interface SyntheticEnd {
	kind: TurnEndKind | null;
	outcome: TurnEnd["outcome"];
	/** Apply the pending batch first; false for Stop and a plugin-ended turn. */
	flush: boolean;
	reason: SyntheticWaitResult;
	processEnded?: boolean;
}

function syntheticEndFor(
	u: EngineTurnEffectUpdate,
	attached: boolean,
): SyntheticEnd {
	// [[Claude Code sub-agent tabs]] §4: an end nobody observed settles with no stamp.
	if (u.cause === "turn_end" && u.unobserved) {
		return { kind: null, outcome: "unknown", flush: true, reason: "ended" };
	}
	switch (u.cause) {
		case "stop":
			return { kind: "stopped", outcome: "cancelled", flush: false, reason: "stopped" };
		case "superseded":
			return { kind: null, outcome: "cancelled", flush: true, reason: "ended" };
		case "teardown":
			return u.teardownCause === "exited"
				? {
						kind: "failed",
						outcome: "failed",
						flush: true,
						reason: "process",
						processEnded: !attached,
					}
				: { kind: "stopped", outcome: "cancelled", flush: false, reason: "process" };
		default:
			switch (u.stopKind) {
				case "cancelled":
					return { kind: "stopped", outcome: "cancelled", flush: true, reason: "ended" };
				case "error":
					return { kind: "failed", outcome: "failed", flush: true, reason: "ended" };
				case "endTurn":
				case "maxTokens":
				case "maxRequests":
				case "refusal":
					return { kind: "done", outcome: u.stopKind, flush: true, reason: "ended" };
				default:
					return { kind: "done", outcome: "unknown", flush: true, reason: "ended" };
			}
	}
}
// ============================================================================
// Types
// ============================================================================

/**
 * Options for sending a message.
 */
export interface SendMessageOptions {
	/** Currently active note for auto-mention (legacy path) */
	activeNote?: NoteMetadata | null;
	/** Vault base path for mention resolution */
	vaultBasePath: string;
	/** Whether auto-mention is temporarily disabled */
	isAutoMentionDisabled?: boolean;
	/** Attached images (Base64 embedded) */
	images?: ImagePromptContent[];
	/** Attached file references (resource links) */
	resourceLinks?: ResourceLinkPromptContent[];
	/** First message of the chat: title rubric and title head buffer (I265). */
	isFirstMessage?: boolean;
	/**
	 * First message of this agent session: send the system instruction. True
	 * on a new chat and on a fallback's fresh session (I265). Defaults to
	 * `isFirstMessage` when unset.
	 */
	sendsSystemInstruction?: boolean;
	/**
	 * The sending tab is a helper (`spawnedBy`). A helper never gets the
	 * helper sessions block (I480 D7). Read at call time.
	 */
	isHelperTab?: boolean;
	/** Session working directory (cwd) for the host-context briefing. */
	workingDirectory?: string;
	/** True vault root for the host-context vault-collaboration gate. */
	vaultRootPath?: string;
	/** Crystallized context notes for this chat (activates the context-note path) */
	contextNotes?: ContextNote[];
	/** Referenced notes that attach this turn; Channel 3 inlines exactly these. */
	mentionPaths?: readonly string[];
	/** Raw selection from the last active markdown editor (0-based lines) */
	selection?: { path: string; fromLine: number; toLine: number } | null;
	/** Carry-over blocks from a prior agent's conversation (cross-agent portability). */
	carryOverBlocks?: PromptContent[];
	/**
	 * Called with the vault paths whose note body reached the agent, only
	 * after the send succeeds ([[ACP Context Note Hydration]] H6). A failed,
	 * aborted, or superseded send never calls it, so the next send re-hydrates.
	 */
	onContextDelivered?: (paths: string[]) => void;
	/**
	 * Called with the text when the send gave up while waiting for an
	 * engine-started turn because the process went (an exit or a detach), so
	 * the caller puts it back in the composer ([[Agent-Spawned Sessions]] §3).
	 */
	onDraftReturned?: (content: string) => void;
	/**
	 * [[Agent-Spawned Sessions – b3 delta-3, earlier helpers after a restart]]
	 * §14: the chat's earlier helpers to name in the status block (read after
	 * any engine-turn wait) and where to record that the block was sent.
	 */
	helperStatus?: HelperStatusPort;
	/**
	 * I512 §1: the saved chats the typed text names by chat ID, read at send
	 * time, so the agent is told each one's Kiro session ID.
	 */
	chatIdMentions?: ChatIdMentionPort;
}

export interface UseAgentMessagesReturn {
	// Message state
	messages: ChatMessage[];
	isSending: boolean;
	/**
	 * How the most recent turn ended, with a counter so two identical
	 * outcomes in a row are still distinct events. `failed` = the send
	 * errored. Null until the first turn ends ([[Tab Attention States]]).
	 */
	lastTurnEnd: TurnEnd | null;
	/**
	 * How the run that just ended closed, written in the same step that turns
	 * `isSending` false. ChatPanel reads it at that edge for the queue and the
	 * completion notification ([[Agent-Spawned Sessions]] §3).
	 */
	getTurnClose: () => TurnClose | null;
	/** The user's own prompted turn is in flight (the unseen mark, busy). */
	promptSending: boolean;
	/** A turn the engine started is live (the `engineTurn` busy signal). */
	engineTurnLive: boolean;
	lastUserMessage: string | null;

	/**
	 * AI-suggested session title parsed from the head of the agent's first
	 * reply (F03). Null until/unless a `<title>…</title>` marker resolves.
	 * Consumed by ChatPanel to swap the tab label. See [[ACP AI Session Rename]].
	 */
	suggestedTitle: string | null;
	// Message operations
	sendMessage: (
		content: string,
		options: SendMessageOptions,
	) => Promise<void>;
	/**
	 * Clear the transcript. `retiring`: the tab is leaving its session (New
	 * chat, agent switch, New chat in directory, hard reload), so the client
	 * stops that session's updates in the same run
	 * ([[Pending approvals when a chat clears]] §1).
	 */
	clearMessages: (options?: { retiring?: boolean }) => void;
	/**
	 * I259: a send was started on this tab (even one still preparing or one
	 * that failed). Cleared by clearMessages and resetSendAttempt.
	 */
	hasAttemptedSend: () => boolean;
	/** I259: forget the send attempt (an idle release discarded the id). */
	resetSendAttempt: () => void;
	setMessagesFromLocal: (localMessages: ChatMessage[]) => void;
	/**
	 * I526: hold this tab's `session/load` replay for the load in flight.
	 * Returns the release; the replay commits once when the last open hold
	 * is released. Calling a release twice does nothing.
	 */
	beginReplayHold: () => () => void;
	/** I526: replayed items are held (the empty state reads as restoring). */
	replayHeld: boolean;
	/** I526: what the current hold's replay contains, before React renders it. */
	replayFacts: () => ReplayFacts;
	clearError: () => void;
	/** I478: clear a banner the own-process exit caused (connection-closed rejection only). */
	clearTurnFailureBanner: () => void;
	setIgnoreUpdates: (ignore: boolean) => void;
	/** Discard any pending RAF updates and reset streaming state (call after stop/cancel). */
	clearPendingUpdates: () => void;
	/**
	 * Discard the in-flight turn's outcome on a user-initiated interrupt
	 * (reload / stop / new chat). Bumps the generation so the pending send's
	 * late result/error is a no-op — prevents an aborted prompt's error (e.g.
	 * Kiro's -32603 "Internal error") from surfacing as the error overlay
	 * (I106). Resets streaming state; leaves the transcript intact.
	 *
	 * Also closes the I203 settle gate: until the cancelled prompt answers
	 * (or `settleTimeoutMs` elapses), that session's late text/thought/plan
	 * chunks are dropped and the next `sendMessage` waits.
	 */
	discardPendingTurn: (settleTimeoutMs?: number) => void;

	/**
	 * [[Agent-Spawned Sessions]] §2 Detach resets the helper's turn tracking:
	 * end the tab's own live prompted turn when its parent's process goes.
	 * `ended-by-plugin` ends it as Stop does (`stopped`, the I203 gate bounded
	 * by its timeout). `exited` runs the same reset (generation bumped, send
	 * promise dropped) with `failed` as the stamp and the outcome, no error
	 * banner and no I203 gate, because a dead process sends no late chunks.
	 * Returns whether a prompted turn was live. A synthetic turn is ended by
	 * the client's own teardown effect, not here.
	 */
	endTurnForDetach: (cause: TeardownCause) => boolean;

	/**
	 * §11 Writing a row: apply the pending batch, then append one system row.
	 * `turnId` (I518): the engine turn a "now runs in" row is written in.
	 */
	appendSystemNote: (noteKind: SystemNoteKind, text: string, turnId?: string) => void;

	/**
	 * §4: how a notify row names its sender when it is written. The panel
	 * sets two lookups, which `deriveSenderLabel` orders (tab label, else
	 * engine title, else the short ID); null leaves only the short ID.
	 */
	setSenderLabelResolver: (lookups: SenderLabelLookups | null) => void;

	/**
	 * I415 fix (a): how a `helper_no_reply` row names its helper when it is
	 * written (the panel's helper title rule); null leaves the short ID.
	 */
	setHelperTitleResolver: (resolve: ((sessionId: string) => string) | null) => void;

	// Permission
	activePermission: ActivePermission | null;
	hasActivePermission: boolean;
	approvePermission: (
		requestId: string,
		optionId: string,
		choice?: PermissionScopeChoice,
	) => Promise<void>;
	/** I546 D2: answers the one waiting request, or asks to choose when several wait. */
	approveActivePermission: () => Promise<PermissionCommandResult>;
	rejectActivePermission: () => Promise<PermissionCommandResult>;

	/** Enqueue a message-level update (used by useAgent for unified handler) */
	enqueueUpdate: (update: SessionUpdate) => void;
	/** The live turn's clocks for the ticker; null outside a live turn (Chat Timestamps). */
	getLiveTurnClock: () => LiveTurnClock | null;
}

/** I415 fix (a): the row text for a helper's turn end with no message back. */
export function helperNoReplyText(stopReason: string, title: string): string {
	switch (stopReason) {
		case "end_turn":
			return t("chat.messages.helperNoReply.endTurn", { title });
		case "cancelled":
			return t("chat.messages.helperNoReply.cancelled", { title });
		case "max_tokens":
			return t("chat.messages.helperNoReply.maxTokens", { title });
		case "max_turn_requests":
			return t("chat.messages.helperNoReply.maxTurnRequests", { title });
		case "refusal":
			return t("chat.messages.helperNoReply.refusal", { title });
		case "error":
			return t("chat.messages.helperNoReply.error", { title });
		default:
			// Delta 1: a reason the plugin doesn't name states only the fact.
			return t("chat.messages.helperNoReply.endTurn", { title });
	}
}

/** b3 §6: the text of a helper-limit row (plural by count). */
export function helperSpawnNoteText(
	note: "limit_rejected" | "unasked",
	count: number,
): string {
	if (note === "limit_rejected") {
		return count === 1
			? t("chat.messages.helperLimitRejected_one")
			: t("chat.messages.helperLimitRejected_other", { count });
	}
	return count === 1
		? t("chat.messages.helperUnasked_one")
		: t("chat.messages.helperUnasked_other", { count });
}

// ============================================================================
// Hook Implementation
// ============================================================================

export type { TurnEnd } from "../types/session";

export function useAgentMessages(
	agentClient: AcpClient,
	settingsAccess: ISettingsAccess,
	vaultAccess: IVaultAccess & IMentionService,
	session: ChatSession,
	setErrorInfo: React.Dispatch<React.SetStateAction<ErrorInfo | null>>,
): UseAgentMessagesReturn {
	// ============================================================
	// Message State
	// ============================================================

	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [isSending, setIsSending] = useState(false);
	// §3 One slot per kind of turn: the engine-started turn's own flag.
	const [syntheticLive, setSyntheticLive] = useState(false);
	const [lastTurnEnd, setLastTurnEnd] = useState<TurnEnd | null>(null);
	// I478: the last failed prompted turn's banner and why it failed, written
	// with the banner. Read by clearTurnFailureBanner without render state.
	const failedBannerRef = useRef<{ info: ErrorInfo; kind: PromptErrorKind } | null>(null);
	const recordTurnEnd = useCallback(
		(outcome: TurnEnd["outcome"], errorInfo?: ErrorInfo, synthetic = false) =>
			setLastTurnEnd((prev) => {
				// §3: an engine-started end keeps vouching for a failed prompt's
				// banner, so the tab still reads failed while it is up.
				const banner = errorInfo ?? (synthetic ? prev?.errorInfo : undefined);
				return {
					seq: (prev?.seq ?? 0) + 1,
					outcome,
					...(banner ? { errorInfo: banner } : {}),
					...(synthetic ? { synthetic: true as const } : {}),
				};
			}),
		[],
	);
	// §3 A message queued when the turn ends: how the run closed, and whether
	// it held a turn the user prompted. Refs, so the close is in place before
	// React commits the isSending edge that reads it.
	const turnCloseRef = useRef<TurnClose | null>(null);
	const runPromptedRef = useRef(false);
	const closeTurn = useCallback(
		(reported: boolean, outcome: TurnEnd["outcome"] | null, synthetic: boolean): void => {
			turnCloseRef.current = {
				reported,
				outcome,
				prompted: runPromptedRef.current,
				synthetic,
				// Ports faked in older tests lack it; a missing one isn't attached.
				attached:
					typeof agentClient.isAttached === "function" && agentClient.isAttached(),
			};
		},
		[agentClient],
	);
	const getTurnClose = useCallback((): TurnClose | null => turnCloseRef.current, []);
	const [lastUserMessage, setLastUserMessage] = useState<string | null>(null);

	// F03 — AI Session Rename. Head buffer for the first reply's leading text;
	// armed in sendMessage when isFirstMessage && titleStrategy === 'agent-suggested'.
	// suggestedTitle surfaces the parsed title to ChatPanel (S4 applies it).
	const titleBufferRef = useRef<TitleHeadBuffer | null>(null);
	const [suggestedTitle, setSuggestedTitle] = useState<string | null>(null);

	// Tool call index: toolCallId → message index for O(1) lookup
	const toolCallIndexRef = useRef<Map<string, number>>(new Map());

	// Stream continuity for block-boundary detection (I185): mirrors the
	// toolCallIndex lifetime — reset wherever the index is cleared/rebuilt.
	const streamContinuityRef = useRef(createStreamContinuity());

	// Ignore updates flag (used during session/load to skip history replay)
	const ignoreUpdatesRef = useRef(false);

	// Generation counter to prevent stale async callbacks from overwriting
	// state after cancel/stop followed by a new send. Each sendMessage()
	// increments this; completion handlers only update state if the
	// generation hasn't changed (fixes Issue #200).
	const generationRef = useRef(0);
	// I544 P1: the mode id last sent in the helper-agent line, per Kiro
	// session. In memory only, so a restored or reopened chat sends it again.
	const helperAgentSentRef = useRef(new Map<string, string>());

	// Track the current send promise so a new sendMessage() can wait for
	// the previous one to settle before starting (avoids interleaved sends).
	const sendPromiseRef = useRef<Promise<void> | null>(null);
	// I259: set on the first line of sendMessage, before any await.
	const sendAttemptedRef = useRef(false);
	// I295: bumped only by clearMessages (New chat, hard reload, agent
	// switch). A send that sees it change before its message is added was
	// meant for a chat that no longer exists, so it is dropped. Separate from
	// generationRef, which newer sends and cancels also bump: a superseded or
	// cancelled send still adds its message and goes out.
	const resetEpochRef = useRef(0);
	const hasAttemptedSend = useCallback(() => sendAttemptedRef.current, []);
	const resetSendAttempt = useCallback(() => {
		sendAttemptedRef.current = false;
	}, []);

	// I203 settle gate. ACP lets an agent keep streaming a cancelled turn's
	// `session/update`s until it answers that turn's `session/prompt` with
	// `stopReason: cancelled`. Chunks carry only a sessionId (no turn id), so
	// the prompt's answer is the only reliable "old turn finished" signal.
	// While the gate is set: text/thought/plan chunks for its session are
	// dropped (they belong to the stopped reply and would otherwise append to
	// the newest assistant message), and sendMessage waits on `settled`.
	// Tool-call updates still apply — they target their block by toolCallId,
	// and the spec says clients SHOULD accept them after cancel.
	const cancelledTurnRef = useRef<{
		sessionId: string | null;
		settled: Promise<void>;
	} | null>(null);

	// I257: set while a prompt this hook sent is in flight. Some agents
	// (Antigravity CLI) echo the live prompt back as `user_message_chunk`
	// before replying; the bubble already shows the user's words, so those
	// echoes are dropped on arrival. History replay (`session/load`) finishes
	// before the load is answered, so before any send, and is never gated.
	// Cleared by the owning send (generation-checked) and by the reset owners
	// (discardPendingTurn, clearMessages) so a never-settling prompt can't
	// leave it armed.
	// Chat Timestamps: `livePromptId` is the prompt whose turn is running.
	// The turn-end write reads and clears it synchronously, so a second end
	// owner (a Stop just after the success write) is a no-op.
	const liveTurnRef = useRef<{
		sessionId: string;
		generation: number;
		livePromptId: string | null;
		/** The live prompt's send time, for the ticker's elapsed time. */
		sentAt: number;
	} | null>(null);

	// [[Agent-Spawned Sessions]] §3: the engine-started turn's slot, and a
	// `start` that arrived while a prompted turn was live (applied right
	// after that turn's end is written, in the same step).
	const syntheticTurnRef = useRef<SyntheticTurn | null>(null);
	/**
	 * I503: the chat's last turn prompt when it is an anchor with a turnId.
	 * A start for that turn (a rejoin) continues the anchor. Nulled when a
	 * user prompt enters the chat; rebuilt on restore.
	 */
	const lastTurnAnchorRef = useRef<TurnAnchorRef | null>(null);
	const heldStartRef = useRef<{
		turnId: string;
		sessionId: string;
		sentAt: number;
	} | null>(null);
	const isSyntheticLive = (): boolean => {
		const s = syntheticTurnRef.current;
		return s !== null && !s.uiEnded;
	};

	// Chat Timestamps: when the turn's last live update arrived (epoch ms).
	// Starts at the prompt's send, so a first reply is measured from it.
	const lastUpdateAtRef = useRef<number | null>(null);
	// Chat Timestamps PR 3: whether any live update arrived in this turn
	// (the line's `no update yet`), and each running call's last output
	// update (only updates `acp/` flagged as output). Cleared with the
	// turn's other clocks.
	const hasUpdateRef = useRef(false);
	const lastOutputAtByCallRef = useRef(new Map<string, number>());
	// The first chunk the title head buffer held (I363). The held text is
	// the hidden title marker unless the buffer releases it verbatim (no
	// marker after all, or a never-closed one at turn end).
	// - `gapPending`: the silence before the held chunk passed the gap
	//   threshold. The marker is invisible, so the first visible item after
	//   it (an interleaved tool call or thought, or the released text) takes
	//   that gap.
	// - `ownTimes`: the released text did not arrive with the held chunk (a
	//   title was resolved, or another update passed while it was held), so
	//   it keeps its own arrival time. Otherwise it takes the held chunk's.
	// Null: none held.
	const heldChunkRef = useRef<{
		arrivedAt: number;
		lastUpdateBefore: number | null;
		gapPending: boolean;
		ownTimes: boolean;
	} | null>(null);
	// Permission wait: start of the open stretch, and the turn's total so far.
	const waitStartedAtRef = useRef<number | null>(null);
	const turnWaitMsRef = useRef(0);
	// Whether this tab's own request waited at the last render (edge
	// detection). Read from the manager, never from rows: a restored row
	// (I360) and a helper's request shown here (b3 §1) never count.
	const hadPermissionRef = useRef(false);

	// ============================================================
	// Streaming Update Batching
	// ============================================================

	const pendingUpdatesRef = useRef<QueuedUpdate[]>([]);
	const flushSchedulerRef = useRef<UpdateFlushScheduler | null>(null);

	// I526: the tab's own load replay, held until the load settles. Every
	// item here arrived after every item in pendingUpdatesRef (a queued item
	// moves the held ones into the queue first), so a flush applies the queue,
	// then the held list.
	const heldReplayRef = useRef<QueuedUpdate[]>([]);
	const holdCountRef = useRef(0);
	const holdReplacedRef = useRef(false);
	const replayFactsRef = useRef<ReplayFacts>(NO_REPLAY_FACTS);
	const [replayHeld, setReplayHeld] = useState(false);
	/** One writer for the held list: push in place, flag on the edge. */
	const holdPush = useCallback((queued: QueuedUpdate): void => {
		heldReplayRef.current.push(queued);
		replayFactsRef.current = addReplayFact(replayFactsRef.current, queued.update.type);
		if (heldReplayRef.current.length === 1) setReplayHeld(true);
	}, []);
	/**
	 * Take the held list and empty it. `commit` (the default) clears the flag
	 * on the edge; a move into the queue keeps it until the flush commits
	 * the items, so the empty state doesn't flip to the lazy text between.
	 */
	const holdTake = useCallback((commit = true): QueuedUpdate[] => {
		const held = heldReplayRef.current;
		if (held.length === 0) return held;
		heldReplayRef.current = [];
		if (commit) setReplayHeld(false);
		return held;
	}, []);

	const flushPendingUpdates = useCallback(() => {
		const pending = pendingUpdatesRef.current;
		const held = holdTake();
		if (pending.length === 0 && held.length === 0) return;
		pendingUpdatesRef.current = [];
		const updates = held.length === 0 ? pending : pending.concat(held);
		// I526: replayed items moved into the queue are committed now.
		if (held.length === 0 && pending.some((q) => q.update.replayed === true)) {
			setReplayHeld(false);
		}
		// Chat Timestamps: one clock read per flush, passed into the updater
		// (which React may call twice), never read inside it.
		const now = Date.now();
		// I429: the tracker of the turn these updates belong to, taken now.
		// React may run the updater after a turn end or load has replaced
		// the ref with a new tracker.
		const continuity = streamContinuityRef.current;
		// I549: the live turn's prompt row (a user send, else a live engine
		// turn's anchor), read once here like `now`, so a Review changes fill
		// scans only this turn's rows.
		const synthetic = syntheticTurnRef.current;
		const livePromptId =
			liveTurnRef.current?.livePromptId ??
			(synthetic !== null && !synthetic.uiEnded ? synthetic.promptId : null);

		setMessages((prev) => {
			let result = prev;
			for (const queued of updates) {
				result = applySingleUpdate(
					result,
					queued.update,
					toolCallIndexRef.current,
					continuity,
					{
						now: queued.arrivedAt ?? now,
						lastUpdateBefore: queued.lastUpdateBefore,
					},
					livePromptId,
				);
			}
			return result;
		});
	}, [holdTake]);

	/**
	 * I526 (Stop and other discards): drop the live items still queued but
	 * commit the replayed history, held or queued, and a helper's queued
	 * items ([[Claude Code Helpers]] §6). Only a reset, a local restore or
	 * unmount drops history.
	 */
	const dropQueuedLive = useCallback((): void => {
		// I526: replayed history stays; [[Claude Code Helpers]] §6: a
		// helper's queued items survive a Stop too. Both flush now.
		const helper = new Set(keepHelperItems(pendingUpdatesRef.current));
		const history = pendingUpdatesRef.current.filter((q) => q.update.replayed === true || helper.has(q));
		pendingUpdatesRef.current = history;
		flushPendingUpdates();
	}, [flushPendingUpdates]);

	const beginReplayHold = useCallback((): (() => void) => {
		if (holdCountRef.current === 0) {
			replayFactsRef.current = NO_REPLAY_FACTS;
			holdReplacedRef.current = false;
		}
		holdCountRef.current++;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			holdCountRef.current = Math.max(0, holdCountRef.current - 1);
			if (holdCountRef.current > 0) return;
			holdReplacedRef.current = false;
			flushPendingUpdates();
		};
	}, [flushPendingUpdates]);
	const replayFacts = useCallback((): ReplayFacts => replayFactsRef.current, []);

	/** The turn is over: content between turns gets no gap stamp. */
	const resetTurnClocks = useCallback((): void => {
		// I429: a new tracker, so no later chunk continues this turn's block
		// past a row. Replaced, never mutated: a flush queued before this
		// keeps the tracker it took.
		streamContinuityRef.current = createStreamContinuity();
		lastUpdateAtRef.current = null;
		heldChunkRef.current = null;
		hasUpdateRef.current = false;
		lastOutputAtByCallRef.current.clear();
	}, []);

	/**
	 * Write a turn's end onto its prompt (a user message or a synthetic
	 * anchor) and close its open tool calls. `kind` null closes the calls
	 * with no stamp. Reads the wait synchronously, before any reset.
	 */
	const writeTurnEndAt = useCallback(
		(promptId: string, kind: TurnEndKind | null): void => {
			const now = Date.now();
			const openStretch = waitStartedAtRef.current;
			// On Stop the permission's falling edge only shows after the turn
			// has ended, so an open stretch is closed here, at this clock.
			const waitMs =
				turnWaitMsRef.current +
				(openStretch !== null ? Math.max(0, now - openStretch) : 0);
			waitStartedAtRef.current = null;
			turnWaitMsRef.current = 0;
			// Sub-agent tabs §4: a mirror turn with no anchor closes its calls
			// the way a turn end does, with no stamp.
			setMessages((prev) =>
				promptId === ""
					? closeOpenCalls(prev, now)
					: applyTurnEnd(prev, { promptId, now, kind, waitMs }),
			);
		},
		[],
	);

	/** Resolve and drop the synthetic slot (its settle, or a reset owner). */
	const settleSyntheticSlot = useCallback(
		(slot: SyntheticTurn, reason: SyntheticWaitResult): void => {
			if (syntheticTurnRef.current === slot) syntheticTurnRef.current = null;
			slot.settleReason = reason;
			slot.resolveUiEnded(reason);
			slot.resolveSettled(reason);
		},
		[],
	);

	/**
	 * §3 Turn anchor: append "Kiro started a turn" and make it the live
	 * prompt of the synthetic slot, as sendMessage does with a user message.
	 */
	const startSyntheticTurn = useCallback(
		(
			turnId: string,
			sessionId: string,
			sentAt: number,
			continuesRun = false,
			/** b3 §2 step 5: a replayed prompt starts the turn; no anchor. */
			adoptPromptId: string | null = null,
			/** Sub-agent tabs §4: start with no anchor row (an `anchor` effect may set one). */
			noAnchor = false,
		): void => {
			const prior = syntheticTurnRef.current;
			// A wake on its own starts a new run; one held behind a prompt, or
			// one replacing a live wake (rule 4), continues the run.
			if (!continuesRun && (prior === null || prior.uiEnded)) {
				runPromptedRef.current = false;
			}
			if (prior) settleSyntheticSlot(prior, prior.endReason);
			// §11 Writing a row: the pending batch goes first.
			flushPendingUpdates();
			let promptId: string;
			if (noAnchor) {
				promptId = "";
				lastTurnAnchorRef.current = null;
			} else if (adoptPromptId !== null) {
				// The replayed user prompt is the chat's last turn prompt.
				promptId = adoptPromptId;
				lastTurnAnchorRef.current = null;
			} else {
				const decision = decideTurnAnchor(lastTurnAnchorRef.current, turnId);
				promptId = decision.kind === "reuse" ? decision.id : crypto.randomUUID();
				const anchor = createTurnAnchor(
					promptId,
					turnId,
					t("chat.messages.engineTurnStarted"),
					sentAt,
				);
				// I503: a rejoin during the same turn continues its anchor.
				setMessages((prev) =>
					decision.kind === "reuse" ? reopenTurnAnchor(prev, anchor) : [...prev, anchor],
				);
				lastTurnAnchorRef.current = { turnId, id: promptId };
			}
			lastUpdateAtRef.current = sentAt;
			heldChunkRef.current = null;
			hasUpdateRef.current = false;
			lastOutputAtByCallRef.current.clear();
			waitStartedAtRef.current = hadPermissionRef.current ? sentAt : null;
			turnWaitMsRef.current = 0;
			const ui = deferred<SyntheticWaitResult>();
			const done = deferred<SyntheticWaitResult>();
			syntheticTurnRef.current = {
				turnId,
				sessionId,
				promptId,
				sentAt,
				uiEnded: false,
				uiEndedSignal: ui.promise,
				resolveUiEnded: ui.resolve,
				settled: done.promise,
				resolveSettled: done.resolve,
				endReason: "ended",
				settleReason: null,
			};
			setSyntheticLive(true);
			// §3 Stop restores nothing.
			setLastUserMessage(null);
		},
		[flushPendingUpdates, settleSyntheticSlot],
	);

	/** I478: the one `process_ended` row, for both synthetic-turn writers. */
	const appendProcessEndedRow = useCallback((): void => {
		const row = createSystemNote(
			crypto.randomUUID(),
			"process_ended",
			t("chat.messages.processEnded", { agent: session.agentDisplayName }),
			Date.now(),
		);
		setMessages((prev) => [...prev, row]);
	}, [session.agentDisplayName]);

	/** End the synthetic turn's UI per the end table. A no-op once ended. */
	const endSyntheticTurn = useCallback(
		(slot: SyntheticTurn, end: SyntheticEnd): void => {
			if (slot.uiEnded) return;
			if (end.flush) flushPendingUpdates();
			else dropQueuedLive();
			resetTurnClocks();
			slot.uiEnded = true;
			slot.endReason = end.reason;
			writeTurnEndAt(slot.promptId, end.kind);
			if (end.processEnded) appendProcessEndedRow();
			setSyntheticLive(false);
			// Only the engine's own turn_end is reported; Stop and the process
			// going aren't.
			closeTurn(end.reason === "ended", end.outcome, true);
			recordTurnEnd(end.outcome, undefined, true);
			slot.resolveUiEnded(end.reason);
		},
		[flushPendingUpdates, dropQueuedLive, resetTurnClocks, writeTurnEndAt, recordTurnEnd, closeTurn, appendProcessEndedRow],
	);

	/** Drop the synthetic slot and any held start (New chat, local restore). */
	const clearSyntheticSlot = useCallback((): void => {
		heldStartRef.current = null;
		const slot = syntheticTurnRef.current;
		if (slot && !slot.uiEnded) closeTurn(false, null, true);
		if (slot) settleSyntheticSlot(slot, "cleared");
		setSyntheticLive(false);
	}, [settleSyntheticSlot, closeTurn]);

	/**
	 * Apply one resolver effect (§3 Reaching the tab). Only the synthetic turn
	 * it names is touched; an effect for a turn the tab doesn't hold changes
	 * nothing.
	 */
	const handleEngineTurnEffect = useCallback(
		(u: EngineTurnEffectUpdate): void => {
			const held = heldStartRef.current;
			const slot = syntheticTurnRef.current;
			if (u.effect === "start") {
				// A start the suppression window drops leaves no turn.
				if (ignoreUpdatesRef.current) return;
				// b3 §2 step 5: an open helper turn runs from its turn_start.
				const sentAt = u.startedAt ?? u.arrivedAt ?? Date.now();
				if (liveTurnRef.current?.livePromptId != null) {
					heldStartRef.current = { turnId: u.turnId, sessionId: u.sessionId, sentAt };
					return;
				}
				startSyntheticTurn(
					u.turnId,
					u.sessionId,
					sentAt,
					false,
					u.promptId ?? null,
					u.noAnchor === true,
				);
				return;
			}
			// Sub-agent tabs §4: the live turn's prompt arrived late. The
			// note is written first when the effect carries one.
			if (u.effect === "anchor") {
				if (!slot || slot.turnId !== u.turnId || slot.uiEnded) return;
				flushPendingUpdates();
				if (u.noteSentAt !== undefined) {
					const id = crypto.randomUUID();
					const note = createTurnAnchor(
						id,
						u.turnId,
						t("chat.messages.subagentTurnStarted"),
						u.noteSentAt,
					);
					setMessages((prev) => [...prev, note]);
					slot.promptId = id;
					slot.sentAt = u.noteSentAt;
				} else if (u.promptId) {
					slot.promptId = u.promptId;
				}
				return;
			}
			if (held?.turnId === u.turnId) {
				// An end for a held start drops it (a wake a send cut short).
				heldStartRef.current = null;
				// I478: the handler counts this end as this tab's process_ended
				// row (a live own turn ended with `exited`), so write it here.
				if (
					u.effect === "end" &&
					u.cause === "teardown" &&
					u.teardownCause === "exited" &&
					!agentClient.isAttached()
				) {
					flushPendingUpdates();
					appendProcessEndedRow();
				}
				return;
			}
			if (!slot || slot.turnId !== u.turnId) return;
			if (u.effect === "end") {
				endSyntheticTurn(slot, syntheticEndFor(u, agentClient.isAttached()));
				return;
			}
			settleSyntheticSlot(slot, slot.endReason);
		},
		[agentClient, startSyntheticTurn, endSyntheticTurn, settleSyntheticSlot, flushPendingUpdates, appendProcessEndedRow],
	);

	const senderLabelResolverRef = useRef<SenderLabelLookups | null>(null);
	const setSenderLabelResolver = useCallback(
		(lookups: SenderLabelLookups | null) => {
			senderLabelResolverRef.current = lookups;
		},
		[],
	);

	const helperTitleResolverRef = useRef<((sessionId: string) => string) | null>(null);
	const setHelperTitleResolver = useCallback(
		(resolve: ((sessionId: string) => string) | null) => {
			helperTitleResolverRef.current = resolve;
		},
		[],
	);

	/** §4: a notify for this tab's session becomes a row. */
	const appendNotify = useCallback(
		(u: SessionNotificationUpdate): void => {
			flushPendingUpdates();
			const lookups = senderLabelResolverRef.current;
			const senderLabel = deriveSenderLabel(
				u.callerSessionId,
				lookups ?? { tabLabel: () => null, engineTitle: () => null },
				t("chat.messages.unknownSender"),
			);
			const id = crypto.randomUUID();
			const at = u.arrivedAt ?? Date.now();
			setMessages((prev) =>
				appendNotifyRow(
					prev,
					{
						callerSessionId: u.callerSessionId,
						senderLabel,
						severity: u.severity,
						text: u.message,
						notifyId: u.notifyId,
					},
					id,
					at,
				),
			);
		},
		[flushPendingUpdates],
	);

	const enqueueUpdate = useCallback(
		(update: SessionUpdate) => {
			// §3: effects are applied at once, never batched. An end or settle
			// still applies in the suppression window; it only touches a turn
			// the tab holds.
			if (update.type === "engine_turn_effect") {
				handleEngineTurnEffect(update);
				return;
			}
			// [[Claude Code Helpers]] §3: a child's open calls end. Applied at
			// once, ahead of the suppression check, never queued: a Stop can't
			// wipe it, and the flush lands a call queued in the same frame first.
			if (update.type === "helper_calls_ended") {
				flushPendingUpdates();
				const now = update.arrivedAt ?? Date.now();
				setMessages((prev) => closeChildCalls(prev, update.childIds, update.endedBy, now));
				return;
			}
			// I415 fix (a): live state the engine never replays, so it is
			// written even during a load's replay suppression.
			if (update.type === "helper_no_reply") {
				flushPendingUpdates();
				const title =
					helperTitleResolverRef.current?.(update.helperSessionId) ??
					shortSessionId(update.helperSessionId);
				const at = update.arrivedAt ?? Date.now();
				const row: ChatMessage = {
					id: crypto.randomUUID(),
					role: "system",
					content: [
						{
							type: "system_note",
							noteKind: "helper_no_reply",
							text: helperNoReplyText(update.stopReason, title),
							helperSessionId: update.helperSessionId,
						},
					],
					timestamp: new Date(at),
					sentAt: at,
				};
				setMessages((prev) => [...prev, row]);
				return;
			}
			// b3 §8: the working row, under the edge's row ID (its Stop's key).
			// Written even during a load's replay suppression: it is live state
			// the engine never replays (code review M1).
			if (update.type === "session_working_here") {
				flushPendingUpdates();
				// I430: named like a notify row's sender (the panel's lookups).
				const lookups = senderLabelResolverRef.current;
				const name = lookups
					? deriveSenderLabel(update.workingSessionId, lookups, "")
					: (update.title ?? shortSessionId(update.workingSessionId));
				const row = createWorkingHereNote(
					update.rowId,
					update.workingSessionId,
					name,
					update.arrivedAt ?? Date.now(),
				);
				setMessages((prev) => [...prev, row]);
				return;
			}
			// I500: that row's turn ended; the row says how. Live state, so
			// applied during replay suppression too, like the row itself.
			if (update.type === "session_working_ended") {
				flushPendingUpdates();
				setMessages((prev) => endWorkingRow(prev, update.rowId, update.ended));
				return;
			}
			if (ignoreUpdatesRef.current) return;
			// I526: hold this tab's load replay, or drop it once a local restore
			// replaced the transcript (no side effects, as with suppression).
			const target = decideQueueTarget({
				replayed: update.replayed === true,
				holdOpen: holdCountRef.current > 0,
				replaced: holdReplacedRef.current,
			});
			if (target === "drop") return;
			if (update.type === "session_notification") {
				appendNotify(update);
				return;
			}
			// Sub-agent tabs §2: a mirror tab's history passed a bound.
			if (update.type === "history_dropped") {
				flushPendingUpdates();
				const row = createSystemNote(
					crypto.randomUUID(),
					"queue_dropped",
					t("chat.messages.helperQueueDropped", { count: update.count }),
					update.arrivedAt ?? Date.now(),
				);
				setMessages((prev) => [row, ...prev]);
				return;
			}
			// [[Claude Code Helpers]] §4: one row per ACP session message.
			if (update.type === "session_message") {
				flushPendingUpdates();
				const lookups = senderLabelResolverRef.current;
				const label =
					update.direction && update.direction !== "other" && update.peerSessionId
						? deriveSenderLabel(
								update.peerSessionId,
								lookups ?? { tabLabel: () => null, engineTitle: () => null },
								t("chat.messages.unknownSender"),
							)
						: undefined;
				const at = update.arrivedAt ?? Date.now();
				setMessages((prev) =>
					upsertSessionMessageRow(
						prev,
						{
							messageId: update.messageId,
							...(update.direction ? { direction: update.direction } : {}),
							...(update.peerSessionId !== undefined ? { peerSessionId: update.peerSessionId } : {}),
							...(label !== undefined ? { label } : {}),
							...(update.text !== undefined ? { text: update.text } : {}),
							...(update.appendText !== undefined ? { appendText: update.appendText } : {}),
							...(update.promptsTurn ? { promptsTurn: true } : {}),
							...(update.sentAt !== undefined ? { sentAt: update.sentAt } : {}),
						},
						at,
					),
				);
				return;
			}
			// b3 §6: the helper-limit rows.
			if (update.type === "helper_spawn_note") {
				flushPendingUpdates();
				const row = createSystemNote(
					crypto.randomUUID(),
					update.note === "limit_rejected" ? "helper_limit_rejected" : "helper_unasked",
					helperSpawnNoteText(update.note, update.count),
					update.arrivedAt ?? Date.now(),
				);
				setMessages((prev) => [...prev, row]);
				return;
			}
			// I203: drop the cancelled turn's trailing content chunks.
			const gate = cancelledTurnRef.current;
			if (
				gate &&
				(update.type === "agent_message_chunk" ||
					update.type === "agent_thought_chunk" ||
					update.type === "plan" ||
					// I257: a stopped turn's late prompt echo.
					update.type === "user_message_chunk") &&
				(!update.sessionId || update.sessionId === gate.sessionId)
			) {
				return;
			}
			// I257: drop the agent's echo of the prompt in flight.
			const live = liveTurnRef.current;
			if (
				live &&
				update.type === "user_message_chunk" &&
				(!update.sessionId || update.sessionId === live.sessionId)
			) {
				return;
			}
			// I503: a kept user chunk makes a later prompt the chat's last.
			if (update.type === "user_message_chunk") lastTurnAnchorRef.current = null;

			// Chat Timestamps: count a live update when it arrives, before the
			// title buffer can hold it. Only inside a live turn: between turns
			// (after a turn end, or a Stop's own permission cancel) there is
			// no clock, so nothing gets a gap stamp. Replayed history never
			// counts.
			const inTurn =
				liveTurnRef.current?.livePromptId != null || isSyntheticLive();
			const lastUpdateBefore = inTurn ? lastUpdateAtRef.current : null;
			// §3 Times of queued items: an adopt-delivered item keeps its time.
			const arrivedAt = update.arrivedAt ?? Date.now();
			const queued: QueuedUpdate = { update, lastUpdateBefore };
			if (update.arrivedAt !== undefined) queued.arrivedAt = update.arrivedAt;
			if (inTurn && !update.replayed && countsAsActivity(update)) {
				lastUpdateAtRef.current = arrivedAt;
				hasUpdateRef.current = true;
				if (update.type === "tool_call_update" && update.carriesOutput) {
					lastOutputAtByCallRef.current.set(update.toolCallId, arrivedAt);
				}
				const heldNow = heldChunkRef.current;
				if (heldNow !== null && update.type !== "agent_message_chunk") {
					// A visible item while the marker is held: the held text is
					// not what arrives next, and this item takes the gap.
					heldNow.ownTimes = true;
					if (heldNow.gapPending) {
						queued.lastUpdateBefore = heldNow.lastUpdateBefore;
						heldNow.gapPending = false;
					}
				}
			}

			// F03: intercept the LEADING agent-message text while the title
			// head buffer is armed. Hold (emit null) while the head could still
			// be a `<title>…</title>` marker; on resolve, surface the title and
			// emit the stripped remainder; on divergence/cap, release verbatim.
			// Other update types (thoughts, tool calls) pass straight through —
			// the buffer watches only the first agent_message_chunk text (F1/F5).
			let u = update;
			const buf = titleBufferRef.current;
			if (u.type === "agent_message_chunk" && buf?.isActive) {
				const r = buf.push(u.text);
				if (r.title) setSuggestedTitle(r.title);
				if (r.done) titleBufferRef.current = null;
				if (r.emit === null) {
					// Hold — nothing to render yet. Keep the first held chunk's
					// times for the chunk the buffer releases.
					if (heldChunkRef.current === null) {
						heldChunkRef.current = {
							arrivedAt,
							lastUpdateBefore,
							gapPending:
								lastUpdateBefore !== null &&
								arrivedAt - lastUpdateBefore >
									GAP_STAMP_THRESHOLD_MS,
							ownTimes: false,
						};
					}
					// A whole title in one chunk ends the hold with nothing
					// visible yet: the next text arrives on its own.
					if (r.title) heldChunkRef.current.ownTimes = true;
					return;
				}
				if (r.title && heldChunkRef.current !== null) {
					heldChunkRef.current.ownTimes = true;
				}
				u = { ...u, text: r.emit };
			}
			queued.update = u;
			const held = heldChunkRef.current;
			if (u.type === "agent_message_chunk" && held !== null) {
				if (!held.ownTimes) {
					// Released verbatim: the visible text arrived when it was held.
					queued.arrivedAt = held.arrivedAt;
					queued.lastUpdateBefore = held.lastUpdateBefore;
				} else if (held.gapPending) {
					queued.lastUpdateBefore = held.lastUpdateBefore;
				}
				heldChunkRef.current = null;
			}

			if (target === "hold") {
				// I526: committed when the tab's load settles, not per frame.
				holdPush(queued);
				return;
			}
			// I526: a queued item keeps arrival order behind the history held.
			if (heldReplayRef.current.length > 0) {
				pendingUpdatesRef.current = pendingUpdatesRef.current.concat(holdTake(false));
			}
			pendingUpdatesRef.current.push(queued);
			// Visibility-immune scheduling (I168): rAF never fires in a hidden
			// window, which froze permission-request commits until refocus —
			// suppressing their OS notification. The scheduler keeps rAF while
			// visible and falls back to a MessageChannel macrotask while hidden.
			if (!flushSchedulerRef.current) {
				flushSchedulerRef.current = createUpdateFlushScheduler(
					flushPendingUpdates,
					createDomFlushSchedulerDeps(window, document),
				);
			}
			flushSchedulerRef.current.schedule();
		},
		[flushPendingUpdates, handleEngineTurnEffect, appendNotify, holdPush, holdTake],
	);

	/**
	 * Release any text still held by the title head buffer at turn end (F03).
	 * Covers a never-closed marker that stayed under the cap and got no more
	 * chunks: the held head text would otherwise never render. The buffer is
	 * deactivated first so the released chunk passes straight through
	 * enqueueUpdate's interception.
	 */
	const flushTitleBuffer = useCallback(
		(sessionId: string) => {
			const buf = titleBufferRef.current;
			if (!buf || !buf.isActive) {
				titleBufferRef.current = null;
				return;
			}
			titleBufferRef.current = null; // deactivate before re-enqueue
			const held = buf.flush();
			if (held) {
				enqueueUpdate({
					type: "agent_message_chunk",
					sessionId,
					text: held,
				});
			}
		},
		[enqueueUpdate],
	);

	/**
	 * Write the live turn's end onto its prompt and close its open tool calls
	 * (Chat Timestamps). Every way a turn ends calls this: the send's success,
	 * failure and catch branches and discardPendingTurn (Stop, steer, reload,
	 * New chat). It reads `livePromptId`, the clock and the wait synchronously,
	 * before any reset, and passes them into the updater, which runs later and
	 * may run twice. A no-op when no turn is live, so a Stop that lands just
	 * after the success write can't turn done into stopped.
	 */
	const writeTurnEnd = useCallback(
		(kind: TurnEndKind): void => {
			resetTurnClocks();
			const live = liveTurnRef.current;
			const promptId = live?.livePromptId ?? null;
			if (!live || promptId === null) return;
			live.livePromptId = null;
			writeTurnEndAt(promptId, kind);
			// §3: a start held during this turn starts right after its end,
			// in the same step, so isSending stays true across the two.
			const held = heldStartRef.current;
			if (held) {
				heldStartRef.current = null;
				startSyntheticTurn(held.turnId, held.sessionId, held.sentAt, true);
			}
		},
		[resetTurnClocks, writeTurnEndAt, startSyntheticTurn],
	);

	// Clean up on unmount
	useEffect(() => {
		return () => {
			pendingUpdatesRef.current = [];
			// I526: the one write outside holdTake; replayHeld no longer renders.
			heldReplayRef.current = [];
			flushSchedulerRef.current?.dispose();
			flushSchedulerRef.current = null;
			toolCallIndexRef.current.clear();
			streamContinuityRef.current = createStreamContinuity();
		};
	}, []);

	// ============================================================
	// Message Operations
	// ============================================================

	const addMessage = useCallback((message: ChatMessage): void => {
		setMessages((prev) => [...prev, message]);
	}, []);

	const setIgnoreUpdates = useCallback((ignore: boolean): void => {
		ignoreUpdatesRef.current = ignore;
		// I429: a load starts a new block; replaced, never mutated.
		if (ignore) streamContinuityRef.current = createStreamContinuity();
	}, []);

	// I546 review L1: on Stop, keep a helper's row only while the manager
	// still holds that very request (every waiting row is active now).
	const keepHeldHelperRow = useCallback(
		(askedBy: string, requestId: string): boolean => {
			const client = agentClient as Partial<Pick<AcpClient, "holdsRequest">>;
			return typeof client.holdsRequest === "function"
				? client.holdsRequest(requestId)
				: agentClient.hasPendingFor(askedBy);
		},
		[agentClient],
	);

	/** Discard any pending batched updates and reset the streaming flag. */
	const clearPendingUpdates = useCallback((): void => {
		// I526: replayed history stays; only live items still queued drop.
		dropQueuedLive();
		// Scheduler flag intentionally untouched: its parked flush no-ops on
		// the emptied queue and self-resets when it fires (I168 scheduler).
		// I174: wiping the queue may discard PermissionManager.cancelAll()'s
		// in-flight `isActive: false` cancellation — deactivate directly in the
		// source of truth so hasActivePermission deterministically resets.
		setMessages((prev) =>
			cancelActivePermissions(prev, undefined, {
				keepAskedBy: keepHeldHelperRow,
			}),
		);
		// A prompted turn still live here wasn't reported (§3).
		if (liveTurnRef.current?.livePromptId != null) closeTurn(false, "cancelled", false);
		setIsSending(false);
		// F03: a cancelled turn discards its pending updates — drop the title
		// head buffer too (held head text belongs to the cancelled turn).
		titleBufferRef.current = null;
		heldChunkRef.current = null;
	}, [closeTurn, dropQueuedLive, keepHeldHelperRow]);

	/**
	 * Discard the in-flight turn's outcome on a user-initiated interrupt
	 * (reload / stop / new chat). Bumping the generation makes the pending
	 * send's late result/error a no-op (the result/error handlers early-return
	 * on a generation mismatch), so an aborted prompt's -32603 "Internal error"
	 * never reaches the error overlay (I106). Also resets streaming state; the
	 * on-screen transcript is left intact.
	 *
	 * Clears `sendPromiseRef` too (I107): if the cancelled turn's `sendPromise`
	 * never settles — the in-flight `session/prompt` RPC is left unresolved when
	 * the subprocess is disconnected by the interrupt (observed with Claude
	 * CLI) — a subsequent send would block forever on the prior-send guard
	 * (`await sendPromiseRef.current`) and never reach `addMessage`, silently
	 * dropping the message. The generation bump above already neutralizes the
	 * orphaned promise's late result, so dropping the ref is safe.
	 */
	const discardPendingTurn = useCallback(
		(settleTimeoutMs: number = CANCEL_SETTLE_TIMEOUT_MS): void => {
		generationRef.current++;
		// I203: gate the next turn on the cancelled prompt's answer, bounded
		// by a timeout because some agents never answer it (I107). In an
		// engine-started turn the gate waits on its settle instead (§3).
		const slot = syntheticTurnRef.current;
		const synthetic = slot !== null && !slot.uiEnded ? slot : null;
		const pending: Promise<unknown> | null = synthetic
			? synthetic.settled
			: sendPromiseRef.current;
		if (pending) {
			const gate = {
				sessionId: session.sessionId,
				settled: Promise.resolve(),
			};
			let timer: number | undefined;
			gate.settled = Promise.race([
				pending.then(
					() => undefined,
					() => undefined,
				),
				new Promise<void>((resolve) => {
					timer = window.setTimeout(resolve, settleTimeoutMs);
				}),
			]).then(() => {
				if (timer !== undefined) window.clearTimeout(timer);
				if (cancelledTurnRef.current === gate) {
					cancelledTurnRef.current = null;
				}
			});
			cancelledTurnRef.current = gate;
		}
		// I526: replayed history stays; only live items still queued drop.
		dropQueuedLive();
		// I174: same deterministic permission deactivation as clearPendingUpdates.
		// §6: a helper's request the manager still holds stays answerable.
		setMessages((prev) =>
			cancelActivePermissions(prev, undefined, {
				keepAskedBy: keepHeldHelperRow,
			}),
		);
		// Chat Timestamps: record the stop before liveTurnRef is reset. Live
		// items queued for this turn were dropped above; history and a
		// helper's items were committed (dropQueuedLive).
		const promptLive = liveTurnRef.current?.livePromptId != null;
		writeTurnEnd("stopped");
		if (synthetic) {
			endSyntheticTurn(synthetic, {
				kind: "stopped",
				outcome: "cancelled",
				flush: false,
				reason: "stopped",
			});
		}
		// §3: a stopped run isn't reported, so a queued message stays a draft.
		if (promptLive || synthetic) closeTurn(false, "cancelled", synthetic !== null);
		setIsSending(false);
		titleBufferRef.current = null;
		// I257: the stopped turn's echo is now covered by the I203 gate above.
		liveTurnRef.current = null;
		// I107: drop the (possibly never-settling) prior-send promise so the
		// next send doesn't await a dead turn (it waits on the bounded I203
		// gate instead).
		sendPromiseRef.current = null;
		},
		[session.sessionId, writeTurnEnd, endSyntheticTurn, closeTurn, dropQueuedLive, keepHeldHelperRow],
	);

	const endTurnForDetach = useCallback(
		(cause: TeardownCause): boolean => {
			if (liveTurnRef.current?.livePromptId == null) return false;
			// A start held behind this prompt never ran on a live process.
			heldStartRef.current = null;
			if (cause === "ended-by-plugin") {
				discardPendingTurn();
				return true;
			}
			generationRef.current++;
			flushPendingUpdates();
			setMessages((prev) => cancelActivePermissions(prev));
			writeTurnEnd("failed");
			closeTurn(false, "failed", false);
			recordTurnEnd("failed");
			setIsSending(false);
			titleBufferRef.current = null;
			liveTurnRef.current = null;
			sendPromiseRef.current = null;
			return true;
		},
		[discardPendingTurn, flushPendingUpdates, writeTurnEnd, closeTurn, recordTurnEnd],
	);

	const appendSystemNote = useCallback(
		(noteKind: SystemNoteKind, text: string, turnId?: string): void => {
			flushPendingUpdates();
			const row = createSystemNote(crypto.randomUUID(), noteKind, text, Date.now(), turnId);
			// I499: a chat that joins the same process again with nothing in
			// between (a reopened tab is a new client, past the epoch guard)
			// already says where it runs. I518: so does one that joins again
			// in the same engine turn, past that turn's own output.
			setMessages((prev) =>
				noteKind === "now_runs_in" && repeatsLastRow(prev, noteKind, text, turnId) ? prev : [...prev, row],
			);
		},
		[flushPendingUpdates],
	);

	const clearMessages = useCallback((options?: { retiring?: boolean }): void => {
		// §1: before anything else in this run, so no update for the left
		// session (a retire's settle row, a late item) reaches the new chat.
		if (options?.retiring) agentClient.beginRetire();
		if (liveTurnRef.current?.livePromptId != null) closeTurn(false, null, false);
		setMessages([]);
		// §1: an item queued for the cleared chat doesn't flush into the new one.
		pendingUpdatesRef.current = [];
		// I526: nor a held replay. A load-mode attach clears first and then
		// needs its replay, so the replaced mark clears too.
		holdTake();
		setReplayHeld(false);
		holdReplacedRef.current = false;
		replayFactsRef.current = NO_REPLAY_FACTS;
		lastTurnAnchorRef.current = null;
		toolCallIndexRef.current.clear();
		streamContinuityRef.current = createStreamContinuity();
		setLastUserMessage(null);
		setIsSending(false);
		setErrorInfo(null);
		failedBannerRef.current = null;
		// F03: drop any in-flight title head buffer and clear the suggestion
		// so a new chat starts without a stale title.
		titleBufferRef.current = null;
		setSuggestedTitle(null);
		// I257: a cleared chat has no prompt in flight to echo.
		liveTurnRef.current = null;
		// §3: nor an engine-started turn, nor a held start.
		clearSyntheticSlot();
		// Chat Timestamps: a cleared chat has no turn clocks.
		lastUpdateAtRef.current = null;
		heldChunkRef.current = null;
		hasUpdateRef.current = false;
		lastOutputAtByCallRef.current.clear();
		waitStartedAtRef.current = null;
		turnWaitMsRef.current = 0;
		sendAttemptedRef.current = false;
		// I295: drop a send still preparing for the cleared chat, and stop a
		// live turn's late result or error from landing on it.
		resetEpochRef.current++;
		generationRef.current++;
	}, [agentClient, setErrorInfo, clearSyntheticSlot, closeTurn, holdTake]);

	const setMessagesFromLocal = useCallback(
		(localMessages: ChatMessage[]): void => {
			// A restored or forked transcript has no live turn and no clocks.
			if (liveTurnRef.current?.livePromptId != null) closeTurn(false, null, false);
			clearSyntheticSlot();
			lastUpdateAtRef.current = null;
			heldChunkRef.current = null;
			hasUpdateRef.current = false;
			lastOutputAtByCallRef.current.clear();
			// [[Pending approvals when a chat clears]] §3: a saved request is
			// live only where this client's own manager holds it. Any other
			// (a cleared chat's, one saved by a quit, one waiting in the
			// parent's manager) shows with no buttons and holds nothing.
			const restored = cancelActivePermissions(
				clearReopenedCalls(localMessages),
				(requestId) => agentClient.holdsRequest(requestId),
				{ markCancelled: false },
			);
			setMessages(restored);
			// I526: the restored record is the transcript. Drop a held replay,
			// and drop the rest of an open hold's replay until it releases.
			holdTake();
			setReplayHeld(false);
			// Replayed items moved into the queue are history too (code review M1).
			pendingUpdatesRef.current = pendingUpdatesRef.current.filter(
				(q) => q.update.replayed !== true,
			);
			if (holdCountRef.current > 0) holdReplacedRef.current = true;
			replayFactsRef.current = replayFactsOf(restored);
			lastTurnAnchorRef.current = lastTurnAnchor(restored);
			rebuildToolCallIndex(restored, toolCallIndexRef.current);
			streamContinuityRef.current = createStreamContinuity();
			setIsSending(false);
			setErrorInfo(null);
			failedBannerRef.current = null;
		},
		[agentClient, setErrorInfo, clearSyntheticSlot, closeTurn, holdTake],
	);

	const clearError = useCallback((): void => {
		setErrorInfo(null);
		failedBannerRef.current = null;
	}, [setErrorInfo]);

	// I478: the agent process ended. A banner raised because the same exit
	// closed the connection under the prompt is cleared (the row says what
	// happened); any other banner, or one that replaced it, stays. Reads refs
	// and the updater's latest state only.
	const clearTurnFailureBanner = useCallback((): void => {
		const failed = failedBannerRef.current;
		if (!failed || failed.kind !== "connectionClosed") return;
		failedBannerRef.current = null;
		setErrorInfo((prev) => (prev === failed.info ? null : prev));
	}, [setErrorInfo]);

	const shouldConvertToWsl = useMemo(() => {
		const settings = settingsAccess.getSnapshot();
		return Platform.isWin && settings.windowsWslMode;
	}, [settingsAccess]);

	/**
	 * §3: wait until no engine-started turn is live (its `turn_end`, or Stop
	 * and then the I203 gate). Resolves `go`, or why the send must not go.
	 */
	const waitForEngineTurn = useCallback(async (): Promise<
		"go" | "cleared" | "process"
	> => {
		for (;;) {
			const slot = syntheticTurnRef.current;
			if (slot && !slot.uiEnded) {
				const why = await Promise.race([slot.uiEndedSignal, slot.settled]);
				if (why === "cleared" || why === "process") return why;
				continue;
			}
			const gate = cancelledTurnRef.current;
			if (gate) {
				await gate.settled;
				if (slot?.settleReason === "cleared") return "cleared";
				continue;
			}
			return "go";
		}
	}, []);

	const sendMessage = useCallback(
		async (content: string, options: SendMessageOptions): Promise<void> => {
			sendAttemptedRef.current = true;
			const resetEpoch = resetEpochRef.current;
			const chatWasReset = () => resetEpochRef.current !== resetEpoch;
			if (!session.sessionId) {
				setErrorInfo({
					title: t("chat.acpErrors.cannotSendTitle"),
					message: t("chat.acpErrors.noActiveSession"),
				});
				return;
			}

			// Wait for any in-flight send to settle (e.g. after cancel/stop)
			// before starting a new one to avoid interleaved state updates.
			if (sendPromiseRef.current) {
				try { await sendPromiseRef.current; } catch { /* ignore */ }
			}
			// I203: after a stop/steer, let the cancelled turn finish
			// streaming before this turn starts, so its late chunks can't
			// land in this turn's reply.
			// §3: never send into an engine-started turn; this also covers the
			// I203 gate after a Stop. Awaited only when there is something to
			// wait on, so an ordinary send keeps its timing.
			const waited =
				syntheticTurnRef.current || cancelledTurnRef.current
					? await waitForEngineTurn()
					: "go";
			if (waited === "process") {
				options.onDraftReturned?.(content);
				return;
			}
			if (waited === "cleared") return;
			if (chatWasReset()) return;

			const currentSessionId = session.sessionId;
			let generation = ++generationRef.current;

			// F03: arm the title head buffer for the first message under the
			// agent-suggested strategy; otherwise ensure it's disarmed so a
			// later message never strips text. Reset the suggestion per turn.
			const titleStrategy = settingsAccess.getSnapshot().titleStrategy;
			if (
				options.isFirstMessage &&
				titleStrategy === "agent-suggested"
			) {
				titleBufferRef.current = new TitleHeadBuffer();
				setSuggestedTitle(null);
			} else {
				titleBufferRef.current = null;
			}

			// Resolve selection text (Channel 2) from raw selection lines.
			let selectionContext:
				| { path: string; fromLine: number; toLine: number; text: string }
				| null = null;
			if (options.selection) {
				try {
					const noteContent = await vaultAccess.readNote(
						options.selection.path,
					);
					const text = noteContent
						.split("\n")
						.slice(
							options.selection.fromLine,
							options.selection.toLine + 1,
						)
						.join("\n")
						.slice(0, DEFAULT_MAX_SELECTION_LENGTH);
					selectionContext = {
						path: options.selection.path,
						fromLine: options.selection.fromLine + 1,
						toLine: options.selection.toLine + 1,
						text,
					};
				} catch {
					selectionContext = null;
				}
				if (chatWasReset()) return;
			}

			const prepared = await preparePrompt(
				{
					message: content,
					images: options.images,
					resourceLinks: options.resourceLinks,
					activeNote: options.activeNote,
					vaultBasePath: options.vaultBasePath,
					isAutoMentionDisabled: options.isAutoMentionDisabled,
					convertToWsl: shouldConvertToWsl,
					supportsEmbeddedContext:
						session.promptCapabilities?.embeddedContext ?? false,
					isFirstMessage: options.isFirstMessage,
					sendsSystemInstruction: options.sendsSystemInstruction,
					// Earlier conversation for a session that doesn't have it
					// (agent switch, fallback): preparePrompt places it after
					// the system instruction (I265, [[Agent-Portable Sessions]]).
					carryOverBlocks:
						options.carryOverBlocks && options.carryOverBlocks.length > 0
							? options.carryOverBlocks
							: undefined,
					titleStrategy: settingsAccess.getSnapshot().titleStrategy,
					replyLanguageName: getReplyLanguage()?.englishName ?? null,
					// The session's own values at send time, not the remembered
					// picks (I480, I481).
					helperSessionsOn: sendsHelperBlock(
						session,
						options.isHelperTab === true,
					),
					obsidianSystemPrompt:
						settingsAccess.getSnapshot().obsidianSystemPrompt,
					workingDirectory: options.workingDirectory,
					vaultRootPath: options.vaultRootPath,
					contextNotes: options.contextNotes,
					mentionPaths: options.mentionPaths,
					selectionContext,
				},
				vaultAccess,
				vaultAccess, // IMentionService (same object)
			);
			if (chatWasReset()) return;

			const userMessageContent: MessageContent[] = [];

			if (prepared.autoMentionContext) {
				userMessageContent.push({
					type: "text_with_context",
					text: content,
					autoMentionContext: prepared.autoMentionContext,
				});
			} else {
				userMessageContent.push({
					type: "text",
					text: content,
				});
			}

			if (options.images && options.images.length > 0) {
				for (const img of options.images) {
					userMessageContent.push({
						type: "image",
						data: img.data,
						mimeType: img.mimeType,
					});
				}
			}

			if (options.resourceLinks && options.resourceLinks.length > 0) {
				for (const link of options.resourceLinks) {
					userMessageContent.push({
						type: "resource_link",
						uri: link.uri,
						name: link.name,
						mimeType: link.mimeType,
						size: link.size,
					});
				}
			}

			// §3: a wake that started while this send was being prepared runs
			// to its end first. A Stop during that wait bumps the generation,
			// so it is taken again.
			if (syntheticTurnRef.current) {
				const again = await waitForEngineTurn();
				if (again === "process") {
					options.onDraftReturned?.(content);
					return;
				}
				if (again === "cleared" || chatWasReset()) return;
				generation = ++generationRef.current;
			}

			// b3 delta-3 §14: tell the agent which earlier helpers aren't
			// running in its process. Read after the waits, so a helper that
			// relinked meanwhile isn't named; a slash command gets no block,
			// so the command stays the first text the agent reads.
			// I415 fix (a) §3: and which helpers ended a turn it started
			// without messaging it, read at the same point.
			const statusPort =
				options.helperStatus && !content.startsWith("/")
					? options.helperStatus
					: null;
			const helperStatusList = statusPort ? statusPort.list() : [];
			const noReplyList = statusPort ? statusPort.noReplies() : [];
			// I512 §1: name the Kiro session of each chat the user named by
			// chat ID, for a chat with a Kiro session tool on (the only agent
			// whose tools take session IDs). Inserted before the status block,
			// so that block lands ahead of it.
			const mentionPort =
				options.chatIdMentions &&
				!content.startsWith("/") &&
				(sessionToolOn(session, "messaging") ||
					sessionToolOn(session, "local") ||
					sessionToolOn(session, "awareness"))
					? options.chatIdMentions
					: null;
			const withChatIds = mentionPort
				? withHelperStatus(prepared, buildChatIdBlock(mentionPort.find(content)))
				: prepared;
			const withStatus =
				helperStatusList.length > 0 || noReplyList.length > 0
					? withHelperStatus(
							withChatIds,
							buildHelperStatusBlock(helperStatusList, noReplyList),
						)
					: withChatIds;
			// I544 P1: on a chat with helper sessions on, name this chat's
			// agent for create_session whenever the mode differs from the one
			// last sent in this Kiro session. Not on a slash command.
			const helperModeId = readSessionModes(session)?.current.id ?? null;
			const helperAgentBlock =
				!content.startsWith("/") &&
				helperModeId !== null &&
				helperAgentSentRef.current.get(currentSessionId) !== helperModeId &&
				sendsHelperBlock(session, options.isHelperTab === true) &&
				helperBlockEnabled(settingsAccess.getSnapshot().obsidianSystemPrompt)
					? buildHelperAgentBlock(helperModeId)
					: null;
			const toSend = helperAgentBlock
				? withHelperStatus(withStatus, helperAgentBlock)
				: withStatus;

			// Chat Timestamps: stamped when it is actually sent, so a prompt
			// queued while the agent connected gets its real send time.
			const sentAt = Date.now();
			const userMessage: ChatMessage = {
				id: crypto.randomUUID(),
				role: "user",
				content: userMessageContent,
				timestamp: new Date(sentAt),
				sentAt,
			};
			// I228: commit any batched updates already received BEFORE the new
			// message. A restored agent-only tab loads on first send; the
			// session/load replay is still waiting for the next frame when the
			// queued send flushes, so without this the new message lands first
			// and the replayed history is appended under it.
			flushPendingUpdates();
			addMessage(userMessage);
			lastTurnAnchorRef.current = null;
			// Chat Timestamps: the turn's clocks start at the send; the
			// previous turn's last update never carries over.
			lastUpdateAtRef.current = sentAt;
			heldChunkRef.current = null;
			hasUpdateRef.current = false;
			lastOutputAtByCallRef.current.clear();
			// A permission already on screen at the send (left open by the
			// last turn, or asked between turns) counts from the send: there
			// is no rising edge to start it. A restored one never counts.
			waitStartedAtRef.current = hadPermissionRef.current ? sentAt : null;
			turnWaitMsRef.current = 0;
			// I257: arm before the prompt goes out, so no echo can precede it.
			liveTurnRef.current = {
				sessionId: currentSessionId,
				generation,
				livePromptId: userMessage.id,
				sentAt,
			};

			runPromptedRef.current = true;
			setIsSending(true);
			setLastUserMessage(content);

			const sendPromise = (async () => {
				try {
					const result = await sendPreparedPrompt(
						{
							sessionId: currentSessionId,
							agentContent: toSend.agentContent,
							displayContent: toSend.displayContent,
							authMethods: session.authMethods,
						},
						agentClient,
					);

					// b3 delta-3 §14: the block reached the agent and its turn
					// ended (a user stop counts). Before the discard below, so
					// a newer send doesn't repeat it.
					if (result.success && !chatWasReset()) {
						if (helperAgentBlock !== null && helperModeId !== null) {
							helperAgentSentRef.current.set(currentSessionId, helperModeId);
						}
						if (helperStatusList.length > 0) {
							options.helperStatus?.markNoted(helperStatusList);
						}
						if (noReplyList.length > 0) {
							options.helperStatus?.markNoRepliesNoted(noReplyList);
						}
					}

					// Discard results if a newer send has started
					if (generationRef.current !== generation) return;

					// F03: turn ended — release any text still held by the
					// title head buffer (e.g. a never-closed marker under cap).
					flushTitleBuffer(currentSessionId);
					// Chat Timestamps: apply what already arrived before the
					// turn is closed. The answer lands in a microtask, ahead of
					// the next frame, so a final `completed` still queued would
					// otherwise be closed as interrupted (flush before close).
					flushPendingUpdates();

					if (result.success) {
						closeTurn(true, result.stopKind ?? "unknown", false);
						setIsSending(false);
						setLastUserMessage(null);
						writeTurnEnd(
							result.stopKind === "cancelled" ? "stopped" : "done",
						);
						recordTurnEnd(result.stopKind ?? "unknown");
						if (prepared.hydratedPaths?.length) {
							options.onContextDelivered?.(prepared.hydratedPaths);
						}
					} else {
						closeTurn(true, "failed", false);
						setIsSending(false);
						writeTurnEnd("failed");
						// I316: one object for both, so the tab can tell this
						// turn's banner from any later error by identity.
						const info: ErrorInfo = result.error
							? {
									title: result.error.title,
									message: result.error.message,
									suggestion: result.error.suggestion,
								}
							: {
									title: t("chat.acpErrors.sendFailedTitle"),
									message: t("chat.acpErrors.sendFailed"),
								};
						recordTurnEnd("failed", info);
						failedBannerRef.current = {
							info,
							kind: classifyPromptError(result.error?.originalError ?? result.error),
						};
						setErrorInfo(info);
					}
				} catch (error) {
					if (generationRef.current !== generation) return;
					flushTitleBuffer(currentSessionId);
					flushPendingUpdates();
					closeTurn(true, "failed", false);
					setIsSending(false);
					writeTurnEnd("failed");
					const info: ErrorInfo = {
						title: "Send Message Failed",
						message: `Failed to send message: ${extractErrorMessage(error)}`,
					};
					recordTurnEnd("failed", info);
					failedBannerRef.current = { info, kind: classifyPromptError(error) };
					setErrorInfo(info);
				}
			})();

			sendPromiseRef.current = sendPromise;
			try {
				await sendPromise;
			} catch {
				// Error already handled inside sendPromise
			} finally {
				// Only clear our own promise: a cancelled turn settling late
				// must not wipe the redirect turn's ref (I203).
				if (sendPromiseRef.current === sendPromise) {
					sendPromiseRef.current = null;
				}
				// I257: only this send's gate; a newer send's stays armed.
				if (liveTurnRef.current?.generation === generation) {
					liveTurnRef.current = null;
				}
			}
		},
		[
			agentClient,
			vaultAccess,
			settingsAccess,
			session.sessionId,
			session.authMethods,
			session.promptCapabilities,
			session.configOptions,
			session.statedTools,
			shouldConvertToWsl,
			addMessage,
			setErrorInfo,
			flushTitleBuffer,
			flushPendingUpdates,
			recordTurnEnd,
			writeTurnEnd,
			waitForEngineTurn,
			closeTurn,
		],
	);

	// ============================================================
	// Permission State & Operations
	// ============================================================

	const activePermission = useMemo(
		() => findActivePermission(messages),
		[messages],
	);

	const hasActivePermission = activePermission !== null;

	// b3 §1: whether a request of this tab's own session waits (active or
	// queued behind a helper's), read from the manager. A helper's request
	// shown here adds nothing to this turn's wait.
	const sessionIdForWait = session.sessionId;
	const [ownWait, setOwnWait] = useState(false);
	useEffect(() => {
		const client = agentClient as Partial<
			Pick<AcpClient, "hasPendingWait" | "onPendingWaitChange">
		>;
		if (
			!sessionIdForWait ||
			typeof client.hasPendingWait !== "function" ||
			typeof client.onPendingWaitChange !== "function"
		) {
			setOwnWait(false);
			return;
		}
		const read = () => setOwnWait(client.hasPendingWait?.(sessionIdForWait) ?? false);
		read();
		return client.onPendingWaitChange((id) => {
			if (id === sessionIdForWait) read();
		});
	}, [agentClient, sessionIdForWait]);

	// Chat Timestamps: time with a permission pending is left out of the
	// turn's working time. Stretches never overlap: the fact is one boolean.
	// Edges outside a live turn are ignored.
	useEffect(() => {
		const had = hadPermissionRef.current;
		hadPermissionRef.current = ownWait;
		if (ownWait && !had) {
			if (liveTurnRef.current?.livePromptId || isSyntheticLive()) {
				waitStartedAtRef.current = Date.now();
			}
		} else if (!ownWait && had) {
			const started = waitStartedAtRef.current;
			if (started !== null) {
				turnWaitMsRef.current += Math.max(0, Date.now() - started);
				waitStartedAtRef.current = null;
			}
		}
	}, [ownWait]);

	const approvePermission = useCallback(
		async (
			requestId: string,
			optionId: string,
			choice?: PermissionScopeChoice,
		): Promise<void> => {
			try {
				await agentClient.respondToPermission(requestId, optionId, choice);
			} catch (error) {
				setErrorInfo({
					title: t("chat.acpErrors.permissionErrorTitle"),
					message: t("chat.acpErrors.permissionRespondFailed", {
						message: extractErrorMessage(error),
					}),
				});
			}
		},
		[agentClient, setErrorInfo],
	);

	// I546 D2: with one waiting request a command answers it; with several,
	// it answers nothing and points at the one that has waited longest.
	const decideCommand = useCallback(
		() =>
			decidePermissionCommand(
				findWaitingPermissions(messages),
				(agentClient as Partial<Pick<AcpClient, "oldestPendingRequestId">>).oldestPendingRequestId?.() ??
					null,
			),
		[messages, agentClient],
	);

	const approveActivePermission = useCallback(async (): Promise<PermissionCommandResult> => {
		const decision = decideCommand();
		if (decision.kind !== "answer") return decision;
		const option = selectOption(decision.permission.options, [
			"allow_once",
			"allow_always",
		]);
		if (!option) return { kind: "none" };
		await approvePermission(decision.permission.requestId, option.optionId);
		return { kind: "answered" };
	}, [decideCommand, approvePermission]);

	const rejectActivePermission = useCallback(async (): Promise<PermissionCommandResult> => {
		const decision = decideCommand();
		if (decision.kind !== "answer") return decision;
		const option = selectOption(
			decision.permission.options,
			["reject_once", "reject_always"],
			(opt) =>
				opt.name.toLowerCase().includes("reject") ||
				opt.name.toLowerCase().includes("deny"),
		);
		if (!option) return { kind: "none" };
		await approvePermission(decision.permission.requestId, option.optionId);
		return { kind: "answered" };
	}, [decideCommand, approvePermission]);

	/**
	 * The live turn's clocks for the per-second ticker (Chat Timestamps
	 * PR 3). Synchronous and stable; null outside a live turn, including
	 * between the turn-end write and `isSending` going false.
	 */
	const getLiveTurnClock = useCallback((): LiveTurnClock | null => {
		const live = liveTurnRef.current;
		const slot = syntheticTurnRef.current;
		let turn: { promptId: string; sentAt: number };
		if (live && live.livePromptId !== null) {
			turn = { promptId: live.livePromptId, sentAt: live.sentAt };
		} else if (slot && !slot.uiEnded) {
			turn = { promptId: slot.promptId, sentAt: slot.sentAt };
		} else {
			return null;
		}
		return {
			promptId: turn.promptId,
			sentAt: turn.sentAt,
			lastUpdateAt: lastUpdateAtRef.current ?? turn.sentAt,
			hasUpdate: hasUpdateRef.current,
			waitStartedAt: waitStartedAtRef.current,
			turnWaitMs: turnWaitMsRef.current,
			// A copy: a later reset must not change a clock a reader holds.
			lastOutputAtByCall: new Map(lastOutputAtByCallRef.current),
		};
	}, []);

	// ============================================================
	// Return
	// ============================================================

	return {
		messages,
		// §3: true while either slot is live.
		isSending: isSending || syntheticLive,
		lastTurnEnd,
		getTurnClose,
		promptSending: isSending,
		engineTurnLive: syntheticLive,
		lastUserMessage,
		suggestedTitle,
		sendMessage,
		clearMessages,
		hasAttemptedSend,
		resetSendAttempt,
		setMessagesFromLocal,
		beginReplayHold,
		replayHeld,
		replayFacts,
		clearError,
		clearTurnFailureBanner,
		setIgnoreUpdates,
		clearPendingUpdates,
		discardPendingTurn,
		endTurnForDetach,
		appendSystemNote,
		setSenderLabelResolver,
		setHelperTitleResolver,
		activePermission,
		hasActivePermission,
		approvePermission,
		approveActivePermission,
		rejectActivePermission,
		enqueueUpdate,
		getLiveTurnClock,
	};
}
