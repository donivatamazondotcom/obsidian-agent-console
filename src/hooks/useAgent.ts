import type { PermissionCommandResult } from "../resolvers/permission-command";
import type { SenderLabelLookups } from "../resolvers/helper-tab";
import type { PermissionScopeChoice, SystemNoteKind } from "../types/chat";
import type { LiveTurnClock } from "../types/chat-time";
/**
 * Hook for managing the complete agent interaction lifecycle.
 *
 * This is a facade that composes useAgentSession and useAgentMessages,
 * providing a unified API to ChatPanel.
 */

import * as React from "react";
const { useState, useCallback, useEffect, useMemo, useRef } = React;

import type { SessionUpdate, TeardownCause } from "../types/session";
import type { AcpClient } from "../acp/acp-client";
import type { IVaultAccess } from "../services/vault-service";
import type { ISettingsAccess } from "../services/settings-service";
import type { ErrorInfo } from "../types/errors";
import type { IMentionService } from "../utils/mention-parser";
import {
	useAgentSession,
	type UseAgentSessionReturn,
} from "./useAgentSession";
import { useAgentMessages, type SendMessageOptions } from "./useAgentMessages";
import type { TurnClose, TurnEnd } from "../types/session";

// Re-export types that ChatPanel uses
export type { SendMessageOptions } from "./useAgentMessages";
export type { AgentDisplayInfo } from "../services/session-helpers";

// ============================================================================
// Types
// ============================================================================

import type { ChatMessage, ActivePermission } from "../types/chat";
import { hasConversation } from "../resolvers/turn-prompt";
import type { ReplayFacts } from "../resolvers/replay-hold";

import type { ChatSession } from "../types/session";
import type { AgentDisplayInfo } from "../services/session-helpers";
import type { ReloadSessionFlowResult } from "./reloadSessionFlow";

/**
 * Return type for useAgent hook.
 */
export interface UseAgentReturn {
	// Session state
	session: ChatSession;
	isReady: boolean;

	// Message state
	messages: ChatMessage[];
	isSending: boolean;
	/** How the most recent turn ended ([[Tab Attention States]]). */
	lastTurnEnd: TurnEnd | null;
	/** How the run that just ended closed ([[Agent-Spawned Sessions]] §3). */
	getTurnClose: () => TurnClose | null;
	/** The user's own prompted turn is in flight. */
	promptSending: boolean;
	/** A turn the engine started is live. */
	engineTurnLive: boolean;
	lastUserMessage: string | null;

	/** AI-suggested session title (F03), or null. See [[ACP AI Session Rename]]. */
	suggestedTitle: string | null;
	// Combined error
	errorInfo: ErrorInfo | null;

	// Session lifecycle
	createSession: (
		overrideAgentId?: string,
		overrideCwd?: string,
	) => Promise<string | null>;
	restartSession: (
		newAgentId?: string,
		overrideCwd?: string,
	) => Promise<void>;
	closeSession: () => Promise<void>;
	/**
	 * `session/close` the live session on the SAME process (no respawn), for
	 * agents that advertise it. Rejects on failure (I210).
	 */
	closeLiveSession: () => Promise<void>;
	forceRestartAgent: () => Promise<void>;
	/** Idle release (I209); resolves on tree exit. */
	releaseSession: () => Promise<void>;
	/** Restart before a reload on an unbound tab (I251); resolves on tree exit. */
	restartForReload: (stillCurrent: () => boolean) => Promise<void>;
	/**
	 * [[Agent-Spawned Sessions]] §2 Detaching: the helper tab's attached
	 * client lost its parent's process. Session state goes `disconnected`
	 * with no bound ID; the lazy owner keeps the ID for the next send.
	 */
	markDetached: () => void;
	/** I478: re-arm the tab's picks for the reconnect (see useAgentSession). */
	rearmPicks: () => void;
	/** §2 helper branch: see `useAgentSession.unbindSessionId`. */
	unbindSessionId: () => void;
	/** `stillCurrent` is false once the tab was attached mid-reload (§2). */
	reloadSession: (
		stillCurrent?: () => boolean,
	) => Promise<ReloadSessionFlowResult>;
	cancelOperation: () => Promise<void>;
	getAvailableAgents: () => AgentDisplayInfo[];
	setAgentWithoutSession: (agentId: string) => string | undefined;
	updateSessionFromLoad: UseAgentSessionReturn["updateSessionFromLoad"];
	/** I459 B4: see `useAgentSession.systemPromptForReconnect`. */
	systemPromptForReconnect: UseAgentSessionReturn["systemPromptForReconnect"];
	/** I459 B3, B4: see `useAgentSession.settleSystemPrompt`. */
	settleSystemPrompt: UseAgentSessionReturn["settleSystemPrompt"];
	/** I459 B7: see `useAgentSession.takeInPromptInstruction`. */
	takeInPromptInstruction: () => boolean;

	applyInitCapabilities: () => void;
	/** D3: apply an eager-initialize failure with a known reason. */
	applyInitFailure: (error: unknown) => boolean;

	// Config
	setMode: (modeId: string) => Promise<void>;
	setModel: (modelId: string) => Promise<void>;
	setConfigOption: (configId: string, value: string) => Promise<void>;

	// Message operations
	sendMessage: (
		content: string,
		options: SendMessageOptions,
	) => Promise<void>;
	/** `retiring`: the tab is leaving its session ([[Pending approvals when a chat clears]] §1). */
	clearMessages: (options?: { retiring?: boolean }) => void;
	/** I259: a send was started on this tab since the last clear. */
	hasAttemptedSend: () => boolean;
	/** I259: forget the send attempt. */
	resetSendAttempt: () => void;
	setMessagesFromLocal: (localMessages: ChatMessage[]) => void;
	/** I526: hold this tab's load replay (see useAgentMessages). */
	beginReplayHold: () => () => void;
	/** I526: replayed items are held. */
	replayHeld: boolean;
	/** I526: what the current hold's replay contains. */
	replayFacts: () => ReplayFacts;
	clearError: () => void;
	setIgnoreUpdates: (ignore: boolean) => void;
	/** §2 Detach: end the tab's own live prompted turn (see useAgentMessages). */
	endTurnForDetach: (cause: TeardownCause) => boolean;
	/** I478: clear a banner the own-process exit caused (see useAgentMessages). */
	clearTurnFailureBanner: () => void;
	/** §11 Writing a row: one system row after the pending batch. */
	appendSystemNote: (noteKind: SystemNoteKind, text: string, turnId?: string) => void;
	/** §4: the notify sender lookup (see useAgentMessages). */
	setSenderLabelResolver: (lookups: SenderLabelLookups | null) => void;
	/** I415 fix (a): the helper title rule for `helper_no_reply` rows. */
	setHelperTitleResolver: (resolve: ((sessionId: string) => string) | null) => void;
	// Permission
	activePermission: ActivePermission | null;
	hasActivePermission: boolean;
	approvePermission: (
		requestId: string,
		optionId: string,
		choice?: PermissionScopeChoice,
	) => Promise<void>;
	approveActivePermission: () => Promise<PermissionCommandResult>;
	rejectActivePermission: () => Promise<PermissionCommandResult>;
	/** The live turn's clocks for the ticker; null outside a live turn (Chat Timestamps). */
	getLiveTurnClock: () => LiveTurnClock | null;
}

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * @param agentClient - Agent client for communication
 * @param settingsAccess - Settings access for agent configuration
 * @param vaultAccess - Vault access for reading notes (also serves as IMentionService)
 * @param workingDirectory - Working directory for the session
 * @param initialAgentId - Optional initial agent ID (from view persistence)
 */
export function useAgent(
	agentClient: AcpClient,
	settingsAccess: ISettingsAccess,
	vaultAccess: IVaultAccess & IMentionService,
	workingDirectory: string,
	initialAgentId?: string,
	/** One-shot mode for the first session (quick prompts). */
	initialModeRequest?: string,
	/** A restored tab's own mode, re-applied on its first load (I231). */
	restoredModeId?: string,
	/** I459 B2: the vault root, for the briefing sent as systemPrompt. */
	vaultRoot?: string,
	/** Whether this tab is a helper, read at call time (I479). */
	isHelperTab?: () => boolean,
): UseAgentReturn {
	// ============================================================
	// Shared Error State
	// ============================================================

	const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);

	// ============================================================
	// Sub-hooks
	// ============================================================

	const agentSession = useAgentSession(
		agentClient,
		settingsAccess,
		workingDirectory,
		setErrorInfo,
		initialAgentId,
		initialModeRequest,
		restoredModeId,
		vaultRoot,
		isHelperTab,
	);

	const agentMessages = useAgentMessages(
		agentClient,
		settingsAccess,
		vaultAccess,
		agentSession.session,
		setErrorInfo,
	);

	// ============================================================
	// Unified Session Update Handler
	// ============================================================

	const handleSessionUpdate = useCallback(
		(update: SessionUpdate) => {
			// Session-level updates (commands, mode, config, usage, error)
			agentSession.handleSessionUpdate(update);

			// Message-level updates (batched via RAF, ignoreUpdates checked internally)
			agentMessages.enqueueUpdate(update);
		},
		[agentSession.handleSessionUpdate, agentMessages.enqueueUpdate],
	);

	// Composed cancel: session-level cancel + message-level RAF cleanup.
	// Bump the generation FIRST (discardPendingTurn) so the aborted prompt's
	// late result/error — e.g. Kiro CLI's -32603 "Internal error" for a turn
	// cancelled mid-stream by reload/stop/new-chat — is discarded instead of
	// surfacing as the error overlay (I106). This is the single shared cancel
	// entry point for Stop, reload, and New chat, so one wiring point covers
	// all three.
	const cancelOperation = useCallback(async () => {
		agentMessages.discardPendingTurn();
		await agentSession.cancelOperation();
		agentMessages.clearPendingUpdates();
	}, [
		agentSession.cancelOperation,
		agentMessages.clearPendingUpdates,
		agentMessages.discardPendingTurn,
	]);

	// Soft reload with history-replay suppression: inject the message-level
	// setIgnoreUpdates so the agent's loadSession replay does not duplicate the
	// preserved transcript (I86). setIgnoreUpdates lives on agentMessages, which
	// is constructed after agentSession, so it is wired here at the facade.
	// I264: whether a transcript is on screen, read when the reload loads
	// (not when it starts), so an empty load is told from an empty chat.
	// §11: system rows alone are not a transcript on screen (hasConversation).
	const hasConversationRef = useRef(hasConversation(agentMessages.messages));
	hasConversationRef.current = hasConversation(agentMessages.messages);
	// I459 B3: any user message, with or without sentAt.
	const hasAnyUserMessageRef = useRef(false);
	hasAnyUserMessageRef.current = agentMessages.messages.some(
		(m) => m.role === "user",
	);
	const reloadSession = useCallback(
		(stillCurrent?: () => boolean) =>
			agentSession.reloadSession(
				agentMessages.setIgnoreUpdates,
				() => hasConversationRef.current,
				stillCurrent,
				() => hasAnyUserMessageRef.current,
			),
		[agentSession.reloadSession, agentMessages.setIgnoreUpdates],
	);

	// Subscribe to all updates from agent
	useEffect(() => {
		const unsubscribe = agentClient.onSessionUpdate(handleSessionUpdate);
		return unsubscribe;
	}, [agentClient, handleSessionUpdate]);

	// ============================================================
	// Return
	// ============================================================

	return useMemo(
		() => ({
			// Session state
			session: agentSession.session,
			isReady: agentSession.isReady,

			// Message state
			messages: agentMessages.messages,
			isSending: agentMessages.isSending,
			lastTurnEnd: agentMessages.lastTurnEnd,
			getTurnClose: agentMessages.getTurnClose,
			promptSending: agentMessages.promptSending,
			engineTurnLive: agentMessages.engineTurnLive,
			lastUserMessage: agentMessages.lastUserMessage,
			suggestedTitle: agentMessages.suggestedTitle,

			// Combined error
			errorInfo,

			// Session lifecycle
			createSession: agentSession.createSession,
			restartSession: agentSession.restartSession,
			closeSession: agentSession.closeSession,
			closeLiveSession: agentSession.closeLiveSession,
			forceRestartAgent: agentSession.forceRestartAgent,
			releaseSession: agentSession.releaseSession,
			restartForReload: agentSession.restartForReload,
			markDetached: agentSession.markDetached,
			rearmPicks: agentSession.rearmPicks,
			unbindSessionId: agentSession.unbindSessionId,
			reloadSession,
			cancelOperation,
			getAvailableAgents: agentSession.getAvailableAgents,
			setAgentWithoutSession: agentSession.setAgentWithoutSession,
			updateSessionFromLoad: agentSession.updateSessionFromLoad,
			systemPromptForReconnect: agentSession.systemPromptForReconnect,
			settleSystemPrompt: agentSession.settleSystemPrompt,
			takeInPromptInstruction: agentSession.takeInPromptInstruction,
			applyInitCapabilities: agentSession.applyInitCapabilities,
			applyInitFailure: agentSession.applyInitFailure,

			// Config
			setMode: agentSession.setMode,
			setModel: agentSession.setModel,
			setConfigOption: agentSession.setConfigOption,

			// Message operations
			sendMessage: agentMessages.sendMessage,
			clearMessages: agentMessages.clearMessages,
			hasAttemptedSend: agentMessages.hasAttemptedSend,
			resetSendAttempt: agentMessages.resetSendAttempt,
			setMessagesFromLocal: agentMessages.setMessagesFromLocal,
			beginReplayHold: agentMessages.beginReplayHold,
			replayHeld: agentMessages.replayHeld,
			replayFacts: agentMessages.replayFacts,
			clearError: agentMessages.clearError,
			setIgnoreUpdates: agentMessages.setIgnoreUpdates,
			endTurnForDetach: agentMessages.endTurnForDetach,
			clearTurnFailureBanner: agentMessages.clearTurnFailureBanner,
			appendSystemNote: agentMessages.appendSystemNote,
			setSenderLabelResolver: agentMessages.setSenderLabelResolver,
			setHelperTitleResolver: agentMessages.setHelperTitleResolver,

			// Permission
			activePermission: agentMessages.activePermission,
			hasActivePermission: agentMessages.hasActivePermission,
			approvePermission: agentMessages.approvePermission,
			approveActivePermission: agentMessages.approveActivePermission,
			rejectActivePermission: agentMessages.rejectActivePermission,
			getLiveTurnClock: agentMessages.getLiveTurnClock,
		}),
		[
			agentSession.session,
			agentSession.isReady,
			agentMessages.messages,
			agentMessages.isSending,
			agentMessages.lastTurnEnd,
			agentMessages.getTurnClose,
			agentMessages.promptSending,
			agentMessages.engineTurnLive,
			agentMessages.lastUserMessage,
			agentMessages.suggestedTitle,
			errorInfo,
			agentSession.createSession,
			agentSession.restartSession,
			agentSession.closeSession,
			agentSession.closeLiveSession,
			agentSession.forceRestartAgent,
			agentSession.releaseSession,
			agentSession.restartForReload,
			agentSession.markDetached,
			agentSession.rearmPicks,
			agentSession.unbindSessionId,
			reloadSession,
			cancelOperation,
			agentSession.getAvailableAgents,
			agentSession.setAgentWithoutSession,
			agentSession.updateSessionFromLoad,
			agentSession.systemPromptForReconnect,
			agentSession.settleSystemPrompt,
			agentSession.takeInPromptInstruction,
			agentSession.applyInitCapabilities,
			agentSession.applyInitFailure,
			agentSession.setMode,
			agentSession.setModel,
			agentSession.setConfigOption,
			agentMessages.sendMessage,
			agentMessages.clearMessages,
			agentMessages.hasAttemptedSend,
			agentMessages.resetSendAttempt,
			agentMessages.setMessagesFromLocal,
			agentMessages.beginReplayHold,
			agentMessages.replayHeld,
			agentMessages.replayFacts,
			agentMessages.clearError,
			agentMessages.setIgnoreUpdates,
			agentMessages.endTurnForDetach,
			agentMessages.clearTurnFailureBanner,
			agentMessages.appendSystemNote,
			agentMessages.setSenderLabelResolver,
			agentMessages.setHelperTitleResolver,
			agentMessages.activePermission,
			agentMessages.hasActivePermission,
			agentMessages.approvePermission,
			agentMessages.approveActivePermission,
			agentMessages.rejectActivePermission,
			agentMessages.getLiveTurnClock,
		],
	);
}
