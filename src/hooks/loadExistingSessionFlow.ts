import type { ChatMessage } from "../types/chat";
import {
	NO_AGENT_CAPABILITIES,
	type AgentCapabilities,
	type KiroEngineFallback,
	type SessionResult,
} from "../types/session";
import {
	decideEngineRestore,
	type EngineChangeReason,
	type SessionEngine,
} from "../resolvers/session-engine";
import { decideLoadReplay } from "../resolvers/load-replay";
import type { RestoreFailureKind } from "../resolvers/restore-failure";
import { classifyLoadError } from "../acp/load-error";
import { isAttachedSessionError } from "../utils/error-utils";

/** I282 plus §2 Failed acquisition: what kind of failure a load error was. */
function classifyRestoreError(err: unknown): RestoreFailureKind {
	return isAttachedSessionError(err) ? "attached" : classifyLoadError(err);
}

/**
 * `fallbackReason` on a failure says why the session couldn't be reopened
 * when the reason is known (D2: `"engine-changed"`). Absent → generic.
 * `failure` says what kind of failure it was (I282), so the owner can tell a
 * session the agent doesn't have from an agent it couldn't reach.
 */
export type SessionAcquisitionResult =
	| { ok: true; sessionId: string }
	| {
			ok: false;
			error: Error;
			fallbackReason?: EngineChangeReason;
			failure?: RestoreFailureKind;
	  };

export interface LoadExistingSessionFlowArgs {
	sessionId: string;
	cwd: string;
	/**
	 * Whether local history is already displayed (seeded on mount). When
	 * true, the agent's `session/update` replay is suppressed so it does
	 * not duplicate the visible history; when false (type-before-restore
	 * race) the replay is allowed through as the sole source. (I43 #12)
	 */
	haveLocalHistory: boolean;
	/**
	 * The tab is bound to a local history record (I269). Without one, opening
	 * the row is the import, so a load that replays nothing is empty (I282).
	 * Default true (unchanged I264 behavior).
	 */
	hasLocalRecord?: boolean;
	/**
	 * b3 §2: a load that must replay a conversation even with nothing on
	 * screen (a helper record with messages held as the fallback), so an
	 * empty replay is the I264 `empty` failure. Default false.
	 */
	expectsConversation?: boolean;
	loadSession: (sessionId: string, cwd: string) => Promise<SessionResult>;
	onLoaded: (result: SessionResult) => void;
	setIgnoreUpdates: (ignore: boolean) => void;
	/**
	 * I470: false once a reset superseded this acquisition. The flow then
	 * binds nothing, returns `superseded`, and leaves replay suppression to
	 * the lazy owner (which releases it at the reset). Missing → current.
	 */
	stillCurrent?: () => boolean;
}

/**
 * I470: whether a finished agent start may put its capabilities and agent
 * info on the tab. A current start always may. A start a reset superseded
 * may only when it started the agent the tab runs now (a same-agent pick
 * cleared them and nothing else will re-apply them before a session);
 * never for another agent (a switch cleared them for the new one).
 */
export function appliesInitCapabilities(input: {
	stillCurrent?: () => boolean;
	startedAgentId: string | null;
	tabAgentId: string;
}): boolean {
	if (input.stillCurrent?.() ?? true) return true;
	return input.startedAgentId !== null && input.startedAgentId === input.tabAgentId;
}

/** I470: the result of an acquisition a reset replaced. */
function supersededResult(sessionId: string): SessionAcquisitionResult {
	return {
		ok: false,
		failure: "superseded",
		error: new Error(`Reconnect of ${sessionId} superseded by a reset`),
	};
}

/**
 * Resume an existing session on first-keystroke reconnect (I44), with
 * conditional replay suppression (I43 Decision #12). Pure orchestration —
 * all I/O is injected so it is unit-testable without rendering ChatPanel.
 *
 * Mirrors the canonical `useSessionHistory.restoreSession` ignore-updates
 * pattern: suppress before `loadSession`, release in `finally`.
 */
export async function loadExistingSessionFlow(
	args: LoadExistingSessionFlowArgs,
): Promise<SessionAcquisitionResult> {
	const { sessionId, cwd, haveLocalHistory, loadSession, onLoaded, setIgnoreUpdates } =
		args;
	const hasLocalRecord = args.hasLocalRecord ?? true;
	const current = () => args.stillCurrent?.() ?? true;
	if (haveLocalHistory) setIgnoreUpdates(true);
	try {
		const result = await loadSession(sessionId, cwd);
		if (!current()) return supersededResult(sessionId);
		// I264: Kiro V3 "loads" an id it never had as an empty session. With a
		// transcript on screen, no replay means the agent doesn't have this
		// chat: fail, so the owner starts a new session with the transcript.
		const replay = decideLoadReplay({
			replayedConversationUpdates: result.replayedConversationUpdates,
			expectsConversation:
				haveLocalHistory || !hasLocalRecord || args.expectsConversation === true,
		});
		if (replay.kind === "empty") {
			return {
				ok: false,
				failure: "empty",
				error: new Error(
					`Session ${sessionId} loaded with no conversation; the agent doesn't have it`,
				),
			};
		}
		onLoaded(result);
		return { ok: true, sessionId: result.sessionId };
	} catch (err) {
		if (!current()) return supersededResult(sessionId);
		return {
			ok: false,
			error: err instanceof Error ? err : new Error(String(err)),
			failure: classifyRestoreError(err),
		};
	} finally {
		// I470: a superseded load's late cleanup must not end a newer load's
		// suppression; the owner released it at the reset.
		if (haveLocalHistory && current()) setIgnoreUpdates(false);
	}
}

/**
 * The slice of the ACP client a reconnect needs (I209). `AcpClient` satisfies
 * it structurally; tests fake it. `loadSession` / `resumeSession` throw while
 * the client is not initialized (`requireConnection()`).
 */
export interface ReconnectClientPort {
	isInitialized: () => boolean;
	/**
	 * A helper tab's attached client ([[Agent-Spawned Sessions]] §2 Adopt).
	 * Optional: older fakes lack it, and a missing one isn't attached.
	 */
	isAttached?: () => boolean;
	/** b3 §2 step 4: attached for an on-demand open (the load replays). */
	isAttachedForLoad?: () => boolean;
	getInitializeResult: () => {
		capabilities: AgentCapabilities;
		/** Engine the process was launched with (I235). */
		kiroEngine?: SessionEngine;
		/** Why it runs V2 instead of the Default V3 (I302). */
		kiroEngineFallback?: KiroEngineFallback;
	} | null;
	loadSession: (
		sessionId: string,
		cwd: string,
		options?: { systemPrompt?: string },
	) => Promise<SessionResult>;
	resumeSession: (
		sessionId: string,
		cwd: string,
		options?: { systemPrompt?: string },
	) => Promise<SessionResult>;
}

export interface ReconnectExistingSessionArgs {
	sessionId: string;
	cwd: string;
	client: ReconnectClientPort;
	/**
	 * Spawn and initialize the agent with the tab's config (the same builder
	 * eager initialize uses). Called only when the client is not initialized.
	 */
	initialize: () => Promise<void>;
	/**
	 * Whether a transcript is on screen right now. Read at load time, NOT from
	 * a mount snapshot: a tab that started fresh has no restored messages but
	 * has a transcript by the time it is released (I209).
	 */
	haveLocalHistory: () => boolean;
	/** I282: the tab is bound to a local history record (I269). */
	hasLocalRecord?: () => boolean;
	onLoaded: (result: SessionResult) => void;
	setIgnoreUpdates: (ignore: boolean) => void;
	/**
	 * Runs first, before any launch or load. ChatPanel clears an earlier
	 * failure here, as `createSession` does: a retry after a failed fallback
	 * starts with this load (I280), so the tab must not sit "connecting"
	 * under the old "Session Creation Failed" banner.
	 */
	onAttemptStart?: () => void;
	/** A resume attempt threw; the flow falls back to load. Logging only. */
	onResumeError?: (error: unknown) => void;
	/**
	 * b3 §2 step 4: an on-demand helper tab is about to send `session/load`
	 * and render the replay. ChatPanel clears the transcript (a retry shows
	 * only the replay, the failure row included) and notes the record's
	 * `helperStale` value.
	 */
	onAttachedReplay?: () => void;
	/**
	 * Engine the chat last ran on, from `resolveStoredSessionEngine` (D2).
	 * Undefined → unknown (old data), which loads as before.
	 */
	storedEngine?: SessionEngine;
	/**
	 * b3 §2 "Opening a helper that isn't live": the tab mounted empty with
	 * the record's messages held. The load renders the replay; a failure
	 * puts the held transcript on screen before the owner's fallback.
	 */
	helperRecordLoad?: HelperRecordLoad;
	/**
	 * I459 B4: the briefing to offer as `systemPrompt` on resume and load
	 * (the saved text, or a fresh compose for this device). The client sends
	 * it only to agents that take it; an attached helper's load never does.
	 */
	systemPrompt?: string;
	/**
	 * I470: false once a reset superseded this reconnect. Checked after every
	 * await: a superseded reconnect sends no load or resume, calls no
	 * `onLoaded`, shows no helper record, and returns `superseded`.
	 * Missing → current.
	 */
	stillCurrent?: () => boolean;
}

/** b3 §2: a not-live helper's record, loaded from the engine. */
export interface HelperRecordLoad {
	/** The record's transcript, held as the fallback. */
	held: ChatMessage[];
	/** Note the record's `helperStale` for this tab's saves, before the load. */
	onReplayStart: () => void;
	/** Put the held transcript on screen (any failure). */
	showRecord: (held: ChatMessage[]) => void;
}

/**
 * Reconnect a kept session id — a released tab or a restored tab — when the
 * agent process may not be running (I209 § 3).
 *
 * 1. Initialize first when the client is disconnected. Loading on a
 *    disconnected client throws, which used to fall through to
 *    new-plus-transcript and show the lossy notice for a session the agent
 *    still had.
 * 2. With a transcript on screen and `session/resume` advertised, resume (no
 *    replay to suppress). A failed resume falls back to load.
 * 3. Otherwise load, suppressing the replay when a transcript is on screen
 *    (with none, the replay is the only source). A load that replays nothing
 *    while a transcript is on screen counts as failed (I264).
 *
 * Never throws. `{ ok: false }` tells the lazy owner to fall back to a new
 * session with the transcript as context. Capability is read from the
 * normalized record, never the agent id.
 */
export async function reconnectExistingSession(
	args: ReconnectExistingSessionArgs,
): Promise<SessionAcquisitionResult> {
	const helper = args.client.isAttached?.() ? undefined : args.helperRecordLoad;
	if (!helper) return reconnectInner(args);
	helper.onReplayStart();
	const result = await reconnectInner({
		...args,
		// The tab mounted empty: the replay is the transcript.
		haveLocalHistory: () => false,
		expectsConversation: helper.held.length > 0,
	});
	// I470: after a reset the screen is the new chat's.
	const current = args.stillCurrent?.() ?? true;
	if (!result.ok && result.failure !== "superseded" && current && helper.held.length > 0) {
		helper.showRecord(helper.held);
	}
	return result;
}

async function reconnectInner(
	args: ReconnectExistingSessionArgs & { expectsConversation?: boolean },
): Promise<SessionAcquisitionResult> {
	const { sessionId, cwd, client } = args;
	const current = () => args.stillCurrent?.() ?? true;
	args.onAttemptStart?.();
	if (!client.isInitialized()) {
		try {
			await args.initialize();
		} catch (err) {
			if (!current()) return supersededResult(sessionId);
			return {
				ok: false,
				error: err instanceof Error ? err : new Error(String(err)),
				failure: "initialize",
			};
		}
	}
	// I470: a reset while the agent started: send nothing.
	if (!current()) return supersededResult(sessionId);
	// §2 Adopt: the helper is already live on the parent's process. Its load
	// sends nothing and replays nothing, so there is no replay to suppress,
	// no resume, and no engine to compare (the parent's engine runs it).
	if (client.isAttached?.()) {
		// b3 §2 step 4: a load-mode attach renders the replay from an empty
		// transcript, and any failure keeps the tab on the parent's process.
		const forLoad = client.isAttachedForLoad?.() === true;
		if (forLoad) args.onAttachedReplay?.();
		try {
			const result = await client.loadSession(sessionId, cwd);
			if (!current()) return supersededResult(sessionId);
			args.onLoaded(result);
			return { ok: true, sessionId: result.sessionId };
		} catch (err) {
			if (!current()) return supersededResult(sessionId);
			return {
				ok: false,
				error: err instanceof Error ? err : new Error(String(err)),
				failure: forLoad ? "attached" : classifyRestoreError(err),
			};
		}
	}
	const init = client.getInitializeResult();
	// D2: the running engine is known now. A V3 chat on V2 starts fresh
	// without sending its id (V2 answers `Internal error`).
	const engine = decideEngineRestore({
		stored: args.storedEngine,
		running: init?.kiroEngine,
		runningFallback: init?.kiroEngineFallback,
	});
	if (engine.kind === "start-fresh") {
		return {
			ok: false,
			error: new Error(
				`Session ran on Kiro ${engine.from}; this agent now runs ${engine.to}`,
			),
			fallbackReason: engine.reason,
			failure: engine.reason,
		};
	}
	const capabilities = init?.capabilities ?? NO_AGENT_CAPABILITIES;
	const haveLocalHistory = args.haveLocalHistory();
	const lifecycle =
		args.systemPrompt !== undefined
			? { systemPrompt: args.systemPrompt }
			: undefined;

	if (haveLocalHistory && capabilities.restoresViaResume) {
		try {
			// B6: a refused systemPrompt is retried inside resumeSession, so
			// only a real resume failure reaches the load below.
			const result = lifecycle
				? await client.resumeSession(sessionId, cwd, lifecycle)
				: await client.resumeSession(sessionId, cwd);
			if (!current()) return supersededResult(sessionId);
			args.onLoaded(result);
			return { ok: true, sessionId: result.sessionId };
		} catch (err) {
			// I470: no fallback load once a reset replaced this reconnect.
			if (!current()) return supersededResult(sessionId);
			args.onResumeError?.(err);
		}
	}

	return loadExistingSessionFlow({
		sessionId,
		cwd,
		haveLocalHistory,
		hasLocalRecord: args.hasLocalRecord?.() ?? true,
		expectsConversation: args.expectsConversation,
		loadSession: (id, c) =>
			lifecycle ? client.loadSession(id, c, lifecycle) : client.loadSession(id, c),
		onLoaded: args.onLoaded,
		setIgnoreUpdates: args.setIgnoreUpdates,
		stillCurrent: args.stillCurrent,
	});
}
