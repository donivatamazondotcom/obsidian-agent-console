/**
 * Sub-hook for managing agent session lifecycle and configuration.
 *
 * Handles session creation, restart, close, config/mode/model management,
 * and session-level update processing.
 */

import * as React from "react";
const { useState, useCallback, useRef, useEffect } = React;

import type {
	ChatSession,
	SessionModeState,
	SessionModelState,
	SessionUpdate,
	SessionConfigOption,
} from "../types/session";
import type { AcpClient } from "../acp/acp-client";
import type { ISettingsAccess } from "../services/settings-service";
import type { ErrorInfo } from "../types/errors";
import { getLogger } from "../utils/logger";
import {
	extractErrorMessage,
	isAgentStartupError,
	isInitializeSuperseded,
} from "../utils/error-utils";
import {
	type AgentDisplayInfo,
	getDefaultAgentId,
	getAvailableAgentsFromSettings,
	getCurrentAgent,
	findAgentSettings,
	buildAgentConfigWithApiKey,
	createInitialSession,
	resolveAgentSessionTools,
	statedSessionTools,
	overlaySessionTools,
	sessionToolKeyForConfigId,
	rememberSessionToolPick,
} from "../services/session-helpers";
import {
	applyLegacyValue,
	restoreConfigOptions,
	CONFIG_PICK_SETTINGS_KEY,
	savedConfigPicks,
	livePicksOf,
	dropPendingPick,
	overlayPicks,
	findUnofferedModel,
	reconcilePendingPicks,
	type SavedConfigPicks,
	restoreLegacyConfig,
} from "../services/session-state";
import { resolveModeRequest } from "../resolvers/session-modes";
import { deriveModelSelection } from "../resolvers/header-agent";
import { launchedEngine,
	launchedFallback } from "../resolvers/session-engine";
import {
	assertEngineCanResume,
	assertLoadReplayed,
	ProcessEndedError,
	reloadSessionFlow,
	ReloadSupersededError,
	type ReloadSessionFlowResult,
} from "./reloadSessionFlow";
import { t, getReplyLanguage } from "../i18n";
import {
	composeObsidianSystemPrompt,
	DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
} from "../utils/obsidian-system-prompt";
import {
	decideSystemPromptFlags,
	systemPromptForReconnect as resolveReconnectSystemPrompt,
	type ReconnectSystemPrompt,
	type SystemPromptFlags,
} from "../resolvers/system-prompt-delivery";
import type { SessionResult } from "../types/session";
import { Notice } from "obsidian";

// ============================================================================
// Types
// ============================================================================

/**
 * I502: how `updateSessionFromLoad` ended. `superseded`: the tab moved on
 * (New chat, an agent switch, a close, or the caller's own check) since the
 * load started, so nothing was written. `process-ended`: the agent's process
 * ended during the pick re-apply (I478 slice 2). `bound`: the tab is ready
 * on the loaded id.
 */
export type LoadApplyResult = "bound" | "process-ended" | "superseded";

export interface UseAgentSessionReturn {
	session: ChatSession;
	isReady: boolean;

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
	/**
	 * Idle release (I209): clear the session id, keep last-known models,
	 * modes and commands for display, and kill the agent tree. Resolves when
	 * the tree has EXITED (not when disconnect returns), so a reconnect can
	 * load the session without the old process still holding it (I230).
	 */
	releaseSession: () => Promise<void>;
	/**
	 * Restart the agent before a reload on a tab with no bound session
	 * (I251). Shows `initializing`, clears a stale error, waits for any
	 * never-sent `session/delete` (I259), then kills the tree and resolves
	 * when it has EXITED (I230). Skips the disconnect when `stillCurrent()`
	 * turned false (a reset happened). Sends no cancel: nothing is in flight.
	 * Keeps last-known models, modes and commands for display. The next
	 * acquisition re-initializes. If the restart throws, the acquisition
	 * fails without a startup error, or a reset skips it, `state` stays
	 * `initializing`; readers treat it like any non-ready state (the tab
	 * reads the lazy owner's state).
	 */
	restartForReload: (stillCurrent: () => boolean) => Promise<void>;
	/** §2 Detaching: `disconnected`, no bound ID (the attachment is gone). */
	markDetached: () => void;
	/**
	 * I478: the tab's process ended (its own, or a helper parent's). Re-arm
	 * the picks the tab runs with (I325), so the reconnect or its fallback
	 * re-applies them, not the agent's saved picks. While a pick re-apply is
	 * in flight, the picks it is sending win. Leaves a restored tab's own
	 * mode in place (its consumers clear it).
	 */
	rearmPicks: () => void;
	/**
	 * [[Agent-Spawned Sessions]] §2 helper branch: drop the bound session ID
	 * in state and for callbacks at once (the report effect and the shared
	 * path's cancel read it), changing nothing else.
	 */
	unbindSessionId: () => void;
	/**
	 * Soft reload: disconnect the subprocess, re-initialize (fresh harness,
	 * MCP reloaded), and resume the SAME session when the agent supports
	 * `loadSession`. Falls back to a fresh session otherwise. Never clears the
	 * transcript. Says whether it resumed and, if not, why, so the caller can
	 * pick the notice.
	 */
	reloadSession: (
		setIgnoreUpdates?: (ignore: boolean) => void,
		/** Whether a transcript is on screen, read at load time (I264). */
		haveLocalHistory?: () => boolean,
		/** False once the tab was attached mid-reload ([[Agent-Spawned Sessions]] §2). */
		stillCurrent?: () => boolean,
		/** I459 B3: the transcript holds any user message. */
		hasAnyUserMessage?: () => boolean,
	) => Promise<ReloadSessionFlowResult>;
	cancelOperation: () => Promise<void>;
	getAvailableAgents: () => AgentDisplayInfo[];

	/**
	 * Switch the tab's agent WITHOUT creating a session. Used when the user
	 * switches agent on an idle, no-session tab: updates session.agentId (the
	 * source of truth the lazy acquisition reads) and resets stale session
	 * fields, but defers actual connection to the lazy path's first-send
	 * acquisition. Avoids the eager createSession that desyncs the lazy state
	 * machine and clobbers the switch on first message.
	 */
	/**
	 * Returns the quick prompt's mode request it dropped, when the tab
	 * switches away from the agent that request was made of (I322), so the
	 * caller can give back a held prompt and say why.
	 */
	setAgentWithoutSession: (agentId: string) => string | undefined;
	updateSessionFromLoad: (
		sessionId: string,
		modes?: SessionModeState,
		models?: SessionModelState,
		configOptions?: SessionConfigOption[],
		/** I459 B3: from `settleSystemPrompt`; absent means neither flag. */
		systemPrompt?: SystemPromptFlags,
		/**
		 * I502: false once the caller's work was superseded (checked with the
		 * start counter at entry and after the re-apply). Absent means only the
		 * start counter is checked.
		 */
		stillCurrent?: () => boolean,
	) => Promise<LoadApplyResult>;

	/**
	 * I502: a check that stays true while no start, New chat, agent switch
	 * or close has moved the start counter since this call. Reads it; never
	 * moves it.
	 */
	currentStart: () => () => boolean;

	/**
	 * I459 B4: the briefing a load, resume or server fork of `sessionId`
	 * offers as `systemPrompt`: the saved text, a fresh compose when the saved
	 * paths aren't this device's, or none.
	 */
	systemPromptForReconnect: (
		sessionId: string,
		cwd: string,
	) => ReconnectSystemPrompt;
	/**
	 * I459 B3, B4: after a load, resume or server fork, save the entry when
	 * needed (a recompose, or the fork's new id) and return the flags for
	 * `updateSessionFromLoad`.
	 */
	settleSystemPrompt: (args: {
		kind: "load" | "resume" | "fork";
		offered: ReconnectSystemPrompt;
		result: SessionResult;
		hasAnyUserMessage: boolean;
	}) => SystemPromptFlags;
	/**
	 * I459 B7: read and consume `needsInPromptInstruction` at the send
	 * decision. Synchronous (a ref), so a steer or queued send right after
	 * sees it consumed even before React re-renders.
	 */
	takeInPromptInstruction: () => boolean;

	/** Propagate cached initialize() capabilities into session state
	 * without creating a session (I54 — fresh-tab image paste). */
	applyInitCapabilities: () => void;
	/**
	 * D3: an eager initialize failed. A failure with a known reason (older
	 * kiro-cli without V3) puts the tab in error and shows it; returns false
	 * for any other failure, which stays non-fatal.
	 */
	applyInitFailure: (error: unknown) => boolean;

	// Config
	setMode: (modeId: string) => Promise<void>;
	setModel: (modelId: string) => Promise<void>;
	setConfigOption: (configId: string, value: string) => Promise<void>;

	/** Handle session-level updates (commands, mode, config, usage, error) */
	handleSessionUpdate: (update: SessionUpdate) => void;
}

// ============================================================================
// Hook Implementation
// ============================================================================

/** I459: fakes and older clients without the method don't take it. */
function clientTakesSystemPrompt(client: AcpClient): boolean {
	return (
		typeof client.takesSystemPrompt === "function" && client.takesSystemPrompt()
	);
}

export function useAgentSession(
	agentClient: AcpClient,
	settingsAccess: ISettingsAccess,
	workingDirectory: string,
	setErrorInfo: React.Dispatch<React.SetStateAction<ErrorInfo | null>>,
	initialAgentId?: string,
	/**
	 * Mode a quick prompt asked this tab to start in (id or display name).
	 * One-shot: applied to the first session that reaches ready (a failed
	 * start keeps it for the retry, I322) and never saved as the agent's
	 * default. An agent switch before that drops it.
	 */
	initialModeRequest?: string,
	/**
	 * A restored tab's own mode id (persisted per tab). One-shot: replaces
	 * the agent's saved mode for the tab's first session (its load, or the
	 * new session a failed load falls back to, I325); never saved, and
	 * silently ignored when the session no longer offers it (I231).
	 */
	restoredModeId?: string,
	/**
	 * I459 B2: the vault root, for the briefing composed as `systemPrompt`.
	 * Absent → the working directory.
	 */
	vaultRoot?: string,
	/**
	 * Whether this tab is a helper (`spawnedBy`), read at call time. A
	 * helper's session-tool picks are never remembered for the agent (I479).
	 */
	isHelperTab?: () => boolean,
): UseAgentSessionReturn {
	// Kept in a ref so `applyConfigOption`'s deps don't change each render.
	const isHelperTabRef = useRef(isHelperTab);
	isHelperTabRef.current = isHelperTab;
	const pendingRestoredModeRef = useRef<string | undefined>(restoredModeId);
	/**
	 * I325: the picks a tab was running with when its process went away (idle
	 * release, soft reload). Its reconnect, or the new session a failed
	 * reconnect falls back to, re-applies them instead of the agent's saved
	 * picks, never saving them. Cleared once a session is ready, and by New
	 * chat, an agent switch, a hard reload and Restart agent (closeSession).
	 */
	const releasedPicksRef = useRef<SavedConfigPicks | undefined>(undefined);
	/**
	 * I478: the picks a pick re-apply (createSession, updateSessionFromLoad)
	 * is sending, set before its restore await and cleared by identity after.
	 * `rearmPicks` overlays them on the live picks. Cleared with the I325 refs.
	 */
	const inFlightPicksRef = useRef<SavedConfigPicks | undefined>(undefined);
	/**
	 * I478 slice 2: each `createSession` takes the next number; a later
	 * start, New chat, an agent switch or a close moves it on, so an older
	 * start that finishes late ends silently instead of binding or warning.
	 */
	const startGenerationRef = useRef(0);
	// ============================================================
	// Session State
	// ============================================================

	const initialSettings = settingsAccess.getSnapshot();
	const effectiveInitialAgentId =
		initialAgentId || getDefaultAgentId(initialSettings);
	const initialAgent = getCurrentAgent(
		initialSettings,
		effectiveInitialAgentId,
	);
	// The quick prompt's mode request, with the agent it was asked of (I322).
	const pendingModeRequestRef = useRef<
		{ mode: string; agentId: string } | undefined
	>(
		initialModeRequest
			? { mode: initialModeRequest, agentId: effectiveInitialAgentId }
			: undefined,
	);

	const [session, setSession] = useState<ChatSession>(() =>
		createInitialSession(
			effectiveInitialAgentId,
			initialAgent.displayName,
			workingDirectory,
		),
	);

	const isReady = session.state === "ready";

	// Ref for accessing latest session in callbacks without deps
	const sessionRef = useRef(session);
	/** I459 B7: mirrors `needsInPromptInstruction`, written with it. */
	const needsInPromptRef = useRef(false);
	/** I217: per-session saved picks still waiting for their option to appear. */
	const pendingPicks = useRef<Map<string, SavedConfigPicks>>(new Map());
	/**
	 * I217: newest full config snapshot per session. Config options arrive as
	 * full snapshots from three places (the session/new response, each
	 * config_option_update, each set_config_option result) and the newest
	 * one is the truth. Kiro CLI V3 can push an update while createSession
	 * is still awaiting, so createSession reads from here instead of trusting
	 * its own older response.
	 */
	const configSnapshots = useRef<Map<string, SessionConfigOption[]>>(new Map());
	sessionRef.current = session;

	// ============================================================
	// Session Update Handler (session-level only)
	// ============================================================

	const handleSessionUpdate = useCallback(
		(update: SessionUpdate) => {
			switch (update.type) {
				case "available_commands_update":
					setSession((prev) => ({
						...prev,
						availableCommands: update.commands,
					}));
					break;
				case "current_mode_update":
					setSession((prev) => {
						if (!prev.modes) return prev;
						return {
							...prev,
							modes: {
								...prev.modes,
								currentModeId: update.currentModeId,
							},
						};
					});
					break;
				case "config_option_update":
					if (update.sessionId) {
						configSnapshots.current.set(
							update.sessionId,
							update.configOptions,
						);
					}
					setSession((prev) => ({
						...prev,
						configOptions: update.configOptions,
					}));
					break;
				case "usage_update":
					setSession((prev) => ({
						...prev,
						usage: {
							used: update.used,
							size: update.size,
							cost: update.cost ?? undefined,
						},
					}));
					break;
				case "model_update":
					// I258: stamp the selection this confirmation arrived
					// under, so a later picker switch makes it stale.
					setSession((prev) => ({
						...prev,
						confirmedModelId: update.modelId,
						confirmedUnder: deriveModelSelection(prev),
					}));
					break;
				case "process_error":
					setSession((prev) => ({ ...prev, state: "error" }));
					setErrorInfo({
						title:
							update.error.title ||
							t("chat.acpErrors.titleAgent"),
						message:
							update.error.message ||
							t("chat.acpErrors.errorOccurred"),
						suggestion: update.error.suggestion,
					});
					break;

				default:
					// Message-level updates are handled elsewhere; this
					// session-level handler intentionally ignores them.
					break;
			}
		},
		[setErrorInfo],
	);

	// ============================================================
	// Session Lifecycle
	// ============================================================

	// I459 B2: the same composition the first-message path uses, without the
	// <obsidian_system_instruction> wrapper.
	const composeBriefing = useCallback(
		(cwd: string, helperSessions: boolean): string | null => {
			const settings = settingsAccess.getSnapshot();
			const text = composeObsidianSystemPrompt(
				settings.obsidianSystemPrompt ?? DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS,
				{
					cwd,
					vaultRoot: vaultRoot ?? cwd,
					replyLanguageName: getReplyLanguage()?.englishName ?? null,
					helperSessions,
				},
			);
			return text && text.length > 0 ? text : null;
		},
		[settingsAccess, vaultRoot],
	);

	const createSession = useCallback(
		async (overrideAgentId?: string, overrideCwd?: string) => {
			const effectiveCwd = overrideCwd || workingDirectory;
			const settings = settingsAccess.getSnapshot();
			const agentId = overrideAgentId || getDefaultAgentId(settings);
			const currentAgent = getCurrentAgent(settings, agentId);
			// I322: kept until a session is ready, so a retry after a failed
			// start still runs in the quick prompt's mode. An agent switch drops
			// it (setAgentWithoutSession); a request made of another agent is
			// still never applied here, as a backstop, and counts as unmet.
			const modeRequest = pendingModeRequestRef.current;
			const gen = ++startGenerationRef.current;
			const superseded = () => startGenerationRef.current !== gen;
			// The picks this start sends, once known (its catch clears by identity).
			let startPicks: SavedConfigPicks | undefined;
			const requestFromOtherAgent =
				modeRequest !== undefined && modeRequest.agentId !== agentId;

			needsInPromptRef.current = false;
			setSession((prev) => ({
				...prev,
				sessionId: null,
				state: "initializing",
				unmetModeRequest: undefined,
				systemPromptDelivered: false,
				needsInPromptInstruction: false,
				statedTools: undefined,
				agentId: agentId,
				agentDisplayName: currentAgent.displayName,
				authMethods: [],
				availableCommands: undefined,
				modes: undefined,
				models: undefined,
				// Clear the prior session's confirmed model — the new session
				// hasn't confirmed one yet, so the header must not carry the
				// old model through the initializing window (I197).
				confirmedModelId: undefined,
				confirmedUnder: undefined,
				configOptions: undefined,
				usage: undefined,
				promptCapabilities: prev.promptCapabilities,
				agentCapabilities: prev.agentCapabilities,
				capabilities: prev.capabilities,
				// A different agent is a different process: its engine is
				// unknown until it initializes, so don't carry the old one
				// through connecting or a failed start (I250 review).
				kiroEngine:
					agentId === prev.agentId ? prev.kiroEngine : undefined,
				// Nor its name and version (I478 slice 2 review L5).
				agentInfo: agentId === prev.agentId ? prev.agentInfo : undefined,
				kiroCli: agentId === prev.agentId ? prev.kiroCli : undefined,
				// I302: kept for the same agent so the update tip doesn't
				// flicker through a V2 respawn; the new init result replaces it.
				kiroEngineFallback:
					agentId === prev.agentId ? prev.kiroEngineFallback : undefined,
				createdAt: new Date(),
				lastActivityAt: new Date(),
			}));
			setErrorInfo(null);

			try {
				const agentSettings = findAgentSettings(settings, agentId);

				if (!agentSettings) {
					setSession((prev) => ({ ...prev, state: "error" }));
					setErrorInfo({
						title: t("chat.acpErrors.agentNotFoundTitle"),
						message: t("chat.acpErrors.agentNotFound", {
							agentId,
						}),
						suggestion: t("chat.acpErrors.checkYourAgentConfig"),
					});
					return null;
				}

				// I325: a released tab's own picks win over the agent's saved ones.
				const releasedPicks = releasedPicksRef.current;
				// Kiro V3 session tools: the agent's remembered composer picks
				// at call time (I479), with a released tab's own on top.
				const sessionTools = overlaySessionTools(
					resolveAgentSessionTools(settings, agentId),
					releasedPicks?.sessionTools,
				);
				const agentConfig = buildAgentConfigWithApiKey(
					settings,
					agentSettings,
					agentId,
					effectiveCwd,
				);

				const initResult =
					!agentClient.isInitialized() ||
					agentClient.getCurrentAgentId() !== agentId
						? await agentClient.initialize(agentConfig)
						: null;

				// Kiro CLI V3 takes the saved model / effort as session/new
				// inputs and applies them itself, so the restore can't race a
				// model list that arrives after the response (I217).
				// A restored tab whose load failed starts in its own mode too (I231).
				const restoredMode = pendingRestoredModeRef.current;
				const savedPicks = overlayPicks(
					savedConfigPicks(settings, agentId),
					releasedPicks,
				);
				const picksAsInputs =
					typeof agentClient.acceptsInitialConfigPicks === "function" &&
					agentClient.acceptsInitialConfigPicks();
				// Tools are passed only when one resolves on (Local sessions
				// does by default on V3, I419).
				const initialPicks = {
					modelId: savedPicks.model,
					effortLevel: savedPicks.thoughtLevel,
				};
				// The tools that actually go on session/new; the fallback for
				// the session's own values (`sessionToolOn`, I480).
				const stated = statedSessionTools(picksAsInputs, sessionTools);
				// I459 B1, B2: the briefing goes as systemPrompt to agents that
				// take it; the client leaves it out for the rest.
				const briefing = clientTakesSystemPrompt(agentClient)
					? composeBriefing(effectiveCwd, stated.local === true)
					: null;
				const hasStated = Object.keys(stated).length > 0;
				const sessionResult = briefing
					? await agentClient.newSession(
							effectiveCwd,
							picksAsInputs ? initialPicks : undefined,
							picksAsInputs && hasStated ? stated : undefined,
							{ systemPrompt: briefing },
						)
					: picksAsInputs
						? hasStated
							? await agentClient.newSession(
									effectiveCwd,
									initialPicks,
									stated,
								)
							: await agentClient.newSession(effectiveCwd, initialPicks)
						: await agentClient.newSession(effectiveCwd);
				const systemPromptSent = sessionResult.systemPromptSent === true;
				// B4: saved at bind, before any transcript exists.
				if (briefing && systemPromptSent && sessionResult.sessionId) {
					void settingsAccess.sessionStore
						?.bindSystemPrompt({
							sessionId: sessionResult.sessionId,
							agentId,
							value: {
								text: briefing,
								cwd: effectiveCwd,
								vaultRoot: vaultRoot ?? effectiveCwd,
							},
						})
						.catch((e: unknown) =>
							getLogger().warn("[I459] Saving the systemPrompt failed:", e),
						);
				}

				// Pre-compute restored modes/models/configOptions BEFORE
				// marking state as "ready" to avoid a UI race: without this,
				// the dropdowns briefly show the agent's default values and
				// a message sent during the window hits the agent in the
				// wrong mode. With this, the first render after session
				// creation already shows the user's saved selection.
				let finalModes = sessionResult.modes;
				let finalModels = sessionResult.models;
				let finalConfigOptions = sessionResult.configOptions;

				// An update for this brand-new session id can only be newer
				// than the response, so the response is recorded only when no
				// update beat createSession here (I217).
				const sid = sessionResult.sessionId;
				if (sid && sessionResult.configOptions && !configSnapshots.current.has(sid)) {
					configSnapshots.current.set(sid, sessionResult.configOptions);
				}
				const baseConfigOptions = sid
					? configSnapshots.current.get(sid)
					: undefined;

				// A quick prompt's mode (id or display name) replaces the saved
				// mode for this session only. The re-apply below doesn't persist,
				// so `lastUsedModes` keeps the user's own pick.
				const modeTarget: { modeId?: string; unmet?: string } =
					requestFromOtherAgent
						? { unmet: modeRequest.mode }
						: resolveModeRequest(modeRequest?.mode, {
								modes: sessionResult.modes,
								configOptions: baseConfigOptions,
								modeListMayArriveLate: picksAsInputs,
							});
				const tabMode =
					!modeTarget.modeId && restoredMode
						? resolveModeRequest(restoredMode, {
								modes: sessionResult.modes,
								configOptions: baseConfigOptions,
								// A stored mode id; on V3 its option can arrive late.
								modeListMayArriveLate: picksAsInputs,
							}).modeId
						: undefined;
				// A quick prompt's mode wins, then the restored tab's own mode.
				const mode = modeTarget.modeId ?? tabMode;
				const picks: SavedConfigPicks = mode
					? { ...savedPicks, mode }
					: savedPicks;
				// I478 slice 2: a superseded start doesn't publish its picks or
				// run the restore; the superseding call owns the tab.
				if (superseded()) return null;
				startPicks = picks;
				inFlightPicksRef.current = picks;

				if (baseConfigOptions && sessionResult.sessionId) {
					const restoredOptions = await restoreConfigOptions(
						agentClient,
						sessionResult.sessionId,
						baseConfigOptions,
						// Also on V3: the server already applied the inputs, so
						// these are no-ops unless it dropped one (it drops
						// effortLevel on a cold start, I217).
						picks,
					);
					// A set_config_option result is newer than anything
					// delivered before it; a later update replaces it in turn.
					if (restoredOptions !== baseConfigOptions) {
						configSnapshots.current.set(sid, restoredOptions);
					}
					finalConfigOptions =
						configSnapshots.current.get(sid) ?? restoredOptions;
					if (picksAsInputs) {
						// Picks whose option isn't in the response yet are
						// checked when it arrives in a config_option_update.
						pendingPicks.current.set(
							sessionResult.sessionId,
							reconcilePendingPicks(finalConfigOptions, picks)
								.stillPending,
						);
					}
				} else if (sessionResult.sessionId) {
					const restored = await restoreLegacyConfig(
						agentClient,
						sessionResult,
						picks.model,
						picks.mode,
					);
					finalModes = restored.modes;
					finalModels = restored.models;
				}

				// I478 slice 2: checked before the one-shot clears, so a failed
				// start keeps them for the retry. Superseded first: the
				// superseding call owns the tab, initialized or not.
				if (superseded()) {
					if (inFlightPicksRef.current === picks) inFlightPicksRef.current = undefined;
					return null;
				}
				// The process ended during the restore (its errors are swallowed).
				if (!agentClient.isInitialized()) throw new ProcessEndedError();

				if (inFlightPicksRef.current === picks) {
					inFlightPicksRef.current = undefined;
				}
				if (releasedPicksRef.current === releasedPicks) {
					releasedPicksRef.current = undefined;
				}
				if (pendingRestoredModeRef.current === restoredMode) {
					pendingRestoredModeRef.current = undefined;
				}
				if (pendingModeRequestRef.current === modeRequest) {
					pendingModeRequestRef.current = undefined;
				}
				needsInPromptRef.current = false;
				setSession((prev) => ({
					...prev,
					sessionId: sessionResult.sessionId,
					state: "ready",
					systemPromptDelivered: systemPromptSent,
					needsInPromptInstruction: false,
					statedTools: stated,
					// A start that finishes after an agent switch reports nothing for
					// the new agent: the switch already said why the prompt came back.
					unmetModeRequest:
						prev.agentId === agentId ? modeTarget.unmet : undefined,
					authMethods: initResult?.authMethods ?? [],
					modes: finalModes,
					models: finalModels,
					configOptions: finalConfigOptions,
					promptCapabilities: initResult
						? initResult.promptCapabilities
						: (agentClient.getInitializeResult()
								?.promptCapabilities ??
							prev.promptCapabilities),
					agentCapabilities: initResult
						? initResult.agentCapabilities
						: (agentClient.getInitializeResult()
								?.agentCapabilities ??
							prev.agentCapabilities),
					capabilities: initResult
						? initResult.capabilities
						: (agentClient.getInitializeResult()?.capabilities ??
							prev.capabilities),
					agentInfo: initResult
						? initResult.agentInfo
						: (agentClient.getInitializeResult()?.agentInfo ??
							prev.agentInfo),
					// An init result's engine is taken as-is: undefined
					// means "no engine", not "unknown" (I250).
					kiroEngine: initResult
						? initResult.kiroEngine
						: launchedEngine(agentClient.getInitializeResult(), prev),
					kiroCli: initResult
						? initResult.kiroCli
						: (agentClient.getInitializeResult()?.kiroCli ??
							prev.kiroCli),
					kiroEngineFallback: initResult
						? initResult.kiroEngineFallback
						: launchedFallback(agentClient.getInitializeResult(), prev),
					lastActivityAt: new Date(),
				}));

				return sessionResult.sessionId;
			} catch (error) {
				// I478: a failed start sends nothing more (by identity, so an
				// old start's late catch can't clear a newer start's picks).
				if (startPicks && inFlightPicksRef.current === startPicks) {
					inFlightPicksRef.current = undefined;
				}
				// I478 slice 2: a superseded start fails silently.
				if (superseded()) return null;
				// I270: a disconnect or another initialize replaced this one;
				// that call owns the tab's state, so leave it alone.
				if (isInitializeSuperseded(error)) return null;
				// I302: a failed start shows its error, not the update tip.
				setSession((prev) => ({
					...prev,
					state: "error",
					kiroEngineFallback: undefined,
				}));
				// D3: a startup failure with a known reason shows that reason.
				if (isAgentStartupError(error)) {
					setErrorInfo(error.info);
					return null;
				}
				// I478 slice 2: only when no banner is up, so a connection-loss
				// banner raised for the same exit stays.
				const failed: ErrorInfo =
					error instanceof ProcessEndedError
						? {
								title: t("chat.acpErrors.sessionCreationFailedTitle"),
								message: t("chat.acpErrors.sessionCreationFailed", {
									message: t("chat.acpErrors.agentStoppedWhileStarting", {
										agent: currentAgent.displayName,
									}),
								}),
								suggestion: t("acp.connectionLost.restartHint"),
							}
						: {
								title: t("chat.acpErrors.sessionCreationFailedTitle"),
								message: t("chat.acpErrors.sessionCreationFailed", {
									message: extractErrorMessage(error),
								}),
								suggestion: t("chat.acpErrors.checkConfigTryAgain"),
							};
				setErrorInfo((prev) => prev ?? failed);
				return null;
			}
		},
		[agentClient, settingsAccess, workingDirectory, setErrorInfo, composeBriefing, vaultRoot],
	);

	const restartSession = useCallback(
		async (newAgentId?: string, overrideCwd?: string) => {
			// I325: a new chat starts from the agent's saved picks.
			startGenerationRef.current++;
			releasedPicksRef.current = undefined;
			pendingRestoredModeRef.current = undefined;
			inFlightPicksRef.current = undefined;
			await createSession(newAgentId, overrideCwd);
		},
		[createSession],
	);

	const closeSession = useCallback(async () => {
		// I325: what follows (hard reload, Restart agent) is a fresh session,
		// which starts from the agent's saved picks, as on a live tab.
		startGenerationRef.current++;
		releasedPicksRef.current = undefined;
		pendingRestoredModeRef.current = undefined;
		inFlightPicksRef.current = undefined;
		// I259: a tab close's session/delete may still be in flight (the tab's
		// unmount cleanup lands here); don't kill the process under it.
		await agentClient.whenDeletesSettled();
		const s = sessionRef.current;
		if (s.sessionId) {
			try {
				await agentClient.cancel(s.sessionId);
			} catch (error) {
				getLogger().warn("Failed to cancel session:", error);
			}
		}
		try {
			await agentClient.disconnect();
		} catch (error) {
			getLogger().warn("Failed to disconnect:", error);
		}
		setSession((prev) => ({
			...prev,
			sessionId: null,
			state: "disconnected",
		}));
	}, [agentClient]);

	const closeLiveSession = useCallback(async () => {
		const id = sessionRef.current.sessionId;
		if (!id) return;
		await agentClient.closeSession(id);
	}, [agentClient]);

	const releaseSession = useCallback(async () => {
		// [[Agent-Spawned Sessions]] §7: an attached client has no process of
		// its own; disconnect() would only drop the helper's attachment.
		if (typeof agentClient.isAttached === "function" && agentClient.isAttached())
			return;
		// No cancel: an idle tab has nothing in flight (busy signals hold the
		// release otherwise). Models, modes and commands stay for display.
		// I325: the reconnect re-applies the picks this tab is running with.
		releasedPicksRef.current = livePicksOf(sessionRef.current);
		// The live picks already include a restored tab's own mode (I231).
		pendingRestoredModeRef.current = undefined;
		setSession((prev) => ({
			...prev,
			sessionId: null,
			state: "disconnected",
		}));
		await agentClient.disconnect();
		await agentClient.whenTornDown();
	}, [agentClient]);

	// [[Agent-Spawned Sessions]] §2 Detaching: the attached client already
	// dropped its attachment; there is no process of this tab's to stop.
	const rearmPicks = useCallback(() => {
		const live = livePicksOf(sessionRef.current);
		const intent = inFlightPicksRef.current;
		// A new object, so a re-apply's late identity clear can't erase it.
		releasedPicksRef.current = intent ? { ...overlayPicks(live, intent) } : live;
	}, []);

	const markDetached = useCallback(() => {
		setSession((prev) => ({
			...prev,
			sessionId: null,
			state: "disconnected",
		}));
	}, []);

	const unbindSessionId = useCallback(() => {
		sessionRef.current = { ...sessionRef.current, sessionId: null };
		setSession((prev) => ({ ...prev, sessionId: null }));
	}, []);

	const restartForReload = useCallback(
		async (stillCurrent: () => boolean) => {
			setErrorInfo(null);
			setSession((prev) => ({
				...prev,
				sessionId: null,
				state: "initializing",
			}));
			await agentClient.whenDeletesSettled();
			if (!stillCurrent()) return;
			await agentClient.disconnect();
			await agentClient.whenTornDown();
		},
		[agentClient],
	);

	const forceRestartAgent = useCallback(async () => {
		const currentAgentId = sessionRef.current.agentId;
		await agentClient.disconnect();
		await createSession(currentAgentId);
	}, [agentClient, createSession]);

	const cancelOperation = useCallback(async () => {
		const s = sessionRef.current;
		if (!s.sessionId) return;
		try {
			await agentClient.cancel(s.sessionId);
			setSession((prev) => ({ ...prev, state: "ready" }));
		} catch (error) {
			getLogger().warn("Failed to cancel operation:", error);
			setSession((prev) => ({ ...prev, state: "ready" }));
		}
	}, [agentClient]);

	const getAvailableAgents = useCallback(() => {
		const settings = settingsAccess.getSnapshot();
		return getAvailableAgentsFromSettings(settings);
	}, [settingsAccess]);

	// Switch the tab's agent without creating a session (idle-switch path).
	// Updates session.agentId — the source of truth the lazy acquisition
	// reads via selectAcquisitionAgent — and clears stale per-agent session
	// fields so the previous agent's modes/models/capabilities don't leak.
	// No ACP call; the lazy path connects to this agent on first send.
	const setAgentWithoutSession = useCallback(
		(agentId: string) => {
			// I325: New chat and an agent switch start from the agent's saved
			// picks, as on a tab that was never released.
			startGenerationRef.current++;
			releasedPicksRef.current = undefined;
			pendingRestoredModeRef.current = undefined;
			inFlightPicksRef.current = undefined;
			// I322: a quick prompt's mode belongs to the agent it was asked of.
			// Dropped here, so a start still connecting for the old agent can't
			// use it up and leave the next agent's start to send the prompt in
			// its saved mode.
			const request = pendingModeRequestRef.current;
			let dropped: string | undefined;
			if (request && request.agentId !== agentId) {
				pendingModeRequestRef.current = undefined;
				dropped = request.mode;
			}
			const settings = settingsAccess.getSnapshot();
			const nextAgent = getCurrentAgent(settings, agentId);
			needsInPromptRef.current = false;
			setSession((prev) => ({
				...prev,
				agentId,
				agentDisplayName: nextAgent.displayName,
				sessionId: null,
				state: "disconnected",
				systemPromptDelivered: false,
				needsInPromptInstruction: false,
				statedTools: undefined,
				authMethods: [],
				availableCommands: undefined,
				modes: undefined,
				models: undefined,
				// The previous agent's confirmed model must not survive a
				// switch — the header reads confirmedModelId directly, so a
				// stale value renders the old model under the new agent (I197).
				confirmedModelId: undefined,
				confirmedUnder: undefined,
				configOptions: undefined,
				usage: undefined,
				promptCapabilities: undefined,
				agentCapabilities: undefined,
				capabilities: undefined,
				agentInfo: undefined,
				kiroEngine: undefined,
				kiroCli: undefined,
				kiroEngineFallback: undefined,
				lastActivityAt: new Date(),
			}));
			setErrorInfo(null);
			return dropped;
		},
		[settingsAccess, setErrorInfo],
	);

	const currentStart = useCallback((): (() => boolean) => {
		const gen = startGenerationRef.current;
		return () => startGenerationRef.current === gen;
	}, []);

	const updateSessionFromLoad = useCallback(
		async (
			sessionId: string,
			modes?: SessionModeState,
			models?: SessionModelState,
			configOptions?: SessionConfigOption[],
			systemPrompt?: SystemPromptFlags,
			stillCurrent?: () => boolean,
		): Promise<LoadApplyResult> => {
			// I502: the tab moved on since the caller's work started (New
			// chat, an agent switch, a close, or the caller's own check).
			// First, before anything below writes: a superseded load leaves
			// the error, the restored mode and the in-flight picks alone.
			const entry = currentStart();
			const current = () => entry() && (stillCurrent?.() ?? true);
			if (!current()) return "superseded";
			// A load that succeeds ends any earlier failure, as createSession
			// does: a retry that recovered the restored session must not sit
			// under "Session Creation Failed". Cleared before any await (I280).
			setErrorInfo(null);

			// Pre-compute restored config BEFORE marking ready to avoid a UI
			// race where the dropdowns briefly show the agent's current values
			// before the user's saved selection is re-applied. See the matching
			// refactor in createSession for the rationale.
			const s = sessionRef.current;
			const settings = settingsAccess.getSnapshot();
			const agentId = s.agentId;

			let finalModes = modes;
			let finalModels = models;
			let finalConfigOptions = configOptions;

			// I231: the restored tab's own mode wins over the agent's saved
			// mode when the session still offers it; otherwise fall back
			// silently (a restore must never block a send).
			const restoredMode = pendingRestoredModeRef.current;
			pendingRestoredModeRef.current = undefined;
			// I325: a released tab's own picks win over the agent's saved ones.
			const releasedPicks = releasedPicksRef.current;
			const savedPicks = overlayPicks(
				savedConfigPicks(settings, agentId),
				releasedPicks,
			);
			const tabMode = restoredMode
				? resolveModeRequest(restoredMode, {
						modes,
						configOptions,
						modeListMayArriveLate: false,
					}).modeId
				: undefined;
			const picks = tabMode ? { ...savedPicks, mode: tabMode } : savedPicks;
			inFlightPicksRef.current = picks;

			// Kiro CLI V3 stores model, effort and mode per session, so a
			// loaded or forked session keeps its own (S3 decision a1).
			const keepsOwnConfig =
				typeof agentClient.storesSessionConfig === "function" &&
				agentClient.storesSessionConfig();

			if (configOptions && sessionId && keepsOwnConfig) {
				finalConfigOptions = configOptions;
			} else if (configOptions && sessionId) {
				finalConfigOptions = await restoreConfigOptions(
					agentClient,
					sessionId,
					configOptions,
					picks,
				);
			} else if (sessionId && modes) {
				const restored = await restoreLegacyConfig(
					agentClient,
					{ sessionId, modes, models, configOptions: undefined },
					picks.model,
					picks.mode,
				);
				finalModes = restored.modes;
				finalModels = restored.models;
			}

			if (inFlightPicksRef.current === picks) {
				inFlightPicksRef.current = undefined;
			}
			// I502: superseded during the re-apply. The newer start owns the
			// tab's state and refs, so write nothing. Checked before the
			// process: a New chat that respawns ends it too.
			if (!current()) return "superseded";
			// I478 slice 2: the process ended during the re-apply. Don't bind
			// the dead id as ready; keep the tab's picks for the reconnect.
			if (!agentClient.isInitialized()) return "process-ended";
			if (releasedPicksRef.current === releasedPicks) {
				releasedPicksRef.current = undefined;
			}
			// I322: a quick prompt's mode request is for the tab's first session;
			// a loaded one counts, so a later new session doesn't pick it up.
			pendingModeRequestRef.current = undefined;
			needsInPromptRef.current = systemPrompt?.needsInPromptInstruction ?? false;
			setSession((prev) => ({
				...prev,
				sessionId,
				state: "ready",
				// A reconnect has no unmet request: otherwise the first send after
				// an idle release or a reload bounces back to the composer (I322).
				unmetModeRequest: undefined,
				// I459 B3: written with the sessionId it describes.
				systemPromptDelivered: systemPrompt?.systemPromptDelivered ?? false,
				needsInPromptInstruction:
					systemPrompt?.needsInPromptInstruction ?? false,
				// Agent Console didn't state this session's tools; its own
				// config options report them (`sessionToolOn`, I480).
				statedTools: undefined,
				modes: finalModes ?? prev.modes,
				models: finalModels ?? prev.models,
				configOptions: finalConfigOptions ?? prev.configOptions,
				// LoadSessionResponse carries no capabilities; recover them
				// from the cached init result so restored tabs match fresh
				// tabs (I47 — screenshot paste in restored tabs).
				promptCapabilities:
					agentClient.getInitializeResult()?.promptCapabilities ??
					prev.promptCapabilities,
				agentCapabilities:
					agentClient.getInitializeResult()?.agentCapabilities ??
					prev.agentCapabilities,
				capabilities:
					agentClient.getInitializeResult()?.capabilities ??
					prev.capabilities,
				kiroEngine: launchedEngine(
					agentClient.getInitializeResult(),
					prev,
				),
				kiroCli:
					agentClient.getInitializeResult()?.kiroCli ??
					prev.kiroCli,
				kiroEngineFallback: launchedFallback(
					agentClient.getInitializeResult(),
					prev,
				),
				// I247: the header's Engine line for non-Kiro agents.
				agentInfo:
					agentClient.getInitializeResult()?.agentInfo ??
					prev.agentInfo,
				lastActivityAt: new Date(),
			}));
			return "bound";
		},
		[agentClient, settingsAccess, setErrorInfo, currentStart],
	);

	const systemPromptForReconnect = useCallback(
		(sessionId: string, cwd: string): ReconnectSystemPrompt =>
			resolveReconnectSystemPrompt({
				saved: settingsAccess.sessionStore?.getSystemPrompt(sessionId),
				cwd,
				vaultRoot: vaultRoot ?? cwd,
				// Agent Console states no helper tools on a reconnect.
				compose: () => composeBriefing(cwd, false),
				boundWithSystemPrompt:
					settingsAccess
						.getSnapshot()
						.savedSessions?.some(
							(s) => s.systemPromptSessionId === sessionId,
						) === true,
			}),
		[settingsAccess, vaultRoot, composeBriefing],
	);

	const settleSystemPrompt = useCallback(
		(args: {
			kind: "load" | "resume" | "fork";
			offered: ReconnectSystemPrompt;
			result: SessionResult;
			hasAnyUserMessage: boolean;
		}): SystemPromptFlags => {
			const sent = args.result.systemPromptSent === true;
			const { offered } = args;
			// B4: a recompose replaces the entry; a fork saves under its new id.
			if (
				sent &&
				offered.kind !== "none" &&
				(offered.kind === "recomposed" || args.kind === "fork")
			) {
				void settingsAccess.sessionStore
					?.bindSystemPrompt({
						sessionId: args.result.sessionId,
						agentId: sessionRef.current.agentId,
						value: offered.value,
					})
					.catch((e: unknown) =>
						getLogger().warn("[I459] Saving the systemPrompt failed:", e),
					);
			}
			const record = settingsAccess
				.getSnapshot()
				.savedSessions?.find((s) => s.sessionId === args.result.sessionId);
			return decideSystemPromptFlags({
				kind: args.kind,
				takesSystemPrompt: clientTakesSystemPrompt(agentClient),
				offered: offered.kind !== "none",
				sent,
				hasAnyUserMessage: args.hasAnyUserMessage,
				boundWithSystemPrompt:
					record?.systemPromptSessionId === args.result.sessionId,
			});
		},
		[agentClient, settingsAccess],
	);

	const takeInPromptInstruction = useCallback((): boolean => {
		if (!needsInPromptRef.current) return false;
		needsInPromptRef.current = false;
		setSession((prev) =>
			prev.needsInPromptInstruction
				? { ...prev, needsInPromptInstruction: false }
				: prev,
		);
		return true;
	}, []);

	const reloadSession = useCallback(async (
		setIgnoreUpdates?: (ignore: boolean) => void,
		haveLocalHistory?: () => boolean,
		stillCurrent: () => boolean = () => true,
		/** I459 B3: the transcript holds any user message (with or without sentAt). */
		hasAnyUserMessage?: () => boolean,
	): Promise<ReloadSessionFlowResult> => {
		// [[Agent-Spawned Sessions]] §2: the tab was attached while a step
		// waited. Stop before the next step touches the client.
		// I502: a New chat, an agent switch or a close during any step
		// supersedes it too (the start counter moved since the reload began).
		const startCurrent = currentStart();
		const current = () => stillCurrent() && startCurrent();
		const ensureCurrent = (): void => {
			if (!current()) throw new ReloadSupersededError();
		};
		const prev = sessionRef.current;
		const sessionId = prev.sessionId;
		const agentId = prev.agentId;
		const canResume = prev.capabilities?.restoresViaLoad === true;
		// I325: a reload is the same chat, so its resume or fresh session keeps
		// the picks this tab runs with, not the agent's saved ones.
		if (sessionId) {
			releasedPicksRef.current = livePicksOf(prev);
			pendingRestoredModeRef.current = undefined;
		}
		const effectiveCwd = workingDirectory;

		return reloadSessionFlow({
			sessionId,
			canResume,
			setIgnoreUpdates,
			// I502: the flow's catch and fresh-fallback guard see a New chat too.
			stillCurrent: current,
			onResumeError: (error) =>
				getLogger().warn(
					"[useAgentSession] Soft reload could not resume; starting fresh:",
					error,
				),
			// Soft reload: disconnect → wait for the old tree to exit →
			// re-init (fresh harness) → resume same id.
			resumeSameSession: async (sid: string) => {
				setSession((p) => ({ ...p, state: "initializing" }));
				setErrorInfo(null);
				await agentClient.disconnect();
				ensureCurrent();
				// I230: disconnect() tears the old tree down in the background.
				// Until it exits, the old process can still hold the session
				// (Kiro V2 rejects session/load with "Session is active in
				// another process"), so resuming early silently falls back to a
				// new session.
				await agentClient.whenTornDown();
				ensureCurrent();

				const settings = settingsAccess.getSnapshot();
				const agentSettings = findAgentSettings(settings, agentId);
				if (!agentSettings) {
					throw new Error(
						`Agent with ID "${agentId}" not found in settings`,
					);
				}
				const agentConfig = buildAgentConfigWithApiKey(
					settings,
					agentSettings,
					agentId,
					effectiveCwd,
				);
				await agentClient.initialize(agentConfig);
				ensureCurrent();
				// D2: the re-initialize picked up the current engine setting. A
				// V3 session on a V2 agent is never sent (V2 answers `Internal
				// error`); the flow starts fresh with reason "engine-changed".
				assertEngineCanResume(
					prev.kiroEngine,
					agentClient.getInitializeResult()?.kiroEngine,
					agentClient.getInitializeResult()?.kiroEngineFallback,
				);
				// I459 B4: the soft reload resends the saved briefing.
				const offered = systemPromptForReconnect(sid, effectiveCwd);
				const result = await agentClient.loadSession(
					sid,
					effectiveCwd,
					offered.kind === "none"
						? undefined
						: { systemPrompt: offered.value.text },
				);
				ensureCurrent();
				// I264: an empty load for a chat with a transcript means the
				// agent doesn't have it; throw so the flow starts fresh.
				assertLoadReplayed(
					sid,
					result.replayedConversationUpdates,
					haveLocalHistory?.() ?? false,
				);
				const applied = await updateSessionFromLoad(
					result.sessionId,
					result.modes,
					result.models,
					result.configOptions,
					settleSystemPrompt({
						kind: "load",
						offered,
						result,
						hasAnyUserMessage:
							hasAnyUserMessage?.() ?? haveLocalHistory?.() ?? false,
					}),
					current,
				);
				// I502: superseded during the re-apply: end silently.
				if (applied === "superseded") throw new ReloadSupersededError();
				if (applied === "process-ended") {
					// I478 slice 2: the process ended during the re-apply. Unbind
					// as markDetached does (a loss banner's `error` stays), then
					// fail the reload on the kept id.
					ensureCurrent();
					setSession((p) => ({
						...p,
						sessionId: null,
						state: p.state === "error" ? "error" : "disconnected",
					}));
					throw new ProcessEndedError();
				}
				return result.sessionId;
			},
			// Fresh session under a fresh harness. Transcript stays on screen
			// (local history); the caller never clears it on a soft reload.
			freshSession: async () => {
				ensureCurrent();
				await agentClient.disconnect();
				return createSession(agentId, effectiveCwd);
			},
		});
	}, [
		agentClient,
		settingsAccess,
		workingDirectory,
		createSession,
		updateSessionFromLoad,
		setErrorInfo,
		systemPromptForReconnect,
		settleSystemPrompt,
		currentStart,
	]);

	// ============================================================
	// Config (including legacy)
	// ============================================================

	const setLegacyConfigValue = useCallback(
		async (kind: "mode" | "model", value: string) => {
			const s = sessionRef.current;
			if (!s.sessionId) {
				getLogger().debug(`Cannot set ${kind}: no active session`);
				return;
			}

			const previousValue =
				kind === "mode"
					? s.modes?.currentModeId
					: s.models?.currentModelId;

			setSession((prev) => applyLegacyValue(prev, kind, value));

			try {
				if (kind === "mode") {
					await agentClient.setSessionMode(s.sessionId, value);
				} else {
					await agentClient.setSessionModel(s.sessionId, value);
				}

				if (s.agentId) {
					const persistKey =
						kind === "mode" ? "lastUsedModes" : "lastUsedModels";
					const currentSettings = settingsAccess.getSnapshot();
					void settingsAccess.updateSettings({
						[persistKey]: {
							...currentSettings[persistKey],
							[s.agentId]: value,
						},
					});
				}
			} catch (error) {
				getLogger().error(`Failed to set ${kind}:`, error);
				if (previousValue) {
					setSession((prev) =>
						applyLegacyValue(prev, kind, previousValue),
					);
				}
			}
		},
		[agentClient, settingsAccess],
	);

	const setMode = useCallback(
		(modeId: string) => setLegacyConfigValue("mode", modeId),
		[setLegacyConfigValue],
	);

	const setModel = useCallback(
		(modelId: string) => setLegacyConfigValue("model", modelId),
		[setLegacyConfigValue],
	);

	/**
	 * Set a config option on the live session. A user pick (the default)
	 * is also saved as the agent's last-used value; a re-apply of picks that
	 * belong to this tab (I325) passes `persist: false`.
	 */
	const applyConfigOption = useCallback(
		async (configId: string, value: string, persist: boolean) => {
			const s = sessionRef.current;
			if (!s.sessionId) {
				getLogger().debug(
					"Cannot set config option: no active session",
				);
				return;
			}

			const previousConfigOptions = s.configOptions;

			setSession((prev) => {
				if (!prev.configOptions) return prev;
				return {
					...prev,
					configOptions: prev.configOptions.map((opt) =>
						opt.id === configId
							? { ...opt, currentValue: value }
							: opt,
					),
				};
			});

			try {
				const updatedOptions = await agentClient.setSessionConfigOption(
					s.sessionId,
					configId,
					value,
				);
				configSnapshots.current.set(s.sessionId, updatedOptions);
				const changedOption = updatedOptions.find(
					(o) => o.id === configId,
				);
				const category = changedOption?.category;
				// A user pick wins over a re-apply still waiting for this option,
				// so the late-option effect must not put the old value back (I325).
				if (persist && category) {
					dropPendingPick(pendingPicks.current, s.sessionId, category);
				}
				setSession((prev) => ({
					...prev,
					configOptions: updatedOptions,
				}));

				const persistKey =
					category && category in CONFIG_PICK_SETTINGS_KEY
						? CONFIG_PICK_SETTINGS_KEY[
								category as keyof typeof CONFIG_PICK_SETTINGS_KEY
							]
						: undefined;
				if (persist && persistKey && s.agentId) {
					const currentSettings = settingsAccess.getSnapshot();
					void settingsAccess.updateSettings({
						[persistKey]: {
							...currentSettings[persistKey],
							[s.agentId]: value,
						},
					});
				}
				// I479: a session-tool pick becomes the agent's starting value
				// for new chats, except from a helper tab.
				const toolKey = sessionToolKeyForConfigId(configId);
				if (
					persist &&
					toolKey &&
					changedOption &&
					s.agentId &&
					!(isHelperTabRef.current?.() ?? false)
				) {
					const update = rememberSessionToolPick(
						settingsAccess.getSnapshot(),
						s.agentId,
						toolKey,
						changedOption?.currentValue === "on",
					);
					if (update) void settingsAccess.updateSettings(update);
				}
			} catch (error) {
				getLogger().error("Failed to set config option:", error);
				if (previousConfigOptions) {
					setSession((prev) => ({
						...prev,
						configOptions: previousConfigOptions,
					}));
				}
			}
		},
		[agentClient, settingsAccess],
	);

	const setConfigOption = useCallback(
		(configId: string, value: string) =>
			applyConfigOption(configId, value, true),
		[applyConfigOption],
	);

	// Propagate cached initialize() capabilities into session state
	// WITHOUT creating a session. Lets a fresh lazy tab enable
	// capability-gated affordances (image paste) after eager-init
	// completes but before the user types / connects (I54).
	const applyInitFailure = useCallback(
		(error: unknown): boolean => {
			// I270: a newer start owns the tab's state; leave it alone.
			if (isInitializeSuperseded(error)) return false;
			// I302: whatever failed, the old process's V2 fallback no longer
			// describes this tab, so the update tip and tooltip reason go.
			setSession((prev) =>
				prev.kiroEngineFallback === undefined
					? prev
					: { ...prev, kiroEngineFallback: undefined },
			);
			if (!isAgentStartupError(error)) return false;
			setSession((prev) => ({ ...prev, state: "error" }));
			setErrorInfo(error.info);
			return true;
		},
		[setErrorInfo],
	);

	const applyInitCapabilities = useCallback(() => {
		const init = agentClient.getInitializeResult();
		if (!init) return;
		setSession((prev) => ({
			...prev,
			promptCapabilities:
				init.promptCapabilities ?? prev.promptCapabilities,
			agentCapabilities:
				init.agentCapabilities ?? prev.agentCapabilities,
			capabilities: init.capabilities ?? prev.capabilities,
			kiroEngine: init.kiroEngine,
			kiroCli: init.kiroCli ?? prev.kiroCli,
			kiroEngineFallback: init.kiroEngineFallback,
			agentInfo: init.agentInfo ?? prev.agentInfo,
		}));
	}, [agentClient]);

	// I217: a model the agent reports but doesn't offer (Kiro CLI V3 takes an
	// unknown saved model id without checking) would fail the first prompt.
	// Checked on every config snapshot – the session/new response and each
	// config_option_update – and reset once per session to the first offered
	// model, which also replaces the saved pick.
	const recoveredModelSessions = useRef<Set<string>>(new Set());
	// I217: saved picks sent as V3 session inputs whose option arrives late.
	// Resolved once per option, the first time it shows up (see createSession).
	useEffect(() => {
		const sid = session.sessionId;
		if (!sid || session.state !== "ready") return;
		const pending = pendingPicks.current.get(sid);
		if (!pending || Object.keys(pending).length === 0) return;
		const { apply, stillPending } = reconcilePendingPicks(
			session.configOptions,
			pending,
		);
		pendingPicks.current.set(sid, stillPending);
		// Re-applying picks that already belong to this tab or agent: never
		// save them, or a released tab's picks overwrite another tab's (I325).
		void (async () => {
			for (const { configId, value } of apply) {
				await applyConfigOption(configId, value, false);
			}
		})();
	}, [session.sessionId, session.state, session.configOptions, applyConfigOption]);
	useEffect(() => {
		const sid = session.sessionId;
		if (!sid || session.state !== "ready") return;
		const unoffered = findUnofferedModel(session.configOptions);
		if (!unoffered || recoveredModelSessions.current.has(sid)) return;
		recoveredModelSessions.current.add(sid);
		getLogger().log(
			`Model "${unoffered.rejected}" is not offered; switching to "${unoffered.fallback.value}"`,
		);
		new Notice(
			t("notices.savedModelUnavailable", {
				model: unoffered.rejected,
				fallback: unoffered.fallback.name,
			}),
		);
		// Replace the agent's saved model only when that is the one that's
		// gone: the rejected model may be a released tab's own pick (I325).
		const saved = settingsAccess.getSnapshot().lastUsedModels?.[session.agentId];
		void applyConfigOption(
			unoffered.configId,
			unoffered.fallback.value,
			saved === unoffered.rejected,
		);
	}, [
		session.sessionId,
		session.state,
		session.configOptions,
		session.agentId,
		settingsAccess,
		applyConfigOption,
	]);

	// ============================================================
	// Return
	// ============================================================

	return {
		session,
		isReady,
		createSession,
		restartSession,
		closeSession,
		releaseSession,
		restartForReload,
		markDetached,
		unbindSessionId,
		closeLiveSession,
		forceRestartAgent,
		reloadSession,
		cancelOperation,
		getAvailableAgents,
		setAgentWithoutSession,
		updateSessionFromLoad,
		currentStart,
		systemPromptForReconnect,
		settleSystemPrompt,
		takeInPromptInstruction,
		applyInitCapabilities,
		applyInitFailure,
		setMode,
		setModel,
		setConfigOption,
		handleSessionUpdate,
		rearmPicks,
	};
}
