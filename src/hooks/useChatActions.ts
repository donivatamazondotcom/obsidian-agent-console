/**
 * Hook for ChatPanel business callbacks.
 *
 * Encapsulates message sending, new chat, export, agent switching/restart,
 * config changes, and related UI state (restoredMessage, agentUpdateNotification).
 */

import type { ChatIdMentionPort } from "../resolvers/chat-id-mentions";
import type { SessionRetirementApi } from "./useSessionRetirement";
import { useState, useCallback, useRef } from "react";
import {
	hasSentUserMessage,
	makeEpochGuard,
	type HelperActionName,
} from "../resolvers/helper-tab";
import {
	decideFirstMessage,
	isFirstMessageOfChat,
	sendsSystemInstruction as sendsSystemInstructionFor,
} from "../resolvers/first-message";
import { Notice, Platform } from "obsidian";

import type AgentClientPlugin from "../plugin";
import type { UseAgentReturn } from "./useAgent";
import type { UseSessionHistoryReturn } from "./useSessionHistory";
import type { UseSuggestionsReturn } from "./useSuggestions";
import type { UseContextNotesReturn } from "./useContextNotes";
import {
	reloadResultToAcquisition,
	type ReloadSessionFlowResult,
	reloadNoticeKey,
} from "./reloadSessionFlow";
import {
	findNoteReferences,
	resolveNoteReference,
} from "../utils/mention-parser";
import { decideMentionAttachments } from "../resolvers/mention-attachments";
import { MAX_CONTEXT_NOTES } from "../types/context";
import type { ChatSession } from "../types/session";
import type {
	ChatMessage,
	AttachedFile,
	ImagePromptContent,
	ResourceLinkPromptContent,
} from "../types/chat";
import type { AgentClientPluginSettings } from "../plugin";
import type { AgentUpdateNotification } from "../services/update-checker";
import type { HelperStatusPort } from "../services/helper-status-port";
import { ChatExporter } from "../services/chat-exporter";
import { usableChatId } from "../resolvers/chat-target";
import { hasConversation } from "../resolvers/turn-prompt";

import { getLogger } from "../utils/logger";
import { buildFileUri } from "../utils/paths";
import { convertWindowsPathToWsl } from "../utils/platform";
import { confirmSessionIntent } from "../ui/ConfirmSessionIntentModal";
import {
	buildCarryOverBlocks,
	CARRY_OVER_BUDGET,
	type CarryOverKind,
} from "../services/carry-over-builder";
import type { SessionFallbackReason } from "../resolvers/session-engine";
import { t } from "../i18n";
import type {
	AcquireNowOptions,
	AcquisitionOutcome,
	UseLazySessionApi,
} from "./useLazySession";

// ============================================================================
// Types
// ============================================================================

/** Per-send options for {@link UseChatActionsReturn.handleSendMessage}. */
export interface SendActionOptions {
	/**
	 * Attach the notes the message references (default true). Interactive-
	 * button sends pass false: the label is agent-written, so nothing in it
	 * attaches ([[Wikilink Note References in the Composer]]).
	 */
	attachReferences?: boolean;
}

/**
 * The helper-tab facts and steps `handleReload` and the first send read
 * ([[Agent-Spawned Sessions]] §2 Actions in an attached helper tab).
 */
/**
 * [[Agent-Spawned Sessions]] §7: the process-owning tab's helper facts for
 * reload, read at call time.
 */
export interface ParentHelperPorts {
	/** Working helpers on this tab's process (`AcpClient.countWorkingHelpers`). */
	countWorkingHelpers: () => number;
	/** Write "Stopped ‹N› helper sessions." in this tab. */
	reportStopped: (count: number) => void;
	/** A helper is linked on this tab's process (`AcpClient.hasLinkedHelpers`). */
	hasLinkedHelpers: () => boolean;
}

export interface HelperTabActionPorts {
	isAttached: () => boolean;
	getEpoch: () => number;
	/** The helper the tab runs, or null. */
	helperId: () => string | null;
	/** The tab carries `spawnedBy`. */
	isHelperTab: () => boolean;
	adoptNow: (helperId: string) => void;
	/** Shows the "Hard reload isn't available…" notice. */
	refuseHardReload: () => void;
	/** Writes the "‹Action› stopped" row and clears the carry-over. */
	stopAction: (kind: "started" | "stopped", action: HelperActionName) => void;
}

export interface UseChatActionsReturn {
	// Message actions
	handleSendMessage: (
		content: string,
		attachments?: AttachedFile[],
		sendOptions?: SendActionOptions,
	) => Promise<void>;
	handleStopGeneration: (options?: { suppressRestore?: boolean }) => Promise<void>;
	handleNewChat: (requestedAgentId?: string) => Promise<void>;
	handleExportChat: () => Promise<void>;
	handleSwitchAgent: (agentId: string) => Promise<void>;
	/**
	 * Reload the current session (header ↻ button / commands). `hard === false`
	 * = soft reload (resume same session under a fresh harness, transcript
	 * preserved); `hard === true` = hard reload (fresh session, transcript
	 * cleared). See `Agent Console Reload Control` spec.
	 */
	/**
	 * `confirmed`: the caller already showed the confirm (§7, with the
	 * helper line), so the hard reload's own confirm is skipped.
	 */
	handleReload: (hard: boolean, opts?: { confirmed?: boolean }) => Promise<void>;
	/** True while a reload (soft or hard) is in progress — drives the header ↻ spinner. */
	isReloading: boolean;

	// Config actions
	handleSetMode: (modeId: string) => Promise<void>;
	handleSetModel: (modelId: string) => Promise<void>;
	handleSetConfigOption: (configId: string, value: string) => Promise<void>;

	// UI state actions
	handleClearError: () => void;
	handleClearAgentUpdate: () => void;
	handleRestoredMessageConsumed: () => void;

	// State (moved from ChatPanel)
	restoredMessage: string | null;
	agentUpdateNotification: AgentUpdateNotification | null;
	setAgentUpdateNotification: (n: AgentUpdateNotification | null) => void;

	// Auto-export (needed by ChatPanel cleanup)
	autoExportIfEnabled: (
		trigger: "newChat" | "closeChat",
		triggerMessages: ChatMessage[],
		triggerSession: ChatSession,
	) => Promise<void>;

	// Carry-over (needed by ChatPanel agent-switch dispatcher)
	setCarryOverBlocks: (blocks: import("../types/chat").PromptContent[] | null) => void;
	/**
	 * Arm the on-screen transcript for the next send after a fallback to a
	 * new session (I246). Called by the lazy owner's `onSessionFallback`,
	 * before the tab goes ready. Arms nothing for an empty transcript.
	 */
	armFallbackCarryOver: (reason: SessionFallbackReason) => void;
	/** Drop an armed fallback transcript; switch blocks stay (I246). */
	clearFallbackCarryOver: () => void;
}

// ============================================================================
// Hook Implementation
// ============================================================================

export function useChatActions(
	plugin: AgentClientPlugin,
	agent: UseAgentReturn,
	sessionHistory: UseSessionHistoryReturn,
	suggestions: UseSuggestionsReturn,
	session: ChatSession,
	messages: ChatMessage[],
	settings: AgentClientPluginSettings,
	vaultPath: string,
	contextNotes: UseContextNotesReturn,
	selection: { path: string; fromLine: number; toLine: number } | null,
	activeNotePath: string | null,
	autoDefaultSuppressed: boolean,
	/**
	 * Ref to useLazySession.acquireNow — restart-agent and hard-reload route
	 * their re-acquisition through the single session/new owner (design D3)
	 * instead of calling createSession directly. A ref because useChatActions
	 * is created before useLazySession in ChatPanel; assigned post-mount.
	 */
	lazyAcquireNowRef: {
		current:
			| ((opts?: AcquireNowOptions) => Promise<AcquisitionOutcome>)
			| null;
	},
	vaultRoot: string = "",
	/**
	 * The tab's resolved session working directory (per-agent → global default
	 * → vault root; see ChatPanel `agentCwd`). This is the SAME value handed to
	 * the ACP `session/new` call, so the host-context briefing describes the
	 * agent's real cwd. Distinct from `vaultPath`, which resolves only the
	 * GLOBAL default and ignores the per-agent setting (#277). Falls back to
	 * `vaultPath` when unset so pre-existing callers keep prior behavior.
	 */
	agentCwd: string = "",
	/**
	 * Ref to useLazySession.reloadNow (I229). Soft reload runs as an
	 * acquisition through the single lazy-session owner, so the tab goes
	 * ready → connecting → ready and a message sent mid-reload is delivered
	 * by the queue's connect-flush. A ref for the same ordering reason as
	 * `lazyAcquireNowRef`.
	 */
	lazyReloadNowRef?: {
		current: UseLazySessionApi["reloadNow"] | null;
	},
	/**
	 * Ref to useLazySession.continuesExistingSession (I241): whether the tab
	 * continues a session that already exists (restored or forked), so its
	 * first send is not a first message even while the transcript is empty.
	 * A ref for the same ordering reason as `lazyAcquireNowRef`.
	 */
	lazyContinuesSessionRef?: { current: (() => boolean) | null },
	/**
	 * I259: ref to the tab's retirement owner. Hard reload retires the old
	 * session through it, deleting a never-sent one first.
	 */
	sessionRetirementRef?: { current: SessionRetirementApi | null },
	/** [[Agent-Spawned Sessions]] §2: the tab's helper facts, read at call time. */
	helperTabRef?: { current: HelperTabActionPorts | null },
	/** §7: the process-owning tab's helper facts, read at call time. */
	parentHelpersRef?: { current: ParentHelperPorts | null },
	/** b3 delta-3 §14: the helper status block's ports, read at call time. */
	helperStatusRef?: { current: HelperStatusPort | null },
	/** I512 §1: the chat-ID mention port, read at call time. */
	chatIdMentionsRef?: { current: ChatIdMentionPort | null },
): UseChatActionsReturn {
	const logger = getLogger();

	// ============================================================
	// State (moved from ChatPanel)
	// ============================================================

	const [restoredMessage, setRestoredMessage] = useState<string | null>(null);
	const [agentUpdateNotification, setAgentUpdateNotification] =
		useState<AgentUpdateNotification | null>(null);
	// Drives the header ↻ spinner while a reload runs (soft reload can take a
	// few seconds to respawn the subprocess). See `Agent Console Reload Control`.
	const [isReloading, setIsReloading] = useState(false);
	// Carry-over blocks from an agent switch — injected on the first send to
	// the new agent, then cleared. See [[Agent-Portable Sessions]].
	// Uses a ref (not state) to avoid stale-closure in handleSendMessage after
	// the lazy-session acquire + re-render cycle.
	// One pending carry-over at a time, tagged with why it exists: a switch
	// (armed by the switch dispatchers) or a fallback (armed by the lazy
	// owner, I246). Consumed once by the next send.
	const carryOverBlocksRef = useRef<{
		blocks: import("../types/chat").PromptContent[];
		kind: CarryOverKind;
	} | null>(null);
	const setCarryOverBlocks = useCallback((blocks: import("../types/chat").PromptContent[] | null) => {
		carryOverBlocksRef.current = blocks ? { blocks, kind: "switch" } : null;
	}, []);
	// Latest transcript, read when a fallback fires inside an acquisition
	// (after this render's closure was made).
	const fallbackMessagesRef = useRef(messages);
	fallbackMessagesRef.current = messages;
	// Set when a fallback started a fresh agent session that hasn't been sent
	// to yet (I265): its first send carries the system instruction even though
	// the chat continues on screen. Same lifecycle as the fallback transcript:
	// armed by the lazy owner, dropped on reset, consumed once by the next send.
	const fallbackSessionStartRef = useRef(false);
	const armFallbackCarryOver = useCallback((reason: SessionFallbackReason) => {
		fallbackSessionStartRef.current = true;
		const onScreen = fallbackMessagesRef.current;
		// Always plain text, like the agent-switch path. The fallback fires
		// mid-acquisition, before React holds the new process's capabilities:
		// a soft reload from Kiro V3 (embeddedContext) to V2 (none) would
		// otherwise arm a resource block that V2 drops (smoke 11/02, A5).
		const blocks = buildCarryOverBlocks(
			onScreen,
			false,
			CARRY_OVER_BUDGET,
			"fallback",
		);
		if (blocks.length === 0) return;
		carryOverBlocksRef.current = { blocks, kind: "fallback" };
		logger.log(
			`[I246] Armed transcript (${onScreen.length} messages) after fallback: ${reason}`,
		);
	}, []);
	const clearFallbackCarryOver = useCallback(() => {
		fallbackSessionStartRef.current = false;
		if (carryOverBlocksRef.current?.kind === "fallback") {
			carryOverBlocksRef.current = null;
		}
	}, []);

	// ============================================================
	// Auto-export
	// ============================================================

	const autoExportIfEnabled = useCallback(
		async (
			trigger: "newChat" | "closeChat",
			triggerMessages: ChatMessage[],
			triggerSession: ChatSession,
		): Promise<void> => {
			const isEnabled =
				trigger === "newChat"
					? plugin.settings.exportSettings.autoExportOnNewChat
					: plugin.settings.exportSettings.autoExportOnCloseChat;
			if (!isEnabled) return;
			if (triggerMessages.length === 0) return;
			if (!triggerSession.sessionId) return;
			// Read before any await: a close or reset may follow (D13).
			const chatId = usableChatId(
				sessionHistory.getRecordId(),
				plugin.settingsService.getSavedSessions(),
			);

			try {
				const exporter = new ChatExporter(plugin);
				const openFile =
					plugin.settings.exportSettings.openFileAfterExport;
				const filePath = await exporter.exportToMarkdown(
					triggerMessages,
					triggerSession.agentDisplayName,
					triggerSession.agentId,
					triggerSession.sessionId,
					triggerSession.createdAt,
					openFile,
					chatId,
				);
				if (filePath) {
					const context =
						trigger === "newChat" ? "new session" : "closing chat";
					new Notice(t("notices.chatExported", { path: filePath }));
					logger.log(`Chat auto-exported before ${context}`);
				}
			} catch {
				new Notice(t("notices.chatExportFailed"));
			}
		},
		[plugin, logger, sessionHistory.getRecordId],
	);

	// ============================================================
	// Message Actions
	// ============================================================

	const shouldConvertToWsl = Platform.isWin && settings.windowsWslMode;

	const handleSendMessage = useCallback(
		async (
			content: string,
			attachments?: AttachedFile[],
			sendOptions?: SendActionOptions,
		) => {
			// Dismiss overlays on send
			agent.clearError();
			setAgentUpdateNotification(null);

			// I459 B7: consumed here, at the send decision, like the fallback
			// flag (a steer right after sees it consumed).
			const needsInPromptInstruction = agent.takeInPromptInstruction();
			// One decision, two gates (I241, I265): chat-start extras vs the
			// system instruction a fresh agent session needs.
			const firstMessage = decideFirstMessage({
				// §11: a chat holding only system rows starts as a new chat.
				transcriptLength: hasConversation(messages) ? messages.length : 0,
				continuesExistingSession:
					lazyContinuesSessionRef?.current?.() ?? false,
				freshSessionAfterFallback: fallbackSessionStartRef.current,
				// §2: a helper never got the system instruction.
				helperTabUnsent:
					(helperTabRef?.current?.isHelperTab() ?? false) &&
					!hasSentUserMessage(messages),
				// I459 B3: a load or resume bound a session with no briefing.
				needsInPromptInstruction,
			});
			const isFirstMessage = isFirstMessageOfChat(firstMessage);
			// I459 B3: a session that took systemPrompt has the briefing already.
			// A taken in-prompt flag means this bind did not deliver (B3).
			const sendsSystemInstruction =
				needsInPromptInstruction ||
				sendsSystemInstructionFor(
					firstMessage,
					session.systemPromptDelivered === true,
				);
			// Consumed once, like the carry-over below.
			fallbackSessionStartRef.current = false;

			// Split attachments by kind
			const images: ImagePromptContent[] = [];
			const resourceLinks: ResourceLinkPromptContent[] = [];

			if (attachments) {
				for (const file of attachments) {
					if (file.kind === "image" && file.data) {
						images.push({
							type: "image",
							data: file.data,
							mimeType: file.mimeType,
						});
					} else if (file.kind === "file" && file.path) {
						let filePath = file.path;
						if (shouldConvertToWsl) {
							filePath = convertWindowsPathToWsl(filePath);
						}
						resourceLinks.push({
							type: "resource_link",
							uri: buildFileUri(filePath),
							name:
								file.name ??
								file.path.split("/").pop() ??
								"file",
							mimeType: file.mimeType || undefined,
							size: file.size,
						});
					}
				}
			}

			try {
				// Effective send-set: contextNotes.add() schedules an async
				// setState, so contextNotes.notes is stale within this
				// callback (I73). Seed from current notes; the auto-default
				// note has no inlined representation, so it is added below to
				// reach the agent on THIS turn.
				const notesToSend = [...contextNotes.notes];

				// --- Carry-over injection (cross-agent portability) ---
				// If carry-over blocks are pending (from an agent switch),
				// consume them on this send regardless of message count.
				let carryOverForThisSend: import("../types/chat").PromptContent[] | undefined;
				if (carryOverBlocksRef.current) {
					carryOverForThisSend = carryOverBlocksRef.current.blocks;
					carryOverBlocksRef.current = null; // consume once
				}

				// Auto-crystallize note references (`@[[Note]]` and bare
				// `[[Note]]`) at send time (Decision #11, I66) so pills appear
				// immediately. One budget for pills and inlining
				// ([[Wikilink Note References in the Composer]]): a reference
				// attaches only if it gets a pill, and Channel 3 inlines
				// exactly `mentionPaths`. Button sends attach nothing.
				let mentionPaths: string[] = [];
				if (sendOptions?.attachReferences ?? true) {
					const references: string[] = [];
					for (const ref of findNoteReferences(content)) {
						const file = resolveNoteReference(
							plugin.app.metadataCache,
							ref.linkpath,
						);
						if (file) references.push(file.path);
					}
					const reserveAutoDefault =
						isFirstMessage &&
						settings.activeNoteAsDefaultContext &&
						!autoDefaultSuppressed &&
						activeNotePath
							? activeNotePath
							: null;
					const { attach, total } = decideMentionAttachments({
						references,
						// Current render's snapshot; a one-render-stale strip is
						// accepted as negligible (spec § One budget).
						pinned: contextNotes.notes.map((n) => n.path),
						reserveAutoDefault,
						cap: MAX_CONTEXT_NOTES,
					});
					for (const path of attach) contextNotes.add(path, "mention");
					// Told when the pills are added, before the send, so the
					// notice reports what the strip now holds.
					if (attach.length < total) {
						new Notice(mentionsCappedNotice(attach.length, total));
					}
					mentionPaths = attach;
				}

				// Auto-default (I68, Decision #26): on the first message,
				// crystallize the then-active note as default context. Capture
				// happens at send — not tab creation — so navigating before the
				// first send picks the right note. `add` enforces dedup + cap.
				if (
					isFirstMessage &&
					settings.activeNoteAsDefaultContext &&
					!autoDefaultSuppressed &&
					activeNotePath
				) {
					contextNotes.add(activeNotePath, "auto-default");
					// I73: include the just-crystallized auto-default note in
					// THIS turn's payload (contextNotes.notes is stale here).
					if (
						!notesToSend.some((n) => n.path === activeNotePath) &&
						notesToSend.length < MAX_CONTEXT_NOTES
					) {
						notesToSend.push({
							path: activeNotePath,
							source: "auto-default",
							seen: false,
							hydrated: false,
						});
					}
				}

				await agent.sendMessage(content, {
					// I324: note paths are vault-relative, so they join onto the
					// vault root, never the chat's working folder (agentCwd), which
					// may be a subfolder or a folder outside the vault. ChatPanel always
					// passes a vault root; the fallback serves callers that don't.
					vaultBasePath: vaultRoot || vaultPath,
					// #277: the host-context briefing must describe the agent's
					// REAL session cwd (agentCwd — per-agent → global → vault),
					// the same value handed to session/new. Feeding vaultPath
					// here ignored the per-agent setting, so the briefing told
					// the agent its cwd was the vault and fired the
					// vault-collaboration block. Fall back to vaultPath when
					// agentCwd is unset (pre-existing callers).
					workingDirectory: agentCwd || vaultPath,
					vaultRootPath: vaultRoot,
					contextNotes: notesToSend,
					mentionPaths,
					onContextDelivered: contextNotes.markHydrated,
					// §3: a send that gave up behind an engine-started turn
					// because the process went goes back into the composer.
					onDraftReturned: setRestoredMessage,
					selection,
					images: images.length > 0 ? images : undefined,
					resourceLinks:
						resourceLinks.length > 0 ? resourceLinks : undefined,
					isFirstMessage,
					sendsSystemInstruction,
					// I480 D7: a helper tab never gets the helper block.
					isHelperTab: helperTabRef?.current?.isHelperTab() ?? false,
					carryOverBlocks: carryOverForThisSend,
					helperStatus: helperStatusRef?.current ?? undefined,
					chatIdMentions: chatIdMentionsRef?.current ?? undefined,
				});

				// Save session metadata locally on first message
				if (isFirstMessage && session.sessionId) {
					await sessionHistory.saveSessionLocally(
						session.sessionId,
						content,
					);
					logger.log(
						`[ChatPanel] Session saved locally: ${session.sessionId}`,
					);
				}

				// D5 (Settings Pane Reorganization): the first real send trips
				// the one-time setup latch (forward-only; guarded so we write
				// once), relocating "Import settings" from Top matter to
				// Advanced. Routed through settingsService — the single writer
				// of record for data.json.
				if (!plugin.settings.hasCompletedSetup) {
					await plugin.settingsService.updateSettings({
						hasCompletedSetup: true,
					});
				}
			} catch (error) {
				logger.error("[ChatPanel] Send message error:", error);
			}
		},
		[
			agent.clearError,
			agent.sendMessage,
			agent.takeInPromptInstruction,
			messages.length,
			session.sessionId,
			session.needsInPromptInstruction,
			session.systemPromptDelivered,
			sessionHistory.saveSessionLocally,
			logger,
			plugin,
			contextNotes,
			selection,
			settings.activeNoteAsDefaultContext,
			autoDefaultSuppressed,
			activeNotePath,
			shouldConvertToWsl,
			vaultPath,
			vaultRoot,
			agentCwd,
		],
	);

	const handleStopGeneration = useCallback(
		async (options?: { suppressRestore?: boolean }) => {
			logger.log("Cancelling current operation...");
			const lastMessage = agent.lastUserMessage;
			try {
				await agent.cancelOperation();
			} catch (error) {
				logger.error("[ChatPanel] Cancel operation error:", error);
			}
			// #81 (I163): a steer's cancel must NOT restore the cancelled prompt
			// into the composer — the composer was just cleared for the redirect,
			// and refilling it with the old prompt reads as "the composer didn't
			// clear." Only a plain Stop restores (so the user can resend).
			if (lastMessage && !options?.suppressRestore) {
				setRestoredMessage(lastMessage);
			}
		},
		[logger, agent.cancelOperation, agent.lastUserMessage],
	);

	const handleNewChat = useCallback(
		async (requestedAgentId?: string) => {
			const isAgentSwitch =
				requestedAgentId && requestedAgentId !== session.agentId;

			// Skip if already empty AND not switching agents
			if (messages.length === 0 && !isAgentSwitch) {
				new Notice(t("notices.alreadyNewSession"));
				return;
			}

			// --- No silent data loss guard ---
			// Agent switch is handled by handleSwitchAgent (with carry-over);
			// plain new-chat over a non-empty tab requires confirmation.
			if (messages.length > 0 && !isAgentSwitch) {
				const decision = await confirmSessionIntent(
					plugin.app,
					{ kind: "new-chat", canCarryOver: false },
				);
				if (decision === "cancel") return;
			}

			try {
				// Cancel ongoing generation before starting new chat
				if (agent.isSending) {
					await agent.cancelOperation();
				}

				logger.log(
					`Creating new session${isAgentSwitch ? ` with agent: ${requestedAgentId}` : ""}...`,
				);

				// Auto-export current chat before starting new one (if has messages)
				if (messages.length > 0) {
					await autoExportIfEnabled("newChat", messages, session);
				}

				suggestions.mentions.toggleAutoMention(false);
				// [[Pending approvals when a chat clears]] §1.
				agent.clearMessages({ retiring: true });

				const newAgentId = isAgentSwitch
					? requestedAgentId
					: session.agentId;
				await agent.restartSession(newAgentId);

				// Invalidate session history cache when creating new session
				sessionHistory.invalidateCache();
			} catch (error) {
				logger.error("[ChatPanel] New chat error:", error);
				new Notice(t("notices.newSessionFailed"));
			}
		},
		[
			messages,
			session,
			logger,
			autoExportIfEnabled,
			agent.isSending,
			agent.cancelOperation,
			agent.clearMessages,
			agent.restartSession,
			suggestions.mentions.toggleAutoMention,
			sessionHistory.invalidateCache,
			plugin.app,
		],
	);

	const handleExportChat = useCallback(async () => {
		if (messages.length === 0) {
			new Notice(t("notices.noMessagesToExport"));
			return;
		}

		const chatId = usableChatId(
			sessionHistory.getRecordId(),
			plugin.settingsService.getSavedSessions(),
		);
		try {
			const exporter = new ChatExporter(plugin);
			const openFile = plugin.settings.exportSettings.openFileAfterExport;
			const filePath = await exporter.exportToMarkdown(
				messages,
				session.agentDisplayName,
				session.agentId,
				session.sessionId || "unknown",
				session.createdAt,
				openFile,
				chatId,
			);
			new Notice(t("notices.chatExported", { path: filePath }));
		} catch (error) {
			new Notice(t("notices.chatExportFailed"));
			logger.error("Export error:", error);
		}
	}, [messages, session, plugin, logger, sessionHistory.getRecordId]);

	const handleSwitchAgent = useCallback(
		async (agentId: string) => {
			if (agentId === session.agentId) return;

			// --- No silent data loss guard ---
			// If there are messages, confirm before switching + carry over.
			if (messages.length > 0) {
				const agents = agent.getAvailableAgents();
				const agentName =
					agents.find((a) => a.id === agentId)?.displayName || agentId;
				const decision = await confirmSessionIntent(
					plugin.app,
					{ kind: "switch-agent", canCarryOver: true },
					agentName,
				);
				if (decision === "cancel") return;
				// decision === "carry-over": stash messages for injection on next send
				if (decision === "carry-over") {
					const supportsEmbedded = session.promptCapabilities?.embeddedContext ?? false;
					const blocks = buildCarryOverBlocks(messages, supportsEmbedded);
					setCarryOverBlocks(blocks);
				}
			}

			await handleNewChat(agentId);
		},
		[session.agentId, session.promptCapabilities, handleNewChat, messages, plugin.app, agent.getAvailableAgents],
	);

	const handleReload = useCallback(
		async (hard: boolean, opts?: { confirmed?: boolean }) => {
			// [[Agent-Spawned Sessions]] §2: an attached helper tab re-adopts
			// on a soft reload and refuses a hard one, before anything runs.
			const helper = helperTabRef?.current ?? null;
			if (helper?.isAttached()) {
				if (hard) {
					helper.refuseHardReload();
					return;
				}
				const helperId = helper.helperId();
				if (helperId) helper.adoptNow(helperId);
				return;
			}
			// b4 Decision 27, defensive: a hard reload never clears a helper
			// tab that isn't attached; ChatPanel's wrapper opens the new tab.
			if (hard && helper?.isHelperTab()) return;
			// §2 epoch guard: stop when the tab gets attached (or detached)
			// while this reload waits.
			const guard = helper ? makeEpochGuard(helper) : null;
			const action: HelperActionName = hard ? "hardReload" : "reload";
			const stopped = (): boolean => {
				const kind = guard?.stop() ?? null;
				if (!kind) return false;
				helper?.stopAction(kind, action);
				return true;
			};
			// I259: decided before any await below can clear state.
			const unsentDiscard = hard
				? sessionRetirementRef?.current?.snapshot()
				: undefined;
			// Spinner on for the whole reload so the user sees the click
			// registered even when the resume takes a few seconds.
			setIsReloading(true);
			try {
				if (hard) {
					// --- No silent data loss guard ---
					// Hard reload clears the transcript; confirm first, before
					// the cancel, so Cancel leaves a running turn running.
					if (messages.length > 0 && !opts?.confirmed) {
						const agentName = session.agentDisplayName || session.agentId;
						const decision = await confirmSessionIntent(
							plugin.app,
							{ kind: "reload", canCarryOver: false },
							agentName,
						);
						if (decision === "cancel") {
							return;
						}
						if (stopped()) return;
					}
				}

				// Cancel any in-flight generation first (mirrors handleNewChat).
				if (agent.isSending) {
					await agent.cancelOperation();
					if (stopped()) return;
				}

				if (hard) {
					// Hard reload (⌘⇧R analog): fresh session under a fresh
					// harness. Auto-export, tear down, re-acquire via the single
					// owner (acquireNow), clear transcript.
					if (messages.length > 0) {
						await autoExportIfEnabled("newChat", messages, session);
						if (stopped()) return;
					}
					// [[Pending approvals when a chat clears]] §1.
					agent.clearMessages({ retiring: true });
					const retirement = sessionRetirementRef?.current;
					// §7: "Stopped ‹N›", counted right before the teardown.
					const helpers = parentHelpersRef?.current ?? null;
					if (retirement && unsentDiscard) {
						await retirement.retire(
							"respawn",
							{
								closeLiveSession: agent.closeLiveSession,
								respawn: agent.closeSession,
								warn: (message, error) =>
									logger.warn(message, error),
								countWorkingHelpers: helpers?.countWorkingHelpers,
								onHelpersStopped: helpers?.reportStopped,
							},
							unsentDiscard,
						);
					} else {
						const stoppedHelpers = helpers?.countWorkingHelpers() ?? 0;
						await agent.closeSession();
						if (stoppedHelpers > 0) helpers?.reportStopped(stoppedHelpers);
					}
					if (stopped()) return;
					const acquired = await lazyAcquireNowRef.current?.({
						clearedChat: true,
					});
					sessionHistory.invalidateCache();
					// A first-run card blocked the start (design C § 6): nothing
					// restarted, and the card shows the next step.
					if (acquired !== "blocked") {
						new Notice(t("notices.sessionRestartedFresh"));
					}
					return;
				}

				// Soft reload (⌘R analog): resume the same session under a
				// fresh harness. Transcript is never cleared. Announce up front
				// because the resume is async (subprocess respawn) and otherwise
				// gives no feedback until it completes.
				const reloadNow = lazyReloadNowRef?.current;
				if (!reloadNow) {
					// Never reload behind the lazy owner's back: the tab state
					// would stay `ready` and strand a queued send (I229).
					throw new Error("Soft reload: lazy session owner not wired");
				}
				const outcome: { result: ReloadSessionFlowResult | null } = {
					result: null,
				};
				// §7: a soft reload ends the process; "Stopped ‹N›" is counted
				// as it starts.
				const stoppedHelpers =
					parentHelpersRef?.current?.countWorkingHelpers() ?? 0;
				const path = await reloadNow(
					async () => {
						const result = await agent.reloadSession(
							() => guard?.stop() == null,
						);
						outcome.result = result;
						return reloadResultToAcquisition(result);
					},
					{
						// Only once a reload or connect actually starts (I251).
						onStart: () => new Notice(t("notices.sessionReloading")),
						// No bound session: restart the agent, then connect.
						teardown: agent.restartForReload,
					},
				);
				// §2: an attach or detach overtook the reload; the row says so.
				if (stopped()) return;
				// Already connecting: the tab shows it, and a queued send flushes
				// on ready. Nothing new started, so say nothing.
				// A first-run card blocks the start: nothing began, say nothing.
				if (path.kind === "busy" || path.kind === "blocked") return;
				if (stoppedHelpers > 0) {
					parentHelpersRef?.current?.reportStopped(stoppedHelpers);
				}
				if (path.kind === "connected") {
					// I251: a tab with no bound session (restored from history,
					// released, fresh) connected through the lazy owner. A fallback
					// shows the in-chat transcript notice instead of a toast; a
					// superseded run (new chat, agent switch) reports nothing.
					if (path.result === "bound") {
						new Notice(t("notices.sessionReloaded"));
					} else if (path.result === "failed") {
						new Notice(t("notices.sessionReloadFailed"));
					}
					return;
				}
				const reload = outcome.result;
				// I502: a reload a New chat overtook says nothing.
				if (
					path.superseded ||
					!reload ||
					(!reload.resumed && reload.reason === "superseded")
				)
					return;
				// I318: the reload ended with no session (the agent couldn't
				// start). Nothing started fresh; say it failed.
				if (!reload.sessionId) {
					new Notice(t("notices.sessionReloadFailed"));
					return;
				}
				if (reload.resumed) {
					new Notice(t("notices.sessionReloaded"));
				} else {
					sessionHistory.invalidateCache();
					// I230: a resume that threw is not a capability gap, so don't
					// tell the user the agent can't resume.
					new Notice(t(reloadNoticeKey(reload)));
				}
			} catch (error) {
				logger.error("[ChatPanel] Reload error:", error);
				new Notice(t("notices.sessionReloadFailed"));
			} finally {
				setIsReloading(false);
			}
		},
		[
			agent.isSending,
			agent.cancelOperation,
			agent.clearMessages,
			agent.closeSession,
			agent.closeLiveSession,
			lazyAcquireNowRef,
			lazyReloadNowRef,
			sessionRetirementRef,
			agent.reloadSession,
			agent.restartForReload,
			messages,
			session,
			autoExportIfEnabled,
			sessionHistory.invalidateCache,
			logger,
			plugin.app,
			helperTabRef,
			parentHelpersRef,
		],
	);

	// ============================================================
	// Config Actions
	// ============================================================

	const handleSetMode = useCallback(
		async (modeId: string) => {
			await agent.setMode(modeId);
		},
		[agent.setMode],
	);

	const handleSetModel = useCallback(
		async (modelId: string) => {
			await agent.setModel(modelId);
		},
		[agent.setModel],
	);

	const handleSetConfigOption = useCallback(
		async (configId: string, value: string) => {
			await agent.setConfigOption(configId, value);
		},
		[agent.setConfigOption],
	);

	// ============================================================
	// UI State Actions
	// ============================================================

	const handleClearError = useCallback(() => {
		agent.clearError();
	}, [agent.clearError]);

	const handleClearAgentUpdate = useCallback(() => {
		setAgentUpdateNotification(null);
	}, []);

	const handleRestoredMessageConsumed = useCallback(() => {
		setRestoredMessage(null);
	}, []);

	// ============================================================
	// Return
	// ============================================================

	return {
		handleSendMessage,
		handleStopGeneration,
		handleNewChat,
		handleExportChat,
		handleSwitchAgent,
		handleReload,
		isReloading,
		handleSetMode,
		handleSetModel,
		handleSetConfigOption,
		handleClearError,
		handleClearAgentUpdate,
		handleRestoredMessageConsumed,
		restoredMessage,
		agentUpdateNotification,
		setAgentUpdateNotification,
		autoExportIfEnabled,
		setCarryOverBlocks,
		armFallbackCarryOver,
		clearFallbackCarryOver,
	};
}

/** "Added 6 of 11 linked notes to the context strip. It holds 8." */
export function mentionsCappedNotice(added: number, total: number): string {
	const params = { added, total, cap: MAX_CONTEXT_NOTES };
	return total === 1
		? t("chat.contextStrip.mentionsCapped_one", params)
		: t("chat.contextStrip.mentionsCapped_other", params);
}
