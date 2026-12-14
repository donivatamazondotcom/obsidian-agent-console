import { readServerSessionCache } from "../services/server-session-cache";
import { useRef, useCallback, useEffect } from "react";
import { Notice } from "obsidian";
import { SessionHistoryModal } from "../ui/SessionHistoryModal";
import { getLogger } from "../utils/logger";
import type AgentClientPlugin from "../plugin";
import type { UseAgentReturn } from "./useAgent";
import type { UseSessionHistoryReturn } from "./useSessionHistory";
import {
	deriveHistoryFetchCwd,
	deriveSessionHistoryView,
	type SessionListSource,
} from "../resolvers/session-history-view";
import { t } from "../i18n";
import { overlayLocalTitles } from "../resolvers/session-title";
import type {
	AgentSessionMetaCacheEntry,
	SavedSessionInfo,
} from "../types/session";


/**
 * The disconnected Agent view renders the persisted `session/list` mirror.
 * It gets the same title decision as the live list (I224): the plugin's own
 * title wins for a session it has a record of, renames included.
 */
function withLocalTitles(
	cache: AgentSessionMetaCacheEntry | null,
	saved: SavedSessionInfo[],
	agentId: string,
): AgentSessionMetaCacheEntry | null {
	if (!cache) return null;
	return { ...cache, sessions: overlayLocalTitles(cache.sessions, saved, agentId) };
}

/**
 * Hook for managing the session history modal lifecycle.
 *
 * Encapsulates modal creation, props synchronization, and
 * session operation callbacks (restore, fork, delete).
 *
 * @param plugin - Plugin instance for app access
 * @param agent - Agent hook for clearMessages
 * @param sessionHistory - Session history hook for operations
 * @param agentCwd - The folder this chat's agent runs in (the tab's
 *   `agentCwd`, the same value the header Folder line shows). "Only this
 *   folder" filters on it, so the folder the filter asks for is the folder
 *   the agent stamps on this tab's sessions (I275). Never the vault-root
 *   baseline: a per-agent default, "New chat in directory" or an agent
 *   switch moves the agent without moving that baseline.
 * @param isSessionReady - Whether the session is ready
 * @param debugMode - Whether debug mode is enabled
 */
export function useHistoryModal(
	plugin: AgentClientPlugin,
	agent: UseAgentReturn,
	sessionHistory: UseSessionHistoryReturn,
	agentCwd: string,
	isSessionReady: boolean,
	debugMode: boolean,
	onAgentCwdChange?: (cwd: string) => void,
	onLabelChange?: (label: string) => void,
	currentSessionId?: string,
	findTabBySessionId?: (sessionId: string) => { tabId: string; label: string } | null,
	onSwitchToTab?: (tabId: string) => void,
	onCloseTab?: (tabId: string) => void,
	onOpenSessionInTab?: (
		sessionId: string,
		cwd: string,
		mode: "restore" | "fork",
		agentTitle?: string,
	) => void | Promise<void>,
	onSetTabLabelCustom?: (tabId: string, label: string) => void,
	/** [[Agent-Spawned Sessions]] §2 Fork: the helper the tab runs, or null. */
	getAttachedHelperId?: () => string | null,
): {
	handleOpenHistory: () => void;
	handleDeleteSession: (sessionId: string) => Promise<void>;
	handleEditTitle: (sessionId: string, newTitle: string, sessionCwd: string) => Promise<void>;
} {
	const logger = getLogger();
	const historyModalRef = useRef<SessionHistoryModal | null>(null);
	// §2 Fork: read when the modal opens.
	const forkBlockedIdRef = useRef<string | null>(null);
	const getAttachedHelperIdRef = useRef(getAttachedHelperId);
	getAttachedHelperIdRef.current = getAttachedHelperId;

	// ── Stable refs for values read at call time ──
	// These prevent callbacks from depending on frequently-changing references
	// (like sessionHistory.sessions which is a new array every render),
	// which would cause the callbacks to be recreated every render,
	// which would cause the useEffect syncing modal props to fire every render,
	// which would call updateProps → root.render() → infinite re-render loop (I11/I12).
	const onLabelChangeRef = useRef(onLabelChange);
	onLabelChangeRef.current = onLabelChange;
	const currentSessionIdRef = useRef(currentSessionId);
	currentSessionIdRef.current = currentSessionId;
	const findTabBySessionIdRef = useRef(findTabBySessionId);
	findTabBySessionIdRef.current = findTabBySessionId;
	const onCloseTabRef = useRef(onCloseTab);
	onCloseTabRef.current = onCloseTab;
	// Orchestration callback (ChatView). Restore/fork open the session in a
	// matched-or-new tab rather than restoring INTO the current one — the
	// target-tab decision, switch-if-open (I20), new-tab seed and lazy
	// reconnect all live in ChatView.onOpenSessionInTab.
	const onOpenSessionInTabRef = useRef(onOpenSessionInTab);
	onOpenSessionInTabRef.current = onOpenSessionInTab;
	const onSetTabLabelCustomRef = useRef(onSetTabLabelCustom);
	onSetTabLabelCustomRef.current = onSetTabLabelCustom;

	const handleRestoreSession = useCallback(
		async (sessionId: string, cwd: string, agentTitle?: string) => {
			// Open the session in a matched-or-new tab via ChatView's
			// orchestration. Restore is gated on data + intent, not connection
			// (I09/I41 superseded); the new tab reconnects lazily on first
			// send, and the active session is never clobbered.
			try {
				logger.log(
					`[ChatPanel] Open session in tab (restore): ${sessionId}`,
				);
				await onOpenSessionInTabRef.current?.(
					sessionId,
					cwd,
					"restore",
					agentTitle,
				);
			} catch (error) {
				new Notice(t("notices.sessionRestoreFailed"));
				logger.error("Session restore error:", error);
			}
		},
		[logger],
	);

	const handleForkSession = useCallback(
		async (sessionId: string, cwd: string) => {
			// Fork branches the session into a NEW tab (never switches to an
			// open one, never clobbers the active session). Agent is resolved
			// per-row from the saved session inside ChatView.openSessionInTab.
			try {
				logger.log(
					`[ChatPanel] Open session in tab (fork): ${sessionId}`,
				);
				await onOpenSessionInTabRef.current?.(sessionId, cwd, "fork");
			} catch (error) {
				new Notice(t("notices.sessionForkFailed"));
				logger.error("Session fork error:", error);
			}
		},
		[logger],
	);

	const handleDeleteSession = useCallback(
		async (sessionId: string) => {
			try {
				logger.log(`[ChatPanel] Deleting session: ${sessionId}`);
				await sessionHistory.deleteSession(sessionId);
				// If the deleted session is open in a tab, close that tab so the
				// UI doesn't keep an orphaned tab for a session that no longer
				// exists in history. Mirrors the I20 restore-switch wiring.
				const openTab = findTabBySessionIdRef.current?.(sessionId);
				if (openTab) {
					onCloseTabRef.current?.(openTab.tabId);
				}
				new Notice(t("notices.sessionDeleted"));
			} catch (error) {
				new Notice(t("notices.sessionDeleteFailed"));
				logger.error("Session delete error:", error);
			}
		},
		[sessionHistory.deleteSession, logger],
	);

	const handleEditTitle = useCallback(
		async (sessionId: string, newTitle: string, sessionCwd: string) => {
			try {
				await sessionHistory.updateSessionTitle(
					sessionId,
					newTitle,
					sessionCwd,
				);
				// If the renamed session is open in any tab, update that tab's
				// label as custom (I128 — a history-modal rename is an explicit
				// user action and must override the custom-lock guard).
				const openTab = findTabBySessionIdRef.current?.(sessionId);
				if (openTab) {
					onSetTabLabelCustomRef.current?.(openTab.tabId, newTitle);
				}
				new Notice(t("notices.titleUpdated"));
			} catch (error) {
				new Notice(t("notices.titleUpdateFailed"));
				logger.error("Title update error:", error);
			}
		},
		[sessionHistory.updateSessionTitle, logger],
	);

	const handleLoadMore = useCallback(() => {
		void sessionHistory.loadMoreSessions();
	}, [sessionHistory.loadMoreSessions]);

	const handleFetchSessions = useCallback(
		(source: SessionListSource, cwd?: string) => {
			void sessionHistory.fetchSessions(source, cwd);
		},
		[sessionHistory.fetchSessions],
	);

	// Persist the Local/Agent toggle choice (Decision 2 — remember last
	// choice, global scope). The modal owns the live toggle state; this only
	// records it so the next open restores it.
	const handleSourceChange = useCallback(
		(source: SessionListSource) => {
			void plugin.settingsService.updateSettings({
				sessionHistorySource: source,
			});
		},
		[plugin.settingsService],
	);

	const handleOpenHistory = useCallback(() => {
		const settings = plugin.settingsService.getSnapshot();
		const source = settings.sessionHistorySource;
		const agentId = agent.session.agentId;
		const agentSessionCache = withLocalTitles(
			readServerSessionCache(settings, sessionHistory.historyLaunchKey),
			plugin.settingsService.getSavedSessions(),
			agentId,
		);
		const agentLabels = Object.fromEntries(
			plugin.getAvailableAgents().map((a) => [a.id, a.displayName]),
		);
		const currentAgentLabel = agentLabels[agentId] ?? agentId;
		forkBlockedIdRef.current = getAttachedHelperIdRef.current?.() ?? null;
		// Create modal if it doesn't exist
		if (!historyModalRef.current) {
			historyModalRef.current = new SessionHistoryModal(plugin.app, {
				sessions: sessionHistory.sessions,
				loading: sessionHistory.loading,
				error: sessionHistory.error,
				hasMore: sessionHistory.hasMore,
				currentCwd: agentCwd,
				loadSessionMessages: sessionHistory.loadSessionMessages,
				capabilities: sessionHistory.historyCapabilities.capabilities,
				capabilityKnowledge: sessionHistory.historyCapabilities.kind,
				localSessionIds: sessionHistory.localSessionIds,
				isAgentReady: isSessionReady,
				debugMode: debugMode,
				initialSource: source,
				agentSessionCache,
				agentLabels,
				currentAgentLabel,
				onRestoreSession: handleRestoreSession,
				onForkSession: handleForkSession,
				forkBlockedSessionId: forkBlockedIdRef.current,
				onDeleteSession: handleDeleteSession,
				onEditTitle: handleEditTitle,
				onLoadMore: handleLoadMore,
				onFetchSessions: handleFetchSessions,
				onSourceChange: handleSourceChange,
			}, () => { historyModalRef.current = null; });
		}
		historyModalRef.current.open();
		// Fetch the persisted source, with the folder the modal starts on
		// (I219). Same resolver the modal reads, so the first list matches the
		// checkbox: the Agent view asks for this folder only (an unscoped
		// session/list can return every workspace); Local fetches the whole
		// local store and narrows client-side.
		const initialView = deriveSessionHistoryView(
			sessionHistory.historyCapabilities.capabilities,
			isSessionReady,
			sessionHistory.localSessionIds.size > 0,
			source,
			sessionHistory.historyCapabilities.kind,
		);
		void sessionHistory.fetchSessions(
			source,
			deriveHistoryFetchCwd(
				initialView,
				initialView.folderFilterDefault === "this-folder",
				agentCwd,
			),
		);
	}, [
		plugin.app,
		plugin.settingsService,
		plugin,
		agent.session.agentId,
		sessionHistory.sessions,
		sessionHistory.loading,
		sessionHistory.error,
		sessionHistory.hasMore,
		sessionHistory.historyCapabilities,
		sessionHistory.historyLaunchKey,
		sessionHistory.loadSessionMessages,
		sessionHistory.localSessionIds,
		sessionHistory.fetchSessions,
		agentCwd,
		isSessionReady,
		debugMode,
		handleRestoreSession,
		handleForkSession,
		handleDeleteSession,
		handleEditTitle,
		handleLoadMore,
		handleFetchSessions,
		handleSourceChange,
	]);

	// Update modal props when session history state changes
	useEffect(() => {
		if (historyModalRef.current) {
			const settings = plugin.settingsService.getSnapshot();
			const agentId = agent.session.agentId;
			const agentLabels = Object.fromEntries(
				plugin.getAvailableAgents().map((a) => [a.id, a.displayName]),
			);
			historyModalRef.current.updateProps({
				sessions: sessionHistory.sessions,
				loading: sessionHistory.loading,
				error: sessionHistory.error,
				hasMore: sessionHistory.hasMore,
				currentCwd: agentCwd,
				loadSessionMessages: sessionHistory.loadSessionMessages,
				capabilities: sessionHistory.historyCapabilities.capabilities,
				capabilityKnowledge: sessionHistory.historyCapabilities.kind,
				localSessionIds: sessionHistory.localSessionIds,
				isAgentReady: isSessionReady,
				debugMode: debugMode,
				initialSource: settings.sessionHistorySource,
				agentSessionCache: withLocalTitles(
					readServerSessionCache(settings, sessionHistory.historyLaunchKey),
					plugin.settingsService.getSavedSessions(),
					agentId,
				),
				agentLabels,
				currentAgentLabel: agentLabels[agentId] ?? agentId,
				onRestoreSession: handleRestoreSession,
				onForkSession: handleForkSession,
				forkBlockedSessionId: forkBlockedIdRef.current,
				onDeleteSession: handleDeleteSession,
				onEditTitle: handleEditTitle,
				onLoadMore: handleLoadMore,
				onFetchSessions: handleFetchSessions,
				onSourceChange: handleSourceChange,
			});
		}
	}, [
		plugin,
		agent.session.agentId,
		sessionHistory.sessions,
		sessionHistory.loading,
		sessionHistory.error,
		sessionHistory.hasMore,
		sessionHistory.historyCapabilities,
		sessionHistory.historyLaunchKey,
		sessionHistory.loadSessionMessages,
		sessionHistory.localSessionIds,
		agentCwd,
		isSessionReady,
		debugMode,
		handleRestoreSession,
		handleForkSession,
		handleDeleteSession,
		handleEditTitle,
		handleLoadMore,
		handleFetchSessions,
		handleSourceChange,
	]);

	// RC-4: close the modal if this host (ChatPanel) unmounts while the modal
	// is open. Deleting a session that is open in the owning tab closes that
	// tab, which unmounts the hook driving updateProps — without this the
	// modal is orphaned showing stale content (the just-deleted row). Closing
	// it on unmount lets the user reopen a fresh, correctly-fetched list.
	useEffect(() => {
		return () => {
			historyModalRef.current?.close();
		};
	}, []);

	return { handleOpenHistory, handleDeleteSession, handleEditTitle };
}
