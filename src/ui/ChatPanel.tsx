import {
	permissionCommandFeedback,
	type PermissionCommandResult,
} from "../resolvers/permission-command";
import { autoAllowPatch, deriveAutoAllowChipState } from "../resolvers/auto-allow";
import { findChatIdMentions, type ChatIdMentionPort } from "../resolvers/chat-id-mentions";
import { findSessionRecord } from "../utils/session-record-key";
import type { ReleaseCause, SpawnedBy } from "../types/tab";
import { HelperBanner } from "./HelperBanner";
import { ChatHelperTray, createHelperReviewPorts, runHelperReview } from "./ChatHelperTray";
import { deriveHelperRow, resolveHelperChatSessionId } from "../resolvers/helper-tray";
import { deriveReadOnlyTab } from "../resolvers/read-only-tab";
import { decideMirrorContinuation } from "../resolvers/mirror-seed";
import { useReadOnlyLatch } from "../hooks/useReadOnlyLatch";
import {
	createHelperStatusPort,
	type HelperStatusPort,
} from "../services/helper-status-port";
import {
	createHelperLinkPorts,
	createHelperTitleRule,
	createPanelChatNames,
	revealOrOpenSession,
	liveHelperOpener,
} from "./helper-link-ports";
import { HelperLinkContext, type HelperLinkPorts } from "./ToolCallBlock";
import { KiroAskHintContext } from "./kiro-ask-hint-context";
import { deriveKiroAskHintTab } from "../resolvers/kiro-ask-hint";
import {
	SessionNameContext,
	WorkingHereContext,
	type WorkingHerePorts,
} from "./MessageBubble";
import { createSessionNameResolver } from "../resolvers/notify-row";
import {
	decideEngineTitle,
	decideHelperLinkOpen,
	decideHelperTabAction,
	decideReloadEntry,
	deriveAgentMenuSection,
	helpersStoppedHereText,
	helpersStoppedParentLabel,
	makeEpochGuard,
	type EpochGuard,
	type HelperActionName,
} from "../resolvers/helper-tab";
import * as React from "react";
import {
	decideTabSend,
	flushSendOptions,
	type TabSendOptions,
} from "../resolvers/detached-send";
import { deriveHeaderSegments } from "../resolvers/header-segments";
import { hasConversation, hasMessagesToKeep } from "../resolvers/turn-prompt";

import {
	deriveComposerPickers,
	type ComposerPickers,
} from "../resolvers/composer-pickers";
import { requestedKiroAgent } from "../acp/kiro-v3";
const { useState, useRef, useEffect, useMemo, useCallback } = React;
import {
	Notice,
	FileSystemAdapter,
	Platform,
	Menu,
	getAllTags,
	setIcon,
	type MenuItem,
} from "obsidian";

import { registerOpenMenu, showMenuAtEvent } from "../utils/menu-registry";
import { useA2uiWiring } from "../hooks/useA2uiWiring";
import { A2uiTurnStoreContext } from "./a2ui-turn-context";
import { scheduleComposerRefocus } from "./composer-focus";
import type { AttachedFile, ChatInputState, ChatMessage } from "../types/chat";
import { isSameDirectory } from "../utils/platform";
import { usePillOpenScope } from "./use-pill-open-scope";
import {
	resolveDefaultWorkingDirectory,
	deriveCwdBanner,
} from "../utils/working-directory";
import {
	indexOfCurrentAgent,
	resolveCwdForAgent,
	resolveSessionIdForSave,
	keptIdForSave,
	releaseSessionHoldOnReset,
	findAgentSettings,
	getCurrentAgent,
} from "../services/session-helpers";
import { clientHoldsSessionToRetire } from "../services/retire-live-session";
import { deriveNewLeaf, shouldOpenFromActivation } from "../utils/link-leaf";
import {
	deriveSendAffordance,
	isSessionLive,
} from "../resolvers/send-affordance";
import { deriveTabState, hasFailedTurnBanner } from "../resolvers/tab-state";
import { useWorkingHelperCount } from "../hooks/useWorkingHelperCount";
import { decideKeepSessionId } from "../resolvers/keep-session-id";
import { shouldShowRecoverableHistory } from "../resolvers/conversation-empty-state";
import { seenAtLoad } from "../resolvers/replay-hold";
import { useTabUnseen } from "../hooks/useTabUnseen";
import { extractLinks, type SharedLink } from "../utils/link-extract";
import {
	decideSessionIntent,
	selectAcquisitionAgent,
	type SessionIntent,
} from "../resolvers/agent-switch";
import { useHistoryModal } from "../hooks/useHistoryModal";
import { useComposerFocusReturn } from "../hooks/useComposerFocusReturn";
import {
	useChatActions,
	type HelperTabActionPorts,
	type ParentHelperPorts,
} from "../hooks/useChatActions";
import { ChangeDirectoryModal } from "./ChangeDirectoryModal";
import { confirmSessionIntent } from "./ConfirmSessionIntentModal";
import {
	decideIntentConfirm,
	type IntentConfirmRequest,
} from "../resolvers/intent-confirm";
import { useHelperIdRef } from "../hooks/useHelperIdRef";
import { buildCarryOverBlocks } from "../services/carry-over-builder";
import {
	buildCarriedOverPreview,
	type CarriedOverPreview as CarriedOverPreviewData,
} from "../services/carried-over-preview";
import { CarriedOverPreview } from "./CarriedOverPreview";
import { LinkOriginBanner } from "./LinkOriginBanner";
import { useLinkOriginTab } from "../hooks/useLinkOriginTab";

// Service imports
import { getLogger } from "../utils/logger";
import {
	useSessionRetirement,
	type SessionRetirementApi,
} from "../hooks/useSessionRetirement";
import type { UnsentDiscardDecision } from "../resolvers/unsent-discard";
import { idleReleaseDiscardSteps } from "../hooks/useSessionRetirement";

/** I259: without a retirement owner (never in practice), keep the session. */
const KEEP_NO_OWNER: UnsentDiscardDecision = { kind: "keep", reason: "no-session" };
import {
	deriveAiRenameAffordance,
	type AiRenameAffordance,
} from "../resolvers/ai-rename-affordance";
import {
	deriveTabLabel,
	labelAlreadyReportedOnMount,
	shouldReportInterimLabel,
} from "../resolvers/deriveTabLabel";
import { buildCompletionNotificationContent } from "../utils/notification-content";
import { runNotificationClick } from "../utils/notification-click";
import { shouldNotifySystem } from "../resolvers/notify-gate";
import { useOwnedNotifications } from "../hooks/useOwnedNotifications";
import { useEagerInitialize } from "../hooks/useEagerInitialize";
import {
	useFirstRunTabEffects,
	useFirstRunTabGate,
	useStoredFirstPrompt,
} from "../hooks/useFirstRunTabGate";
import {
	decideProcessHold,
	deriveHelpersBusy,
	type BusySignal,
} from "../resolvers/process-hold";
import {
	createReleaseGate,
	runIdleRelease,
	useApplyAfterReconnect,
	useIdleRelease,
} from "../hooks/useIdleRelease";
import { decideGrabToggle } from "../utils/activeNoteGrabToggle";
import { useRestoredMessages } from "../hooks/useRestoredMessages";
import { prepareForkAcquisition } from "../hooks/forkSessionFlow";
import {
	appliesInitCapabilities,
	reconnectExistingSession,
} from "../hooks/loadExistingSessionFlow";

// Adapter imports
import type { AcpClient } from "../acp/acp-client";
import {
	buildAiRenameDeps,
	runAiRename,
	type AiTitleResult,
} from "../services/ai-title-service";
import { resolveAgentLaunchKey } from "../services/session-helpers";

// Context imports
import { useChatContext } from "./ChatContext";
import {
	TurnActivityStoreContext,
	useTurnActivityTicker,
} from "./turn-activity-context";
import {
	createTurnActivityStore,
	type TurnActivityStore,
} from "../services/turn-activity-store";
import { deriveLiveTurnActivity } from "../resolvers/turn-activity";

// Hooks imports
import { useSettings } from "../hooks/useSettings";
import { useSuggestions } from "../hooks/useSuggestions";
import { useContextNotes } from "../hooks/useContextNotes";
import type { ContextNote } from "../types/context";
import { useSelectionTracker } from "../hooks/useSelectionTracker";
import {
	useContextVaultEvents,
	type VaultEventSource,
} from "../hooks/useContextVaultEvents";
import { useAgent } from "../hooks/useAgent";
import { useSessionHistory } from "../hooks/useSessionHistory";
import {
	useLazySession,
	type UseLazySessionApi,
} from "../hooks/useLazySession";
import { useDebouncedSessionSave } from "../hooks/useDebouncedSessionSave";
import {
	useQueueOrchestration,
	type QueueEffectHandlers,
} from "../hooks/useQueueOrchestration";
import {
	decideConnectFlush,
	decideQueuedSendKind,
} from "../services/message-queue-logic";
import {
	useQuickPrompts,
	type QuickPromptComposerBridge,
} from "../hooks/useQuickPrompts";
import type { NewTabPromptOpts, QuickPrompt } from "../types/quick-prompt";
import { readSessionModes } from "../resolvers/session-modes";
import {
	parseSessionEngine,
	resolveStoredSessionEngine,
	type SessionFallbackReason,
} from "../resolvers/session-engine";
import { useKeptKiroEngine } from "../hooks/useKeptKiroEngine";
import type { QuickPromptGesture } from "../services/quick-prompts-logic";
import {
	deriveLabelFromComposer,
	matchPromptsForNote,
} from "../services/quick-prompts-logic";

// Domain model imports
import {
	flattenConfigSelectOptions,
	type SavedSessionInfo,
	type SlashCommand,
	type TeardownCause,
} from "../types/session";
import type { AttachChange, DetachCause, OwnProcessExit } from "../acp/acp-client";
import { decideOwnExitStep, type OwnExitStep } from "../resolvers/own-process-exit";
import type { SystemNoteKind } from "../types/chat";
import { checkAgentUpdate } from "../services/update-checker";

/** Stable empty array for useSuggestions when no commands available */
const EMPTY_COMMANDS: SlashCommand[] = [];

// Component imports
import { ChatHeader } from "./ChatHeader";
import { MessageList } from "./MessageList";
import { FirstRunCardView, useFirstRunCard } from "./FirstRunCard";
import { InputArea } from "./InputArea";
import { ContextStrip } from "./ContextStrip";
import { focusComposerAtEnd, sendAndReturnFocus } from "./composer-focus";
import { createQuickPromptBridge } from "./quick-prompt-bridge";
import { computeProvisionalPath } from "../utils/provisional-context";
import {
	deriveComposerAffordances,
	composerCapabilitiesFromSession,
} from "../resolvers/composer-affordances";
import type { IChatViewHost } from "./view-host";
import { t } from "../i18n";

// ============================================================================
// ChatPanelCallbacks - interface for class-level delegation
// ============================================================================

/**
 * Callbacks that ChatPanel registers with its parent container class.
 * Used by ChatView to implement IChatViewContainer
 * by delegating to the React component's state and handlers.
 */
export interface ChatPanelCallbacks {
	/**
	 * I259: whether closing this tab deletes its never-sent agent session.
	 * Called synchronously by ChatView's close handlers before the tab is
	 * removed; reads refs only.
	 */
	snapshotUnsentDiscard?: () => UnsentDiscardDecision;
	getDisplayName: () => string;
	getInputState: () => ChatInputState | null;
	setInputState: (state: ChatInputState) => void;
	canSend: () => boolean;
	sendMessage: () => Promise<boolean>;
	cancelOperation: () => Promise<void>;
	/** True when this tab holds a pending queued message (#82 broadcast skip-guard). */
	hasPendingQueue: () => boolean;
	/** Fire / insert a quick prompt in this tab (chips / composer ! trigger). */
	runQuickPrompt: (prompt: QuickPrompt, gesture: QuickPromptGesture) => void;
	/** Focus this tab's composer and start a ! quick-prompt search. */
	startQuickPromptSearch: () => void;
	/** Save the current composer draft as a new quick-prompt note. */
	saveComposerAsQuickPrompt: () => void;
	/** Current resolved working directory for this tab (persisted for restore). */
	getWorkingDirectory: () => string;
	/** The tab's current session mode id ("" when unknown) — persisted per tab (I231). */
	getModeId: () => string;
	/** Kiro engine of the tab's session ("" when unknown) — persisted per tab (D2). */
	getKiroEngine: () => string;
	/** Open the Session History modal for this tab (open-session-history command). */
	openHistory: () => void;
	/**
	 * Await any pending session-message write to disk (I193). Called by
	 * ChatView.onClose before unmount so the final turn survives quit/reload,
	 * mirroring the tab-state flushSave.
	 */
	flushSessionSave: () => Promise<void>;
	/**
	 * F15 — ask this tab's agent for a title in a throwaway side session on
	 * the existing connection. Reads the LOCAL transcript; never touches this
	 * tab's session or transcript. Never throws.
	 */
	requestAiTitle: () => Promise<AiTitleResult>;
	/**
	 * I210 — whether Rename with AI can run on this tab right now. Sync, so
	 * the tab context menu can read it while it builds. `inFlight` comes from
	 * the view, which owns the in-flight set.
	 */
	getAiRenameAffordance: (inFlight: boolean) => AiRenameAffordance;
	/**
	 * b3 §2: run an attached helper tab's load again after a failed one (the
	 * tray row and "Open helper" retry). Does nothing once it is bound.
	 */
	retryHelperLoad?: () => void;
	/**
	 * b3 §12 Review: in this (process-owning) tab, go to `helperId`'s held
	 * request: scroll to it, or to the one ahead of it with a notice, or
	 * switch to the helper's tab when the request is there.
	 */
	reviewHelperRequest?: (helperId: string) => void;
}

// ============================================================================
// ChatPanelProps
// ============================================================================

export interface ChatPanelProps {
	viewId: string;
	/** Runtime acquisition provenance supplied synchronously before mount. */
	tabOrigin: import("../types/tab").TabOrigin;
	workingDirectory?: string;
	initialAgentId?: string;
	config?: { agent?: string; model?: string };
	onRegisterCallbacks?: (callbacks: ChatPanelCallbacks) => void;
	/** Called when agent ID changes (sidebar only — persists in Obsidian state) */
	onAgentIdChanged?: (agentId: string) => void;
	/** Obsidian view host for DOM event registration */
	viewHost: IChatViewHost;
	/** Called when session state changes (for tab icon updates) */
	onStateChange?: (state: import("../types/tab").TabState) => void;
	/** Called when this tab's session reaches ready for an agent (a measured start; What's new hold, design C § 7). */
	onSessionStarted?: (agentId: string) => void;
	/** Called when a suitable tab label is available (session title or first message) */
	onLabelChange?: (label: string) => void;
	/** Called when the session ID changes (for tab rename persistence) */
	onSessionIdChange?: (sessionId: string | null) => void;
	/**
	 * I433: a reset started a new chat in this tab; the view stops counting
	 * the tab as holding its old session.
	 */
	onSessionReset?: () => void;
	/**
	 * Called when the tab's history record binding changes (I269). Persisted
	 * with the tab state next to the session id.
	 */
	onRecordIdChange?: (recordId: string | null) => void;
	/** Whether this tab is the currently active tab (controls focus on activation) */
	isActive?: boolean;
	/** An AI rename is running for this tab (I209 `ai-rename` busy signal). */
	isAiRenaming?: boolean;
	/**
	 * Label of the tab hosting this panel (AI-suggested title, custom rename,
	 * first-message derivation, or the default "<agent> <time>" name). The chat
	 * header shows it as the chat's title, and it is the completion
	 * notification's title so a multi-tab user sees WHICH tab finished.
	 * ChatView is the only host and always passes it.
	 */
	tabLabel: string;
	/** The tab's label is still its default name (`TabInfo.labelIsDefault`). */
	tabLabelIsDefault: boolean;
	/** Look up whether a session is already open in another tab (I20) */
	findTabBySessionId?: (
		sessionId: string,
	) => { tabId: string; label: string } | null;
	/** Switch to a specific tab by ID (I20) */
	onSwitchToTab?: (tabId: string) => void;
	/** Close a specific tab by ID (used when its session is deleted) */
	onCloseTab?: (tabId: string) => void;
	/**
	 * Close this tab the way its × does (I282: the "no longer on {agent}"
	 * notice's Close). Unlike `onCloseTab` it also ends the agent process.
	 */
	onCloseSelf?: () => void;
	/**
	 * Open a history session in a matched-or-new tab (Track C). Restore/fork
	 * route through here (ChatView orchestration) instead of restoring into the
	 * current tab, so the active session is never clobbered.
	 */
	onOpenSessionInTab?: (
		sessionId: string,
		cwd: string,
		mode: "restore" | "fork",
		agentTitle?: string,
	) => void | Promise<void>;
	/** Apply a custom (user-explicit) label to a tab by ID (I128 — history rename) */
	onSetTabLabelCustom?: (tabId: string, label: string) => void;
	/** Persisted session ID for this tab (from tab persistence). Passed to useLazySession for session/load on first keystroke. */
	restoredSessionId?: string | null;
	/**
	 * Session to fork from on first acquisition (Track C). Set on a tab opened
	 * via Session History "fork": the first send branches a NEW session from
	 * this id (connect-then-fork) while the seeded transcript displays.
	 */
	restoredForkSessionId?: string | null;
	/**
	 * Explicit, collision-suffixed "Fork: …" title for a fork tab (Track C).
	 * Recorded as the branch's history title via the single writer so it is
	 * set on create and preserved across later turn-end saves.
	 */
	restoredForkTitle?: string;
	/**
	 * The agent's own title for a session restored from the agent's session
	 * list with no local record (I223). Seeds the history record on its first
	 * save; never overrides an existing title.
	 */
	restoredAgentTitle?: string;
	/**
	 * b3 §2 "Opening a helper that isn't live": the tab mounted empty to
	 * load a stale helper record from the engine, with the record's messages
	 * held as the fallback. Read once, by the first acquisition.
	 */
	restoredHelperLoad?: { held: ChatMessage[] };
	/**
	 * A helper tab's parent ([[Agent-Spawned Sessions]] §2 Marking): the
	 * banner and the engine title read it. Absent on an ordinary tab.
	 */
	spawnedBy?: SpawnedBy | null;
	/** The tab label is the user's rename (`TabInfo.labelIsCustom`). */
	tabLabelIsCustom?: boolean;
	/** The banner's parent: its label, and whether its tab is open now. */
	helperParent?: { label: string; open: boolean } | null;
	/** Switch to the parent tab, or say it isn't open any more. */
	onRevealHelperParent?: () => void;
	/**
	 * b3 §12: the banner's Review. Switch to the parent tab and go to this
	 * helper's request there (the tray's Review, run in the parent).
	 */
	onReviewInHelperParent?: () => void;
	/**
	 * §2 The helper branch: the tab left `helperId`. The view clears
	 * `spawnedBy` and the session-map entries that still name it.
	 */
	onHelperDeparted?: (helperId: string) => void;
	/**
	 * b3 D6: in a helper tab, the panel menu's agent picks and New chat in
	 * directory open a new, empty tab through this, instead of acting in
	 * place. `cwd` seeds the new tab's folder.
	 */
	onOpenNewChat?: (request: { agentId: string; cwd?: string }) => void;
	/** Restored message history for this tab (from tab persistence). Seeded into the message list on async arrival while idle (I43). */
	restoredMessages?: ChatMessage[];
	/** Restored context notes for this tab (from tab persistence). Rehydrates the context strip on async arrival while idle (I61). */
	restoredContextNotes?: ContextNote[];
	/**
	 * True when this restored tab has a persisted sessionId but no local
	 * message file (I72). Drives the "history not stored locally — reload
	 * from agent" affordance so the tab shows a recoverable state instead of
	 * a silent blank panel.
	 */
	historyRecoverable?: boolean;
	/**
	 * Restored unsent draft text for this tab (from tab persistence). Seeds the
	 * composer's initial value at mount so a half-typed prompt survives panel
	 * close/reopen and restart. Undefined / "" means no draft.
	 * See [[ACP Preserve Unsent Draft Text Per Tab]].
	 */
	restoredDraft?: string;
	/**
	 * Called (after mount) whenever the composer's text changes, so the parent
	 * can debounce-persist the draft. Fires on user typing and on send-clear;
	 * not on the initial restore-seed. (Draft persistence — restart fix.)
	 */
	onDraftChange?: () => void;
	/**
	 * Open a fresh tab/session for a `newTab` quick prompt. ChatView owns the
	 * tab manager, so a fire in the active tab routes up here to spawn a
	 * sibling tab and dispatch the resolved prompt into it. See [[Agent Console
	 * Quick Prompts and Workflows]] § Fire target.
	 */
	onOpenInNewTab?: (
		text: string,
		opts: NewTabPromptOpts,
	) => void;
	/**
	 * One-shot seed for a tab just spawned by a `newTab` quick prompt:
	 * `send: true` dispatches `text` through the lazy-acquisition send path
	 * (queues until the fresh session connects, I69); `send: false` only seeds
	 * the composer for the user to edit. Consumed once on mount.
	 */
	initialPrompt?: {
		text: string;
		send: boolean;
		/** Opened by a link that chose agent/mode → "Opened by link" banner. */
		linkOrigin?: boolean;
		/** URI fire: never offer/crystallize the active-note pill. */
		suppressAutoContext?: boolean;
	};
	/**
	 * Mode a quick prompt asked this tab to start in (id or display name).
	 * Applied once, before the first session is ready; never saved as the
	 * agent's default. Spec: [[Agent Console Quick Prompt Agent and Mode]].
	 */
	initialModeRequest?: string;
	/** The restored tab's own persisted mode, re-applied on its first load (I231). */
	restoredModeId?: string;
	/**
	 * The mark this tab's unread state starts from (I406): its saved mark after
	 * a reload or restart, or its live mark when the same tab remounts. Read
	 * once, at mount.
	 */
	restoredUnseen?: import("../types/tab").TabUnseen;
	/** Called when this tab's unread mark changes, so ChatView can save it (I406). */
	onUnseenChange?: (unseen: import("../types/tab").TabUnseen) => void;
	/**
	 * Kiro engine the restored tab's session ran on, already validated (D2).
	 * Fallback for the session record's engine when a restore decides whether
	 * the running engine can open the session.
	 */
	restoredKiroEngine?: "v2" | "v3";
	/**
	 * The history record the restored tab wrote to, from its tab state (I269).
	 * Absent for tabs saved before I269; the record is then found by
	 * `restoredSessionId`.
	 */
	restoredRecordId?: string;
}

// ============================================================================
// State Definitions
// ============================================================================

// Type definitions for Obsidian internal APIs (sidebar menu)
interface AppWithSettings {
	setting: {
		open: () => void;
		openTabById: (id: string) => void;
	};
}

// ============================================================================
// ChatPanel Component
// ============================================================================

/**
 * Core chat panel component that encapsulates all chat logic.
 *
 * This is the single source of truth for chat state and behavior,
 * for the sidebar chat view. It is a 1:1 migration of useChatController
 * into a React component.
 */
/**
 * Raise the Obsidian window that owns this renderer to the OS foreground.
 *
 * Used by the system-notification onclick handlers (I52). DOM `window.focus()`
 * is a no-op for cross-window foregrounding in Electron
 * (electron/electron#25578), so a click landed on the most-recently-active
 * window — the wrong vault in a multi-vault setup. The native
 * `BrowserWindow.focus()` does raise the window, and `remote.getCurrentWindow()`
 * returns the window owning this renderer. Obsidian exposes no public API to
 * foreground an OS window, so we use the Electron `remote` bridge — the same
 * runtime-require pattern as ChangeDirectoryModal.
 */
function focusOwningWindow(): void {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is a runtime-only module provided by Obsidian's host environment
		const { remote } = require("electron") as {
			remote: { getCurrentWindow: () => { focus: () => void } };
		};
		remote.getCurrentWindow().focus();
	} catch {
		// Non-Electron host (e.g. mobile) — best-effort DOM focus.
		window.focus();
	}
}

// ============================================================================
// Helper tabs: the panel's detach step ([[Agent-Spawned Sessions]] §2)
// ============================================================================

/** What the panel's detach step drives. Ports, so the order is testable. */
export interface HelperDetachPorts {
	/** The client belongs to a closed tab or an unloaded plugin. */
	retired: () => boolean;
	/** End the tab's own live prompted turn; true when one was live. */
	endTurn: (cause: TeardownCause) => boolean;
	/** `useLazySession.detach(cause)`. */
	lazyDetach: (cause?: ReleaseCause) => void;
	/** I478: `useAgentSession.rearmPicks()`, so the reconnect keeps the tab's picks. */
	rearmPicks: () => void;
	appendRow: (noteKind: SystemNoteKind, text: string) => void;
	/** Sub-agent tabs §4: the tab is read-only (no detached row). */
	isReadOnly?: () => boolean;
	/** The queue's `respawn` event: a held message becomes an editable draft. */
	releaseHeldMessage: () => void;
	/** Hold the reconnect gate on the client's `whenTornDown()` (I209 gate). */
	holdReconnect: () => void;
	/**
	 * After React commits the row and the turn end: flush the debounced save,
	 * then set the session `disconnected` (the saves need the session ID).
	 */
	commitAfterRender: () => void;
	/** I431: how this panel names another chat (`createPanelChatNames().nameOf`). */
	chatName: (sessionId: string) => string;
}

/**
 * I420 part 1 §5: the "weren't kept" row after an adopt whose queue dropped
 * items. Only a helper tab says "helper"; a joined chat says "this turn".
 */
export function queueDroppedText(attachedAsHelper: boolean, count: number): string {
	return t(
		attachedAsHelper ? "chat.messages.helperQueueDropped" : "chat.messages.chatQueueDropped",
		{ count },
	);
}

/**
 * §2 Detaching, tab side, run inside the client's detach callback: the live
 * turn ends there (the old request's rejection comes a few microtasks
 * later and must find it ended), then the owner detaches, the cause's row is
 * written, a held message is released as a draft and the next reconnect
 * waits for the parent's teardown. A synthetic turn was already ended by the
 * client's own teardown effect. A retired client (plugin unload) writes no
 * row and makes no save. A `dropped` attachment is the tab's own action (New
 * chat or agent switch in a helper tab), which owns its steps. A tab
 * attached by §8 isn't a helper: its row uses the words of its "now runs
 * in" row (I431).
 */
export function runHelperDetach(
	change: { cause: DetachCause; asHelper: boolean; parentSessionId: string | null },
	ports: HelperDetachPorts,
): void {
	if (change.cause === "dropped") return;
	if (ports.retired()) {
		ports.lazyDetach("ended");
		return;
	}
	// I478: the reconnect comes back in the tab's own picks (I325).
	ports.rearmPicks();
	ports.endTurn(change.cause);
	ports.lazyDetach("ended");
	// [[Claude Code sub-agent tabs]] §4 Leaving the parent: a read-only tab
	// gets no "detached" row (it tells the user to send a message).
	if (ports.isReadOnly?.() !== true) {
		ports.appendRow("detached", helperDetachRowText(change, ports.chatName));
	}
	ports.releaseHeldMessage();
	ports.holdReconnect();
	ports.commitAfterRender();
}

/**
 * [[Claude Code sub-agent tabs]] §2: a mirror tab's open decides whether it
 * may save. `continued` (a sub-agent the agent restored) and `trimmed` (the
 * parent dropped items a saved transcript may hold) flush any pending save
 * once, set the block, clear the transcript and write the row; an already
 * blocked tab stays blocked. Returns "blocked", or "fresh" (the caller
 * clears and replays as for any helper; this open saves). Not a mirror:
 * "fresh" and nothing else.
 */
export function applyMirrorOpen(ports: {
	mirror: boolean;
	record: Pick<SavedSessionInfo, "createdAt" | "updatedAt"> | null;
	facts: Parameters<typeof decideMirrorContinuation>[0]["history"];
	/** The latch and the reason that set it (spec delta r1 L4). */
	saveBlocked: { current: false | "continued" | "trimmed" };
	setOpenSaves: (saves: boolean) => void;
	flush: () => void;
	clearMessages: () => void;
	appendNote: (text: string) => void;
}): "blocked" | "fresh" {
	if (!ports.mirror) return "fresh";
	const continuation = decideMirrorContinuation({
		recordCreatedAt: ports.record?.createdAt ?? null,
		recordUpdatedAt: ports.record?.updatedAt ?? null,
		history: ports.facts,
	});
	if (continuation === "fresh" && ports.saveBlocked.current === false) {
		ports.setOpenSaves(true);
		return "fresh";
	}
	ports.setOpenSaves(false);
	if (ports.saveBlocked.current === false) ports.flush();
	// A continued or trimmed load becomes the latch's reason; a fresh load
	// on a blocked tab writes the row of the reason already latched.
	if (continuation !== "fresh") ports.saveBlocked.current = continuation;
	ports.clearMessages();
	ports.appendNote(
		ports.saveBlocked.current === "trimmed"
			? t("chat.messages.subagentTrimmed")
			: ports.record && ports.record.updatedAt === ports.record.createdAt
				? t("chat.messages.subagentContinuedNoSave")
				: t("chat.messages.subagentContinued"),
	);
	return "blocked";
}

/** What the panel's own-process-exit step drives (I478). Ports, so the order is testable. */
export interface OwnProcessExitPorts {
	/** The client belongs to a closed tab or an unloaded plugin. */
	retired: () => boolean;
	/** `useLazySession.isAcquiring()`. */
	acquiring: () => boolean;
	rearmPicks: () => void;
	/** End the tab's own live prompted turn; true when one was live. */
	endTurn: (cause: TeardownCause) => boolean;
	/** `useAgentMessages.clearTurnFailureBanner()`. */
	clearTurnFailureBanner: () => void;
	lazyDetach: (cause?: ReleaseCause) => void;
	appendRow: (noteKind: SystemNoteKind, text: string) => void;
	releaseHeldMessage: () => void;
	holdReconnect: () => void;
	commitAfterRender: () => void;
	/** The tab's current agent name, for the row. */
	agentName: () => string;
}

/**
 * I478: the tab's own agent process ended on its own. Mirrors the helper
 * detach (§2 Detaching): the picks are re-armed, the live turn ends as
 * failed, a banner the same exit caused is cleared, the lazy owner keeps the
 * session ID (`released`, cause `ended`), one `process_ended` row is written
 * unless the handler already wrote it, a held message becomes a draft and
 * the next reconnect waits for the teardown. An exit during an acquisition
 * is left to that acquisition ([[I478 fix plan – slice 1 spec]] §3–4).
 */
export function runOwnProcessExit(
	exit: OwnProcessExit,
	ports: OwnProcessExitPorts,
): OwnExitStep {
	const step = decideOwnExitStep({
		retired: ports.retired(),
		acquiring: ports.acquiring(),
	});
	if (step === "retiredDetach") {
		ports.lazyDetach("ended");
		return step;
	}
	if (step === "ignore") return step;
	ports.rearmPicks();
	ports.endTurn("exited");
	ports.clearTurnFailureBanner();
	ports.lazyDetach("ended");
	// I478 slice 2: a connection loss's banner already says the next message
	// restarts it.
	if (!exit.ownProcessEndedRowWritten && !exit.connectionLost) {
		ports.appendRow(
			"process_ended",
			t("chat.messages.processEnded", { agent: ports.agentName() }),
		);
	}
	ports.releaseHeldMessage();
	ports.holdReconnect();
	ports.commitAfterRender();
	return step;
}

/**
 * I478: the ports ChatPanel wires for {@link runOwnProcessExit}, from the
 * panel's hooks. Exported so a test drives the same wiring.
 */
export function buildOwnProcessExitPorts(deps: {
	acpClient: Pick<AcpClient, "isRetired" | "whenTornDown">;
	lazy: { isAcquiring: () => boolean; detach: (cause?: ReleaseCause) => void };
	agent: {
		rearmPicks: () => void;
		endTurnForDetach: (cause: TeardownCause) => boolean;
		clearTurnFailureBanner: () => void;
		appendSystemNote: (noteKind: SystemNoteKind, text: string) => void;
		session: { agentDisplayName: string };
	};
	/** The queue's dispatch: `respawn` makes a held message a draft. */
	queueRespawn: () => void;
	/** The I209 reconnect gate. */
	holdGate: (until: Promise<void>) => void;
	/** Bump the detach-commit seq (flush the save, then go disconnected). */
	commitAfterRender: () => void;
}): OwnProcessExitPorts {
	return {
		retired: () => deps.acpClient.isRetired(),
		acquiring: deps.lazy.isAcquiring,
		rearmPicks: deps.agent.rearmPicks,
		endTurn: deps.agent.endTurnForDetach,
		clearTurnFailureBanner: deps.agent.clearTurnFailureBanner,
		lazyDetach: deps.lazy.detach,
		appendRow: deps.agent.appendSystemNote,
		releaseHeldMessage: deps.queueRespawn,
		holdReconnect: () => deps.holdGate(deps.acpClient.whenTornDown()),
		commitAfterRender: deps.commitAfterRender,
		agentName: () => deps.agent.session.agentDisplayName,
	};
}

/** The detach row's words: a helper's, or (§8, I431) a joined chat's. */
function helperDetachRowText(
	change: { cause: DetachCause; asHelper: boolean; parentSessionId: string | null },
	chatName: (sessionId: string) => string,
): string {
	if (change.asHelper) {
		return change.cause === "exited"
			? t("chat.messages.helperProcessExited")
			: t("chat.messages.helperParentStopped");
	}
	const parent = change.parentSessionId
		? chatName(change.parentSessionId)
		: t("chat.messages.unknownSender");
	return change.cause === "exited"
		? t("chat.messages.runsInExited", { parent })
		: t("chat.messages.runsInStopped", { parent });
}

/** What the panel's attach step drives ([[Agent-Spawned Sessions]] §2 Attach signal). */
export interface HelperAttachPorts {
	/** The step initializeAgentForTab does for an ordinary tab. */
	applyInitCapabilities: () => void;
	/**
	 * The helper runs on a parent's live process, so the tab's agent is
	 * running: a measured start (first-run card design C § 3). Recorded before
	 * adopting, so the start gate lets the load through and no card shows.
	 */
	markStarted: () => void;
	adoptNow: (helperId: string) => void;
	appendRow: (noteKind: SystemNoteKind, text: string, turnId?: string) => void;
	/** The §1 holder lookup: the label of the tab holding this session. */
	parentLabel: (sessionId: string) => string | null;
	/**
	 * b3 D6 `isAttachedAsHelper()`: false for a tab attached by §8, which
	 * gets the "now runs in" row (§2 Marking).
	 */
	attachedAsHelper: () => boolean;
	/**
	 * The "now runs in" row is written once per attachment: true the first
	 * time for `epoch`, false when the attach signal is replayed (a remount).
	 */
	claimRunsInRow: (epoch: number) => boolean;
}

/**
 * §2 Opening: a tab's client attached before its panel mounted (a helper
 * tab, Reopen closed tab) emitted its attach signal with nobody listening.
 * The panel replays it from the client's attach facts, the turn included
 * (I518), or null when the client isn't attached.
 */
export function attachSignalAtMount(
	client: Pick<
		AcpClient,
		"isAttached" | "getAttachedHelperId" | "getAttachEpoch" | "getAttachedParentSessionId" | "getAttachedTurnId"
	>,
): Extract<AttachChange, { attached: true }> | null {
	const helperId = client.getAttachedHelperId();
	if (!client.isAttached() || !helperId) return null;
	return {
		attached: true,
		helperId,
		epoch: client.getAttachEpoch(),
		stoppedHelpers: 0,
		parentSessionId: client.getAttachedParentSessionId(),
		turnId: client.getAttachedTurnId(),
	};
}

/** The panel's mount step: replay a missed attach signal to `deliver` (I518). */
export function replayAttachAtMount(
	client: Parameters<typeof attachSignalAtMount>[0],
	deliver: (change: Extract<AttachChange, { attached: true }>) => void,
): void {
	const replay = attachSignalAtMount(client);
	if (replay) deliver(replay);
}

/**
 * §2 Attach signal, tab side: apply capabilities, write the attach-in-place
 * "Stopped" row when the holder's own process had working helpers (§1), then
 * adopt, so the row comes before the helper's items.
 */
export function runHelperAttach(
	change: Extract<AttachChange, { attached: true }>,
	ports: HelperAttachPorts,
): void {
	ports.applyInitCapabilities();
	if (change.stoppedHelpers > 0) {
		const parent = helpersStoppedParentLabel(
			change.parentSessionId,
			change.parentSessionId ? ports.parentLabel(change.parentSessionId) : null,
		);
		if (parent) {
			ports.appendRow(
				"helpers_stopped",
				change.stoppedHelpers === 1
					? t("chat.messages.helpersStopped_one", { parent })
					: t("chat.messages.helpersStopped_other", {
							count: change.stoppedHelpers,
							parent,
						}),
			);
		}
	}
	// §2 Marking: a tab attached by §8 isn't a helper; it is told where it runs.
	if (!ports.attachedAsHelper() && ports.claimRunsInRow(change.epoch)) {
		const parent = helpersStoppedParentLabel(
			change.parentSessionId,
			change.parentSessionId ? ports.parentLabel(change.parentSessionId) : null,
		);
		if (parent) {
			// I518: the row carries the turn it is written in.
			ports.appendRow("now_runs_in", t("chat.messages.nowRunsIn", { parent }), change.turnId ?? undefined);
		}
	}
	ports.markStarted();
	ports.adoptNow(change.helperId);
}

const ACTION_NAME_KEYS = {
	newChat: "chat.helperSessions.actionNewChat",
	newChatInDirectory: "chat.helperSessions.actionNewChatInDirectory",
	agentSwitch: "chat.helperSessions.actionAgentSwitch",
	reload: "chat.helperSessions.actionReload",
	hardReload: "chat.helperSessions.actionHardReload",
} as const satisfies Record<HelperActionName, string>;

/**
 * §2 epoch guard: an action that stopped because the tab got attached (or
 * detached) writes one row and clears the carry-over blocks and preview, so
 * no hidden transcript reaches a helper's prompt.
 */
export function writeActionStopped(
	kind: "started" | "stopped",
	action: HelperActionName,
	ports: {
		appendRow: (noteKind: SystemNoteKind, text: string) => void;
		clearCarryOver: () => void;
	},
): void {
	const name = t(ACTION_NAME_KEYS[action]);
	ports.appendRow(
		"action_stopped",
		kind === "started"
			? t("chat.messages.actionStoppedStarted", { action: name })
			: t("chat.messages.actionStoppedStopped", { action: name }),
	);
	ports.clearCarryOver();
}

/**
 * One step of a live action. Returning `false` ends the action quietly (a
 * confirm's Cancel); anything else continues.
 */
export type GuardedStep = () => unknown;

/**
 * §2 epoch guard: run the action's steps in order, checking the guard
 * after each one. A changed epoch stops before the next step and reports
 * why. Returns whether every step ran.
 */
export async function runGuardedSteps(
	steps: readonly GuardedStep[],
	guard: EpochGuard,
	onStop: (kind: "started" | "stopped") => void,
): Promise<boolean> {
	for (const step of steps) {
		const result = await step();
		if (result === false) return false;
		const kind = guard.stop();
		if (kind) {
			onStop(kind);
			return false;
		}
	}
	return true;
}

/** What the tab leaving its helper drives (§2 The helper branch). */
export interface HelperDeparturePorts {
	/** The tab still runs the helper on its parent's process. */
	attached: boolean;
	/** The lazy owner's `reset()`: drops the kept ID first. */
	lazyReset: () => void;
	unbindSessionId: () => void;
	/** The client's `disconnect()`, which on an attached client is the drop. */
	drop: () => void;
	forgetSessionId: (helperId: string) => void;
	/** The view: `spawnedBy` cleared, and the session maps' helper entries. */
	clearFromView: (helperId: string) => void;
	clearStatus: () => void;
}

/** A queue change the reload wrapper makes before the reload runs. */
export type ReloadQueueAction =
	| { type: "respawn" }
	| { type: "resume"; canResume: true };

/** What `runReloadWithQueue` reads and does (ChatPanel's reload wrapper). */
export interface ReloadWithQueuePorts {
	isAttached: () => boolean;
	/** The tab carries `spawnedBy`. */
	isHelperTab: () => boolean;
	refuseHardReload: () => void;
	/** b3 D6's entry for `hardReload`: opens a new tab on the tab's agent. */
	openNewTab: () => void;
	countWorkingHelpers: () => number;
	messageCount: () => number;
	confirm: (request: IntentConfirmRequest) => Promise<string>;
	dispatchQueue: (action: ReloadQueueAction) => void;
	reload: (hard: boolean, opts?: { confirmed?: boolean }) => Promise<void>;
	/**
	 * [[Claude Code sub-agent tabs]] §4 Actions: a read-only tab refuses
	 * Reload and Hard reload before anything runs.
	 */
	isReadOnly?: () => boolean;
	refuseReadOnlyReload?: () => void;
}

/**
 * ChatPanel's `handleReloadWithQueue`: every reload trigger runs it. The
 * entry is `decideReloadEntry`: an attached tab refuses a hard reload and
 * re-adopts on a soft one, with no confirm and no queue change (b3 §2);
 * a hard reload in a helper tab that isn't attached opens a new tab and
 * changes nothing here (b4, Decision 27). Otherwise §7 asks first with a
 * working helper, then a queued message becomes a draft (soft = resume,
 * hard = respawn) so it doesn't flush into a session that isn't
 * prompt-ready yet (I103), then the reload runs.
 */
export function runReloadWithQueue(
	hard: boolean,
	ports: ReloadWithQueuePorts,
): Promise<void> {
	if (ports.isReadOnly?.() === true) {
		ports.refuseReadOnlyReload?.();
		return Promise.resolve();
	}
	const entry = decideReloadEntry({
		hard,
		attached: ports.isAttached(),
		helperTab: ports.isHelperTab(),
	});
	if (entry === "refuse") {
		ports.refuseHardReload();
		return Promise.resolve();
	}
	if (entry === "readopt") return ports.reload(false);
	if (entry === "open_new_tab") {
		ports.openNewTab();
		return Promise.resolve();
	}
	const workingHelpers = ports.countWorkingHelpers();
	const request =
		workingHelpers > 0
			? decideIntentConfirm({
					kind: hard ? "reload" : "stop-helpers",
					hasMessages: hard && ports.messageCount() > 0,
					workingHelpers,
					canCarryOver: false,
				})
			: null;
	const run = (confirmed: boolean) => {
		ports.dispatchQueue(
			hard ? { type: "respawn" } : { type: "resume", canResume: true },
		);
		return ports.reload(hard, confirmed ? { confirmed } : undefined);
	};
	if (!request) return run(false);
	return ports
		.confirm(request)
		.then((result) => (result === "cancel" ? undefined : run(true)));
}

/**
 * The tab leaves the helper `ref` names, once: clears the ref, then runs the
 * departure. No helper named, nothing runs (ChatPanel's `departHelperRef`).
 */
export function departFromHelperRef(
	ref: { current: string | null },
	attached: boolean,
	ports: Omit<HelperDeparturePorts, "attached">,
): void {
	const helperId = ref.current;
	if (!helperId) return;
	ref.current = null;
	runHelperDeparture(helperId, { ...ports, attached });
}

/**
 * §2 The helper branch: the tab leaves `helperId` so that no source the
 * holder lookup reads still names it. A detached tab (the rule run from the
 * lazy owner's reset and fallback) skips the reset and the drop.
 */
export function runHelperDeparture(
	helperId: string,
	ports: HelperDeparturePorts,
): void {
	if (ports.attached) {
		ports.lazyReset();
		ports.unbindSessionId();
		ports.drop();
	}
	ports.forgetSessionId(helperId);
	ports.clearFromView(helperId);
	ports.clearStatus();
}

/** What a dispatcher reads at entry for b3 D6. */
export interface HelperTabEntryPorts {
	/** `AcpClient.isAttachedAsHelper()`, read now. */
	isAttachedAsHelper: () => boolean;
	/** The tab carries `spawnedBy` (marked as a helper tab). */
	hasSpawnedBy: () => boolean;
	/** Open a new tab for the action; null when the host gives no port. */
	openNewChat: (() => void) | null;
	/** [[Claude Code sub-agent tabs]] §4 Actions: the tab is read-only. */
	isReadOnly?: () => boolean;
}

/**
 * b3 D6, read at the entry of the in-place dispatchers (before the epoch
 * guard, the session intent and any confirm): in a helper tab the action
 * opens a new tab and the helper tab is left as it is. Returns true when
 * the caller must stop. With no port it still stops, because a helper tab
 * has no action that erases what it is doing.
 */
export function openInNewTabIfHelperTab(
	action: HelperActionName,
	ports: HelperTabEntryPorts,
): boolean {
	const decision = decideHelperTabAction({
		attachedAsHelper: ports.isAttachedAsHelper(),
		spawnedBy: ports.hasSpawnedBy(),
		readOnly: ports.isReadOnly?.() === true,
		action,
	});
	if (decision.kind === "in_place") return false;
	ports.openNewChat?.();
	return true;
}

/** The §8-attached tab's drop (b3 D4). */
export interface AttachmentDropPorts {
	getAttachedHelperId: () => string | null;
	/** The client's `disconnect()`, which on an attached client is the drop. */
	disconnect: () => Promise<void>;
	/** The session's history record carries `helperOf`. */
	hasHelperOf: (sessionId: string) => boolean;
	/** `SessionStore.markHelperStale`. */
	markHelperStale: (sessionId: string) => Promise<void>;
	warn: (message: string, error: unknown) => void;
}

/**
 * b3 D4: the in-place drop left after D6 is in a tab attached by §8. A
 * helper woken there (an old helper after a restart) keeps working on the
 * process, so its record is stale once the tab lets it go. Reads the
 * attached ID right before `disconnect()` (which clears it), and raises
 * `helperStale` only when that read named a session whose record has
 * `helperOf`; a client that detached while a confirm was open raises
 * nothing. Quit and unload reach the drop without this port.
 */
export function dropAttachmentRaisingStale(ports: AttachmentDropPorts): void {
	const sessionId = ports.getAttachedHelperId();
	void ports
		.disconnect()
		.catch((error: unknown) => ports.warn("[b3] disconnect failed:", error))
		.then(() => {
			if (!sessionId || !ports.hasHelperOf(sessionId)) return;
			return ports.markHelperStale(sessionId);
		})
		.catch((error: unknown) => ports.warn("[b3] markHelperStale failed:", error));
}

/** What an engine title reaches ([[Agent-Spawned Sessions]] §2 Label). */
export interface EngineTitlePorts {
	isHelperTab: () => boolean;
	labelIsCustom: () => boolean;
	/** The tab's saved record carries the user's rename (`titleIsCustom`). */
	recordMarked: () => boolean;
	/** The tab label, as a non-custom label. */
	applyLabel: (title: string) => void;
	/** The record title, through `applySessionTitle` with `keepCustom`. */
	applyRecordTitle: (title: string) => void;
}

/**
 * I526: run a kept-id reconnect with this tab's load replay held, so the
 * history commits once when the load settles (success or failure) instead of
 * painting per frame. The release runs on every exit.
 */
export async function reconnectHoldingReplay<T>(
	hold: { beginReplayHold: () => () => void },
	run: () => Promise<T>,
): Promise<T> {
	const release = hold.beginReplayHold();
	try {
		return await run();
	} finally {
		release();
	}
}

/**
 * One applier per panel for every engine title (roster title, titled
 * `session_info_update`): it reads the ports at call time and skips a title
 * it already applied.
 */
export function makeEngineTitleApplier(
	ports: EngineTitlePorts,
): (title: string | null | undefined) => void {
	let lastApplied: string | null = null;
	return (title) => {
		const decision = decideEngineTitle({
			title,
			isHelperTab: ports.isHelperTab(),
			labelIsCustom: ports.labelIsCustom(),
			recordMarked: ports.recordMarked(),
			lastApplied,
		});
		if (decision.kind !== "apply") return;
		lastApplied = decision.title;
		ports.applyLabel(decision.title);
		ports.applyRecordTitle(decision.title);
	};
}

export function ChatPanel({
	viewId,
	tabOrigin,
	workingDirectory,
	initialAgentId,
	config,
	onRegisterCallbacks,
	onAgentIdChanged,
	viewHost,
	onStateChange,
	onSessionStarted,
	onLabelChange,
	onSessionIdChange,
	onSessionReset,
	onRecordIdChange,
	isActive,
	isAiRenaming = false,
	tabLabel,
	tabLabelIsDefault,
	findTabBySessionId,
	onSwitchToTab,
	onCloseTab,
	onCloseSelf,
	onOpenSessionInTab,
	onSetTabLabelCustom,
	restoredSessionId,
	restoredForkSessionId,
	restoredForkTitle,
	restoredAgentTitle,
	restoredHelperLoad,
	spawnedBy = null,
	tabLabelIsCustom = false,
	helperParent = null,
	onRevealHelperParent,
	onReviewInHelperParent,
	onHelperDeparted,
	onOpenNewChat,
	restoredMessages,
	restoredContextNotes,
	historyRecoverable,
	restoredDraft,
	onDraftChange,
	onOpenInNewTab,
	initialPrompt,
	initialModeRequest,
	restoredModeId,
	restoredKiroEngine,
	restoredRecordId,
	restoredUnseen,
	onUnseenChange,
}: ChatPanelProps) {
	// ============================================================
	// Platform Check
	// ============================================================
	if (!Platform.isDesktopApp) {
		throw new Error("Agent Client is only available on desktop");
	}

	// ============================================================
	// Context
	// ============================================================
	const { plugin, acpClient, vaultService } = useChatContext();

	// ============================================================
	// Memoized Services & Adapters
	// ============================================================
	const logger = getLogger();

	// Vault root (true base path) — the final fallback for all cwd resolution
	// and the reference for the "different directory" banner / launch toast.
	const vaultRoot = useMemo(() => {
		const adapter = plugin.app.vault.adapter;
		return adapter instanceof FileSystemAdapter
			? adapter.getBasePath()
			: process.cwd(); // Fallback for non-FileSystemAdapter (e.g., mobile)
	}, [plugin]);

	// Global-default baseline, used as the banner reference. Blank → vault root;
	// invalid → vault root. (Transparency Notice is fired once in the effect below.)
	const vaultPath = useMemo(() => {
		if (workingDirectory) {
			return workingDirectory;
		}
		return resolveDefaultWorkingDirectory(
			plugin.settings.defaultWorkingDirectory,
			vaultRoot,
		).dir;
	}, [plugin, workingDirectory, vaultRoot]);

	// Launch directory for THIS chat's agent: per-agent default → global default
	// → vault root. Only brand-new chats resolve from the agent; restored/forked
	// sessions keep their persisted cwd (workingDirectory).
	const initialCwdResolution = useMemo(() => {
		if (workingDirectory) {
			return {
				dir: workingDirectory,
				source: "agent" as const,
				fellBack: false,
			};
		}
		return resolveCwdForAgent(
			plugin.settings,
			initialAgentId ?? plugin.settings.defaultAgentId,
			vaultRoot,
		);
	}, [plugin, workingDirectory, initialAgentId, vaultRoot]);

	// Agent working directory — initialized to the resolved per-agent default.
	// Can be changed via "New chat in directory..." (setAgentCwd).
	const [agentCwd, setAgentCwd] = useState(initialCwdResolution.dir);

	// One-time launch transparency. For a brand-new chat: warn if a configured
	// directory was invalid, otherwise announce when the chat starts outside the
	// vault root. Restored sessions stay silent — the banner already shows their cwd.
	const cwdLaunchNoticed = useRef(false);
	useEffect(() => {
		if (cwdLaunchNoticed.current || workingDirectory) {
			return;
		}
		cwdLaunchNoticed.current = true;
		const { dir, fellBack } = initialCwdResolution;
		if (fellBack) {
			new Notice(
				t("notices.invalidWorkingDirectory", { dir }),
			);
		} else if (!isSameDirectory(dir, vaultRoot)) {
			new Notice(t("notices.newChatStartedIn", { dir }));
		}
	}, []);

	// ============================================================
	// Custom Hooks
	// ============================================================
	const settings = useSettings(plugin);

	const agent = useAgent(
		acpClient,
		plugin.settingsService,
		vaultService,
		agentCwd,
		initialAgentId,
		initialModeRequest,
		restoredModeId,
		vaultRoot,
		// I479: read at call time; helperTabRef is filled after mount.
		() => helperTabRef.current?.isHelperTab() ?? false,
	);

	const {
		session,
		isReady: isSessionReady,
		messages,
		isSending,
		errorInfo,
	} = agent;

	const suggestions = useSuggestions(
		vaultService,
		plugin,
		session.availableCommands || EMPTY_COMMANDS,
		settings.activeNoteAsDefaultContext,
		plugin.quickPromptLibrary,
	);

	// ============================================================
	// Context Note Lifecycle (crystallized notes + selection)
	// ============================================================
	const contextNotes = useContextNotes();
	// I326: a link-opened tab ignores the lines selected when the link fired.
	const selectionTracker = useSelectionTracker(vaultService, {
		ignoreInitialSelection: initialPrompt?.suppressAutoContext === true,
	});

	const vaultEventSource = useMemo<VaultEventSource>(
		() => ({
			onRename: (cb) => {
				const ref = plugin.app.vault.on("rename", (file, oldPath) =>
					cb(oldPath, file.path),
				);
				return () => plugin.app.vault.offref(ref);
			},
			onDelete: (cb) => {
				const ref = plugin.app.vault.on("delete", (file) =>
					cb(file.path),
				);
				return () => plugin.app.vault.offref(ref);
			},
		}),
		[plugin.app.vault],
	);

	const crystallizedPaths = useMemo(
		() => new Set(contextNotes.notes.map((n) => n.path)),
		[contextNotes.notes],
	);

	// Auto-default provisional suppress (Decision #26, I68): `×` on the
	// provisional pill sets this sticky flag so it won't re-arm for this tab.
	// A URI-opened tab starts suppressed ([[Agent Console Quick Prompt URIs]]):
	// the note open in Obsidian is unrelated to the email/page the link came from.
	const linkOriginTab = useLinkOriginTab({
		initialPrompt,
		messageCount: messages.length,
	});
	const [autoDefaultSuppressed, setAutoDefaultSuppressed] = useState(
		linkOriginTab.initialAutoContextSuppressed,
	);

	useContextVaultEvents({
		vault: vaultEventSource,
		crystallizedPaths,
		onRename: contextNotes.rename,
		onRemove: (path) => {
			contextNotes.remove(path);
			const name = (path.split("/").pop() ?? path).replace(/\.md$/, "");
			new Notice(
				t("notices.contextNoteDeleted", { name }),
			);
		},
	});

	const selectionForSend = useMemo(
		() =>
			selectionTracker.activeNotePath && selectionTracker.selection
				? {
						path: selectionTracker.activeNotePath,
						fromLine: selectionTracker.selection.fromLine,
						toLine: selectionTracker.selection.toLine,
					}
				: null,
		[selectionTracker.activeNotePath, selectionTracker.selection],
	);

	// [[Claude Code sub-agent tabs]] §2: the continued-sub-agent save block,
	// keyed like the read-only latch (it holds until the session ID changes).
	const saveBlockedRef = useRef<false | "continued" | "trimmed">(false);
	const saveBlockedKeyRef = useRef(restoredSessionId ?? null);
	if (saveBlockedKeyRef.current !== (restoredSessionId ?? null)) {
		saveBlockedKeyRef.current = restoredSessionId ?? null;
		saveBlockedRef.current = false;
	}
	const flushSessionSaveRef = useRef<() => unknown>(() => undefined);
	const sessionHistory = useSessionHistory({
		agentClient: acpClient,
		session,
		settingsAccess: plugin.settingsService,
		agentCwd,
		restoredAgentTitle,
		restoredSessionId: restoredSessionId ?? null,
		restoredRecordId: restoredRecordId ?? null,
		onRecordIdChange,
		isSaveBlocked: () => saveBlockedRef.current !== false,
	});

	// Seed restored history into the message list when the async disk read
	// resolves, but only while idle (no live session) so it never clobbers
	// an active conversation (I43, spec Decision #12).
	useRestoredMessages({
		restoredMessages,
		restoredContextNotes,
		hasSession: !!session.sessionId,
		apply: agent.setMessagesFromLocal,
		applyContextNotes: contextNotes.replace,
	});

	// ============================================================
	// Local State
	// ============================================================
	const [isUpdateAvailable, setIsUpdateAvailable] = useState(false);

	// Cross-agent carry-over preview shown at the top of a freshly-switched
	// tab until the first real message lands. See [[Agent-Portable Sessions]].
	const [carriedOver, setCarriedOver] =
		useState<CarriedOverPreviewData | null>(null);

	// Input state (for broadcast commands). Seeded from the restored draft so a
	// half-typed prompt survives panel close/reopen and restart (initializer
	// runs once at mount; later draft changes never re-seed, so live typing is
	// never clobbered). See [[ACP Preserve Unsent Draft Text Per Tab]].
	const [inputValue, setInputValue] = useState(restoredDraft ?? "");
	const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);

	// Notify the parent (which debounces) whenever the composer text changes,
	// so the draft is persisted shortly after typing. The active tab's draft
	// has no other reliable save trigger before quit/restart. Skip the initial
	// mount so the restore-seed doesn't spuriously trigger a save.
	const onDraftChangeRef = useRef(onDraftChange);
	onDraftChangeRef.current = onDraftChange;
	const draftChangeMountedRef = useRef(false);
	useEffect(() => {
		if (!draftChangeMountedRef.current) {
			draftChangeMountedRef.current = true;
			return;
		}
		onDraftChangeRef.current?.();
	}, [inputValue]);

	// ============================================================
	// Refs
	// ============================================================
	const terminalClientRef = useRef<AcpClient>(acpClient);

	// ============================================================
	// Computed Values
	// ============================================================
	// I313: every built-in and custom agent through the one agent list, so
	// OpenCode and Antigravity show their name, not their id.
	const activeAgentLabel = useMemo(
		() => getCurrentAgent(plugin.settings, session.agentId).displayName,
		[session.agentId, plugin.settings],
	);

	/**
	 * Which pickers the composer shows, decided once and read by both the
	 * composer and the header (Session Title in the Chat Header § Resolver 1).
	 * Goes through the same `showConfigSelectors` gate the composer's props
	 * pass through below, so the header can never count a picker the composer
	 * was told to hide. This call is only for `showConfigSelectors`, which
	 * reads just the three lists; the stand-in inputs (`hasQuickPrompts`, no
	 * `promptCapabilities`) don't affect it. If that gate ever reads more,
	 * pass the same inputs as the render-time call and add them to the deps.
	 * ChatPanel always passes both change handlers.
	 */
	const composerPickers = useMemo((): ComposerPickers => {
		const gate = deriveComposerAffordances({
			surface: "tab",
			capabilities: composerCapabilitiesFromSession({
				configOptions: session.configOptions,
				modes: session.modes,
				models: session.models,
			}),
			hasQuickPrompts: false,
		});
		if (!gate.showConfigSelectors) return { source: "none" };
		return deriveComposerPickers({
			configOptions: session.configOptions,
			modes: session.modes,
			models: session.models,
			canChangeMode: true,
			canChangeModel: true,
		});
	}, [session.configOptions, session.modes, session.models]);

	/**
	 * I536: the Auto-allow chip. The same function the permission manager
	 * calls decides it, over the launch the client runs (a joined chat runs
	 * its keeper's). Hidden until initialize says what the tab runs
	 * (`kiroCli` undefined, also after an agent switch); no request can
	 * arrive before then. Recomputed each render (a few property reads)
	 * because the launch isn't React state.
	 */
	const autoAllowChip = deriveAutoAllowChipState(settings, {
		launchKnown: session.kiroCli !== undefined,
		launch: acpClient.getAutoAllowLaunch(),
	});

	/**
	 * Header segments — `deriveHeaderSegments` ([[Session Title in the Chat
	 * Header]]): the tab's title, grey extras, and the tooltip's lines. The
	 * configured Kiro `--agent` is read from settings here; it only counts when
	 * the session is kiro-cli (decided at the acp/ edge).
	 */
	const headerSegments = useMemo(() => {
		const agentSettings = findAgentSettings(plugin.settings, session.agentId);
		return deriveHeaderSegments({
			title: tabLabel,
			titleIsDefault: tabLabelIsDefault,
			profile: activeAgentLabel,
			cwd: agentCwd,
			configuredKiroAgent: agentSettings
				? requestedKiroAgent(agentSettings.args)
				: undefined,
			composer: composerPickers,
			// Only the fields the header reads, so the memo doesn't recompute on
			// unrelated session updates (usage, prompt capabilities).
			session: {
				kiroCli: session.kiroCli,
				kiroEngine: session.kiroEngine,
				kiroEngineFallback: session.kiroEngineFallback,
				agentInfo: session.agentInfo,
				modes: session.modes,
				models: session.models,
				configOptions: session.configOptions,
				confirmedModelId: session.confirmedModelId,
				confirmedUnder: session.confirmedUnder,
			},
		});
	}, [
		tabLabel,
		tabLabelIsDefault,
		activeAgentLabel,
		agentCwd,
		plugin.settings,
		session.agentId,
		session.kiroCli,
		session.kiroEngine,
		session.kiroEngineFallback,
		session.agentInfo,
		session.modes,
		session.models,
		session.configOptions,
		session.confirmedModelId,
		session.confirmedUnder,
		composerPickers,
	]);

	// ============================================================
	// Chat Actions
	// ============================================================
	// Forward ref to useLazySession.acquireNow (created later). restart-agent
	// and hard-reload route their re-acquisition through the single owner.
	const lazyAcquireNowRef = useRef<UseLazySessionApi["acquireNow"] | null>(
		null,
	);
	// I259: forward ref to useSessionRetirement (created after the queue).
	const retirementRef = useRef<SessionRetirementApi | null>(null);
	// Forward ref to useLazySession.reloadNow (created later): soft reload
	// runs through the same owner so the tab passes through `connecting` and
	// the connect-flush delivers a message sent mid-reload (I229).
	const lazyContinuesSessionRef = useRef<(() => boolean) | null>(null);
	// D3: forward ref to useLazySession.markConnectFailed, for the eager
	// initialize's onError (declared before lazySession).
	const lazyMarkConnectFailedRef = useRef<
		UseLazySessionApi["markConnectFailed"] | null
	>(null);
	const lazyReloadNowRef = useRef<UseLazySessionApi["reloadNow"] | null>(
		null,
	);
	// [[Agent-Spawned Sessions]] §2: the helper facts and steps the actions
	// read, assigned each render once the lazy owner exists.
	const helperTabRef = useRef<HelperTabActionPorts | null>(null);
	// b3 delta-3 §14: set after the session hooks below; read at send time.
	const helperStatusRef = useRef<HelperStatusPort | null>(null);
	// I512 §1: the saved chats a prompt names by chat ID, read at send time.
	const chatIdMentionsRef = useRef<ChatIdMentionPort | null>(null);
	chatIdMentionsRef.current ??= {
		find: (text) =>
			findChatIdMentions(text, plugin.settingsService.getSavedSessions()),
	};
	// The helper this tab runs or ran, from the attach signal until the tab
	// leaves it (§2 The helper branch). Kept across a detach.
	// b4 §9: a restored marked tab starts as a detached helper tab.
	const helperIdRef = useHelperIdRef(spawnedBy, restoredSessionId);
	// §2: the tab leaves its helper. Assigned once the lazy owner exists.
	const departHelperRef = useRef<(attached: boolean) => void>(() => {});
	// I433: read at reset time, so the reset callback stays stable.
	const onSessionResetRef = useRef(onSessionReset);
	onSessionResetRef.current = onSessionReset;
	// §2 epoch guard stop row, assigned once the carry-over setters exist.
	const stopActionRef = useRef<
		(kind: "started" | "stopped", action: HelperActionName) => void
	>(() => {});
	// I322: forward ref to the queue's Edit (created later). An agent switch
	// that drops a quick prompt's mode gives a held prompt back with it.
	const releaseHeldPromptRef = useRef<(() => void) | null>(null);
	// [[Agent-Spawned Sessions]] §7: this tab's helper count and "Stopped"
	// row, assigned each render once `agent` exists.
	const parentHelpersRef = useRef<ParentHelperPorts | null>(null);
	const actions = useChatActions(
		plugin,
		agent,
		sessionHistory,
		suggestions,
		session,
		messages,
		settings,
		vaultPath,
		contextNotes,
		selectionForSend,
		selectionTracker.activeNotePath,
		autoDefaultSuppressed,
		lazyAcquireNowRef,
		vaultRoot,
		agentCwd,
		lazyReloadNowRef,
		lazyContinuesSessionRef,
		retirementRef,
		helperTabRef,
		parentHelpersRef,
		helperStatusRef,
		chatIdMentionsRef,
	);

	const {
		handleSendMessage,
		handleStopGeneration,
		handleExportChat,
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
	} = actions;

	// Focus-return after in-panel state changes — [[Composer Focus Return After State Change]].
	const { composerElRef, focusAfter } = useComposerFocusReturn();

	// Open a context-pill note, honoring left/middle-click, Enter, and the
	// ⌘/⌃/⌥/⇧ pane modifiers. Button-based gate so keyboard activation (no
	// `.button`) isn't swallowed (I148); pane derived via the sanctioned
	// Keymap.isModEvent. Shared by onPillClick and the Mod/Alt+Enter scope below.
	const openContextNote = useCallback(
		(path: string, native: MouseEvent | KeyboardEvent) => {
			if (!shouldOpenFromActivation(native)) return;
			void plugin.app.workspace.openLinkText(
				path,
				plugin.app.workspace.getActiveFile()?.path ?? "",
				deriveNewLeaf(native),
			);
		},
		[plugin.app.workspace],
	);

	const handleContextPillClick = useCallback(
		(path: string, event: React.MouseEvent | React.KeyboardEvent) =>
			openContextNote(path, event.nativeEvent),
		[openContextNote],
	);

	// Open the focused context pill on the ⌥/⌘/⌃/⇧+Enter combos. Gated on
	// isActive so only the active tab's mounted panel pushes the scope (I156);
	// scope parents to the view scope so unhandled keys fall through (I155).
	usePillOpenScope(plugin, viewHost, isActive ?? false, openContextNote);

	// Shared Links Bubble: derive the per-tab link set from the active tab's
	// messages (spec [[Shared Links Bubble]] § "derive, don't store").
	// Resolve internal links against the vault so illustrative/abbreviated
	// wikilinks the agent typed in prose (e.g. [[file]]) are excluded (SLB-I8);
	// external URLs are unaffected.
	const resolveInternalLink = useCallback(
		(linkpath: string): boolean =>
			plugin.app.metadataCache.getFirstLinkpathDest(linkpath, "") !==
			null,
		[plugin.app.metadataCache],
	);
	const sharedLinks = useMemo(
		() => extractLinks(messages, { resolveInternal: resolveInternalLink }),
		[messages, resolveInternalLink],
	);

	const handleOpenSharedLink = useCallback(
		(link: SharedLink, evt: MouseEvent | KeyboardEvent) => {
			if (link.kind === "external") {
				window.open(link.target, "_blank");
				return;
			}
			// Internal vault file — honor open-in-new-tab modifiers via the
			// same sanctioned resolver the chat-panel links use.
			const newLeaf =
				evt instanceof MouseEvent ? deriveNewLeaf(evt) : false;
			void plugin.app.workspace.openLinkText(
				link.target,
				plugin.app.workspace.getActiveFile()?.path ?? "",
				newLeaf,
			);
		},
		[plugin.app.workspace],
	);

	// Track whether tab label has been reported (reset on new chat / restore).
	// TS-I03: a restored tab (one with a persisted/restored sessionId) starts
	// with the label already "reported" so the interim first-message effect
	// does not re-derive and clobber the persisted label (e.g. an AI title)
	// with the replayed first-message text.
	const labelReportedRef = useRef(
		labelAlreadyReportedOnMount(restoredSessionId),
	);

	// Forward ref to useLazySession.reset — handleNewChatWithPersist (declared
	// above the lazySession hook) drives the lazy machine back to idle on a
	// recreate-lazy/swap-idle intent. Assigned right after useLazySession runs.
	const lazyResetRef = useRef<(() => void) | null>(null);
	// I387: Rename with AI is registered from an effect that can't see fresh
	// render state, so it reads the lazy owner and the agent id through refs
	// assigned each render right after useLazySession runs.
	const lazyWakeNowRef = useRef<UseLazySessionApi["wakeNow"] | null>(null);
	const lazyIsAcquisitionPendingRef = useRef<() => boolean>(() => false);
	// I470: New chat on an empty tab whose kept-ID load is in flight resets.
	const lazyIsReconnectingRef = useRef<() => boolean>(() => false);
	const tabAgentIdRef = useRef<string>("");
	// New-chat-in-directory sets this before eager acquisition so the existing
	// createSession override is used even before agentCwd re-renders.
	const acquisitionCwdOverrideRef = useRef<string | null>(null);

	// Stable refs for tab callbacks (avoid re-render loops from inline arrow props)
	const onStateChangeRef = useRef(onStateChange);
	onStateChangeRef.current = onStateChange;
	const onLabelChangeRef = useRef(onLabelChange);
	onLabelChangeRef.current = onLabelChange;
	const onHelperDepartedRef = useRef(onHelperDeparted);
	onHelperDepartedRef.current = onHelperDeparted;
	const onOpenNewChatRef = useRef(onOpenNewChat);
	onOpenNewChatRef.current = onOpenNewChat;
	// b3 §2: consumed by the first load, so a later reconnect is ordinary.
	const helperRecordLoadRef = useRef(restoredHelperLoad ?? null);
	// b3 D6: the facts the dispatchers read at entry, at click time.
	const helperTabEntryPorts = useCallback(
		(openNewChat: () => void): HelperTabEntryPorts => ({
			isAttachedAsHelper: () => acpClient.isAttachedAsHelper(),
			hasSpawnedBy: () => spawnedByRef.current != null,
			isReadOnly: () => readOnlyLatchRef.current,
			openNewChat: onOpenNewChatRef.current ? openNewChat : null,
		}),
		[acpClient],
	);

	const handleLabelChangeFromRestore = useCallback((label: string) => {
		onLabelChangeRef.current?.(label);
		labelReportedRef.current = true;
	}, []);

	const { handleOpenHistory } = useHistoryModal(
		plugin,
		agent,
		sessionHistory,
		// The agent's folder, not the vault-root baseline: "Only this folder"
		// must ask for the folder this tab's sessions actually carry (I275).
		agentCwd,
		isSessionReady,
		settings.debugMode,
		setAgentCwd,
		handleLabelChangeFromRestore,
		session.sessionId ?? undefined,
		findTabBySessionId,
		onSwitchToTab,
		onCloseTab,
		onOpenSessionInTab,
		onSetTabLabelCustom,
		// Sub-agent tabs §4 Actions: a sub-agent's fork is a local branch,
		// so a read-only tab doesn't block Fork on its own row.
		() => (readOnlyLatchRef.current ? null : acpClient.getAttachedHelperId()),
	);

	// Stable ref so the registered callback bundle doesn't churn on
	// handleOpenHistory identity changes (mirrors handleSendMessageRef etc.).
	const handleOpenHistoryRef = useRef(handleOpenHistory);
	handleOpenHistoryRef.current = handleOpenHistory;

	// ============================================================
	// Sidebar-specific: agent switch / new-chat dispatcher.
	// ============================================================
	// Intent dispatcher for switch-agent / new-chat against the CURRENT tab
	// ([[Tab Agent Identity and Session Acquisition Unification]] design #1).
	// No path here calls agent.createSession directly. Agent switching resets
	// and remains lazy; deliberate New chat resets and asks useLazySession to
	// acquire immediately. Both converge on the same owner, preventing the I53
	// duplicate-session race.
	const handleNewChatWithPersist = useCallback(
		async (requestedAgentId?: string) => {
			try {
				// b3 D6: in a helper tab, an agent pick (the current one
				// included) or New chat opens a new tab. Read first, before
				// the `noop` return below.
				if (
					openInNewTabIfHelperTab(
						requestedAgentId ? "agentSwitch" : "newChat",
						helperTabEntryPorts(() =>
							onOpenNewChatRef.current?.({
								agentId: requestedAgentId ?? session.agentId,
							}),
						),
					)
				) {
					return;
				}
				// [[Agent-Spawned Sessions]] §2: read on entry; checked after
				// every await below.
				const attached = acpClient.isAttached();
				// §7: read before the confirm; 0 in an attached tab.
				const workingHelpers = acpClient.countWorkingHelpers();
				const guard = makeEpochGuard({
					getEpoch: () => acpClient.getAttachEpoch(),
					isAttached: () => acpClient.isAttached(),
				});
				// I259: decide before anything below clears messages or
				// rebinds the agent.
				const unsentDiscard = retirementRef.current?.snapshot() ?? KEEP_NO_OWNER;
				const decision = decideSessionIntent({
					intent: (requestedAgentId
						? "switch-agent"
						: "new-chat") satisfies SessionIntent,
					currentAgentId: session.agentId,
					requestedAgentId,
					hasSession: !!session.sessionId,
					messageCount: messages.length,
					closesSessions: session.capabilities?.closesSessions ?? false,
					attached,
					hasLinkedHelpers: acpClient.hasLinkedHelpers(),
					// I470: a load in flight (or failed) still has the old
					// session on this process; a reconnect still starting
					// must be superseded, not ignored.
					clientHoldsSession: acpClient.getSessionId() !== null,
					reconnectInFlight: lazyIsReconnectingRef.current(),
				});

				if (decision.kind === "noop") return;

				// This dispatcher only issues switch-agent / new-chat intents,
				// which resolve to swap-idle or recreate-lazy. respawn-lazy and
				// resume come from restart/reload (Slice 3), never here — guard
				// so the decision.agentId access below is type-safe.
				if (
					decision.kind !== "swap-idle" &&
					decision.kind !== "recreate-lazy" &&
					decision.kind !== "recreate-eager"
				) {
					return;
				}

				// recreate-lazy: genuine teardown of an existing
				// session/transcript before rebinding (auto-export first).
				// Set inside the steps below, so held in one object.
				const carried: { messages: typeof messages | null; from: string } = {
					messages: null,
					from: "",
				};
				if (
					decision.kind === "recreate-lazy" ||
					decision.kind === "recreate-eager"
				) {
					const isSwitch = decision.agentId !== session.agentId;
					// Optimistic carry-over, built BEFORE the confirm opens:
					// the user may send while it is visible, and that send must
					// carry the context. Always XML (the target agent hasn't
					// connected yet). In a helper tab (§2) the carry-over is
					// built only after the drop, so a send while the confirm is
					// open goes to the helper without hidden content.
					const buildCarryOver = () => {
						const blocks = buildCarryOverBlocks(
							messages,
							false, // always XML — target agent unknown
						);
						setCarryOverBlocks(blocks);
						carried.messages = [...messages];
						carried.from = activeAgentLabel;
					};
					const completed = await runGuardedSteps(
						[
							// --- No silent data loss guard (Track 2) ---
							async () => {
								// §7: the helper line joins this confirm, or
								// shows on its own when no confirm would.
								const request = decideIntentConfirm({
									kind: isSwitch ? "switch-agent" : "new-chat",
									hasMessages: messages.length > 0,
									workingHelpers,
									canCarryOver: isSwitch,
								});
								if (!request) return;
								if (isSwitch && !attached && messages.length > 0) {
									buildCarryOver();
								}
								const agentName = isSwitch
									? agent
											.getAvailableAgents()
											.find((a) => a.id === decision.agentId)
											?.displayName || decision.agentId
									: undefined;
								const confirmResult = await confirmSessionIntent(
									plugin.app,
									request,
									agentName,
								);
								if (confirmResult === "cancel") {
									// Clear optimistic carry-over on cancel
									setCarryOverBlocks(null);
									return false;
								}
							},
							// §2 The helper branch: leave the helper, then go on
							// as in any tab on the tab's own process.
							() => {
								if (!attached) return;
								departHelperRef.current(true);
								guard.rebase();
								if (isSwitch && messages.length > 0) buildCarryOver();
							},
							async () => {
								if (agent.isSending) await agent.cancelOperation();
							},
							async () => {
								if (messages.length > 0) {
									await autoExportIfEnabled("newChat", messages, session);
								}
							},
							async () => {
								suggestions.mentions.toggleAutoMention(false);
								// [[Pending approvals when a chat clears]] §1: the
								// old session's rows and settles stay out of the
								// new chat from here on.
								agent.clearMessages({ retiring: true });
								sessionHistory.invalidateCache();
								// I210: don't leave the old session running on the
								// same process before the next session/new. I259:
								// delete it first when it was never sent to (agent
								// switch included). Retire is `none` when attached.
								// §7: `respawn` while a helper is linked, and
								// "Stopped ‹N›" when one was working.
								await retirementRef.current?.retire(
									decision.retire,
									{
										closeLiveSession: agent.closeLiveSession,
										respawn: agent.closeSession,
										warn: (message, error) =>
											getLogger().warn(`[I210] ${message}`, error),
										countWorkingHelpers: () =>
											parentHelpersRef.current?.countWorkingHelpers() ?? 0,
										onHelpersStopped: (count) =>
											parentHelpersRef.current?.reportStopped(count),
										hasLinkedHelpers: () =>
											parentHelpersRef.current?.hasLinkedHelpers() ?? false,
										// I470: a load started during the confirm.
										holdsSession: () => clientHoldsSessionToRetire(acpClient),
									},
									unsentDiscard,
								);
							},
						],
						guard,
						(kind) =>
							stopActionRef.current(
								kind,
								isSwitch ? "agentSwitch" : "newChat",
							),
					);
					if (!completed) return;
				}

				// Rebind without creating a session directly. Lazy decisions reset
				// to idle; eager decisions call useLazySession.acquireNow(). Both
				// acquire against decision.agentId,
				// the now-current source of truth (session.agentId).
				// I131: on a real agent switch, re-resolve the working directory
				// for the NEW agent first, so the lazy acquisition launches in
				// that agent's configured cwd (per-agent default → global →
				// vault root) instead of the previous agent's. Mirrors the
				// setAgentCwd call in handleNewChatInDirectory; gated to a real
				// switch so a plain new-chat on the same agent keeps any
				// user-set cwd.
				if (requestedAgentId && requestedAgentId !== session.agentId) {
					setAgentCwd(
						resolveCwdForAgent(
							plugin.settings,
							decision.agentId,
							vaultRoot,
						).dir,
					);
				}
				// I296: keep the agent change and the lazy reset in the same
				// tick. The reset flushes the old chat's pending save, which
				// reads the agent id from the last committed render.
				const droppedMode = agent.setAgentWithoutSession(decision.agentId);
				// I470: a stale start compares against the tab's agent now, not
				// at the next render (initializeAgentForTab).
				tabAgentIdRef.current = decision.agentId;
				// I322: the quick prompt asked for a mode of the old agent. A held
				// prompt goes back to the composer unsent, and the notice says why.
				if (droppedMode) {
					releaseHeldPromptRef.current?.();
					new Notice(
						t("notices.prefixed", {
							message: t("chat.quickPrompts.modeNotKeptAfterSwitch", {
								mode: droppedMode,
							}),
						}),
					);
				}
				if (decision.kind === "recreate-eager") {
					// The card is judged for the chat after this clear (design C § 6).
					void lazyAcquireNowRef.current?.({ clearedChat: true });
				} else {
					lazyResetRef.current?.();
				}
				labelReportedRef.current = false;
				// Persist agent ID for this view (survives Obsidian restart).
				// Before the label reset: both queue tab-list updates that React
				// applies in call order, so the reset's default name ("<agent>
				// HH:MM") reads the NEW agent, not the one being switched away
				// from ([[Session Title in the Chat Header]]).
				onAgentIdChanged?.(decision.agentId);
				onLabelChangeRef.current?.("");

				// After rebind + lazy reset, re-populate the chat view with
				// the carried-over messages so the user sees exactly what
				// the new agent will receive as context. Must be AFTER the
				// lazy reset so the message population doesn't trigger an
				// eager send on the old session.
				const carriedMessages = carried.messages;
				if (carriedMessages && carriedMessages.length > 0) {
					// Show the carried-over conversation as a distinct read-only
					// block (NOT real messages, so first-message semantics are
					// preserved). It persists for the session (user-collapsible)
					// and is delivered to the new agent on the first send.
					setCarriedOver(
						buildCarriedOverPreview(
							carriedMessages,
							carried.from,
						),
					);
				} else {
					// New chat / switch with nothing to carry — drop any stale
					// preview left from a prior switch on this tab.
					setCarriedOver(null);
				}

				// I166: new chat is composer-terminal; the user types next, so
				// return focus to the composer.
				focusAfter("new-chat");
			} catch (error) {
				console.error("[Agent Console] New chat error:", error);
			}
		},
		[
			session,
			session.agentId,
			session.sessionId,
			messages,
			agent.isSending,
			agent.cancelOperation,
			agent.clearMessages,
			agent.setAgentWithoutSession,
			agent.getAvailableAgents,
			agent.setMessagesFromLocal,
			agent.closeLiveSession,
			agent.closeSession,
			autoExportIfEnabled,
			suggestions.mentions.toggleAutoMention,
			sessionHistory.invalidateCache,
			onAgentIdChanged,
			setAgentCwd,
			plugin,
			vaultRoot,
			setCarryOverBlocks,
			session.promptCapabilities,
			activeAgentLabel,
			focusAfter,
			acpClient,
		],
	);

	// ============================================================
	// Sidebar-specific: Header Menu (Obsidian native Menu API)
	// ============================================================
	const handleOpenSettings = useCallback(() => {
		const appWithSettings = plugin.app as unknown as AppWithSettings;
		appWithSettings.setting.open();
		appWithSettings.setting.openTabById(plugin.manifest.id);
	}, [plugin]);

	// I544 P5: the Auto-allow chip's menu. "Show permission requests" turns
	// the global switch off (every covered tab follows on the next request);
	// "Auto-allow settings…" opens the settings tab.
	const autoAllowChipHandlers = useMemo(
		() => ({
			onTurnOff: () => {
				void plugin.settingsService.updateSettings(autoAllowPatch(plugin.settings, false));
			},
			onOpenSettings: handleOpenSettings,
		}),
		[plugin, handleOpenSettings],
	);

	// Deep-link into Obsidian's own updater (Settings → Community plugins) when
	// the "update available" pill is clicked. We hand off to the sanctioned
	// updater rather than self-updating — see the `Agent Console Update Pill
	// Click-Through` spec. The "community-plugins" core tab id was verified
	// against the running Obsidian (app.setting.settingTabs).
	const handleOpenCommunityPlugins = useCallback(() => {
		const appWithSettings = plugin.app as unknown as AppWithSettings;
		appWithSettings.setting.open();
		appWithSettings.setting.openTabById("community-plugins");
	}, [plugin]);

	const handleNewChatInDirectory = useCallback(
		async (directory: string) => {
			try {
				// b3 D6: read when the user picks the folder, so a tab that
				// became a helper tab while the modal was open still opens
				// a new tab.
				if (
					openInNewTabIfHelperTab(
						"newChatInDirectory",
						helperTabEntryPorts(() =>
							onOpenNewChatRef.current?.({
								agentId: session.agentId,
								cwd: directory,
							}),
						),
					)
				) {
					return;
				}
				// [[Agent-Spawned Sessions]] §2: read on entry; checked after
				// every await below.
				const attached = acpClient.isAttached();
				const guard = makeEpochGuard({
					getEpoch: () => acpClient.getAttachEpoch(),
					isAttached: () => acpClient.isAttached(),
				});
				// §7: read before the confirm; 0 in an attached tab.
				const workingHelpers = acpClient.countWorkingHelpers();
				const unsentDiscard = retirementRef.current?.snapshot() ?? KEEP_NO_OWNER;
				const decision = decideSessionIntent({
					intent: "new-chat-in-directory",
					currentAgentId: session.agentId,
					hasSession: !!session.sessionId,
					messageCount: messages.length,
					closesSessions: session.capabilities?.closesSessions ?? false,
					attached,
					hasLinkedHelpers: acpClient.hasLinkedHelpers(),
					clientHoldsSession: acpClient.getSessionId() !== null,
				});
				// new-chat-in-directory always resolves to recreate-eager on the
				// CURRENT agent. (Previously restartSession(undefined, dir) ran
				// createSession(undefined) → the DEFAULT agent, silently dropping
				// the tab's agent. Keeping decision.agentId fixes that.)
				if (decision.kind !== "recreate-eager") return;

				const completed = await runGuardedSteps(
					[
						// §7: no confirm of its own; working helpers ask.
						async () => {
							const request = decideIntentConfirm({
								kind: "stop-helpers",
								hasMessages: messages.length > 0,
								workingHelpers,
								canCarryOver: false,
							});
							if (!request) return;
							const result = await confirmSessionIntent(plugin.app, request);
							if (result === "cancel") return false;
						},
						// §2 The helper branch.
						() => {
							if (!attached) return;
							departHelperRef.current(true);
							guard.rebase();
						},
						async () => {
							if (agent.isSending) await agent.cancelOperation();
						},
						async () => {
							if (messages.length > 0) {
								await autoExportIfEnabled("newChat", messages, session);
							}
						},
						async () => {
							suggestions.mentions.toggleAutoMention(false);
							// [[Pending approvals when a chat clears]] §1.
							agent.clearMessages({ retiring: true });
							setCarriedOver(null);
							// I210: retire the old session on this process first
							// (I259: deleting a never-sent one). §7: `respawn`
							// while a helper is linked.
							await retirementRef.current?.retire(
								decision.retire,
								{
									closeLiveSession: agent.closeLiveSession,
									respawn: agent.closeSession,
									warn: (message, error) =>
										getLogger().warn(`[I210] ${message}`, error),
									countWorkingHelpers: () =>
										parentHelpersRef.current?.countWorkingHelpers() ?? 0,
									onHelpersStopped: (count) =>
										parentHelpersRef.current?.reportStopped(count),
									hasLinkedHelpers: () =>
										parentHelpersRef.current?.hasLinkedHelpers() ?? false,
									holdsSession: () => clientHoldsSessionToRetire(acpClient),
								},
								unsentDiscard,
							);
						},
					],
					guard,
					(kind) => stopActionRef.current(kind, "newChatInDirectory"),
				);
				if (!completed) return;
				// Change cwd, rebind the same agent, then acquire immediately through
				// the sole owner. The override ref covers the pre-render state window.
				setAgentCwd(directory);
				acquisitionCwdOverrideRef.current = directory;
				// I296: same tick as the reset below (see handleNewChatWithPersist).
				agent.setAgentWithoutSession(decision.agentId);
				void lazyAcquireNowRef.current?.({ clearedChat: true });
				sessionHistory.invalidateCache();

				// I166: new-chat-in-directory is composer-terminal (in place,
				// same agent) — the user types next, so return focus.
				focusAfter("new-chat");
			} catch (error) {
				console.error(
					"[Agent Console] New chat in directory error:",
					error,
				);
			}
		},
		[
			messages,
			session,
			autoExportIfEnabled,
			suggestions.mentions.toggleAutoMention,
			agent.isSending,
			agent.cancelOperation,
			agent.clearMessages,
			agent.setAgentWithoutSession,
			agent.closeLiveSession,
			agent.closeSession,
			sessionHistory.invalidateCache,
			focusAfter,
			acpClient,
			plugin,
		],
	);

	const handleShowSidebarMenu = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			const menu = new Menu();
			registerOpenMenu(menu);

			// b3 D6: in a helper tab the agent picks open a new tab, so the
			// section reads "New chat with" and no agent is checked.
			const menuSection = deriveAgentMenuSection({
				helperTab: decideHelperTabAction({
					attachedAsHelper: acpClient.isAttachedAsHelper(),
					spawnedBy: spawnedByRef.current != null,
					readOnly: readOnlyLatchRef.current,
					action: "agentSwitch",
				}).kind === "open_new_tab",
				currentAgentIndex: indexOfCurrentAgent(
					plugin.getAvailableAgents(),
					session.agentId,
				),
			});

			// -- Switch agent section --
			menu.addItem((item: MenuItem) => {
				item.setTitle(t(menuSection.headingKey)).setIsLabel(true);
			});

			// Read the agent list fresh at click time so settings edits (added
			// or renamed custom agents) show without a tab remount — the
			// memoized availableAgents only recomputes on [plugin] (I105).
			const menuAgents = plugin.getAvailableAgents();
			// Mark at most ONE row: the first entry matching the tab's agentId.
			// A duplicate id (custom agent colliding a built-in) can no longer
			// produce two checkmarks; all configured agents stay visible (I105).
			const currentAgentIdx = menuSection.checkedIndex;

			menuAgents.forEach((agent, idx) => {
				menu.addItem((item: MenuItem) => {
					item.setTitle(agent.displayName)
						.setChecked(idx === currentAgentIdx)
						.onClick(() => {
							void handleNewChatWithPersist(agent.id);
						});
				});
			});

			menu.addSeparator();

			// -- Actions section --
			menu.addItem((item: MenuItem) => {
				item.setTitle(t("chat.menu.openNewView"))
					.setIcon("copy-plus")
					.onClick(() => {
						void plugin.openNewChatViewWithAgent(
							plugin.settings.defaultAgentId,
						);
					});
			});

			menu.addItem((item: MenuItem) => {
				const noteKey = menuSection.directoryNoteKey;
				item.setTitle(
					noteKey
						? createFragment((frag) => {
								frag.createDiv({ text: t("chat.menu.newChatInDirectory") });
								frag.createDiv({
									text: t(noteKey),
									cls: "agent-client-menu-item-note",
								});
							})
						: t("chat.menu.newChatInDirectory"),
				)
					.setIcon("folder-open")
					.onClick(() => {
						const modal = new ChangeDirectoryModal(
							plugin.app,
							agentCwd,
							(directory) => {
								void handleNewChatInDirectory(directory);
							},
						);
						modal.open();
					});
			});

			menu.addSeparator();

			menu.addItem((item: MenuItem) => {
				item.setTitle(t("chat.menu.pluginSettings"))
					.setIcon("settings")
					.onClick(() => {
						handleOpenSettings();
					});
			});

			showMenuAtEvent(menu, e);
		},
		[
			session.agentId,
			handleNewChatWithPersist,
			plugin,
			agentCwd,
			handleNewChatInDirectory,
			handleOpenSettings,
			acpClient,
		],
	);

	// ============================================================
	// Effects - Session Lifecycle
	// ============================================================

	// Origin-aware session lifecycle: deliberately fresh tabs acquire once
	// initialize exposes capabilities; restored/read-only tabs wait for typing
	// or send. useLazySession remains the sole session/new owner.
	//
	// Decision #10: Eager initialize for composer affordances — only for a tab
	// that may hold a process (I208). Spawns the agent so slash commands,
	// capabilities and image paste are ready before the user types. Background
	// restored tabs stay process-free until activated; the lazy path still
	// initializes on demand (send/broadcast). The subsequent createSession sees
	// isInitialized()=true and goes straight to newSession.
	// Fires at most once per panel. Re-eager-init on agent swap stays reverted:
	// model/mode dropdowns come from the SESSION (newSession), not initialize()
	// (studio smoke (e), 2026-06-25).
	// Spawn and initialize this tab's agent with its config. Shared by eager
	// initialize and the kept-id reconnect (I209), which must initialize a
	// disconnected client before session/load. `cwd` is the config cwd: the
	// vault for eager init (unchanged), the tab's cwd for a reconnect.
	const initializeAgentForTab = useCallback(
		async (cwd: string, stillCurrent?: () => boolean): Promise<boolean> => {
			// Live tab agent first (updated on switch), mount snapshot as fallback.
			const agentId =
				agent.session.agentId || config?.agent || initialAgentId;
			if (!agentId) return false;
			const {
				findAgentSettings,
				buildAgentConfigWithApiKey,
			} = await import("../services/session-helpers");
			const agentSettings = findAgentSettings(plugin.settings, agentId);
			if (!agentSettings) return false;
			const agentConfig = buildAgentConfigWithApiKey(
				plugin.settings,
				agentSettings,
				agentId,
				cwd,
			);
			await acpClient.initialize(agentConfig);
			// I54: propagate the just-fetched capabilities into session
			// state so image paste works on a fresh tab before connecting.
			// I470: not from a superseded start of another agent (a switch
			// cleared them for the new one).
			if (
				appliesInitCapabilities({
					stillCurrent,
					startedAgentId: acpClient.getCurrentAgentId(),
					tabAgentId: tabAgentIdRef.current,
				})
			) {
				agent.applyInitCapabilities();
			}
			logger.log("[ChatPanel] Initialize complete for:", agentId);
			return true;
		},
		[
			agent.session.agentId,
			agent.applyInitCapabilities,
			config?.agent,
			initialAgentId,
			plugin.settings,
			acpClient,
			logger,
		],
	);

	// Current transcript length for async readers (I209: the reconnect asks
	// "is a transcript on screen NOW", not at mount).
	const messageCountRef = useRef(messages.length);
	messageCountRef.current = messages.length;
	// §11: "is a transcript on screen" ignores system rows; the kept-ID save,
	// the idle-release keep rule and retirement keep counting every message.
	const hasConversationRef = useRef(hasConversation(messages));
	hasConversationRef.current = hasConversation(messages);
	// I459 B3: any user message, with or without sentAt.
	const hasAnyUserMessageRef = useRef(false);
	hasAnyUserMessageRef.current = messages.some((m) => m.role === "user");
	// I526: post-load readers run before React renders the held replay's
	// commit, so the rendered refs alone would read an empty transcript.
	const replayFactsRead = agent.replayFacts;
	const seenAtLoadNow = useCallback(
		() =>
			seenAtLoad(
				{
					hasConversation: hasConversationRef.current,
					hasUserMessage: hasAnyUserMessageRef.current,
				},
				replayFactsRead(),
			),
		[replayFactsRead],
	);

	// I209: a reconnect that starts while an idle release is in flight waits
	// for the old tree to exit (Kiro V2 rejects session/load until then).
	const releaseGateRef = useRef(createReleaseGate());
	// I259: a new session waits only until a release has called disconnect()
	// (after deleting a never-sent session), not for the full tree exit.
	const newSessionGateRef = useRef(createReleaseGate());

	// First-run card gates (design C § 6). Before the spawn gate and the lazy
	// owner, which both read it. Call-time reads go through tabAgentIdRef and
	// messageCountRef, so New chat's clear-then-acquire in one tick is judged
	// on the cleared chat (acquireNow({ clearedChat: true })).
	const firstRunAgentId =
		agent.session.agentId || config?.agent || initialAgentId || "";
	const firstRunGate = useFirstRunTabGate({
		store: plugin.getFirstRunStore(),
		getSettings: () => plugin.settings,
		agentId: firstRunAgentId,
		agentIdRef: tabAgentIdRef,
		messageCount: messages.length,
		messageCountRef,
	});
	const firstRunGateRef = useRef(firstRunGate);
	firstRunGateRef.current = firstRunGate;

	// [[Claude Code sub-agent tabs]] §4 Composer: the read-only latch, keyed
	// by the tab's session ID. Set by an attach with `readOnly` or a record
	// with `subagentOf`; it holds until the session ID changes.
	const { latched: readOnlyLatch, ref: readOnlyLatchRef } = useReadOnlyLatch(
		acpClient,
		restoredSessionId ?? null,
		() => plugin.settingsService.getSavedSessions(),
	);
	// Sub-agent tabs §4: the parent's row for this sub-agent (state, Stop,
	// folder), read on attach and on each row change; never in render.
	const [readOnlyView, setReadOnlyView] = useState<{
		key: string;
		decision: ReturnType<typeof deriveReadOnlyTab>;
		sameFolder: boolean;
	}>({ key: "", decision: { kind: "writable" }, sameFolder: true });
	useEffect(() => {
		const sync = () => {
			const row = acpClient.getParentHelperRow();
			const decision = deriveReadOnlyTab({
				readOnly: readOnlyLatchRef.current,
				attached: acpClient.isAttached(),
				state: row ? deriveHelperRow(row, Date.now()).state : null,
				stoppable: row?.stoppable !== false,
			});
			const sameFolder = row?.sameFolder ?? true;
			const key = JSON.stringify([decision, sameFolder]);
			setReadOnlyView((prev) => (prev.key === key ? prev : { key, decision, sameFolder }));
		};
		return acpClient.onParentHelperRowsChange(sync);
	}, [acpClient, readOnlyLatch]);
	const readOnlyDetachedPort = useCallback(
		() => readOnlyLatchRef.current && !acpClient.isAttached(),
		[acpClient],
	);

	useEagerInitialize({
		// Spawn gate only: liveSession/idle/busy are fed by useIdleRelease,
		// and useEagerInitialize acts on `hold` alone, so "no live session"
		// keeps the I208 spawn rules exact here.
		decision: decideProcessHold({
			isActive: isActive ?? false,
			origin: tabOrigin,
			hasForkSource: !!restoredForkSessionId,
			// b3 §2: a not-live helper open acquires at once.
			helperLoad: !!restoredHelperLoad,
			liveSession: false,
			idleMs: 0,
			busy: [],
			// Nothing starts the missing agent under a card (design C § 6).
			setupNeeded: firstRunGate.setupNeeded,
			// Sub-agent tabs §4: a restored or detached sub-agent tab starts nothing.
			readOnlyDetached: readOnlyLatch && !acpClient.isAttached(),
		}),
		isInitialized: () => acpClient.isInitialized(),
		initialize: async () => {
			await initializeAgentForTab(vaultPath);
		},
		// Non-fatal: lazy path will retry on first keystroke. D3: a failure
		// with a known reason (older kiro-cli without V3) is shown at once,
		// so a fresh tab doesn't sit on "Send a message to connect".
		onError: (e) => {
			if (agent.applyInitFailure(e)) {
				lazyMarkConnectFailedRef.current?.();
				return;
			}
			logger.log("[ChatPanel] Eager initialize failed (non-fatal):", e);
		},
	});

	// Queue-next-message (#82). Runtime-only queue-of-one shared by BOTH the
	// streaming case (send while a turn runs) and the pre-ready case (send
	// while session acquisition is in flight — Decision 9). The composer text
	// is the single source of truth; `isQueued` is never persisted. Declared
	// here (above lazySession + the flush effect + the send wrapper) so those
	// can reference it.
	// Effect handlers depend on handleSendMessage + lazySession (declared
	// below), so they are wired through a ref in the render body once those are
	// in scope (same forward-ref pattern as lazyResetRef).
	const queueEffectsRef = useRef<QueueEffectHandlers>({
		acquire: () => {},
		flushDispatch: () => {},
		clearComposer: () => {},
		cancelTurn: () => {},
	});
	const queue = useQueueOrchestration({
		acquire: () => queueEffectsRef.current.acquire(),
		flushDispatch: (message) =>
			queueEffectsRef.current.flushDispatch(message),
		clearComposer: () => queueEffectsRef.current.clearComposer(),
		cancelTurn: () => queueEffectsRef.current.cancelTurn(),
	});

	// D2: the engine of the session this tab holds, for tab persistence
	// (none for a non-Kiro agent, I250). See useKeptKiroEngine.
	const keptKiroEngineRef = useKeptKiroEngine(restoredKiroEngine, {
		sessionId: agent.session.sessionId,
		kiroCli: agent.session.kiroCli,
		kiroEngine: agent.session.kiroEngine,
	});

	// §2 Adopt: the slice of the tab's client the lazy owner reads.
	const helperAdoptPort = useMemo(
		() => ({
			isAttached: () => acpClient.isAttached(),
			getEpoch: () => acpClient.getAttachEpoch(),
			deliverAdoptQueue: (epoch: number) => acpClient.deliverAdoptQueue(epoch),
		}),
		[acpClient],
	);

	const lazySession = useLazySession({
		// Sub-agent tabs §5 Never acquire.
		readOnlyDetached: readOnlyDetachedPort,
		// Restored sessionId from tab persistence. When non-null, the
		// hook calls loadExistingSession on first keystroke instead of
		// acquireNewSession.
		restoredSessionId: restoredSessionId ?? null,
		// Track C: when set, acquisition forks a NEW branch from this id
		// instead of loading/creating (restore/fork-in-new-tab).
		forkFromSessionId: restoredForkSessionId ?? null,
		// Deliberately fresh tabs and forks acquire as soon as initialize has
		// supplied capabilities. Restored/read-only tabs stay lazy.
		eagerAcquire:
			(tabOrigin === "fresh" ||
				!!restoredForkSessionId ||
				!!restoredHelperLoad) &&
			!!session.capabilities &&
			// [[Agent-Spawned Sessions]] §2 Opening: an attached tab adopts.
			!acpClient.isAttached(),
		// First-run card (design C § 6): every acquisition but Try anyway.
		canStart: firstRunGate.canStart,
		// §2 Adopt: deliver a helper's held items after an ok load.
		attached: helperAdoptPort,
		onQueueDropped: (count: number) =>
			agent.appendSystemNote(
				"queue_dropped",
				// I420 part 1: a reopened chat that joined isn't a helper.
				queueDroppedText(acpClient.isAttachedAsHelper(), count),
			),
		onAttachedFailure: () =>
			// Sub-agent tabs §2: a read-only tab shows its not-running hint.
			!readOnlyLatchRef.current &&
			agent.appendSystemNote(
				"attach_failed",
				t("chat.messages.helperAttachFailed"),
			),
		// §2 Opening: a superseded load's replay suppression goes off now.
		onAcquisitionSuperseded: () => agent.setIgnoreUpdates(false),

		acquireNewSession: useCallback(async () => {
			try {
				// I259: never start session/new on a process an idle release
				// is about to kill.
				await newSessionGateRef.current.wait();
				// Source of truth is the LIVE tab agent (session.agentId,
				// updated on switch via setAgentWithoutSession). The mount-time
				// config?.agent / initialAgentId snapshot is intentionally NOT
				// consulted — reading it was the original clobber (acquisition
				// used the frozen default agent after a switch). D1/D3.
				const effectiveAgent = selectAcquisitionAgent(
					agent.session.agentId,
					undefined,
				);
				logger.log(
					"[Lazy] Acquiring new session for agent:",
					effectiveAgent,
				);
				// No reuse-guard here: acquireNewSession ALWAYS creates a fresh
				// session. The old I53 `existingSid` reuse-guard read a stale
				// agent.session.sessionId and, on Restart agent (closeSession +
				// acquireNow), short-circuited to the just-closed session — the
				// agent never respawned and the tab hung on "Connecting" (studio
				// smoke (g), 2026-06-25; see restart-respawn-fresh.test.ts). The
				// original eager+lazy double-session/new the guard protected
				// against was removed when switch/new-chat moved onto the lazy
				// owner, so the guard is now redundant and was actively harmful.
				// I55: use the sessionId RETURNED by createSession instead
				// of reading agent.session.sessionId from a stale closure.
				// The setState inside createSession has not propagated to
				// this closure's `agent` reference yet, so the old read
				// returned null and left the message stuck in "Sending…".
				const overrideCwd =
					acquisitionCwdOverrideRef.current ?? undefined;
				acquisitionCwdOverrideRef.current = null;
				const sid = await agent.createSession(
					effectiveAgent,
					overrideCwd,
				);
				if (!sid) {
					return {
						ok: false as const,
						error: new Error(
							"Session creation produced no sessionId",
						),
					};
				}
				return { ok: true as const, sessionId: sid };
			} catch (err) {
				return {
					ok: false as const,
					error: err instanceof Error ? err : new Error(String(err)),
				};
			}
		}, [agent.createSession, agent.session.agentId, logger]),

		loadExistingSession: useCallback(
			async (sessionId: string, stillCurrent: () => boolean) => {
				logger.log("[Lazy] Loading existing session:", sessionId);
				await releaseGateRef.current.wait();
				// D2: the engine this chat last ran on — the session record
				// (written per turn) first, then the tab's own value. Both read
				// through the one validator.
				const record = plugin.settingsService
					.getSavedSessions()
					.find((s) => s.sessionId === sessionId);
				const storedEngine = resolveStoredSessionEngine({
					recordEngine: parseSessionEngine(record?.kiroEngine, (raw) =>
						logger.warn("[Lazy] Dropped invalid Kiro engine on record:", raw),
					),
					tabEngine: restoredKiroEngine,
				});
				// b3 §2: the first load of a not-live helper open renders the
				// replay and holds the record as the fallback.
				const helperLoad = helperRecordLoadRef.current;
				helperRecordLoadRef.current = null;
				// I470: a reset while this waited at the release gate.
				if (!stillCurrent()) {
					return {
						ok: false as const,
						failure: "superseded" as const,
						error: new Error(`Reconnect of ${sessionId} superseded by a reset`),
					};
				}
				// I459 B4: the saved briefing (or this device's recompose).
				const offeredSystemPrompt = agent.systemPromptForReconnect(
					sessionId,
					agentCwd,
				);
				// I209: one seam for every kept-id reconnect (restored tab or
				// released tab): initialize a disconnected client first, prefer
				// resume where advertised, then load.
				// I526: the load's replay is history, committed once when the
				// load settles (success or failure), not painted per frame.
				const result = await reconnectHoldingReplay(agent, () =>
					reconnectExistingSession({
						sessionId,
						cwd: agentCwd,
						client: acpClient,
						initialize: async () => {
							try {
								if (!(await initializeAgentForTab(agentCwd, stillCurrent))) {
									throw new Error("No agent configured for this tab");
								}
							} catch (e) {
								// I302: clear the old process's fallback (and show a
								// startup error's reason, as eager init does).
								// I470: not on a tab a reset already moved on.
								if (stillCurrent()) agent.applyInitFailure(e);
								throw e;
							}
						},
						// Suppress the agent's replay only when a transcript is on
						// screen; otherwise let it through (I43 #12). Read now, not
						// from the mount snapshot (I209: a fresh tab that released
						// has messages but no restoredMessages).
						// I526: the held replay counts (harmless here: the facts reset
						// when the hold opened, just before this pre-load read).
						haveLocalHistory: () => seenAtLoadNow().hasConversation,
						// I282: without a record, opening the row is the import, so
						// a load that replays nothing is empty.
						hasLocalRecord: () => sessionHistory.getRecordId() !== null,
						// I280: a new attempt ends an earlier failure.
						onAttemptStart: agent.clearError,
						// b3 §2 step 4: the replay renders from an empty transcript
						// (a retry drops the failure row), and the record's
						// helperStale value is noted for this tab's saves.
						onAttachedReplay: () => {
							// [[Claude Code sub-agent tabs]] §2: a sub-agent the agent
							// restored after a restart keeps its saved chat: flush the
							// pending save, then block every transcript write.
							if (
								applyMirrorOpen({
									mirror: acpClient.getAttachedTraits()?.transcript === "mirror",
									record:
										findSessionRecord(plugin.settingsService.getSavedSessions(), {
											by: "sessionId",
											id: sessionId,
										}) ?? null,
									facts: acpClient.getMirrorHistoryFacts(),
									saveBlocked: saveBlockedRef,
									setOpenSaves: (saves) => acpClient.setMirrorOpenSaves(saves),
									flush: () => void flushSessionSaveRef.current(),
									clearMessages: agent.clearMessages,
									appendNote: (text) => agent.appendSystemNote("subagent_continued", text),
								}) === "blocked"
							) {
								return;
							}
							agent.clearMessages();
							sessionHistory.noteReplayStale(
								sessionId,
								record?.helperStale ?? 0,
							);
						},
						onResumeError: (e) =>
							logger.log("[Lazy] resume failed, trying load:", e),
						onLoaded: (r) =>
							void agent.updateSessionFromLoad(
								r.sessionId,
								r.modes,
								r.models,
								r.configOptions,
								agent.settleSystemPrompt({
									kind: "load",
									offered: offeredSystemPrompt,
									result: r,
									// I526: onLoaded runs while the replay is still held.
									hasAnyUserMessage: seenAtLoadNow().hasUserMessage,
								}),
								// I502: a reset during the re-apply supersedes it.
								stillCurrent,
							),
						systemPrompt:
							offeredSystemPrompt.kind === "none"
								? undefined
								: offeredSystemPrompt.value.text,
						setIgnoreUpdates: agent.setIgnoreUpdates,
						stillCurrent,
						storedEngine,
						helperRecordLoad: helperLoad
							? {
									held: helperLoad.held,
									onReplayStart: () =>
										sessionHistory.noteReplayStale(
											sessionId,
											record?.helperStale ?? 0,
										),
									showRecord: (held) => agent.setMessagesFromLocal(held),
								}
							: undefined,
					}),
				);
				if (!result.ok && result.failure === "superseded") {
					logger.log("[Lazy] reconnect superseded by a reset:", sessionId);
				} else if (!result.ok) {
					logger.log(
						"[Lazy] loadSession failed, falling through to new session:",
						result.error,
					);
				}
				return result;
			},
			[
				agent.clearError,
				agent.applyInitFailure,
				initializeAgentForTab,
				acpClient,
				agentCwd,
				plugin.settingsService,
				restoredKiroEngine,
				agent.updateSessionFromLoad,
				agent.systemPromptForReconnect,
				agent.settleSystemPrompt,
				agent.setIgnoreUpdates,
				agent.setMessagesFromLocal,
				agent.beginReplayHold,
				seenAtLoadNow,
				sessionHistory.getRecordId,
				sessionHistory.noteReplayStale,
				logger,
			],
		),

		// Track C (RC-2) — agent-agnostic fork for a tab opened via Session
		// History "fork". `session/fork`-capable agents branch server-side
		// (context retained); others get a LOCAL branch (a fresh session seeded
		// with the transcript — the agent has no server-side history, so we
		// flag `lossy` and the disk-only-restore notice is shown). The branch
		// is persisted to history immediately so it appears + is renamable
		// before the first send.
		forkExistingSession: useCallback(
			async (originalSessionId: string) => {
				const agentId = session.agentId;
				let newId: string;
				let lossy = false;
				try {
					// I251: a reload restarts the agent before acquiring, and
					// `forkSession` needs a live connection.
					const { serverForks } = await prepareForkAcquisition({
						client: acpClient,
						initialize: () => initializeAgentForTab(agentCwd),
						applyInitFailure: agent.applyInitFailure,
						knownCapabilities: session.capabilities,
						// [[Claude Code sub-agent tabs]] §5: the agent can't fork a
						// sub-agent, so its fork is a local branch.
						sourceIsSubagent: !!findSessionRecord(
							plugin.settingsService.getSavedSessions(),
							{ by: "sessionId", id: originalSessionId },
						)?.subagentOf,
					});
					if (serverForks) {
						// I459 B4: the fork carries the source session's briefing.
						const offered = agent.systemPromptForReconnect(
							originalSessionId,
							agentCwd,
						);
						const result =
							offered.kind === "none"
								? await acpClient.forkSession(originalSessionId, agentCwd)
								: await acpClient.forkSession(originalSessionId, agentCwd, {
										systemPrompt: offered.value.text,
									});
						void agent.updateSessionFromLoad(
							result.sessionId,
							result.modes,
							result.models,
							result.configOptions,
							agent.settleSystemPrompt({
								kind: "fork",
								offered,
								result,
								hasAnyUserMessage: hasAnyUserMessageRef.current,
							}),
						);
						newId = result.sessionId;
					} else {
						const sid = await agent.createSession(agentId);
						if (!sid) {
							return {
								ok: false as const,
								error: new Error(
									"Fork (local branch) produced no sessionId",
								),
							};
						}
						newId = sid;
						lossy = true;
					}
				} catch (err) {
					return {
						ok: false as const,
						error:
							err instanceof Error ? err : new Error(String(err)),
					};
				}

				// Persist the branch to history through the SINGLE WRITER
				// (useSessionHistory.saveSessionMessages → SessionStore) — NEVER
				// a direct settingsService.saveSession, which would race the
				// turn-end save and clobber the title (the 723f868 bug; see
				// learned/skill-rules § single writer of record). The explicit
				// fork title is passed as suggestedTitle so it is set on create
				// and preserved across later no-title turn-end saves (forks get
				// no AI title; deriveSessionRecordTitle keeps the existing one).
				void sessionHistory.saveSessionMessages(
					newId,
					restoredMessages ?? [],
					restoredContextNotes ?? undefined,
					restoredForkTitle ??
						t("chat.tabs.forkPrefix", {
							label: t("chat.tabs.sessionFallback"),
						}),
				);
				// Invalidate the session-list cache so reopening Session History
				// re-fetches and shows the new branch. The 5-min cache was
				// populated when the modal was opened to fork, so without this
				// the reopened modal returns the stale pre-fork list (the old
				// forkSession called invalidateCache; the orchestration dropped
				// it).
				sessionHistory.invalidateCache();
				return { ok: true as const, sessionId: newId, lossy };
			},
			[
				session.agentId,
				session.capabilities,
				acpClient,
				agentCwd,
				initializeAgentForTab,
				agent.applyInitFailure,
				agent.createSession,
				agent.updateSessionFromLoad,
				agent.systemPromptForReconnect,
				agent.settleSystemPrompt,
				sessionHistory.saveSessionMessages,
				sessionHistory.invalidateCache,
				restoredMessages,
				restoredContextNotes,
				restoredForkTitle,
			],
		),

		// I246: every fallback to a new session (failed load, engine change,
		// soft reload that started fresh, local fork branch) arms the on-screen
		// transcript for the next send, before the tab goes ready so a held
		// message's connect-flush carries it. A reset (New chat, switch) drops
		// an armed transcript that was never sent.
		// I269: the history record follows the chat to its new agent
		// session before the tab goes ready, so it stays one record.
		onSessionFallback: useCallback(
			(reason: SessionFallbackReason, sessionId: string) => {
				// §2 detached rule: the user started a new session here.
				if (!acpClient.isAttached()) departHelperRef.current(false);
				sessionHistory.rebindRecord(
					sessionId,
					acpClient.getInitializeResult()?.kiroEngine,
				);
				armFallbackCarryOver(reason);
			},
			[sessionHistory.rebindRecord, acpClient, armFallbackCarryOver],
		),
		// A reset starts a new chat: drop the armed transcript and the record.
		onReset: useCallback(() => {
			// §2 detached rule: a detached helper tab moved on (New chat, agent
			// switch, hard reload). An attached tab's branch runs its own.
			if (!acpClient.isAttached()) departHelperRef.current(false);
			// I470: a helper record armed at mount belongs to the old chat.
			helperRecordLoadRef.current = null;
			clearFallbackCarryOver();
			sessionHistory.resetRecordBinding();
			// I433: the tab no longer holds its old chat, in the client (an
			// agent switch keeps the old process) or in the view's maps.
			releaseSessionHoldOnReset({
				client: acpClient,
				onSessionReset: onSessionResetRef.current,
			});
		}, [clearFallbackCarryOver, sessionHistory.resetRecordBinding, acpClient]),

		// I282: an Agent-view row with no local record (the I269 binding)
		// and nothing on screen has no transcript to carry over, so a failed
		// load says the session is gone instead of falling back.
		hasLocalRecord: () => sessionHistory.getRecordId() !== null,
		// I526: read after the load, before React renders its held commit.
		haveLocalHistory: () => seenAtLoadNow().hasConversation,

		sendPrompt: useCallback(async () => {
			// Queue flush is owned by ChatPanel's connect-flush effect
			// (below) — not by the hook's internal sendPrompt. Owning
			// the flush at the ChatPanel level lets us read
			// agent.session.sessionId from a post-render closure when
			// the user message threads through handleSendMessage.
		}, []),
	});

	// Wire the forward ref so the (earlier-declared) switch/new-chat dispatcher
	// can reset the lazy machine to idle. lazySession.reset is a stable
	// useCallback identity, so reassigning each render is a no-op cost.
	lazyResetRef.current = lazySession.reset;
	lazyAcquireNowRef.current = lazySession.acquireNow;
	// [[Agent-Spawned Sessions]] §2: the tab leaves its helper.
	departHelperRef.current = (attached) => {
		departFromHelperRef(helperIdRef, attached, {
			lazyReset: lazySession.reset,
			unbindSessionId: agent.unbindSessionId,
			// b3 D4: only a §8-attached tab still drops in place (D6).
			drop: () =>
				dropAttachmentRaisingStale({
					getAttachedHelperId: () => acpClient.getAttachedHelperId(),
					disconnect: () => acpClient.disconnect(),
					hasHelperOf: (id) =>
						findSessionRecord(plugin.settingsService.getSavedSessions(), {
							by: "sessionId",
							id,
						})?.helperOf !== undefined,
					markHelperStale: (id) =>
						plugin.settingsService.sessionStore.markHelperStale(id),
					warn: (message, error) => getLogger().warn(message, error),
				}),
			forgetSessionId: (id) => acpClient.forgetSessionId(id),
			clearFromView: (id) => onHelperDepartedRef.current?.(id),
			clearStatus: () => setHelperStatus(null),
		});
	};
	stopActionRef.current = (kind, action) =>
		writeActionStopped(kind, action, {
			appendRow: agent.appendSystemNote,
			clearCarryOver: () => {
				setCarryOverBlocks(null);
				setCarriedOver(null);
			},
		});
	helperTabRef.current = {
		isAttached: () => acpClient.isAttached(),
		getEpoch: () => acpClient.getAttachEpoch(),
		helperId: () => acpClient.getAttachedHelperId(),
		isHelperTab: () => spawnedByRef.current != null,
		adoptNow: (id) => void lazySession.adoptNow(id),
		refuseHardReload: () =>
			new Notice(t("notices.hardReloadHelperTab")),
		stopAction: (kind, action) => stopActionRef.current(kind, action),
	};
	// Attaching a file is intent, like a keystroke: start connecting now so a
	// picked image can go inline (Attachment Button spec). Read through refs so
	// the callback is stable and InputArea's attach handlers aren't rebuilt on
	// every keystroke.
	const attachIntentRef = useRef(() => {});
	attachIntentRef.current = () => {
		idleRelease.noteActivity();
		lazySession.onAttachIntent();
	};
	const handleAttachIntent = useCallback(() => attachIntentRef.current(), []);
	lazyReloadNowRef.current = lazySession.reloadNow;
	lazyWakeNowRef.current = lazySession.wakeNow;
	lazyIsAcquisitionPendingRef.current = lazySession.isAcquisitionPending;
	lazyIsReconnectingRef.current = lazySession.isReconnecting;
	// Same fallback initializeAgentForTab uses (live tab agent, then mount).
	tabAgentIdRef.current =
		agent.session.agentId || config?.agent || initialAgentId || "";
	lazyMarkConnectFailedRef.current = lazySession.markConnectFailed;
	lazyContinuesSessionRef.current = lazySession.continuesExistingSession;

	// Wire the queue-orchestration effect handlers now that handleSendMessage and
	// lazySession are in scope. flushDispatch is ALWAYS the raw send — the
	// reducer's flushDispatch effect carries no dispatch choice, so the
	// re-enqueuing wrapper can never be wired into a flush (closes Q4).
	queueEffectsRef.current = {
		acquire: () => lazySession.onSendClick(""),
		// A detached (button) send attaches no note references
		// ([[Wikilink Note References in the Composer]]).
		flushDispatch: (message) =>
			void handleSendMessage(
				message.content,
				message.attachments,
				flushSendOptions(message),
			),
		clearComposer: () => {
			setInputValue("");
			setAttachedFiles([]);
		},
		// #81: steer cancels the live turn via the RAW stop (NOT the
		// cancel-flag wrapper). handleStopGeneration awaits the FULL cancel
		// (discardPendingTurn → session/cancel → clearPendingUpdates); only once
		// it resolves do we dispatch `steerCancelSettled` to flush the redirect.
		// Flushing on the earlier turn-end edge would race clearPendingUpdates,
		// which would clobber the redirect turn's isSending back to false
		// (no working animation / no Stop — I165). This is the genuine
		// settle-before-send (Q1).
		cancelTurn: () => {
			void handleStopGeneration({ suppressRestore: true }).then(() => {
				queue.dispatch({ type: "steerCancelSettled" });
			});
		},
	};

	// Connect-flush effect (#82 Decision 9): when session acquisition completes
	// — the (connecting|idle)→ready transition — flush the pending queued
	// message through the normal send path. Keyed on the transition (not
	// "ready && !sending") so it stays disjoint from the turn-end flush: a turn
	// ending is busy→ready, owned by the gated turn-end flush, so this never
	// double-fires nor bypasses the hold-on-error/cancel gate. The
	// ready+sessionId guard is the I69 invariant (sessionId must be committed
	// before handleSendMessage reads it).
	// Connect-flush (#82 Decision 9 + I103 fix): dispatch acquisitionComplete
	// when acquisition completes. `decideConnectFlush` handles the restored/
	// loadSession path where agent.session.sessionId commits a render AFTER
	// lazySession.state becomes "ready" — it arms an await flag on the
	// acquisition edge and fires once the sessionId lands. Stays disjoint from
	// the turn-end flush (busy->ready never arms the flag; leaving `ready`
	// clears it), so it can't double-fire.
	const prevLazyStateRef = useRef<string>(lazySession.state);
	const awaitingSessionIdRef = useRef(false);
	useEffect(() => {
		const decision = decideConnectFlush({
			prevState: prevLazyStateRef.current,
			state: lazySession.state,
			hasSessionId: !!agent.session.sessionId,
			awaitingSessionId: awaitingSessionIdRef.current,
		});
		prevLazyStateRef.current = lazySession.state;
		awaitingSessionIdRef.current = decision.awaitingSessionId;
		if (decision.dispatchAcquisitionComplete) {
			queue.dispatch({
				type: "acquisitionComplete",
				hasSessionId: true,
				modeUnmet: !!agent.session.unmetModeRequest,
			});
		}
		// A2UI-I08: acquisition failed outright. The reducer releases a held
		// detached action (a surface click has no composer text to retry from,
		// so holding it would strand the surface pending with the composer
		// blocked); a held composer message still holds per Decision 5.
		if (decision.dispatchAcquisitionFailed) {
			queue.dispatch({ type: "acquisitionFailed" });
		}
	}, [
		lazySession.state,
		agent.session.sessionId,
		agent.session.unmetModeRequest,
		queue.dispatch,
	]);

	// I231: a mode change is persistence-relevant (restored tabs reconnect in
	// their own mode), so nudge the debounced tab save the same way a draft
	// edit does.
	const currentModeId = readSessionModes(agent.session)?.current.id ?? "";
	const lastSavedModeRef = useRef(currentModeId);
	// I544 P3: the facts a Kiro approval card reads; changes only with the
	// launch engine or the default-agent state, so rows don't re-render.
	const kiroAskHintEngine = agent.session.kiroEngine;
	const kiroAskHintOnDefault = deriveKiroAskHintTab({ modeId: currentModeId }).onDefaultAgent;
	// I544 P5: Auto-allow's state for this tab (the chip's), so a card's
	// "turn on Auto-allow" clause follows a flip; changes only on a flip.
	const kiroAskHintAutoAllowOn = autoAllowChip.show;
	const kiroAskHintTab = useMemo(
		() =>
			deriveKiroAskHintTab({
				kiroEngine: kiroAskHintEngine,
				modeId: currentModeId,
				autoAllowOn: kiroAskHintAutoAllowOn,
			}),
		// The default-agent fact, not the mode id, decides the value.
		[kiroAskHintEngine, kiroAskHintOnDefault, kiroAskHintAutoAllowOn],
	);
	useEffect(() => {
		if (lastSavedModeRef.current === currentModeId) return;
		lastSavedModeRef.current = currentModeId;
		onDraftChange?.();
	}, [currentModeId, onDraftChange]);

	// A quick prompt's mode isn't offered by this tab's new session: say so
	// once. The connect-flush above has already returned the prompt to the
	// composer unsent. Spec: [[Agent Console Quick Prompt Agent and Mode]].
	const unmetModeRequest = agent.session.unmetModeRequest;
	useEffect(() => {
		if (!unmetModeRequest) return;
		new Notice(
			t("notices.prefixed", {
				message: t("chat.quickPrompts.modeNotOffered", {
					mode: unmetModeRequest,
				}),
			}),
		);
	}, [unmetModeRequest]);

	// Send wrapper: ready → handleSendMessage directly. Not-ready → enqueue the
	// message (queue-of-one) and trigger lazy acquisition; the connect-flush
	// effect above sends it once the session is ready. The normal UI routes
	// not-ready sends through handleQueueMessage (no composer clear); this
	// branch is the safety net for direct/broadcast callers.
	const handleSendWithLazyAcquisition = useCallback(
		async (
			content: string,
			attachments?: AttachedFile[],
			options?: TabSendOptions,
		) => {
			const decision = decideTabSend({
				ready: lazySession.state === "ready",
				hasSessionId: Boolean(agent.session.sessionId),
				content,
				attachments,
				options,
			});
			switch (decision.kind) {
				case "send":
					await handleSendMessage(content, attachments, decision.sendOptions);
					return;
				case "hold":
					// Not ready (connecting/idle, or ready one render before the
					// session id lands, I103): the reducer holds the one pending
					// message and triggers acquisition; the connect-flush delivers
					// on ready. A button send stays detached, so the flush attaches
					// nothing and leaves the composer draft alone (I394).
					queue.dispatch({ type: "sendWhilePreReady", message: decision.message });
					return;
			}
		},
		[
			lazySession.state,
			agent.session.sessionId,
			handleSendMessage,
			queue.dispatch,
		],
	);

	// ============================================================
	// Queue Next Message (#82) — handlers
	// ============================================================
	// (the queue adapter is declared earlier, above lazySession.)

	// Queue the composer's current content. Used for BOTH streaming (flushes on
	// turn-end) and pre-ready/connecting (flushes on connect — Decision 9). The
	// composer text stays put (locked by InputArea via isQueued) — it remains
	// the single source of truth. enqueue returning false (queue full) is the
	// queue-of-one guard that blocks a silent 2nd-message overwrite.
	const handleQueueMessage = useCallback(
		(content: string, attachments?: AttachedFile[]) => {
			const trimmed = content.trim();
			if (!trimmed && (attachments?.length ?? 0) === 0) return;
			const message = { content: trimmed, attachments };
			// Live session (ready/busy/permission) → hold, flush on turn-end.
			// No live session (idle/connecting/error) → hold + acquire, flush on
			// connect. Routing by live-session state (not just "ready") keeps a
			// message queued mid-stream (busy) off the acquire path (I109). The
			// reducer enforces queue-of-one.
			queue.dispatch({
				type: decideQueuedSendKind(lazySession.state),
				message,
			});
		},
		[lazySession.state, queue.dispatch],
	);

	// Edit: unlock the composer (clear the queued flag) but KEEP the text so
	// the user can modify it and re-queue on the next send.
	const handleEditQueued = useCallback(() => {
		queue.dispatch({ type: "editQueued" });
	}, [queue.dispatch]);
	releaseHeldPromptRef.current = handleEditQueued;

	// First-run card (design C § 6): record a measured start, and send a
	// message queued before the card appeared back to the composer.
	useFirstRunTabEffects({
		gate: firstRunGate,
		lazyState: lazySession.state,
		agentIdRef: tabAgentIdRef,
		isQueued: queue.isQueued,
		releaseQueued: handleEditQueued,
		onReachedReady: onSessionStarted,
	});

	// Delete: clear the slot AND empty the composer (discard the message).
	// (Edit keeps the text; Delete removes it — the label distinction the user
	// flagged: "Cancel" wrongly implied the text returns to the composer.)
	const handleDeleteQueued = useCallback(() => {
		queue.dispatch({ type: "deleteQueued" });
	}, [queue.dispatch]);

	// Send now: promote the held queued message to a steer. While a turn
	// streams, the reducer flags it `steering` and emits cancelTurn; the
	// redirect flushes on steerCancelSettled (same settle-before-send as #81).
	// With no turn running (held after Stop) it sends immediately.
	const handleSendQueuedNow = useCallback(() => {
		queue.dispatch({ type: "sendQueuedNow", isStreaming: isSending });
	}, [queue.dispatch, isSending]);

	// Steer (#81): interrupt the live turn and redirect. Dispatches
	// steerWhileStreaming — the reducer holds the composer text flagged as a
	// steer and emits cancelTurn (raw stop). The composer stays locked showing
	// the steering banner; on the turn-end the cancel produces, the reducer
	// flushes the held message through the raw send (settle-before-send by
	// construction). Queue-of-one still applies — the resolver only yields
	// "steer" when nothing is queued.
	const handleSteerMessage = useCallback(
		(content: string, attachments?: AttachedFile[]) => {
			const trimmed = content.trim();
			if (!trimmed && (attachments?.length ?? 0) === 0) return;
			queue.dispatch({
				type: "steerWhileStreaming",
				message: { content: trimmed, attachments },
			});
		},
		[queue.dispatch],
	);

	// Mirror the agent's server-session metadata into the local cache on
	// connect (Session History Source Model Decision 1). One session/list of
	// metadata for a listing agent, persisted so the Agent view is non-empty
	// cold and shows its freshness even while disconnected. Best-effort.
	useEffect(() => {
		if (!isSessionReady || !sessionHistory.capabilities.listsSessions)
			return;
		void sessionHistory.syncServerSessionCache();
	}, [
		isSessionReady,
		sessionHistory.capabilities.listsSessions,
		sessionHistory.syncServerSessionCache,
	]);

	// Apply configured model when session is ready
	useEffect(() => {
		if (!config?.model || !isSessionReady) return;

		// Prefer configOptions if available
		if (session.configOptions) {
			const modelOption = session.configOptions.find(
				(o) => o.category === "model",
			);
			if (modelOption && modelOption.currentValue !== config.model) {
				const valueExists = flattenConfigSelectOptions(
					modelOption.options,
				).some((o) => o.value === config.model);
				if (valueExists) {
					logger.log(
						"[ChatPanel] Applying configured model via configOptions:",
						config.model,
					);
					void agent.setConfigOption(modelOption.id, config.model);
				}
			}
			return;
		}

		// Fallback to legacy models
		if (session.models) {
			const modelExists = session.models.availableModels.some(
				(m) => m.modelId === config.model,
			);
			if (modelExists && session.models.currentModelId !== config.model) {
				logger.log(
					"[ChatPanel] Applying configured model:",
					config.model,
				);
				void agent.setModel(config.model);
			}
		}
	}, [
		config?.model,
		isSessionReady,
		session.configOptions,
		session.models,
		agent.setConfigOption,
		agent.setModel,
		logger,
	]);

	// Refs for cleanup (to access latest values in cleanup function)
	const messagesRef = useRef(messages);
	const sessionRef = useRef(session);
	const autoExportRef = useRef(autoExportIfEnabled);
	const closeSessionRef = useRef(agent.closeSession);
	messagesRef.current = messages;
	sessionRef.current = session;
	autoExportRef.current = autoExportIfEnabled;
	closeSessionRef.current = agent.closeSession;

	// Chat Timestamps PR 3: the live status line and running tool-row times.
	// One store per panel, provided to the whole panel; this panel's ticker is
	// its only publisher. The ticker runs only while this tab's turn runs and
	// the tab is visible (an inactive tab renders a placeholder list), and
	// reads the transcript and clocks through refs and stable callbacks.
	const turnActivityStoreRef = useRef<TurnActivityStore | null>(null);
	if (turnActivityStoreRef.current === null) {
		turnActivityStoreRef.current = createTurnActivityStore();
	}
	const turnActivityStore = turnActivityStoreRef.current;
	const getLiveTurnClock = agent.getLiveTurnClock;
	useTurnActivityTicker(isSending && (isActive ?? false), turnActivityStore, () =>
		deriveLiveTurnActivity(
			messagesRef.current,
			getLiveTurnClock(),
			(terminalId) => terminalClientRef.current.getTerminalTiming(terminalId),
			Date.now(),
		),
		agent.hasActivePermission,
	);

	// Persist context notes when they change mid-session (T13 persistence).
	// Refs keep the dep list to notes only — avoids a write on every
	// streamed message update.
	useEffect(() => {
		const sid = sessionRef.current.sessionId;
		if (sid && messagesRef.current.length > 0) {
			void sessionHistory.saveSessionMessages(
				sid,
				messagesRef.current,
				contextNotes.notes,
			);
		}
	}, [contextNotes.notes, sessionHistory.saveSessionMessages]);

	// Cleanup on unmount only - auto-export and close session
	useEffect(() => {
		return () => {
			logger.log("[ChatPanel] Cleanup: auto-export and close session");
			void (async () => {
				try {
					await autoExportRef.current(
						"closeChat",
						messagesRef.current,
						sessionRef.current,
					);
					await closeSessionRef.current();
				} catch (error) {
					logger.error("[ChatPanel] Cleanup error:", error);
				}
			})();
		};
	}, [logger]);

	// ============================================================
	// Effects - Update Check
	// ============================================================
	useEffect(() => {
		plugin
			.checkForUpdates()
			.then(setIsUpdateAvailable)
			.catch((error) => {
				logger.error("Failed to check for updates:", error);
			});
	}, [plugin, logger]);

	// ============================================================
	// Effects - Agent Update Check
	// ============================================================
	useEffect(() => {
		if (!isSessionReady || !session.agentInfo?.name) {
			return;
		}

		checkAgentUpdate(
			session.agentInfo as { name: string; version?: string },
		)
			.then(setAgentUpdateNotification)
			.catch((error) => {
				logger.error("Failed to check agent update:", error);
			});
	}, [isSessionReady, session.agentInfo, logger]);

	// ============================================================
	// Effects - Save Session Messages on Turn End
	// ============================================================
	// Stable refs for the completion-notification onclick handler. The handler
	// is attached to a Notification object and fires outside React (possibly
	// long after the effect ran), so it must read current values via refs
	// rather than the effect's captured closure. viewId is stable per panel,
	// so it can be closed over directly.
	const tabLabelRef = useRef(tabLabel);
	tabLabelRef.current = tabLabel;
	const onSwitchToTabRef = useRef(onSwitchToTab);
	onSwitchToTabRef.current = onSwitchToTab;

	// I52 rounds 8–9: the registry posts this panel's notifications with a
	// fresh tag each, and marks them for removal when the panel unmounts (tab
	// closed); a click on one after that only raises the window.
	const notify = useOwnedNotifications(viewId);
	const prevIsSendingRef = useRef<boolean>(false);

	useEffect(() => {
		const wasSending = prevIsSendingRef.current;
		prevIsSendingRef.current = isSending;

		// Save when turn ends (isSending: true -> false) and has messages
		if (
			wasSending &&
			!isSending &&
			session.sessionId &&
			messages.length > 0
		) {
			void sessionHistory.saveSessionMessages(
				session.sessionId,
				messages,
				contextNotes.notes,
				agent.suggestedTitle ?? undefined,
				{ turnEnded: true },
			);
			logger.log(
				`[ChatPanel] Session messages saved: ${session.sessionId}`,
			);

			// System notification on response completion. The title carries the
			// tab label (which tab finished); a click focuses the owning vault
			// window (I52) AND switches to that tab. The registry gives every
			// notification a fresh tag: reusing the tab id made the OS replace a
			// tab's earlier notification, and the replacement lost its late
			// click (I52 round 9).
			// §3: an engine-started run notifies only when it ended endTurn or
			// unknown, and never in an attached helper tab.
			const close = agent.getTurnClose();
			if (
				shouldNotifySystem({
					visibilityState: activeDocument.visibilityState,
					hasFocus: activeDocument.hasFocus(),
					enabled: settings.enableSystemNotifications,
					...(close ? { turnEnd: close } : {}),
				})
			) {
				const { title, body } = buildCompletionNotificationContent({
					tabLabel: tabLabelRef.current,
					agentLabel: activeAgentLabel,
				});
				notify(title, { body }, () => {
					// Retained Electron fallback for the OS window raise (I52);
					// the sanctioned reveal follows, plus one bounded post-
					// activation re-assert — the macOS activation lands async
					// AFTER this handler, so a single reveal can lose the race
					// (I52 recurrence 2026-07-14).
					focusOwningWindow();
					runNotificationClick({
						tabId: viewId,
						onSwitchToTab: onSwitchToTabRef.current,
						revealOwningLeaf: () => viewHost.revealOwningLeaf(),
						owningWindowHasFocus: () =>
							containerRef.current?.ownerDocument.hasFocus() ??
							false,
						schedule: (fn, ms) => window.setTimeout(fn, ms),
					});
				});
			}
		}
	}, [
		isSending,
		session.sessionId,
		messages,
		sessionHistory.saveSessionMessages,
		agent.suggestedTitle,
		settings.enableSystemNotifications,
		activeAgentLabel,
		logger,
	]);

	// Debounced incremental save so the message tail survives reload/quit
	// even mid-stream or before a turn ends (I48). Extracted to a hook with
	// an unmount-flush + max-wait so a mid-stream reload does not lose the
	// in-flight turn. The turn-end save above is kept for the notification.
	const { flushPending: flushSessionSave } = useDebouncedSessionSave(
		session.sessionId,
		messages,
		contextNotes.notes,
		sessionHistory.saveSessionMessages,
		sessionHistory.registerPendingFlush,
	);
	flushSessionSaveRef.current = flushSessionSave;

	// ============================================================
	// [[Agent-Spawned Sessions]] §2 Attach signal: one path for a new helper
	// tab and a tab attached in place, so the client never changes.
	// ============================================================
	// Set by the detach step; read after React commits its row and turn end.
	const [detachCommitSeq, setDetachCommitSeq] = useState(0);

	// §2 Label and Marking: the helper's roster facts. The status line keeps
	// the last value after a detach (the agent's words, not a state).
	const [helperStatus, setHelperStatus] = useState<string | null>(null);
	const spawnedByRef = useRef(spawnedBy);
	spawnedByRef.current = spawnedBy;
	const agentCwdRef = useRef(agentCwd);
	agentCwdRef.current = agentCwd;
	const applySessionTitleRef = useRef(sessionHistory.applySessionTitle);
	applySessionTitleRef.current = sessionHistory.applySessionTitle;
	const tabLabelIsCustomRef = useRef(tabLabelIsCustom);
	tabLabelIsCustomRef.current = tabLabelIsCustom;
	const applyEngineTitle = useMemo(
		() =>
			makeEngineTitleApplier({
				isHelperTab: () => spawnedByRef.current != null,
				labelIsCustom: () => tabLabelIsCustomRef.current,
				recordMarked: () => {
					const sid = acpClient.getSessionId();
					if (!sid) return false;
					return (
						findSessionRecord(plugin.settingsService.getSavedSessions(), {
							by: "sessionId",
							id: sid,
						})?.titleIsCustom === true
					);
				},
				applyLabel: (title) => onLabelChangeRef.current?.(title),
				applyRecordTitle: (title) => {
					const sid = acpClient.getSessionId();
					if (sid) {
						applySessionTitleRef.current(sid, title, agentCwdRef.current, {
							keepCustom: true,
						});
					}
				},
			}),
		[acpClient, plugin],
	);
	const syncHelperInfoRef = useRef<() => void>(() => {});
	syncHelperInfoRef.current = () => {
		if (!spawnedByRef.current) return;
		const info = acpClient.getHelperInfo?.() ?? null;
		if (!info) return;
		setHelperStatus(info.reportedStatus);
		applyEngineTitle(info.title);
	};
	useEffect(() => {
		if (typeof acpClient.onHelperInfo !== "function") return;
		const unsubInfo = acpClient.onHelperInfo((info) => {
			if (!spawnedByRef.current) return;
			setHelperStatus(info.reportedStatus);
			applyEngineTitle(info.title);
		});
		// A titled session_info_update on the helper's own stream.
		const unsubUpdates = acpClient.onSessionUpdate((update) => {
			if (update.type !== "session_info_update") return;
			if (update.sessionId !== acpClient.getSessionId()) return;
			applyEngineTitle(update.title);
		});
		return () => {
			unsubInfo();
			unsubUpdates();
		};
	}, [acpClient, applyEngineTitle]);
	// I430: one naming for every row and link that names another chat: the
	// tab holding the session, else the chat name rule (its saved title for
	// a chat Agent Console named, else the helper title rule), else the
	// short ID. Reads the client through a ref when it names.
	const nameClientRef = useRef(acpClient);
	nameClientRef.current = acpClient;
	const chatNames = useMemo(
		() =>
			createPanelChatNames({
				settings: plugin.settingsService,
				viewRegistry: {
					findSessionHolder: (id) => plugin.viewRegistry.findSessionHolder(id),
				},
				client: () => nameClientRef.current,
			}),
		[plugin],
	);
	// §4: a notify row names its sender when it is written; so does the
	// §8 working row (I430).
	const setSenderLabelResolver = agent.setSenderLabelResolver;
	useEffect(() => {
		setSenderLabelResolver(chatNames.senderLookups);
		return () => setSenderLabelResolver(null);
	}, [chatNames, setSenderLabelResolver]);
	// b3 delta-2: a tab-less helper's approval line ("Helper ‹title› wants
	// to: …") names it by the same rule, read when the request arrives.
	useEffect(() => {
		if (typeof acpClient.setHelperTitleResolver !== "function") return;
		acpClient.setHelperTitleResolver(createHelperTitleRule(plugin.settingsService));
		return () => acpClient.setHelperTitleResolver(null);
	}, [acpClient, plugin]);
	// An attach in place marks the tab after the attach signal (§2 Marking).
	const spawnedByTabId = spawnedBy?.tabId ?? null;
	useEffect(() => {
		if (spawnedByTabId) syncHelperInfoRef.current();
	}, [spawnedByTabId]);
	const helperAttachChangeRef = useRef<(change: AttachChange) => void>(
		() => {},
	);
	helperAttachChangeRef.current = (change) => {
		if (change.attached) {
			helperIdRef.current = change.helperId;
			// §2: no hidden transcript reaches a helper's prompt.
			setCarryOverBlocks(null);
			setCarriedOver(null);
			runHelperAttach(change, {
				applyInitCapabilities: agent.applyInitCapabilities,
				markStarted: () => {
					const id = tabAgentIdRef.current;
					firstRunGateRef.current.markReachedReady(id);
					onSessionStarted?.(id);
				},
				adoptNow: (id) => void lazySession.adoptNow(id),
				appendRow: agent.appendSystemNote,
				parentLabel: chatNames.nameOf,
				attachedAsHelper: () => acpClient.isAttachedAsHelper(),
				claimRunsInRow: (epoch) => acpClient.claimRunsInRow(epoch),
			});
			syncHelperInfoRef.current();
			return;
		}
		runHelperDetach(change, {
			retired: () => acpClient.isRetired(),
			endTurn: agent.endTurnForDetach,
			lazyDetach: lazySession.detach,
			rearmPicks: agent.rearmPicks,
			appendRow: agent.appendSystemNote,
			releaseHeldMessage: () => queue.dispatch({ type: "respawn" }),
			holdReconnect: () =>
				releaseGateRef.current.hold(acpClient.whenTornDown()),
			commitAfterRender: () => setDetachCommitSeq((n) => n + 1),
			chatName: chatNames.nameOf,
			isReadOnly: () => readOnlyLatchRef.current,
		});
	};
	// I478: this tab's own agent process ended on its own.
	const ownProcessExitRef = useRef<(exit: OwnProcessExit) => void>(() => {});
	ownProcessExitRef.current = (exit) => {
		runOwnProcessExit(
			exit,
			buildOwnProcessExitPorts({
				acpClient,
				lazy: lazySession,
				agent,
				queueRespawn: () => queue.dispatch({ type: "respawn" }),
				holdGate: (until) => releaseGateRef.current.hold(until),
				commitAfterRender: () => setDetachCommitSeq((n) => n + 1),
			}),
		);
	};
	useEffect(() => {
		if (typeof acpClient.onOwnProcessExited !== "function") return;
		return acpClient.onOwnProcessExited((exit) => ownProcessExitRef.current(exit));
	}, [acpClient]);
	// b3 §2 step 6: a request for this helper waits in the parent's area.
	const [helperWaitsInParent, setHelperWaitsInParent] = useState(false);
	useEffect(() => {
		const sync = () => {
			const id = acpClient.getAttachedHelperId();
			setHelperWaitsInParent(id ? acpClient.hasPendingInParent(id) : false);
		};
		sync();
		const offWait = acpClient.onPendingWaitChange(sync);
		const offAttach = acpClient.onAttachChange(sync);
		return () => {
			offWait();
			offAttach();
		};
	}, [acpClient]);
	useEffect(() => {
		const unsubscribe = acpClient.onAttachChange((change) =>
			helperAttachChangeRef.current(change),
		);
		// A helper tab is attached before its panel mounts (§2 Opening).
		replayAttachAtMount(acpClient, (change) => helperAttachChangeRef.current(change));
		return unsubscribe;
	}, [acpClient]);
	// §2 Detaching: the row and the turn end are committed and the turn-end
	// save has run; flush the debounced save while the session ID is still
	// bound, then go disconnected.
	useEffect(() => {
		if (detachCommitSeq === 0) return;
		void flushSessionSave();
		agent.markDetached();
		// Keyed on the detach only: one flush and one state change per detach.
	}, [detachCommitSeq]);

	// ============================================================
	// [[Agent-Spawned Sessions]] §7: helpers on this process
	// ============================================================
	parentHelpersRef.current = {
		countWorkingHelpers: () => acpClient.countWorkingHelpers(),
		reportStopped: (count) =>
			agent.appendSystemNote("helpers_stopped", helpersStoppedHereText(count)),
		hasLinkedHelpers: () => acpClient.hasLinkedHelpers(),
	};
	// An attached tab publishes its active, draft and queued state, so its
	// activity holds the process it runs on.
	const attachedParentSessionId = acpClient.isAttached()
		? acpClient.getAttachedParentSessionId()
		: null;
	const holdActive = isActive ?? false;
	const holdDraft = inputValue.trim() !== "";
	const holdQueued = queue.isQueued;
	useEffect(() => {
		if (!attachedParentSessionId) {
			plugin.helperConnections.remove(viewId);
			return;
		}
		plugin.helperConnections.publish(viewId, attachedParentSessionId, {
			active: holdActive,
			draft: holdDraft,
			queued: holdQueued,
		});
	}, [plugin, viewId, attachedParentSessionId, holdActive, holdDraft, holdQueued]);
	useEffect(
		() => () => plugin.helperConnections.remove(viewId),
		[plugin, viewId],
	);
	// The process-owning tab's `helpers` hold. Read fresh every render; the
	// subscription only re-renders when the fact changes (one boolean), not
	// on every helper row change.
	const readHelpersBusy = (): boolean =>
		deriveHelpersBusy({
			workingHelpers: acpClient.countWorkingHelpers(),
			attachedTabHolding: plugin.helperConnections.isHolding(
				acpClient.isAttached() ? null : acpClient.getSessionId(),
			),
		});
	const readHelpersBusyRef = useRef(readHelpersBusy);
	readHelpersBusyRef.current = readHelpersBusy;
	const [, setHelpersBusy] = useState(false);
	useEffect(() => {
		const update = () => setHelpersBusy(readHelpersBusyRef.current());
		update();
		const offRows = acpClient.onHelperRowsChange(update);
		const offStore = plugin.helperConnections.onChange(update);
		return () => {
			offRows();
			offStore();
		};
	}, [acpClient, plugin]);

	// ============================================================
	// I209: release a background tab's agent process after an hour idle
	// ============================================================
	// Busy signals hold the process (spec § 1). Order matters only for the
	// reported signal; any one holds.
	const idleBusy: BusySignal[] = [];
	if (agent.promptSending || lazySession.state === "busy") idleBusy.push("streaming");
	if (agent.engineTurnLive) idleBusy.push("engineTurn");
	if (agent.hasActivePermission || lazySession.state === "permission")
		idleBusy.push("permission");
	if (queue.isQueued) idleBusy.push("queued");
	if (lazySession.state === "connecting" || lazySession.isAcquisitionPending())
		idleBusy.push("acquiring");
	if (sessionHistory.loading) idleBusy.push("history-loading");
	if (isAiRenaming) idleBusy.push("ai-rename");
	if (acpClient.hasLiveTerminals()) idleBusy.push("terminals");
	if (inputValue.trim() !== "") idleBusy.push("draft");
	if (readHelpersBusy()) idleBusy.push("helpers");

	// Debug-only threshold override for smoke tests, set via the console
	// (`window.__agentConsoleIdleReleaseMs = 60000`). Ignored unless debug mode
	// is on; never a setting (spec: fixed 1 h).
	const idleThresholdOverride = settings.debugMode
		? (window as unknown as { __agentConsoleIdleReleaseMs?: number })
				.__agentConsoleIdleReleaseMs
		: undefined;

	const idleRelease = useIdleRelease({
		isActive: isActive ?? false,
		origin: tabOrigin,
		hasForkSource: !!restoredForkSessionId,
		liveSession: isSessionLive(lazySession.state) && !!agent.session.sessionId,
		// §7: an attached helper tab has no process of its own to release.
		attached: acpClient.isAttached(),
		busy: idleBusy,
		thresholdMs: idleThresholdOverride,
		release: async (recheck) => {
			try {
				const ran = await runIdleRelease({
					// §7: read the client, not the last render's snapshot.
					recheck: () => !acpClient.isAttached() && recheck(),
					flush: flushSessionSave,
					// I237: keep the id only when there is something to resume —
					// a transcript, or an id the lazy owner still holds. Read
					// live: New chat and hard reload clear the owner's kept id
					// but not the mount-time restoredSessionId (I318).
					...idleReleaseDiscardSteps({
						keepSessionId: () =>
							decideKeepSessionId({
								hasMessages: hasMessagesToKeep(messagesRef.current),
								holdsKeptId: lazySession.continuesExistingSession(),
							}),
						retirement: () => retirementRef.current,
						lazyRelease: (keepSessionId) =>
							lazySession.release({ keepSessionId }),
						resetSendAttempt: agent.resetSendAttempt,
					}),
					agentRelease: agent.releaseSession,
					gate: releaseGateRef.current,
					newSessionGate: newSessionGateRef.current,
				});
				if (ran) logger.log("[ChatPanel] Idle release: agent process freed");
			} catch (e) {
				logger.warn("[ChatPanel] Idle release failed:", e);
			}
		},
	});

	// A model / mode / option pick on a released tab reconnects first (I209).
	const applyAfterReconnect = useApplyAfterReconnect({
		released: lazySession.state === "released",
		live: isSessionLive(lazySession.state) && !!agent.session.sessionId,
		reconnect: lazySession.reconnectNow,
	});

	// ============================================================
	// Effects - System Notification on Permission Request
	// ============================================================
	const prevHasActivePermissionRef = useRef<boolean>(false);

	useEffect(() => {
		const wasActive = prevHasActivePermissionRef.current;
		prevHasActivePermissionRef.current = agent.hasActivePermission;

		// Notify when permission transitions from inactive to active
		if (
			!wasActive &&
			agent.hasActivePermission &&
			shouldNotifySystem({
				visibilityState: activeDocument.visibilityState,
				hasFocus: activeDocument.hasFocus(),
				enabled: settings.enableSystemNotifications,
			})
		) {
			// I52: a click focuses the vault window that owns this panel, not
			// Electron's most-recently-active window. The registry assigns a
			// fresh tag (round 9); the startup sweep matches `<tabId>:` tags.
			const permissionBody = t("chat.notifications.permissionBody", {
				agent: activeAgentLabel,
			});
			notify("Agent Console", { body: permissionBody }, () => {
				focusOwningWindow();
				runNotificationClick({
					tabId: viewId,
					// Dispatch to the producing tab — the permission path never
					// had tab dispatch (only completion got it in the reveal-leaf
					// fix); caught by SF-6 smoke 2026-07-14.
					onSwitchToTab: onSwitchToTabRef.current,
					revealOwningLeaf: () => viewHost.revealOwningLeaf(),
					owningWindowHasFocus: () =>
						containerRef.current?.ownerDocument.hasFocus() ?? false,
					schedule: (fn, ms) => window.setTimeout(fn, ms),
				});
			});
		}
	}, [
		agent.hasActivePermission,
		settings.enableSystemNotifications,
		activeAgentLabel,
	]);

	// ============================================================
	// Effects - Tab State & Label Reporting
	// ============================================================
	// The tab icon state is a PURE DERIVATION over the connection lifecycle
	// plus intent signals, not a chain of edge-triggered state-machine
	// transitions. The former approach dropped the busy glyph in two ways:
	//   - `startBusy` was gated on `state === "ready"` at the `isSending`
	//     rising edge, but a lazy tab's first send raises `isSending` while
	//     still "connecting", so busy was never entered — the active tab
	//     showed ● "ready" through the whole streamed reply instead of ◐.
	//   - a mid-turn permission resolve returned the machine to "ready" while
	//     the agent kept working, stranding the tab at ready.
	// `deriveTabState` recomputes every render, so a missed edge can't strand
	// the icon (see resolvers/tab-state.ts + its truth-table test).
	// Tab Attention States: did a turn end while the user wasn't looking?
	// Also the panel root for focus tracking below.
	const containerRef = useRef<HTMLDivElement>(null);
	const unseen = useTabUnseen({
		lastTurnEnd: agent.lastTurnEnd,
		// §3: a turn the engine started doesn't clear the mark.
		isUserSending: agent.promptSending,
		isActive: isActive ?? false,
		containerRef,
		initialUnseen: restoredUnseen,
		// I406: report the mark so ChatView saves it across a reload or restart.
		onUnseenChange,
	});
	// I496: helpers this tab's process runs that are still working. Re-renders
	// on a Helpers tray change; an attached helper tab reads 0.
	const workingHelpers = useWorkingHelperCount(acpClient);
	const tabState = deriveTabState({
		lifecycle: lazySession.state,
		isSending,
		hasActivePermission: agent.hasActivePermission,
		unseen,
		// I292: a restored tab that hasn't woken holds its id while idle, so
		// it shows the moon like a released tab instead of the ready dot.
		hasHeldSession: lazySession.keptSessionId !== null,
		// I316: a failed turn whose banner is still up reads "Last message
		// failed", not "Ready".
		hasFailedTurnBanner: hasFailedTurnBanner(agent.lastTurnEnd, errorInfo),
		// I478: a tab released because its process ended reads "Not connected".
		releaseCause: lazySession.releaseCause,
		// I496: own turn over, helpers still working → "Ready – helpers working".
		workingHelpers,
	});
	useEffect(() => {
		onStateChangeRef.current?.(tabState);
	}, [tabState]);

	// Report label from first user message
	useEffect(() => {
		if (!onLabelChangeRef.current || labelReportedRef.current) return;
		const label = deriveTabLabel(messages);
		if (
			shouldReportInterimLabel({
				alreadyReported: labelReportedRef.current,
				derivedLabel: label,
				titleStrategy: settings.titleStrategy,
			})
		) {
			onLabelChangeRef.current(label as string);
			labelReportedRef.current = true;
		}
	}, [messages]);

	// F03: swap in the agent-suggested title once the head of the first reply
	// resolves a <title>…</title> marker. Routes through the same onLabelChange
	// (custom=false) as the interim prompt-derived label, so setTabLabel's
	// manual-rename guard preserves a user rename (T55) and the title simply
	// replaces the interim otherwise (T52). No marker → suggestedTitle stays
	// null → this never fires, interim is retained (T54). The ref de-dupes
	// repeat fires and resets when the title clears (new chat).
	const lastSuggestedTitleRef = useRef<string | null>(null);
	useEffect(() => {
		const title = agent.suggestedTitle;
		if (!title) {
			lastSuggestedTitleRef.current = null;
			return;
		}
		if (title === lastSuggestedTitleRef.current) return;
		lastSuggestedTitleRef.current = title;
		onLabelChangeRef.current?.(title);
		labelReportedRef.current = true;
	}, [agent.suggestedTitle]);

	// I114: propagate the resolved AI title to the session-history record so
	// the history pane matches the tab label. Routed through the single
	// serialized writer (sessionHistory.applySessionTitle → SessionStore) so it
	// cannot be clobbered by — nor clobber — a concurrent turn-end / debounced
	// save (the stale-snapshot race that defeated the earlier flat hook). The
	// ref de-dupes repeat fires and resets when the title clears (new chat);
	// it no-ops until a sessionId exists, then fires once the id arrives.
	const lastSyncedTitleRef = useRef<string | null>(null);
	useEffect(() => {
		const title = agent.suggestedTitle;
		if (!title) {
			lastSyncedTitleRef.current = null;
			return;
		}
		if (title === lastSyncedTitleRef.current) return;
		const sid = agent.session.sessionId;
		if (!sid) return;
		lastSyncedTitleRef.current = title;
		sessionHistory.applySessionTitle(sid, title, agentCwd);
	}, [
		agent.suggestedTitle,
		agent.session.sessionId,
		agentCwd,
		sessionHistory.applySessionTitle,
	]);

	// Report the session ID that is safe to persist and use for history lookup.
	useEffect(() => {
		// Restored IDs survive while their tabs are inert, and a reconnected live
		// ID supersedes them. A fresh eager session stays runtime-only until its
		// first message: before then there is no saved-session record or transcript
		// for restart to restore, so persisting the ID would create an orphan slice.
		// I209: the persisted side is the lazy owner's kept id, not the mount
		// snapshot — a fresh tab that was released has no live id and a null
		// snapshot, so the snapshot would lose its session across a restart.
		// I236: a kept id from a release is persistable only once the tab has
		// messages; an id restored from disk always is.
		onSessionIdChange?.(
			resolveSessionIdForSave(
				session.sessionId ?? null,
				keptIdForSave(
					lazySession.keptSessionId,
					restoredSessionId ?? null,
					messages.length > 0,
				),
				messages.length > 0,
			),
		);
	}, [
		onSessionIdChange,
		session.sessionId,
		lazySession.keptSessionId,
		restoredSessionId,
		messages.length,
	]);

	// ============================================================
	// Auto-default context crystallizes on FIRST SEND in useChatActions
	// (Decision #26, I68) — not seeded at mount. The provisional dashed pill
	// is derived in ContextStrip from the live active note.
	// ============================================================

	// ============================================================
	// Effects - Workspace Events (Hotkeys)
	// ============================================================

	// I74: grab/ungrab the active editor note (active-note-scoped membership toggle).
	const handleToggleActiveNoteGrab = useCallback(() => {
		const path = selectionTracker.activeNotePath;
		// Count the provisional auto-default pill as present so a fresh
		// session's first press removes it instead of committing it (I74).
		const provisionalPath = computeProvisionalPath({
			settingOn: settings.activeNoteAsDefaultContext,
			suppressed: autoDefaultSuppressed,
			messageCount: messages.length,
			activeNotePath: path,
			committed: contextNotes.notes,
		});
		const action = decideGrabToggle({
			activeNotePath: path,
			activeNoteName: selectionTracker.activeNoteName,
			committed: contextNotes.notes,
			provisionalPath,
		});
		if (action.kind === "grab") {
			contextNotes.add(action.path, "user");
		} else if (action.kind === "ungrab") {
			contextNotes.remove(action.path);
			// Ungrab also suppresses the per-chat auto-default so it sticks.
			setAutoDefaultSuppressed(true);
		}
		new Notice(action.notice);
	}, [
		selectionTracker.activeNotePath,
		selectionTracker.activeNoteName,
		contextNotes,
		settings.activeNoteAsDefaultContext,
		autoDefaultSuppressed,
		messages.length,
		setAutoDefaultSuppressed,
	]);
	const handleToggleActiveNoteGrabRef = useRef(handleToggleActiveNoteGrab);
	handleToggleActiveNoteGrabRef.current = handleToggleActiveNoteGrab;

	// Refs for workspace event handlers (avoids re-registering on every render)
	const handleNewChatWithPersistRef = useRef(handleNewChatWithPersist);
	// I546 D2: with several approvals waiting the commands answer nothing;
	// scroll to the one that has waited longest and ask the user to choose.
	const showPermissionCommandResult = useCallback((result: PermissionCommandResult) => {
		const { notice, scrollTo } = permissionCommandFeedback(result);
		if (scrollTo !== null) setReviewTarget({ toolCallId: scrollTo, nonce: Date.now() });
		if (notice !== null) {
			const text = "count" in notice ? t(notice.key, { count: notice.count }) : t(notice.key);
			new Notice(text);
		}
	}, []);
	const approveActivePermissionRef = useRef(agent.approveActivePermission);
	const rejectActivePermissionRef = useRef(agent.rejectActivePermission);
	const handleStopGenerationRef = useRef(handleStopGeneration);
	const handleExportChatRef = useRef(handleExportChat);
	// Degrade a queued message to a preserved draft on reload (soft = resume,
	// hard = respawn) so it does NOT flush into the just-reloaded session, which
	// isn't prompt-ready yet (I103/(l): the agent returns "Session not found").
	// The queue adapter is in scope here, so no forward ref is needed.
	const handleReloadWithQueue = useCallback(
		(hard: boolean) =>
			// [[Agent-Spawned Sessions]] §2: a queued send stays queued in a
			// helper tab; b4 Decision 27: a hard reload in a detached helper
			// tab opens a new tab. §7 asks first with a working helper.
			runReloadWithQueue(hard, {
				isAttached: () => acpClient.isAttached(),
				isHelperTab: () => spawnedByRef.current != null,
				refuseHardReload: () => new Notice(t("notices.hardReloadHelperTab")),
				isReadOnly: () => readOnlyLatchRef.current,
				refuseReadOnlyReload: () => new Notice(t("notices.reloadSubagentTab")),
				openNewTab: () => {
					openInNewTabIfHelperTab(
						"hardReload",
						helperTabEntryPorts(() =>
							onOpenNewChatRef.current?.({ agentId: session.agentId }),
						),
					);
				},
				countWorkingHelpers: () => acpClient.countWorkingHelpers(),
				messageCount: () => messagesRef.current.length,
				confirm: (request) =>
					confirmSessionIntent(
						plugin.app,
						request,
						session.agentDisplayName || session.agentId,
					),
				dispatchQueue: (action) => queue.dispatch(action),
				reload: (h, opts) => handleReload(h, opts),
			}),
		[queue.dispatch, handleReload, acpClient, plugin, session, helperTabEntryPorts],
	);
	const handleReloadRef = useRef(handleReloadWithQueue);
	handleNewChatWithPersistRef.current = handleNewChatWithPersist;
	approveActivePermissionRef.current = agent.approveActivePermission;
	rejectActivePermissionRef.current = agent.rejectActivePermission;
	handleStopGenerationRef.current = handleStopGeneration;
	handleExportChatRef.current = handleExportChat;
	handleReloadRef.current = handleReloadWithQueue;

	useEffect(() => {
		const workspace = plugin.app.workspace;
		const ws = workspace as unknown as {
			on: (
				name: string,
				callback: (...args: never[]) => void,
			) => ReturnType<typeof workspace.on>;
		};

		const refs = [
			// Toggle active note in context: grab / ungrab (I74)
			ws.on(
				"agent-console:toggle-auto-mention",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					handleToggleActiveNoteGrabRef.current();
				},
			),

			// New chat requested (from "New chat" or "Switch agent to" commands)
			ws.on(
				"agent-console:new-chat-requested",
				(targetViewId?: string, agentId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void handleNewChatWithPersistRef.current(agentId);
				},
			),

			// Approve active permission
			ws.on(
				"agent-console:approve-active-permission",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void (async () => {
						try {
							showPermissionCommandResult(
								await approveActivePermissionRef.current(),
							);
						} catch (error) {
							console.error(
								"[Agent Console] Approve permission error:",
								error,
							);
						}
					})();
				},
			),

			// Reject active permission
			ws.on(
				"agent-console:reject-active-permission",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void (async () => {
						try {
							showPermissionCommandResult(
								await rejectActivePermissionRef.current(),
							);
						} catch (error) {
							console.error(
								"[Agent Console] Reject permission error:",
								error,
							);
						}
					})();
				},
			),

			// Cancel current message
			ws.on("agent-console:cancel-message", (targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				void handleStopGenerationRef.current();
			}),

			// Export chat
			ws.on("agent-console:export-chat", (targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				void handleExportChatRef.current();
			}),

			// Reload session (soft — resume same session under fresh harness)
			ws.on("agent-console:reload-session", (targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				void handleReloadRef.current(false);
			}),

			// Hard reload session (fresh session under fresh harness)
			ws.on(
				"agent-console:hard-reload-session",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void handleReloadRef.current(true);
				},
			),
		];

		return () => {
			for (const ref of refs) {
				workspace.offref(ref);
			}
		};
	}, [plugin.app.workspace, plugin.lastActiveChatViewId, viewId]);

	// ============================================================
	// Effects - Focus Tracking
	// ============================================================
	useEffect(() => {
		const handleFocus = () => {
			// Use viewHost.viewId (the registry-recognized container ID).
			// Writing the bare `viewId` prop would be tab.tabId on sidebar
			// tabs and silently rejected by ViewRegistry.setFocused (I34).
			plugin.setLastActiveChatViewId(viewHost.viewId);
		};

		const container = containerRef.current;
		if (!container) return;

		container.addEventListener("focus", handleFocus, true);
		container.addEventListener("click", handleFocus);

		return () => {
			container.removeEventListener("focus", handleFocus, true);
			container.removeEventListener("click", handleFocus);
		};
	}, [plugin, viewHost]);

	// ============================================================
	// Callback Registration for IChatViewContainer
	// ============================================================
	// Use refs so callbacks always access latest values
	const inputValueRef = useRef(inputValue);
	const attachedFilesRef = useRef(attachedFiles);
	const isSendingRef = useRef(isSending);
	const sessionHistoryLoadingRef = useRef(sessionHistory.loading);
	const handleSendMessageRef = useRef(handleSendWithLazyAcquisition);
	inputValueRef.current = inputValue;
	attachedFilesRef.current = attachedFiles;
	isSendingRef.current = isSending;
	sessionHistoryLoadingRef.current = sessionHistory.loading;
	handleSendMessageRef.current = handleSendWithLazyAcquisition;
	// Fresh lazy-session state for the once-registered broadcast/send callbacks
	// (the lazySession object is captured by closure and would otherwise be
	// stale between registrations). Feeds deriveSendAffordance / isSessionLive.
	const lazyStateRef = useRef(lazySession.state);
	lazyStateRef.current = lazySession.state;

	// Queue refs (#82) — read latest queue state from the once-registered
	// broadcast/send callbacks (same ref pattern as the values above).
	const isQueuedRef = useRef(queue.isQueued);
	// I259: the owner of "retire this tab's session" (delete a never-sent
	// one, then I210's close/respawn).
	const sessionRetirement = useSessionRetirement({
		client: acpClient,
		getSessionId: () => sessionRef.current.sessionId ?? null,
		getMessageCount: () => messageCountRef.current,
		isQueued: () => isQueuedRef.current,
		hasAttemptedSend: agent.hasAttemptedSend,
		getRecordId: sessionHistory.getRecordId,
		warn: (message, error) => getLogger().warn(message, error),
	});
	retirementRef.current = sessionRetirement;
	const handleQueueMessageRef = useRef(handleQueueMessage);
	isQueuedRef.current = queue.isQueued;
	handleQueueMessageRef.current = handleQueueMessage;

	// ============================================================
	// Quick Prompts (picker / chips) — bridge + actions
	// ============================================================
	// The bridge exposes this tab's live composer/queue/selection state and the
	// fire/insert effects to the pure engine. Built once from stable refs +
	// setters; every method reads `.current` so it never goes stale.
	// Live session for quick-prompt targeting (agent + modes), read through a
	// ref so the once-built bridge never goes stale.
	const activeNotePathRef = useRef(selectionTracker.activeNotePath);
	activeNotePathRef.current = selectionTracker.activeNotePath;
	const promptTargetSessionRef = useRef(agent.session);
	promptTargetSessionRef.current = agent.session;
	const quickPromptBridge = useMemo<QuickPromptComposerBridge>(
		() =>
			createQuickPromptBridge({
				getComposerText: () => inputValueRef.current,
				// Read the eagerly-captured selection text from VaultService.
				// The chat panel becoming active nulls
				// getActiveViewOfType(MarkdownView) AND workspace.activeEditor,
				// and an unfocused leaf's getSelection() returns "" — so the
				// selection cannot be read lazily here; it is captured while the
				// editor was focused (QP-I03).
				getSelectionText: () => vaultService.getActiveSelectionText(),
				isSending: () => isSendingRef.current,
				isSessionLive: () => isSessionLive(lazyStateRef.current),
				isQueued: () => isQueuedRef.current,
				setComposerText: (text) => setInputValue(text),
				queueMessage: (text) =>
					handleQueueMessageRef.current(text, undefined),
				sendMessage: (text) => {
					void handleSendMessageRef.current(text, undefined);
				},
				openInNewTab: (text, opts) => onOpenInNewTab?.(text, opts),
				getContainer: () => containerRef.current,
				notify: (message) =>
					new Notice(t("notices.prefixed", { message })),
				// Under a first-run card a quick prompt only fills the composer.
				isSetupNeeded: () => firstRunGateRef.current.isSetupNeeded(),
				getActiveAgentId: () => promptTargetSessionRef.current.agentId || null,
				getActiveModes: () => readSessionModes(promptTargetSessionRef.current),
				getAgents: () =>
					plugin
						.getAvailableAgents()
						.map((a) => ({ id: a.id, name: a.displayName })),
				// In-app {{url}} / {{title}}: the active note's `source-url`
				// frontmatter and title ([[Agent Console Quick Prompt URIs]]).
				getNoteSource: () => {
					const path = activeNotePathRef.current;
					if (!path) return undefined;
					const fm = plugin.app.metadataCache.getCache(path)?.frontmatter;
					const raw: unknown = fm?.["source-url"];
					const url = typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
					const title = path.split("/").pop()?.replace(/\.md$/i, "");
					return { url, title };
				},
			}),
		[plugin, onOpenInNewTab],
	);

	const quickPrompts = useQuickPrompts(
		plugin.quickPromptLibrary,
		quickPromptBridge,
	);
	const runQuickPromptRef = useRef(quickPrompts.runQuickPrompt);
	runQuickPromptRef.current = quickPrompts.runQuickPrompt;

	// Bumped by the "Quick prompts: Search" command (single search path) to
	// focus the composer + insert ! via InputArea's handleSearchAll.
	const [qpSearchSignal, setQpSearchSignal] = useState(0);

	// Consume a one-shot newTab seed: this tab was just spawned by a `newTab`
	// quick prompt fired from another tab. `send` dispatches through the same
	// fire/queue path the composer uses (queues until the fresh lazy session
	// connects, I69); otherwise we only seed the composer for editing.
	// First-run card (design C § 6): a sent seed for a built-in waits for the
	// target's own detection answer, then fires or becomes a draft, and is
	// consumed only then; text typed meanwhile is kept and the seed appended.
	useStoredFirstPrompt({
		initialPrompt,
		store: plugin.getFirstRunStore(),
		snapshot: firstRunGate.snapshot,
		getSettings: () => plugin.settings,
		agentIdRef: tabAgentIdRef,
		getComposerText: () => inputValueRef.current,
		setComposerText: setInputValue,
		fireOrQueue: (text) => quickPromptBridge.fireOrQueue(text),
		onSeeded: () => focusAfter("seed-initial-prompt"),
	});

	// Recompute the matched set when the ACTIVE note's metadata cache changes —
	// not just on path change. `metadataCache` is a stable ref, so on a
	// cold-cache first open (frontmatter not parsed yet) or an in-place
	// property/tag edit, the chip set would otherwise stay stale until a
	// navigation forced a recompute (QP-I21: TCOM cold-open + property-edit).
	const [activeNoteMetaVersion, setActiveNoteMetaVersion] = useState(0);
	useEffect(() => {
		const ref = plugin.app.metadataCache.on("changed", (file) => {
			if (file.path === selectionTracker.activeNotePath) {
				setActiveNoteMetaVersion((v) => v + 1);
			}
		});
		return () => plugin.app.metadataCache.offref(ref);
	}, [plugin.app.metadataCache, selectionTracker.activeNotePath]);

	// Contextual chips: prompts whose `show when:` conditions match the active
	// note (its tags + frontmatter), plus `always show` prompts. Recomputed on
	// editor-note switch (activeNotePath), active-note metadata change, and
	// library reconcile, so the matched set stays live.
	const matchedQuickPrompts = useMemo(() => {
		const path = selectionTracker.activeNotePath;
		const cache = path ? plugin.app.metadataCache.getCache(path) : null;
		const tags = cache ? (getAllTags(cache) ?? []) : [];
		const frontmatter = cache?.frontmatter ?? null;
		return matchPromptsForNote(quickPrompts.prompts, { tags, frontmatter });
	}, [
		quickPrompts.prompts,
		selectionTracker.activeNotePath,
		plugin.app.metadataCache,
		activeNoteMetaVersion,
	]);

	// ============================================================
	// Effects - Flush queued message on turn completion (#82)
	// ============================================================
	// On turn end (isSending true -> false) dispatch `turnEnded` to the
	// queue-orchestration reducer, which owns the flush-vs-draft decision and
	// emits a RAW flushDispatch on flush, after clearing the composer so
	// draft-preservation persists "" (no stale-draft resurrection). The facts
	// come from message state's turn close, written in the same step that
	// turned isSending false ([[Agent-Spawned Sessions]] §3, Decision 17): it
	// sends only after a reported end that didn't fail; Stop, a process exit,
	// a detach and the resets leave an editable draft.
	const prevIsSendingForQueueRef = useRef(false);
	useEffect(() => {
		const wasSending = prevIsSendingForQueueRef.current;
		prevIsSendingForQueueRef.current = isSending;
		// The reducer effect carries no dispatch choice, so the re-enqueuing
		// wrapper can't be used — closing Q4 by construction.
		if (wasSending && !isSending) {
			const close = agent.getTurnClose();
			queue.dispatch({
				type: "turnEnded",
				reported: close?.reported ?? false,
				outcome: close?.outcome ?? null,
			});
		}
	}, [isSending, agent.getTurnClose, queue.dispatch]);

	useEffect(() => {
		// I387: built once here, read at call time (refs and functions), so the
		// click sees current values after the wake's await.
		const aiRenameDeps = buildAiRenameDeps({
			client: acpClient,
			messagesRef,
			wakeNowRef: lazyWakeNowRef,
			isAcquisitionPendingRef: lazyIsAcquisitionPendingRef,
			agentIdRef: tabAgentIdRef,
			getLaunchCache: () =>
				plugin.settingsService.getSnapshot().agentCapabilityCache,
			resolveLaunchKey: (agentId) =>
				resolveAgentLaunchKey(plugin.settingsService.getSnapshot(), agentId),
			cwd: () => agentCwd,
		});
		onRegisterCallbacks?.({
			snapshotUnsentDiscard: () =>
				retirementRef.current?.snapshot() ?? KEEP_NO_OWNER,
			flushSessionSave,
			getDisplayName: () => activeAgentLabel,
			getInputState: () => ({
				text: inputValueRef.current,
				files: attachedFilesRef.current,
			}),
			setInputState: (state) => {
				setInputValue(state.text);
				setAttachedFiles(state.files);
			},
			canSend: () => {
				const hasContent =
					inputValueRef.current.trim() !== "" ||
					attachedFilesRef.current.length > 0;
				// Single source of truth for send-enablement (deriveSendAffordance).
				// History load maps to `isRestoringSession`. (I40/I41/I70 cluster.)
				return deriveSendAffordance({
					lazyState: lazyStateRef.current,
					isSending: isSendingRef.current,
					isQueued: isQueuedRef.current,
					hasContent,
					isRestoringSession: sessionHistoryLoadingRef.current,
					setupNeeded: firstRunGateRef.current.isSetupNeeded(),
					readOnly: readOnlyLatchRef.current,
				}).canSend;
			},
			sendMessage: async () => {
				const currentInput = inputValueRef.current;
				const currentFiles = attachedFilesRef.current;
				// Allow sending if there's text OR attachments
				if (!currentInput.trim() && currentFiles.length === 0) {
					return false;
				}
				// Don't require an already-ready session: defer to
				// handleSendWithLazyAcquisition, which queues the message and
				// acquires the session for idle/connecting tabs (matches the
				// send button). Only an in-flight history load blocks. (I70)
				if (sessionHistoryLoadingRef.current) {
					return false;
				}
				// A first-run card is visible: nothing sends (design C § 6).
				if (firstRunGateRef.current.isSetupNeeded()) {
					return false;
				}

				const messageToSend = currentInput.trim();
				const filesToSend =
					currentFiles.length > 0 ? [...currentFiles] : undefined;

				// QUEUE instead of dispatching when a turn is streaming OR the
				// session isn't ready yet (#82 Decision 9 — one pending message
				// for both states). Broadcast-send inherits this for free. Keep
				// the composer text in place (it's the queued message, locked by
				// InputArea); handleQueueMessage enqueues and, when pre-ready,
				// triggers acquisition so it flushes on connect. A tab already
				// holding a queued message is skipped upstream by broadcast; the
				// queue-of-one cap is the defensive backstop here.
				if (
					isSendingRef.current ||
					!isSessionLive(lazyStateRef.current)
				) {
					if (isQueuedRef.current) return false;
					handleQueueMessageRef.current(messageToSend, filesToSend);
					return true;
				}

				// Ready + idle → normal dispatch (clears the composer).
				setInputValue("");
				setAttachedFiles([]);

				try {
					await handleSendMessageRef.current(
						messageToSend,
						filesToSend,
					);
				} catch (error) {
					console.error("[Agent Console] Send message error:", error);
				}
				return true;
			},
			cancelOperation: async () => {
				if (isSendingRef.current) {
					try {
						await handleStopGenerationRef.current();
					} catch (error) {
						console.error(
							"[Agent Console] Cancel operation error:",
							error,
						);
					}
				}
			},
			hasPendingQueue: () => isQueuedRef.current,
			runQuickPrompt: (prompt, opts) =>
				runQuickPromptRef.current(prompt, opts),
			startQuickPromptSearch: () => setQpSearchSignal((n) => n + 1),
			saveComposerAsQuickPrompt: () => {
				const text = inputValueRef.current;
				void plugin.createQuickPromptNote({
					label: deriveLabelFromComposer(text),
					body: text,
				});
			},
			getWorkingDirectory: () => agentCwd,
			getModeId: () =>
				readSessionModes(promptTargetSessionRef.current)?.current.id ?? "",
			getKiroEngine: () => keptKiroEngineRef.current ?? "",
			openHistory: () => handleOpenHistoryRef.current(),
			// I387: an asleep tab wakes through the lazy owner, then asks.
			// [[Claude Code sub-agent tabs]] §4 Actions: a read-only tab is
			// refused with the sub-agent-tab notice and nothing wakes.
			requestAiTitle: () =>
				readOnlyLatchRef.current
					? Promise.resolve({ kind: "subagent-tab" as const })
					: runAiRename(aiRenameDeps),
			getAiRenameAffordance: (inFlight) =>
				deriveAiRenameAffordance({
					closesSessions: aiRenameDeps.closesSessions(),
					inFlight,
					attached:
						typeof acpClient.isAttached === "function" &&
						acpClient.isAttached(),
				}),
			retryHelperLoad: () => {
				const helper = helperTabRef.current;
				const id = helper?.helperId() ?? null;
				if (helper?.isAttached() && id) helper.adoptNow(id);
			},
			reviewHelperRequest: (helperId) => reviewHelperRequestRef.current(helperId),
		});
	}, [onRegisterCallbacks, activeAgentLabel, agentCwd, acpClient, plugin]);

	// ============================================================
	// Render
	// ============================================================
	const chatFontSizeStyle =
		settings.displaySettings.fontSize !== null
			? ({
					"--ac-chat-font-size": `${settings.displaySettings.fontSize}px`,
				} as React.CSSProperties)
			: undefined;

	const headerElement = (
		<ChatHeader
			agentLabel={activeAgentLabel}
			headerSegments={{
				...headerSegments,
				isConnecting: lazySession.state === "connecting",
			}}
			isUpdateAvailable={isUpdateAvailable}
			onUpdateClick={handleOpenCommunityPlugins}
			onReload={(hard) => {
				// b4 Decision 27: a hard reload that opens a new tab leaves
				// focus there, not in this tab's composer.
				const entry = decideReloadEntry({
					hard,
					attached: acpClient.isAttached(),
					helperTab: spawnedByRef.current != null,
				});
				void handleReloadWithQueue(hard);
				if (entry !== "open_new_tab") focusAfter("reload");
			}}
			isReloading={isReloading}
			reloadLabelOverride={readOnlyLatch ? t("chat.readOnlyTab.reloadNote") : undefined}
			hardReloadNote={
				acpClient.isAttached()
					? t("chat.helperSessions.hardReloadUnavailable")
					: spawnedBy
						? t("chat.helperSessions.hardReloadOpensNewTab")
						: undefined
			}
			onExportChat={() => void handleExportChat()}
			onShowMenu={handleShowSidebarMenu}
			onOpenHistory={handleOpenHistory}
			sharedLinks={sharedLinks}
			onOpenSharedLink={handleOpenSharedLink}
		/>
	);

	const cwdBanner = deriveCwdBanner(agentCwd, vaultRoot) ? (
		<div className="agent-client-cwd-banner" aria-label={agentCwd}>
			<span
				className="agent-client-cwd-banner-icon"
				ref={(el) => {
					if (el) setIcon(el, "folder-open");
				}}
			/>
			<span className="agent-client-cwd-banner-path">{agentCwd}</span>
		</div>
	) : null;

	// First-run card (design C § 3): built from the gate's snapshot and its
	// measured start, so the card shows exactly when send is blocked. Probes
	// start in the gate (useFirstRunTabGate); clicks go to the plugin store.
	const firstRunCard = useFirstRunCard({
		store: plugin.getFirstRunStore(),
		getSettings: () => plugin.settings,
		snapshot: firstRunGate.snapshot,
		surface: {
			targetAgentId: firstRunAgentId,
			surface: "tab",
			messageCount: messages.length,
			sessionReachedReady: firstRunGate.reachedReady,
		},
		actions: {
			// A new chat with that agent in this tab; the composer draft stays.
			chat: (agentId) => {
				void handleNewChatWithPersist(agentId);
			},
			// The one start under a card (§ 3 Try starting <Target> anyway).
			tryAnyway: () => {
				void lazySession.wakeNow(() => acpClient.isInitialized(), {
					explicit: true,
				});
			},
			openSettings: handleOpenSettings,
			openUrl: (url) => {
				window.open(url, "_blank");
			},
			copyText: (text) => navigator.clipboard.writeText(text),
		},
	});
	const firstRunCardElement = firstRunCard.card ? (
		<FirstRunCardView
			card={firstRunCard.card}
			onAction={firstRunCard.onAction}
			copied={firstRunCard.copied}
		/>
	) : undefined;

	// The optimistic pre-ready "Sending…" bubble (pendingMessage) was retired in
	// #82 Decision 9 — a pre-ready message now shows in the locked composer, not
	// the transcript. The transcript is just the real messages.
	// ============================================================
	// A2UI (agent-emitted interactive prompts) — dispatch + context
	// ============================================================
	const { context: a2uiContext, turnStore: a2uiTurnStore } = useA2uiWiring({
		messages,
		isSending,
		isQueued: queue.isQueued,
		queuePending: queue.pending,
		sessionState: lazySession.state,
		isRestoringSession: sessionHistory.loading,
		queueDispatch: queue.dispatch,
		lazyStateRef,
		isSendingRef,
		isQueuedRef,
		sessionHistoryLoadingRef,
		handleSendMessageRef,
		// The element is read when the click lands, not at render.
		refocusComposer: () => scheduleComposerRefocus(containerRef.current),
	});

	const displayMessages = messages;

	// b3 §12 Review: the request row MessageList jumps to once rendered.
	const [reviewTarget, setReviewTarget] = useState<{
		toolCallId: string;
		nonce: number;
	} | null>(null);
	const clearReviewTarget = useCallback(() => setReviewTarget(null), []);
	const reviewHelperRequestRef = useRef<(helperId: string) => void>(() => {});
	reviewHelperRequestRef.current = (helperId: string) =>
		runHelperReview(
			helperId,
			createHelperReviewPorts({
				client: acpClient,
				registry: plugin.viewRegistry,
				notify: (text) => new Notice(text),
				scrollTo: (toolCallId) => setReviewTarget({ toolCallId, nonce: Date.now() }),
				openTab: (id) => void onOpenSessionInTab?.(id, agentCwd, "restore"),
			}),
		);

	// b3 §13 and §1: the tool call rows' ports. Stable; every call reads the
	// current props through refs.
	const onOpenSessionInTabRef = useRef(onOpenSessionInTab);
	onOpenSessionInTabRef.current = onOpenSessionInTab;
	// b3 delta-2: stable for the client (no saved-records dependency), so a
	// save never changes HelperLinkContext; rows with a helper link follow
	// renames through useHelperTitle.
	const helperLinkPorts = useMemo<HelperLinkPorts>(
		() =>
			createHelperLinkPorts({
				settings: plugin.settingsService,
				engineTitle: (id) => acpClient.getSessionTitle(id),
				openHelper: (id) => {
					const live = plugin.viewRegistry.findHelperParent(id) !== null;
					const hasRecord = !!findSessionRecord(plugin.settingsService.getSavedSessions(), {
						by: "sessionId",
						id,
					});
					if (decideHelperLinkOpen({ live, hasRecord }) === "not_saved") {
						new Notice(t("notices.helperNotSaved"));
						return;
					}
					void onOpenSessionInTabRef.current?.(id, agentCwdRef.current, "restore");
				},
			}),
		[plugin, acpClient],
	);
	// I420 part 1 §4: a session name in a working row, a "Message from" row
	// or a reply reveals that chat, else opens its saved record in this view
	// (joining the process that keeps it), else says it isn't open.
	const linkPorts = useMemo<HelperLinkPorts>(
		() => ({
			...helperLinkPorts,
			revealOrOpenSession: (id) =>
				revealOrOpenSession(id, {
					openLiveHelper: liveHelperOpener(plugin.viewRegistry),
					findSessionHolder: (sid) => plugin.viewRegistry.findSessionHolder(sid),
					hasRecord: (sid) =>
						!!findSessionRecord(plugin.settingsService.getSavedSessions(), {
							by: "sessionId",
							id: sid,
						}),
					open: (sid) =>
						void onOpenSessionInTabRef.current?.(sid, agentCwdRef.current, "restore"),
					notice: () => new Notice(t("notices.chatNotOpenInTab")),
				}),
			canOpenSession: (id) =>
				!!findSessionRecord(plugin.settingsService.getSavedSessions(), {
					by: "sessionId",
					id,
				}),
			// I512 §2: read only by a refused send_message's line.
			savedChats: () => plugin.settingsService.getSavedSessions(),
			isHeldByTab: (id) => plugin.viewRegistry.findSessionHolder(id) !== null,
		}),
		[helperLinkPorts, plugin],
	);
	// I415 fix (a): a helper_no_reply row names its helper by the title rule.
	const setHelperTitleResolver = agent.setHelperTitleResolver;
	useEffect(() => {
		setHelperTitleResolver((id) => helperLinkPorts.helperTitle(id));
		return () => setHelperTitleResolver(null);
	}, [helperLinkPorts, setHelperTitleResolver]);

	// I422 §3: session IDs in this tab's assistant text show as helper names.
	// One identity for the tab's life; reads the client and transcript
	// through refs when a message renders.
	const resolveSessionName = useMemo(() => {
		return createSessionNameResolver({
			linkedHelperIds: () => {
				const client = nameClientRef.current;
				return typeof client.getLinkedHelperIds === "function"
					? client.getLinkedHelperIds()
					: [];
			},
			messages: () => messagesRef.current,
			tabLabel: chatNames.senderLookups.tabLabel,
			titleRule: chatNames.titleRule,
		});
	}, [chatNames]);

	// b3 §8: a working row's Stop, read from the client by row ID; the
	// value changes when a row gains or loses its Stop, so the row renders.
	const [workingHereSeq, setWorkingHereSeq] = useState(0);
	useEffect(
		() => acpClient.onWorkingHereChange(() => setWorkingHereSeq((n) => n + 1)),
		[acpClient],
	);
	const workingHerePorts = useMemo<WorkingHerePorts>(
		() => ({
			seq: workingHereSeq,
			stopFor: (rowId) => {
				const stop = acpClient.getWorkingHereStop(rowId);
				return stop
					? {
							// I430: the Stop names the session like its row does.
							label: chatNames.nameOf(stop.sessionId),
							stop: () => void acpClient.stopWorkingHere(stop.sessionId),
						}
					: null;
			},
			// I500: the row's turn is still open on this tab's process.
			isLive: (rowId) => acpClient.isWorkingRowLive(rowId),
		}),
		[acpClient, chatNames, workingHereSeq],
	);

	// b3 §12 + I501: the tray, in every chat tab except a helper's own; it
	// lists this chat's helpers from the process that runs it.
	// b3 delta-3: it also lists this chat's saved helpers that the process
	// doesn't run, from the bound, kept or restored session ID.
	const trayChatSessionId = resolveHelperChatSessionId(
		session.sessionId,
		lazySession.keptSessionId,
	);
	const trayChatSessionIdRef = useRef(trayChatSessionId);
	trayChatSessionIdRef.current = trayChatSessionId;
	const getRecordIdForStatus = sessionHistory.getRecordId;
	helperStatusRef.current ??= createHelperStatusPort({
		getSavedSessions: () => plugin.settingsService.getSavedSessions(),
		getChatSessionId: () => trayChatSessionIdRef.current,
		getChatRecordId: () => getRecordIdForStatus(),
		getLiveIds: () => acpClient.getProcessHelperIds(),
		isHeldByTab: (id) => plugin.viewRegistry.findSessionHolder(id) !== null,
		markHelperEndsNoted: (entries) =>
			plugin.settingsService.sessionStore.markHelperEndsNoted(entries),
		getNoReplies: (chatSessionId) => acpClient.helperNoReplies(chatSessionId),
		markNoRepliesNoted: (entries) => acpClient.markNoRepliesNoted(entries),
		onError: (err) =>
			getLogger().warn("[ChatPanel] Noting helper ends failed:", err),
	});
	const helperTrayElement = (
		<ChatHelperTray
			client={acpClient}
			trayChatSessionId={trayChatSessionId}
			recordId={sessionHistory.getRecordId()}
			savedSessions={settings.savedSessions}
			getSnapshotSessions={() => plugin.settingsService.getSnapshot().savedSessions}
			isActive={isActive ?? false}
			onOpenHelper={(id) => helperLinkPorts.openHelper(id)}
			onReview={(id) => reviewHelperRequestRef.current(id)}
			onClear={(id) => {
				void plugin.settingsService.sessionStore
					.hideHelperRow(id)
					.catch((err: unknown) =>
						getLogger().warn("[ChatPanel] Hiding a helper row failed:", err),
					);
			}}
		/>
	);

	const messageListElement = (
		<MessageList
			messages={displayMessages}
			foldEngineAnchors={!readOnlyLatch}
			isSending={isSending}
			isUserSending={agent.promptSending}
			lastTurnEnd={agent.lastTurnEnd}
			lazyState={lazySession.state}
			isRestoringSession={sessionHistory.loading}
			replayHeld={agent.replayHeld}
			agentLabel={activeAgentLabel}
			plugin={plugin}
			view={viewHost}
			terminalClient={terminalClientRef.current}
			onApprovePermission={agent.approvePermission}
			hasActivePermission={agent.hasActivePermission}
			isActive={isActive}
			isFallbackRecovery={lazySession.isFallbackRecovery}
			fallbackReason={lazySession.fallbackReason}
			kiroEngineFallback={session.kiroEngineFallback}
			sessionGone={lazySession.sessionGone}
			onCloseSessionGone={onCloseSelf}
			viewId={viewId}
			firstRunCard={firstRunCardElement}
			a2ui={a2uiContext}
			reviewTarget={reviewTarget}
			onReviewTargetApplied={clearReviewTarget}
		/>
	);

	const contextStripElement = (
		<ContextStrip
			notes={contextNotes.notes}
			isFull={contextNotes.isFull}
			activeNotePath={selectionTracker.activeNotePath}
			activeNoteName={selectionTracker.activeNoteName}
			onAdd={(path, source) => {
				contextNotes.add(path, source);
				focusAfter("context-add");
			}}
			onRemove={(path) => {
				contextNotes.remove(path);
				focusAfter("context-remove");
			}}
			onPillClick={handleContextPillClick}
			onFocusComposer={() => focusComposerAtEnd(composerElRef.current)}
			provisionalPath={computeProvisionalPath({
				settingOn: settings.activeNoteAsDefaultContext,
				suppressed: autoDefaultSuppressed,
				messageCount: messages.length,
				activeNotePath: selectionTracker.activeNotePath,
				committed: contextNotes.notes,
			})}
			onSuppressProvisional={() => {
				setAutoDefaultSuppressed(true);
				focusAfter("suppress-provisional");
			}}
		/>
	);

	// I72 — restored tab whose local message file was missing. Offer
	// on-demand history recovery (agent replay) instead of a silent blank.
	// Auto-hides once a session goes live or any message is shown (recovery
	// succeeded, or the user started typing a fresh conversation).
	const showRecoverableHistory = shouldShowRecoverableHistory({
		historyRecoverable: !!historyRecoverable,
		messageCount: messages.length,
		sessionId: lazySession.sessionId,
		// I282: a reload of a session the agent said is gone fails the same way.
		sessionGone: lazySession.sessionGone,
	});

	const recoverableHistoryBanner = showRecoverableHistory ? (
		<div className="agent-client-recoverable-history" role="status">
			<span className="agent-client-recoverable-history-text">
				{t("chat.historyBanner.notStored")}
			</span>
			<button
				type="button"
				className="agent-client-recoverable-history-button"
				onClick={() => lazySession.recoverHistory()}
				disabled={lazySession.state === "connecting"}
			>
				{lazySession.state === "connecting"
					? t("chat.historyBanner.reloading")
					: t("chat.historyBanner.reloadFromAgent")}
			</button>
		</div>
	) : null;

	// Slice 3: the in-tab composer reads the SAME deriveComposerAffordances
	// the zero-tab landing does, so the two surfaces cannot drift. For a tab
	// it resolves to session-send (launches:false), in-session quick prompts,
	// and session context; attachments/selectors follow the session's
	// capabilities. InputToolbar keeps its fine per-selector (>1) gating, so
	// showConfigSelectors is the coarse "offer selectors at all" signal and
	// this stays byte-identical.
	const composerAffordances = deriveComposerAffordances({
		surface: "tab",
		capabilities: composerCapabilitiesFromSession(session),
		hasQuickPrompts: quickPrompts.prompts.length > 0,
		readOnly: readOnlyLatch,
	});
	const readOnlyDecision = readOnlyLatch ? readOnlyView.decision : null;

	const inputAreaElement = (
		<InputArea
			isSending={isSending}
			isSessionReady={isSessionReady}
			lazyState={lazySession.state}
			sessionGone={lazySession.sessionGone}
			launches={composerAffordances.sendMode === "launch"}
			isRestoringSession={sessionHistory.loading}
			setupNeeded={firstRunGate.setupNeeded}
			readOnlyHint={
				readOnlyDecision?.kind === "read-only" ? t(readOnlyDecision.hint) : null
			}
			readOnlyStop={readOnlyDecision?.kind === "read-only" ? readOnlyDecision.stop : "none"}
			agentLabel={activeAgentLabel}
			availableCommands={session.availableCommands || []}
			restoredMessage={restoredMessage}
			suggestions={suggestions}
			plugin={plugin}
			view={viewHost}
			composerElRef={composerElRef}
			onSendMessage={async (content, attachments) => {
				sendAndReturnFocus(
					() => handleSendWithLazyAcquisition(content, attachments),
					focusAfter,
				);
			}}
			onStopGeneration={async () => {
				await handleStopGeneration();
				focusAfter("stop");
			}}
			onRestoredMessageConsumed={handleRestoredMessageConsumed}
			// Queue Next Message (#82)
			isStreaming={isSending}
			isQueued={queue.isQueued}
			// A held DETACHED action (surface click while offline) is not
			// composer text: the banner must not claim the draft is queued, and
			// Delete must not be offered (it emits clearComposer — A2UI-I08).
			isQueuedAction={queue.pending?.detachedSurfaceId !== undefined}
			onQueueMessage={handleQueueMessage}
			onEditQueued={handleEditQueued}
			onDeleteQueued={handleDeleteQueued}
			onSendQueuedNow={handleSendQueuedNow}
			// Mid-Stream Steering (#81)
			isSteering={queue.isSteering}
			onSteerMessage={handleSteerMessage}
			modes={
				composerAffordances.showConfigSelectors
					? session.modes
					: undefined
			}
			onModeChange={(modeId) => {
				applyAfterReconnect(() => void handleSetMode(modeId));
				focusAfter("set-mode");
			}}
			models={
				composerAffordances.showConfigSelectors
					? session.models
					: undefined
			}
			onModelChange={(modelId) => {
				applyAfterReconnect(() => void handleSetModel(modelId));
				focusAfter("set-model");
			}}
			configOptions={
				composerAffordances.showConfigSelectors
					? session.configOptions
					: undefined
			}
			onConfigOptionChange={(configId, value) => {
				applyAfterReconnect(
					() => void handleSetConfigOption(configId, value),
				);
				focusAfter("set-config-option");
			}}
			composerPickers={composerPickers}
			autoAllow={autoAllowChip.show ? autoAllowChipHandlers : undefined}
			usage={session.usage}
			supportsImages={composerAffordances.showAttachments}
			imageCapabilityKnown={session.promptCapabilities !== undefined}
			agentId={session.agentId}
			// Controlled component props (for broadcast commands)
			inputValue={inputValue}
			onInputChange={(value) => {
				setInputValue(value);
				idleRelease.noteActivity();
				// Typing-as-intent: feed every keystroke to the lazy
				// session so it can debounce-trigger session acquisition.
				// The hook short-circuits when sessionId is already set
				// (sticky session) so this is cheap on the steady-state
				// path.
				lazySession.onComposerChange(value);
			}}
			attachedFiles={attachedFiles}
			onAttachedFilesChange={setAttachedFiles}
			showAttachButton={composerAffordances.showAttachButton}
			onAttachIntent={handleAttachIntent}
			// Error overlay props
			errorInfo={errorInfo}
			onClearError={handleClearError}
			// Agent update notification props
			agentUpdateNotification={agentUpdateNotification}
			onClearAgentUpdate={handleClearAgentUpdate}
			messages={messages}
			isActive={isActive}
			quickPromptSearchSignal={qpSearchSignal}
			hasQuickPrompts={quickPrompts.prompts.length > 0}
			onRunQuickPrompt={(prompt, gesture, composerAfterStrip) => {
				// QP-I13: a ! picker fire still has the `!query` token in the
				// composer. Sync the composer + its ref (read synchronously by
				// the engine) to the stripped text BEFORE running, so the token
				// doesn't mis-route the fire into the unsent-draft insert and any
				// insert lands in the stripped composer. Chip fires pass no
				// stripped value, so the real composer is used untouched.
				if (composerAfterStrip !== undefined) {
					inputValueRef.current = composerAfterStrip;
					setInputValue(composerAfterStrip);
				}
				quickPrompts.runQuickPrompt(prompt, gesture);
			}}
			onCreateQuickPrompt={(opts) =>
				void plugin.createQuickPromptNote({
					label:
						opts.query.trim() ||
						(opts.body ? deriveLabelFromComposer(opts.body) : ""),
					body: opts.body,
				})
			}
			quickPromptPrompts={matchedQuickPrompts}
			quickPromptHasPendingQueue={queue.isQueued}
		/>
	);

	return (
		<HelperLinkContext.Provider value={linkPorts}>
		<KiroAskHintContext.Provider value={kiroAskHintTab}>
		<WorkingHereContext.Provider value={workingHerePorts}>
		<SessionNameContext.Provider value={resolveSessionName}>
		<TurnActivityStoreContext.Provider value={turnActivityStore}>
		<A2uiTurnStoreContext.Provider value={a2uiTurnStore}>
		<div
			ref={containerRef}
			className="agent-client-chat-view-container"
			style={chatFontSizeStyle}
		>
			{headerElement}
			{cwdBanner}
			{recoverableHistoryBanner}
			{carriedOver ? <CarriedOverPreview data={carriedOver} /> : null}
			{linkOriginTab.bannerVisible ? (
				<LinkOriginBanner
					agentName={activeAgentLabel}
					modeName={
						readSessionModes(agent.session)?.current.name ??
						initialModeRequest
					}
					onDismiss={linkOriginTab.dismissBanner}
				/>
			) : null}
			{spawnedBy && helperParent ? (
				<HelperBanner
					parentLabel={helperParent.label}
					parentOpen={helperParent.open}
					onRevealParent={() => onRevealHelperParent?.()}
					reportedStatus={helperStatus}
					waitingInParent={helperWaitsInParent}
					sameFolder={readOnlyView.sameFolder}
					onReviewInParent={() =>
						(onReviewInHelperParent ?? onRevealHelperParent)?.()
					}
				/>
			) : null}
			{messageListElement}
			{contextStripElement}
			{helperTrayElement}
			{inputAreaElement}
		</div>
		</A2uiTurnStoreContext.Provider>
		</TurnActivityStoreContext.Provider>
		</SessionNameContext.Provider>
		</WorkingHereContext.Provider>
		</KiroAskHintContext.Provider>
		</HelperLinkContext.Provider>
	);
}
