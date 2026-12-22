/**
 * `useLazySession` — single owner of eager and interaction-triggered ACP
 * session acquisition for [[ACP Tab Persistence Across Restarts]].
 *
 * Composes Slice 2's `useTabSessionState` with origin-aware triggers:
 * deliberately fresh tabs may acquire once readiness is known, while restored
 * tabs stay idle until typing/send intent. Every path converges on the same
 * `fireAcquisition` pipeline.
 *
 * Lifecycle (Decisions #2, #6, #7, #8):
 *
 *   - **First sustained keystroke** → after a 200ms debounce, fire
 *     `acquireNewSession` (fresh tab) or `loadExistingSession` (restored
 *     tab). Subsequent keystrokes within the debounce window are
 *     no-ops; they do NOT reset or duplicate the timer. Full-delete back
 *     to empty cancels a pending timer (the user clearly didn't mean it).
 *
 *   - **Restored-tab fallback path:** if `loadExistingSession` resolves
 *     `{ ok: false }`, the hook automatically falls through to
 *     `acquireNewSession`. Once that session exists it sets
 *     `isFallbackRecovery = true` (the consumer renders the
 *     LossyFallbackNotice) and calls `onSessionFallback` before `ready`, so
 *     the consumer arms the transcript for the next send (I246). If the new
 *     session fails too, the restored id is kept, so the retry loads again
 *     and falls back if it must (I280). The hook itself does NOT build or send it — that separation
 *     keeps it a pure trigger-and-state hook.
 *
 *   - **Send-while-connecting:** the hook does NOT queue internally. The
 *     consumer's queue-orchestration reducer holds the one pending message
 *     and flushes it (via the consumer's raw send) on the
 *     (connecting|idle)->ready transition. This hook only drives acquisition
 *     and reports `state`/`sessionId`; if acquisition fails the consumer's
 *     composer keeps the text and the user re-clicks send to retry.
 *
 *   - **Sticky session:** once `ready`, subsequent `onSendClick`s reuse
 *     the same sessionId.
 *
 *   - **Idle release (I209, supersedes Decision #4's "no idle GC"):**
 *     `release()` moves the live sessionId into the restored-id slot and
 *     goes `ready → released`. The id is kept, not forgotten: the next
 *     keystroke or send takes the restored-tab path (`loadExistingSession`,
 *     falling back to new plus transcript), so a released tab behaves like a
 *     tab restored from disk. `keptSessionId` keeps the id persistable
 *     while no session is live. The caller decides WHEN (decideProcessHold)
 *     and kills the process; this hook only moves the id and the state.
 *
 *   - **Reset:** any state → `idle`, sessionId released, fallback flag
 *     cleared. Post-reset, the tab behaves as fresh (the original
 *     restoredSessionId is forgotten — "new chat" means new chat).
 *
 * Mocking boundary (per spec § Unit Tests):
 *
 *   The hook does NOT import `AcpClient`. The integration layer (ChatPanel)
 *   adapts AcpClient → these callbacks:
 *
 *     - `acquireNewSession()`         wraps `acpClient.newSession(cwd)`
 *     - `loadExistingSession(id)`     wraps `acpClient.loadSession(id, cwd)`
 *     - `sendPrompt(sid, message)`    wraps `acpClient.prompt(sid, content)`
 *
 *   This keeps the hook unit-testable as a pure trigger/state machine
 *   with no AcpClient mock object — a vi.fn() per callback is sufficient.
 *
 * Implementation note — refs for in-flight state:
 *
 *   `isAcquiringRef`, `debounceTimerRef`, and
 *   `restoredSessionIdRef` are all `useRef`s rather than `useState`. The
 *   acquisition pipeline runs across multiple await points; reading
 *   `state` (a useState value) inside an async closure would see the
 *   value at the time the closure was captured, not the current value.
 *   Refs are the canonical React pattern for "read-when-asked, not
 *   read-when-rendered" semantics. The same lesson [[ACP Scroll
 *   Architecture Rework]] reinforced — closures-over-state cascade into
 *   subtle ordering bugs.
 */

import type { WakeOutcome } from "../types/session";
import type { ReleaseCause } from "../types/tab";
import { useCallback, useEffect, useRef, useState } from "react";
import { decideReloadPath } from "../resolvers/reload-path";
import { decideKeepSessionId } from "../resolvers/keep-session-id";
import { useTabSessionState, type TabSessionState } from "./useTabSessionState";
import type {
	EngineChangeReason,
	SessionFallbackReason,
} from "../resolvers/session-engine";
import {
	decideRestoreFailure,
	type RestoreFailureKind,
} from "../resolvers/restore-failure";

// ============================================================================
// Public types
// ============================================================================

/**
 * Result type for the hook's session-acquisition callbacks. Discriminated
 * union — never throws. The hook calls `connectFailed()` on `{ ok: false }`
 * and never observes thrown errors. Callers must catch at the AcpClient
 * boundary and translate to this shape.
 */
export type SessionAcquisitionResult =
	| {
			ok: true;
			sessionId: string;
			/**
			 * The session is new and the agent has none of the conversation (a
			 * local fork branch, or a soft reload that started fresh). The owner
			 * reports it through `onSessionFallback` (I246).
			 */
			lossy?: boolean;
			/** Why a lossy acquisition started fresh. Defaults to "unavailable". */
			fallbackReason?: SessionFallbackReason;
	  }
	| {
			ok: false;
			error: Error;
			fallbackReason?: EngineChangeReason;
			/** What kind of failure a restore load was (I282). */
			failure?: RestoreFailureKind;
	  };

export interface UseLazySessionOptions {
	/**
	 * Pre-existing sessionId from a restored tab. `null` / `undefined` →
	 * fresh tab (acquisition path uses `acquireNewSession`). Non-null →
	 * restored tab (acquisition path tries `loadExistingSession` first
	 * and falls through to `acquireNewSession` on failure).
	 */
	restoredSessionId?: string | null;

	/** Acquire a brand-new session. Wraps `acpClient.newSession(cwd)`. */
	acquireNewSession: () => Promise<SessionAcquisitionResult>;

	/**
	 * Resume an existing session. Wraps `acpClient.loadSession(id, cwd)`.
	 * I470: `stillCurrent()` turns false once a reset (or a detach)
	 * superseded this acquisition; the consumer then sends, binds and shows
	 * nothing more and returns `superseded`.
	 */
	loadExistingSession: (
		sessionId: string,
		stillCurrent: () => boolean,
	) => Promise<SessionAcquisitionResult>;

	/**
	 * Session to FORK from on first acquisition (Track C — restore/fork in a
	 * new tab). `null` / `undefined` → not a fork tab. When set (and
	 * `forkExistingSession` is provided), the first acquisition branches a NEW
	 * session from this id instead of loading or creating one. Takes precedence
	 * over `restoredSessionId`. No load/new fallback — a failed fork surfaces
	 * as `connectFailed` so the seeded transcript stays visible for retry.
	 */
	forkFromSessionId?: string | null;

	/**
	 * Fork an existing session into a new branch. Wraps
	 * `acpClient.forkSession(id, cwd)`; the result carries the NEW branch
	 * sessionId. Required only when `forkFromSessionId` is set.
	 */
	forkExistingSession?: (
		sessionId: string,
	) => Promise<SessionAcquisitionResult>;

	/**
	 * Acquire eagerly once readiness is known. Used for deliberately fresh
	 * tabs and forks; restored/read-only tabs leave this false. The request is
	 * consumed once so reset() does not accidentally make agent switching eager.
	 */
	eagerAcquire?: boolean;

	/** Send a prompt against an active session. Used to flush queued messages. */
	sendPrompt: (sessionId: string, message: string) => Promise<void>;

	/**
	 * Called once per lossy acquisition, synchronously and before the tab
	 * goes `ready`: a restored or released tab whose load failed (or whose
	 * engine changed) and fell back to a new session, a local fork branch, or
	 * a soft reload that started fresh. The consumer arms the transcript for
	 * the next send here; arming before `ready` means the connect-flush of a
	 * held message already carries it (I246).
	 */
	onSessionFallback?: (
		reason: SessionFallbackReason,
		/** The new agent session the tab is about to bind (I269 rebind). */
		sessionId: string,
	) => void;

	/**
	 * Called by `reset()` (New chat, agent switch, same-agent pick, and
	 * `acquireNow`). The consumer drops a transcript armed by
	 * `onSessionFallback` that was never sent, so it can't leak into an
	 * unrelated chat (I246).
	 */
	onReset?: () => void;

	/**
	 * Whether the tab is bound to a local history record (I269), read when a
	 * restored load fails. Without one, and with nothing on screen, there is
	 * no transcript to carry over, so the owner doesn't fall back: it reports
	 * `sessionGone` (agent rejected or emptily loaded it) or a connect failure
	 * (I282). Default: true (always fall back, as before).
	 */
	hasLocalRecord?: () => boolean;

	/** Whether a transcript is on screen right now (I282). Default: true. */
	haveLocalHistory?: () => boolean;

	/**
	 * Debounce window for typing-as-intent. Decision #8: 200ms. Configurable
	 * for testing and future tuning.
	 */
	debounceMs?: number;

	/**
	 * First-run card gate (design C § 6): may this tab start its agent now?
	 * Read at call time from live sources, never from a flag written during
	 * render, because New chat clears messages and calls `acquireNow` in the
	 * same tick. `clearedChat` asks about the chat as it will be once the
	 * caller's clear lands (New chat, New chat in directory, hard reload).
	 * When false, every acquisition path returns `"blocked"` without
	 * acquiring; only `wakeNow(..., { explicit: true })` bypasses it.
	 * Absent means always allowed.
	 */
	canStart?: (opts: { clearedChat?: boolean }) => boolean;

	/**
	 * [[Claude Code sub-agent tabs]] §5 Never acquire: the tab is read-only
	 * and not attached (a restored or detached sub-agent tab). Every
	 * acquisition then returns `"skipped"` before it claims anything. Read
	 * at call time.
	 */
	readOnlyDetached?: () => boolean;

	/**
	 * The tab's client when it may run a helper on a parent's process
	 * ([[Agent-Spawned Sessions]] §2 Adopt). After an ok load on an attached
	 * client, the owner delivers the helper's held items under the epoch the
	 * load ran under. Read at call time, so the port can change attachment.
	 */
	attached?: AttachedAdoptPort;

	/** §1: the helper's held queue dropped `n` items; the tab says so once. */
	onQueueDropped?: (n: number) => void;

	/**
	 * §2 Failed acquisition: an attached client refused the load. The tab
	 * shows its row; the owner never falls back to a new session.
	 */
	onAttachedFailure?: () => void;

	/**
	 * `adoptNow` or `detach` superseded an acquisition in flight. The consumer
	 * turns the load's replay suppression off (`setIgnoreUpdates(false)`),
	 * because the superseded load's own cleanup may come late (§2 Opening).
	 */
	onAcquisitionSuperseded?: () => void;
}

/** The slice of a helper tab's client the lazy owner reads (§2 Adopt). */
export interface AttachedAdoptPort {
	isAttached: () => boolean;
	getEpoch: () => number;
	deliverAdoptQueue: (
		epoch: number,
	) => Promise<{ delivered: boolean; dropped: number }>;
}

export interface UseLazySessionApi {
	/** Current state — proxied from useTabSessionState. */
	state: TabSessionState;

	/** Active sessionId. `null` until acquisition succeeds. */
	sessionId: string | null;

	/**
	 * The id held for the next acquisition: the restored id, or the id kept by
	 * `release()` (I209). Null for a fresh tab that never released, and after
	 * reset or a lossy fallback. A failed fallback (load and new session both
	 * failed) keeps it, so a quit before the retry still restores (I280). The
	 * consumer passes THIS as the persisted id
	 * to `resolveSessionIdForSave` instead of its mount-time snapshot, so a
	 * fresh tab that released still survives a restart. (Not `sessionId ??
	 * kept`: that would persist a fresh eager tab before its first message.)
	 */
	keptSessionId: string | null;

	/**
	 * `true` once a session was acquired via the `loadExistingSession` →
	 * `acquireNewSession` fallback, or as a local fork branch; never while that
	 * fallback is connecting or after it failed (I280). Drives the
	 * LossyFallbackNotice. The transcript itself is delivered through
	 * `onSessionFallback` (I246). Cleared by `reset()`.
	 */
	isFallbackRecovery: boolean;

	/**
	 * Why the fallback happened (D2), or null when there was none.
	 * `"engine-changed"`: the chat ran on Kiro V3 and the agent now runs V2,
	 * so the load was never attempted. `"unavailable"`: every other fallback
	 * (failed load, local fork branch). Cleared by `reset()`.
	 */
	fallbackReason: SessionFallbackReason | null;

	/**
	 * The restored session couldn't be loaded and the tab has nothing local
	 * to carry over (I282): the UI says the session is no longer on the agent
	 * and offers Close. The tab stays in `error`; a send retries the load.
	 * Cleared by `reset()` and by any successful acquisition.
	 */
	sessionGone: boolean;

	/**
	 * Notify the hook that the composer text changed. Drives the
	 * typing-as-intent debounce. Full-delete (value === "") cancels any
	 * pending timer.
	 */
	onComposerChange: (value: string) => void;

	/**
	 * Notify the hook that send was clicked.
	 *  - `ready`        → fires `sendPrompt` immediately (sticky session)
	 *  - `connecting`   → queues the message; flushes when ready
	 *  - `idle`/`error` → initiates acquisition AND queues the message
	 *  - `busy`/`permission` → no-op (UI should already prevent these clicks)
	 */
	onSendClick: (message: string) => void;

	/**
	 * Attaching a file is intent, like a keystroke ([[Agent Console
	 * Attachment Button]]). Fires acquisition right away — no debounce, the
	 * click is explicit — so the agent is usually connected by the time the
	 * OS file dialog closes and a picked image can go inline. Same guards as
	 * `onComposerChange` (no-op with a session id set or an acquisition in
	 * flight), and clears a pending typing timer first, as `onSendClick` does:
	 * the timer callback doesn't re-check `sessionId`, so a timer left armed
	 * across a finished acquisition would acquire a second session.
	 */
	onAttachIntent: () => void;

	/**
	 * Explicitly acquire the restored session on demand (I72). Backs the
	 * "history not stored locally — reload from agent" affordance for a
	 * restored tab whose local message file was missing: triggers
	 * loadExistingSession so the agent replays the transcript. No-op when a
	 * session is already live or acquisition is in flight. Does not change
	 * the lazy default — fires only on the user's click.
	 */
	recoverHistory: () => void;
	/**
	 * Explicitly acquire a FRESH session immediately, through the single
	 * owner. Resets any prior session/queue/restored id, then fires
	 * acquisition without waiting for a keystroke. Backs the explicit
	 * "respawn now" intents (Restart agent / hard reload), so the agent
	 * comes back without the user having to type — while keeping
	 * useLazySession the sole caller of session/new (design D3). The caller
	 * tears down the subprocess (disconnect) first so the acquisition
	 * re-initializes a fresh harness.
	 */
	acquireNow: (opts?: AcquireNowOptions) => Promise<AcquisitionOutcome>;
	/**
	 * Soft reload through the single owner (I229). Runs `run` (which tears
	 * the subprocess down, re-initializes and resumes — or falls back to a
	 * new session) as an acquisition: `ready → connecting → ready`, so the
	 * queue's connect-flush edge delivers any message sent during the reload.
	 * Unlike `acquireNow` it does NOT reset — the restored id and transcript
	 * stay. Binds the id `run` returns (it changes on a fallback). A throwing
	 * `run` ends in `error` and rethrows to the caller, unless a reset
	 * superseded it (then `{ kind: "reloaded", superseded: true }`).
	 *
	 * With no bound session (a chat restored from history, a released or
	 * fresh tab, a failed first connect) it runs `opts.teardown` inside a
	 * normal acquisition, then the fork / kept-id / new-session path a first
	 * send takes (I251). `busy` when an acquisition is already in flight:
	 * nothing starts and `opts.onStart` isn't called. See `decideReloadPath`.
	 */
	reloadNow: (
		run: () => Promise<SessionAcquisitionResult>,
		opts?: ReloadNowOptions,
	) => Promise<ReloadNowOutcome>;
	/** Reset to `idle`, release sessionId, clear fallback flag. */
	reset: () => void;
	/**
	 * Whether the tab continues a session that already exists: a restored id
	 * that is still bound (load pending or succeeded, or a fallback whose new
	 * session failed, I280) or a pending fork. False once a failed load fell
	 * back to a new session, and after reset().
	 * Read at send time to decide "first message" (I241).
	 */
	continuesExistingSession: () => boolean;

	/**
	 * Idle release (I209): `ready → released`, keeping the id for the next
	 * acquisition. Returns false (and changes nothing) unless the tab is
	 * `ready`, a session is bound, and no acquisition or typing debounce is
	 * pending. Does not touch the process — the caller tears it down.
	 *
	 * `keepSessionId: false` (I237) drops the id instead: a tab with no
	 * history has nothing to resume, so the next acquisition is a plain new
	 * session (no load attempt, no restored-from-history notice). Default true.
	 */
	release: (opts?: { keepSessionId?: boolean }) => boolean;

	/**
	 * Reconnect a released tab now on its kept id (I209): a picker change
	 * before typing. (A soft reload takes `reloadNow`'s connect path, I251.)
	 * No-op unless the tab is `released` and
	 * nothing is acquiring. Resolves when the acquisition settles.
	 */
	reconnectNow: () => Promise<void>;

	/**
	 * Adopt a helper on the tab's attached client ([[Agent-Spawned Sessions]]
	 * §2 Opening), from every state. Unless this helper is already adopted (or
	 * being adopted) under the current attachment epoch, it first runs the
	 * owner part of `detach()` (supersedes any acquisition, no row), then sets
	 * the kept ID to the helper and runs the existing-session acquisition at
	 * once. The held queue is delivered after an ok load. Marks the eager
	 * request handled, so an attached tab never acquires eagerly.
	 */
	adoptNow: (helperId: string) => Promise<AcquisitionOutcome>;

	/**
	 * Helper detach (§2 Detaching), from every state: bumps the acquisition
	 * generation (an in-flight adopt can't land), clears the acquisition
	 * claim and the typing debounce, keeps the session ID for the next send
	 * and moves the tab to `released`. Does not touch the process.
	 */
	detach: (cause?: ReleaseCause) => void;

	/**
	 * I478: why the tab last went `released` (`idle` release, or `ended`
	 * because its agent process ended). Null otherwise; cleared when an
	 * acquisition starts and on reset.
	 */
	releaseCause: ReleaseCause | null;

	/** I478: an acquisition (or adopt) is in flight (the claim, not the debounce). */
	isAcquiring: () => boolean;

	/**
	 * Start the agent for an explicit intent that needs a connection, such as
	 * Rename with AI on an asleep tab (I387). Branches on the hook's refs, never
	 * on render state, so a stale-registered caller gets a current answer:
	 *  - an acquisition is in flight → waits for it
	 *  - a session is bound → `"ready"`, or `"agent-stopped"` when
	 *    `processUp()` says the process exited (a restart of a bound session
	 *    is a reload, which this does not start)
	 *  - otherwise (released, restored, fresh, error) → acquires as a send would
	 * Under a first-run card it returns `"blocked"` unless `explicit` is set
	 * (Try starting <Target> anyway, design C § 3).
	 * Never throws; never waits on a promise that can't settle.
	 */
	wakeNow: (
		processUp: () => boolean,
		opts?: WakeNowOptions,
	) => Promise<WakeOutcome>;

	/**
	 * An acquisition is in flight or about to fire (the typing debounce is
	 * armed). Read as the `acquiring` busy signal by decideProcessHold.
	 */
	isAcquisitionPending: () => boolean;
	/**
	 * I470: the kept-ID load is in flight (still at the release gate, in
	 * `initialize()`, or loading). False during the typing debounce, a fresh
	 * tab's first `session/new`, a fork, and a restore's fallback
	 * `session/new`. Read by New chat's dispatcher (`reconnectInFlight`).
	 */
	isReconnecting: () => boolean;
	/**
	 * D3: the agent can't start (an eager initialize failed for a known
	 * reason). Moves a tab with no session and no acquisition in flight to
	 * `error`, so it stops reading as "Send a message to connect". A send
	 * then retries, as from any error.
	 */
	markConnectFailed: () => void;

	// State machine transitions for busy/permission — driven by ChatPanel
	// in response to agent events (isSending, hasActivePermission).
	/** Agent began processing a prompt. ready → busy. */
	startBusy: () => void;
	/** Agent response complete. busy → ready. */
	endBusy: () => void;
	/** Permission decision required. ready/busy → permission. */
	requestPermission: () => void;
	/** Permission decision made. permission → ready. */
	resolvePermission: () => void;
}

/**
 * How a `fireAcquisition` run ended (I251). `skipped`: another acquisition
 * was already in flight. `superseded`: a reset or agent switch moved the
 * generation while it ran, so nothing was bound. `blocked`: the `canStart`
 * gate said no (a first-run card is visible), so nothing started.
 */
export type AcquisitionOutcome =
	| "bound"
	| "fellBack"
	| "failed"
	| "superseded"
	| "skipped"
	| "blocked";

export interface AcquireNowOptions {
	/** Evaluate the start gate for the chat after the caller's clear. */
	clearedChat?: boolean;
}

export interface WakeNowOptions {
	/** An explicit user start (Try starting <Target> anyway): bypass the gate. */
	explicit?: boolean;
}

export interface ReloadNowOptions {
	/** Called once a reload or connect actually starts (not when busy). */
	onStart?: () => void;
	/**
	 * Connect path only: restart the agent before acquiring, so Reload gives
	 * a fresh process. Runs inside the claimed acquisition (the tab already
	 * shows connecting). `stillCurrent()` is false once a reset happened.
	 */
	teardown?: (stillCurrent: () => boolean) => Promise<void>;
}

export type ReloadNowOutcome =
	| { kind: "blocked" }
	| { kind: "busy" }
	| { kind: "reloaded"; superseded: boolean }
	| { kind: "connected"; result: AcquisitionOutcome };

function acquisitionToWake(outcome: AcquisitionOutcome): WakeOutcome {
	switch (outcome) {
		case "bound":
		case "fellBack":
			return "ready";
		case "superseded":
			return "superseded";
		case "blocked":
			return "blocked";
		case "failed":
		case "skipped":
			return "failed";
	}
}

export type { WakeOutcome };

// ============================================================================
// Hook
// ============================================================================

const DEFAULT_DEBOUNCE_MS = 200;

export function useLazySession(
	options: UseLazySessionOptions,
): UseLazySessionApi {
	const {
		restoredSessionId = null,
		acquireNewSession,
		loadExistingSession,
		forkFromSessionId = null,
		forkExistingSession,
		eagerAcquire = false,
		sendPrompt,
		onSessionFallback,
		onReset,
		hasLocalRecord,
		haveLocalHistory,
		debounceMs = DEFAULT_DEBOUNCE_MS,
		attached,
		onQueueDropped,
		onAttachedFailure,
		onAcquisitionSuperseded,
	} = options;
	// Latest gate, read at call time (design C § 6).
	const canStartRef = useRef(options.canStart);
	canStartRef.current = options.canStart;
	const readOnlyDetachedRef = useRef(options.readOnlyDetached);
	readOnlyDetachedRef.current = options.readOnlyDetached;
	const startAllowed = useCallback(
		(opts: { clearedChat?: boolean } = {}) =>
			canStartRef.current ? canStartRef.current(opts) : true,
		[],
	);

	// State machine from Slice 2 — single source of truth for state value.
	const tabState = useTabSessionState();

	// Public state (drives consumer renders).
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [isFallbackRecovery, setIsFallbackRecovery] = useState(false);
	const [fallbackReason, setFallbackReason] =
		useState<SessionFallbackReason | null>(null);
	const [sessionGone, setSessionGone] = useState(false);
	// Latest bound sessionId for async/ref-called entry points (reloadNow is
	// invoked through a ref from useChatActions, so its closure may be stale).
	const sessionIdRef = useRef<string | null>(null);
	sessionIdRef.current = sessionId;

	// Imperative state (read inside async callbacks; refs avoid stale closures).
	const debounceTimerRef = useRef<number | null>(null);
	const isAcquiringRef = useRef(false);
	// I470: true only around the kept-ID load (`isReconnecting`).
	const keptLoadInFlightRef = useRef(false);
	// The in-flight acquisition's own outcome (I387), set with isAcquiringRef
	// by fireAcquisition and reloadNow's bound path, cleared when that same
	// promise settles. The promise always settles (`superseded` on a reset),
	// so a waiter can't hang.
	const inFlightRef = useRef<Promise<WakeOutcome> | null>(null);
	const publishInFlight = useCallback((p: Promise<WakeOutcome>) => {
		inFlightRef.current = p;
		void p.finally(() => {
			if (inFlightRef.current === p) inFlightRef.current = null;
		});
	}, []);
	// Monotonic acquisition generation. reset() bumps it; an acquisition
	// captures the generation at its start and, on resolve, discards its result
	// when the generation has moved on (a reset / agent-swap happened while it
	// was in flight). Without this guard a mid-flight acquisition against the
	// prior agent would bind after the swap, leaving the tab persisted as the
	// new agent while its live session belongs to the old one (I175).
	const acquisitionGenerationRef = useRef(0);
	// I388: set when the tab unmounts (closed). An acquisition that settles
	// after that reads as superseded, so a load torn down by the close never
	// falls back to a new session for a tab that is gone. Cleared on mount,
	// so a StrictMode effect replay doesn't strand the eager acquisition.
	const unmountedRef = useRef(false);
	const restoredSessionIdRef = useRef<string | null>(restoredSessionId);
	// State mirror of the ref, so `keptSessionId` re-renders when it changes.
	// A reset on an already-idle tab changes no other state, so a render-time
	// ref read would keep reporting the forgotten id (I292). The ref stays the
	// synchronous source for acquisition; every write goes through setKeptId.
	const [keptSessionId, setKeptSessionIdState] = useState<string | null>(
		restoredSessionId,
	);
	const setKeptId = useCallback((id: string | null) => {
		restoredSessionIdRef.current = id;
		setKeptSessionIdState(id);
	}, []);
	// I478: why the tab last went `released`; read by the tab-state resolver.
	const [releaseCause, setReleaseCause] = useState<ReleaseCause | null>(null);
	// Init-once (NOT re-synced every render) — mirrors restoredSessionIdRef.
	// reset() clears this; a per-render resync would immediately undo that,
	// letting a new-chat on a fork tab re-fork (caught by the reset test).
	const forkFromSessionIdRef = useRef<string | null>(forkFromSessionId);
	// Eager acquisition is a one-shot mount/readiness request. reset() must not
	// silently re-fire it (agent switching deliberately remains lazy).
	const eagerAcquireHandledRef = useRef(false);

	// Stable refs to the latest callbacks. Recreating useCallbacks on every
	// callback identity change would invalidate timer cleanup; refs sidestep.
	const acquireNewSessionRef = useRef(acquireNewSession);
	const loadExistingSessionRef = useRef(loadExistingSession);
	const forkExistingSessionRef = useRef(forkExistingSession);
	const sendPromptRef = useRef(sendPrompt);
	const onSessionFallbackRef = useRef(onSessionFallback);
	const onResetRef = useRef(onReset);
	const hasLocalRecordRef = useRef(hasLocalRecord);
	const haveLocalHistoryRef = useRef(haveLocalHistory);
	hasLocalRecordRef.current = hasLocalRecord;
	haveLocalHistoryRef.current = haveLocalHistory;
	// §2 Adopt: the attached port and its callbacks, read at call time.
	const attachedRef = useRef(attached);
	attachedRef.current = attached;
	const onQueueDroppedRef = useRef(onQueueDropped);
	onQueueDroppedRef.current = onQueueDropped;
	const onAttachedFailureRef = useRef(onAttachedFailure);
	onAttachedFailureRef.current = onAttachedFailure;
	const onAcquisitionSupersededRef = useRef(onAcquisitionSuperseded);
	onAcquisitionSupersededRef.current = onAcquisitionSuperseded;
	// The helper adopted (or being adopted) and the attachment epoch it ran
	// under (§2 Opening: "unless the tab has already adopted this helper on
	// this route"). Cleared by detach, reset and release.
	const adoptedRef = useRef<{ helperId: string; epoch: number | null } | null>(
		null,
	);
	const adoptInFlightRef = useRef<Promise<AcquisitionOutcome> | null>(null);
	onSessionFallbackRef.current = onSessionFallback;
	onResetRef.current = onReset;
	acquireNewSessionRef.current = acquireNewSession;
	loadExistingSessionRef.current = loadExistingSession;
	forkExistingSessionRef.current = forkExistingSession;
	sendPromptRef.current = sendPrompt;

	// Stable refs to state-machine transition methods (already stable from
	// Slice 2's useReducer-backed implementation, but the ref pattern keeps
	// the async closures below independent of any future churn).
	const tabStateRef = useRef(tabState);
	tabStateRef.current = tabState;

	// ============================================================================
	// fireAcquisition — the core async pipeline
	// ============================================================================

	const runAcquisition = useCallback(async (
		opts?: {
			beforeAcquire?: (stillCurrent: () => boolean) => Promise<void>;
		},
	): Promise<AcquisitionOutcome> => {
		if (isAcquiringRef.current) return "skipped";
		isAcquiringRef.current = true;
		// Snapshot the generation for this run. A reset() (e.g. an agent swap)
		// while we await below bumps the ref; on resolve we compare and discard
		// a stale result rather than binding it (I175).
		const generation = acquisitionGenerationRef.current;
		const stillCurrent = () =>
			generation === acquisitionGenerationRef.current &&
			!unmountedRef.current;
		// §2 Adopt: the attachment epoch this load runs under; null when the
		// tab's client isn't attached.
		const port = attachedRef.current;
		const adoptEpoch = port?.isAttached() ? port.getEpoch() : null;

		tabStateRef.current.startConnect();
		setReleaseCause(null);
		// A retry is in flight: stop saying the session is gone until this
		// attempt settles (I282 code review).
		setSessionGone(false);

		// I251: a reload on a tab with no bound session restarts the agent
		// first. Inside the claimed acquisition, so a send in this window is
		// held as a pre-ready send and nothing else starts an acquisition.
		if (opts?.beforeAcquire) {
			try {
				await opts.beforeAcquire(stillCurrent);
			} catch {
				if (!stillCurrent()) return "superseded";
				tabStateRef.current.connectFailed();
				isAcquiringRef.current = false;
				return "failed";
			}
			// A reset during the teardown: don't acquire on the new chat's
			// process (the reset already cleared isAcquiringRef).
			if (!stillCurrent()) return "superseded";
		}

		// Acquisition source, in precedence order: fork > restore > new.
		let result: SessionAcquisitionResult;
		// Set when this acquisition ends in a new session the agent knows
		// nothing about; reported before `ready` (I246).
		let fallback: SessionFallbackReason | null = null;
		// Set when a restored load failed with nothing to carry over and the
		// agent rejected the session (I282).
		let gone = false;
		// Set when the restored load failed and fell back; the restored id is
		// forgotten only once the fallback session exists (I280).
		let restoreFellBack = false;
		// Set when an attached client refused the load (§2 Failed acquisition).
		let attachedFailure = false;
		// Set when the bound session came from the kept-ID load (an adopt on
		// an attached client delivers the held queue after it).
		let loadedKept = false;
		const forkId = forkFromSessionIdRef.current;
		const restoredId = restoredSessionIdRef.current;
		if (forkId && forkExistingSessionRef.current) {
			// Fork branch: mint a NEW session branched from forkId. The callback
			// performs a server-side fork (agent retains context) OR a local
			// branch (fresh session seeded with the transcript) and persists
			// the branch to history. A local branch has no server-side history,
			// so the callback returns `lossy` and we raise isFallbackRecovery
			// to show the same "working from a transcript" notice as a disk-only
			// restore (RC-2 transparency). No load/new fallback here — a failed
			// fork surfaces as connectFailed; the seeded transcript stays
			// visible so the user can retry.
			result = await forkExistingSessionRef.current(forkId);
			if (result.ok) {
				forkFromSessionIdRef.current = null;
				if (result.lossy) fallback = "unavailable";
			}
		} else if (restoredId) {
			keptLoadInFlightRef.current = true;
			try {
				result = await loadExistingSessionRef.current(restoredId, stillCurrent);
			} finally {
				// I470: a superseded load that answers late must not clear a
				// newer load's flag; reset and detach cleared it already.
				if (stillCurrent()) keptLoadInFlightRef.current = false;
			}
			const decision =
				!result.ok && stillCurrent()
					? decideRestoreFailure({
							hasLocalRecord: hasLocalRecordRef.current?.() ?? true,
							haveLocalHistory: haveLocalHistoryRef.current?.() ?? true,
							failure: result.failure ?? result.fallbackReason,
						})
					: null;
			if (decision?.kind === "gone") gone = true;
			if (decision?.kind === "attached") attachedFailure = true;
			if (result.ok) loadedKept = true;
			if (decision?.kind === "fallback") {
				// Fall back to a fresh session; the consumer carries the
				// transcript over (I246). The restored id is kept until that
				// session exists (cleared below): if the new session fails too,
				// the retry loads again and falls back if it must, instead of
				// starting a plain new chat with no transcript (I280). Gone and
				// connect-failed (I282) keep the id too, so a send retries the
				// load.
				fallback = decision.reason;
				restoreFellBack = true;
				result = await acquireNewSessionRef.current();
			}
		} else {
			result = await acquireNewSessionRef.current();
		}

		// Superseded mid-flight (reset / agent swap / tab closed). Discard the
		// result — do not bind a session that belongs to a prior generation
		// (I175) or a closed tab (I388). A reset already drove the machine to
		// idle and cleared isAcquiringRef, so leave both untouched.
		if (!stillCurrent()) {
			return "superseded";
		}

		setSessionGone(gone && !result.ok);

		if (result.ok) {
			if (fallback !== null) {
				// The fallback session exists: forget the restored id (before
				// `ready`, so the connect-flush sees a fresh agent session),
				// raise the notice, and report it (I246, I269, I280). Done only
				// here, after the generation check, so a reset mid-flight never
				// gets the notice (I282), and a failed fallback never shows it.
				if (restoreFellBack) setKeptId(null);
				setIsFallbackRecovery(true);
				setFallbackReason(fallback);
				onSessionFallbackRef.current?.(fallback, result.sessionId);
			}
			// The ref too: a caller in the same tick (adoptNow's repeat check)
			// must see the bound ID before React re-renders.
			sessionIdRef.current = result.sessionId;
			setSessionId(result.sessionId);
			tabStateRef.current.connectSucceeded();
			// Queue delivery is owned by the consumer's queue-orchestration
			// reducer (connect-flush on the connecting|idle->ready transition),
			// not by this hook — so there is no internal queued message to
			// flush here. The hook's job ends at "session is ready".
		} else {
			tabStateRef.current.connectFailed();
		}

		isAcquiringRef.current = false;
		if (!result.ok) {
			if (attachedFailure) onAttachedFailureRef.current?.();
			return "failed";
		}
		// §2 Adopt: deliver the helper's held items only after an ok load
		// (its replay suppression is already off), under the load's epoch;
		// the client does nothing when the epoch changed.
		if (loadedKept && fallback === null && adoptEpoch !== null && port) {
			const delivery = await port.deliverAdoptQueue(adoptEpoch);
			if (delivery.delivered && delivery.dropped > 0) {
				onQueueDroppedRef.current?.(delivery.dropped);
			}
		}
		return fallback !== null ? "fellBack" : "bound";
	}, []);

	// Every acquisition goes through here, so its outcome is published for
	// wakeNow without touching the call sites (eager, typing, send, attach,
	// recover, acquireNow, reconnectNow, reload's connect path). The body runs
	// synchronously up to its first await, so isAcquiringRef is claimed before
	// this returns.
	const fireAcquisition = useCallback(
		(opts?: {
			beforeAcquire?: (stillCurrent: () => boolean) => Promise<void>;
			/** Evaluate the gate for the chat after the caller's clear. */
			clearedChat?: boolean;
			/** Try starting <Target> anyway: the one start under a card. */
			bypassGate?: boolean;
		}): Promise<AcquisitionOutcome> => {
			if (isAcquiringRef.current) return Promise.resolve("skipped");
			// Sub-agent tabs §5: a sub-agent tab that isn't attached starts
			// nothing (the agent can't load or resume a child).
			if (readOnlyDetachedRef.current?.() === true) return Promise.resolve("skipped");
			// First-run gate (design C § 6), before anything is published or
			// claimed, so a blocked call leaves the tab exactly as it was.
			if (
				opts?.bypassGate !== true &&
				!startAllowed({ clearedChat: opts?.clearedChat })
			) {
				return Promise.resolve("blocked");
			}
			const p = runAcquisition(opts);
			publishInFlight(p.then(acquisitionToWake, () => "failed" as const));
			return p;
		},
		[runAcquisition, publishInFlight, startAllowed],
	);

	// ============================================================================
	// onComposerChange — typing-as-intent debounce
	// ============================================================================

	const onComposerChange = useCallback(
		(value: string) => {
			// Sticky-session: once we have a sessionId, typing is just typing.
			if (sessionId !== null) return;
			// Acquisition already in flight: ignore further keystrokes.
			if (isAcquiringRef.current) return;

			// Full-delete cancels any pending debounce.
			if (value === "") {
				if (debounceTimerRef.current !== null) {
					window.clearTimeout(debounceTimerRef.current);
					debounceTimerRef.current = null;
				}
				return;
			}

			// Decision #8: timer is anchored to the FIRST keystroke. Subsequent
			// keystrokes within the window do NOT reset or duplicate it.
			if (debounceTimerRef.current !== null) return;

			debounceTimerRef.current = window.setTimeout(() => {
				debounceTimerRef.current = null;
				void fireAcquisition();
			}, debounceMs);
		},
		[sessionId, fireAcquisition, debounceMs],
	);

	// ============================================================================
	// onSendClick — sticky-send | queue-while-connecting | retry-on-error
	// ============================================================================

	const onSendClick = useCallback(
		(message: string) => {
			// The queue-orchestration reducer owns the pending-message slot;
			// this method's sole remaining job is to TRIGGER lazy acquisition
			// (idle/error) so the reducer's connect-flush can deliver once the
			// session is ready. It no longer queues anything internally.

			// Ready → nothing to acquire. The no-op sendPrompt is kept only for
			// backward compat with any direct caller; the consumer sends ready
			// messages via the raw path, not here.
			if (sessionId !== null) {
				void sendPromptRef.current(sessionId, message);
				return;
			}

			// Connecting → acquisition already in flight; the reducer holds the
			// pending message and flushes it on the ready transition.
			if (isAcquiringRef.current) {
				return;
			}

			// Idle or error → initiate acquisition. Cancel any pending
			// typing-debounce timer so we don't double-fire.
			if (debounceTimerRef.current !== null) {
				window.clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
			void fireAcquisition();
		},
		[sessionId, fireAcquisition],
	);

	// ============================================================================
	// onAttachIntent — attaching a file is intent (attachment button)
	// ============================================================================

	const onAttachIntent = useCallback(() => {
		if (sessionId !== null) return;
		if (isAcquiringRef.current) return;
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		void fireAcquisition();
	}, [sessionId, fireAcquisition]);

	// ============================================================================
	// recoverHistory — explicit on-demand load of the restored session (I72)
	// ============================================================================

	const recoverHistory = useCallback(() => {
		// Already live, or acquisition in flight — nothing to recover.
		if (sessionId !== null) return;
		if (isAcquiringRef.current) return;
		// Cancel any pending typing debounce so we don't double-fire.
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		// fireAcquisition takes the restored-session path when a
		// restoredSessionId is present (loadExistingSession → replay, since
		// the consumer reports haveLocalHistory=false for fileless tabs).
		// Nothing auto-connects; this fires only on the user's click,
		// preserving the lazy default (Decision #2).
		void fireAcquisition();
	}, [sessionId, fireAcquisition]);

	// ============================================================================
	// reset — back to idle
	// ============================================================================

	const reset = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		// I470: a superseded load's own cleanup can come seconds late (its
		// process is ending), so release its replay suppression now.
		const wasAcquiring = isAcquiringRef.current;
		isAcquiringRef.current = false;
		keptLoadInFlightRef.current = false;
		inFlightRef.current = null;
		// Supersede any in-flight acquisition so its resolve is discarded
		// instead of binding a session from before this reset (I175).
		acquisitionGenerationRef.current += 1;
		// Forget any restored / fork-pending sessionId — "new chat" means brand
		// new from now on.
		setKeptId(null);
		adoptedRef.current = null;
		forkFromSessionIdRef.current = null;
		setSessionId(null);
		setIsFallbackRecovery(false);
		setFallbackReason(null);
		setSessionGone(false);
		tabStateRef.current.reset();
		setReleaseCause(null);
		if (wasAcquiring) onAcquisitionSupersededRef.current?.();
		onResetRef.current?.();
	}, []);

	// ============================================================================
	// release — idle release, keeping the id (I209)
	// ============================================================================

	const release = useCallback((opts?: { keepSessionId?: boolean }): boolean => {
		const id = sessionIdRef.current;
		if (id === null) return false;
		if (isAcquiringRef.current) return false;
		if (debounceTimerRef.current !== null) return false;
		if (tabStateRef.current.state !== "ready") return false;
		// Keep the id where the restored-tab path reads it, so the next
		// fireAcquisition loads it instead of creating a new session. Without
		// history there is nothing to resume: forget it (I237).
		setKeptId(opts?.keepSessionId === false ? null : id);
		adoptedRef.current = null;
		sessionIdRef.current = null;
		// Supersede anything still resolving against the released process.
		acquisitionGenerationRef.current += 1;
		setSessionId(null);
		tabStateRef.current.release();
		setReleaseCause("idle");
		return true;
	}, []);

	const markConnectFailed = useCallback(() => {
		if (sessionIdRef.current !== null) return;
		if (isAcquiringRef.current) return;
		tabStateRef.current.connectFailed();
	}, []);

	const isAcquisitionPending = useCallback(
		() => isAcquiringRef.current || debounceTimerRef.current !== null,
		[],
	);

	const isReconnecting = useCallback(
		() => isAcquiringRef.current && keptLoadInFlightRef.current,
		[],
	);

	// ============================================================================
	// acquireNow — explicit eager acquisition through the single owner
	// ============================================================================

	const acquireNow = useCallback(async (
		opts?: AcquireNowOptions,
	): Promise<AcquisitionOutcome> => {
		// Reset any prior session/queue/restored-id state, then immediately
		// fire a fresh acquisition — no keystroke, no queued message. The
		// "respawn now" intents (Restart agent / hard reload) route through
		// here so they don't call createSession directly (design D3); the
		// caller disconnects the subprocess first so this re-initializes.
		// Returns the acquisition promise so callers can await readiness.
		reset();
		return fireAcquisition({ clearedChat: opts?.clearedChat });
	}, [reset, fireAcquisition]);

	// ============================================================================
	// reloadNow — soft reload as an acquisition through the single owner (I229)
	// ============================================================================

	const reconnectNow = useCallback(async () => {
		if (tabStateRef.current.state !== "released") return;
		if (isAcquiringRef.current) return;
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		await fireAcquisition();
	}, [fireAcquisition]);

	// ============================================================================
	// detach / adoptNow — helper tabs ([[Agent-Spawned Sessions]] §2)
	// ============================================================================

	// The owner part of a detach: supersede whatever is in flight and unbind,
	// returning the ID to keep. No state transition, no row.
	const supersedeForDetach = useCallback((): string | null => {
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		const wasAcquiring = isAcquiringRef.current;
		isAcquiringRef.current = false;
		keptLoadInFlightRef.current = false;
		inFlightRef.current = null;
		adoptInFlightRef.current = null;
		acquisitionGenerationRef.current += 1;
		if (wasAcquiring) onAcquisitionSupersededRef.current?.();
		const keep = sessionIdRef.current ?? restoredSessionIdRef.current;
		sessionIdRef.current = null;
		setSessionId(null);
		setSessionGone(false);
		return keep;
	}, []);

	const detach = useCallback((cause?: ReleaseCause) => {
		const keep = supersedeForDetach();
		setKeptId(keep);
		adoptedRef.current = null;
		tabStateRef.current.detach();
		setReleaseCause(cause ?? null);
	}, [supersedeForDetach, setKeptId]);

	const isAcquiring = useCallback(() => isAcquiringRef.current, []);

	const adoptNow = useCallback(
		(helperId: string): Promise<AcquisitionOutcome> => {
			const epoch = attachedRef.current?.getEpoch() ?? null;
			const adopted = adoptedRef.current;
			if (adopted?.helperId === helperId && adopted.epoch === epoch) {
				if (isAcquiringRef.current && adoptInFlightRef.current) {
					return adoptInFlightRef.current;
				}
				if (sessionIdRef.current === helperId) {
					return Promise.resolve("bound");
				}
			}
			// §2 Opening: an attached tab never acquires eagerly.
			eagerAcquireHandledRef.current = true;
			supersedeForDetach();
			tabStateRef.current.detach();
			forkFromSessionIdRef.current = null;
			setKeptId(helperId);
			adoptedRef.current = { helperId, epoch };
			const p = fireAcquisition();
			adoptInFlightRef.current = p;
			void p.finally(() => {
				if (adoptInFlightRef.current === p) adoptInFlightRef.current = null;
			});
			return p;
		},
		[supersedeForDetach, setKeptId, fireAcquisition],
	);

	// reloadNow's bound path (I229, I318). Claims isAcquiringRef before its
	// first await.
	const runBoundReload = useCallback(
		async (
			run: () => Promise<SessionAcquisitionResult>,
		): Promise<{ outcome: ReloadNowOutcome; wake: WakeOutcome }> => {
			const superseded = {
				outcome: { kind: "reloaded", superseded: true } as const,
				wake: "superseded" as const,
			};
			isAcquiringRef.current = true;
			const generation = acquisitionGenerationRef.current;
			// I388: a close mid-reload is superseded too (no failure toast).
			const stillCurrent = () =>
				generation === acquisitionGenerationRef.current &&
				!unmountedRef.current;
			// I318: the id this reload resumes. Kept through the reload when
			// there is something to resume, so a restart mid-reload persists
			// it and a failed reload leaves it for the next connect.
			const boundId = sessionIdRef.current;
			const keep = decideKeepSessionId({
				hasMessages: haveLocalHistoryRef.current?.() ?? true,
				holdsKeptId: restoredSessionIdRef.current !== null,
			});
			if (keep) setKeptId(boundId);

			tabStateRef.current.startConnect();
			setReleaseCause(null);

			// I318: a failed bound reload leaves no live session behind (the
			// agent already dropped its id). Unbind, so send, typing and Reload
			// connect again through fireAcquisition, on the kept id when there
			// is one. No generation bump: nothing else is in flight.
			const unbindAfterFailure = () => {
				sessionIdRef.current = null;
				setSessionId(null);
				setKeptId(keep ? boundId : null);
				tabStateRef.current.connectFailed();
				isAcquiringRef.current = false;
			};

			let result: SessionAcquisitionResult;
			try {
				result = await run();
			} catch (error) {
				// A reset or close superseded it: no failure to report
				// (I251 L-a, I388).
				if (!stillCurrent()) {
					return superseded;
				}
				unbindAfterFailure();
				throw error;
			}

			// Superseded mid-flight (reset / agent swap / close): discard
			// (I175, I388).
			if (!stillCurrent()) {
				return superseded;
			}
			// I502: the session hook saw the tab move on first (a New chat
			// that respawns moves its start counter before this owner's
			// reset). No failure; stand down to idle on the kept id, so the
			// reset that follows (or the next send) starts cleanly.
			if (!result.ok && result.failure === "superseded") {
				sessionIdRef.current = null;
				setSessionId(null);
				setKeptId(keep ? boundId : null);
				tabStateRef.current.reset();
				isAcquiringRef.current = false;
				return superseded;
			}

			if (result.ok) {
				// A soft reload that started fresh keeps its toast and shows no
				// in-chat notice, but the agent still needs the transcript (I246).
				if (result.lossy) {
					// The agent knows nothing of the old id: forget it, as a
					// restore fallback does (I280, I318).
					setKeptId(null);
					onSessionFallbackRef.current?.(
						result.fallbackReason ?? "unavailable",
						result.sessionId,
					);
				} else if (keep) {
					setKeptId(result.sessionId);
				}
				setSessionId(result.sessionId);
				tabStateRef.current.connectSucceeded();
				isAcquiringRef.current = false;
				return {
					outcome: { kind: "reloaded", superseded: false },
					wake: "ready",
				};
			}
			unbindAfterFailure();
			return {
				outcome: { kind: "reloaded", superseded: false },
				wake: "failed",
			};
		},
		[setKeptId],
	);

	const reloadNow = useCallback(
		async (
			run: () => Promise<SessionAcquisitionResult>,
			opts?: ReloadNowOptions,
		): Promise<ReloadNowOutcome> => {
			const path = decideReloadPath({
				hasBoundSession: sessionIdRef.current !== null,
				acquisitionInFlight: isAcquiringRef.current,
				blocked: !startAllowed(),
			});
			if (path.kind === "blocked") return { kind: "blocked" };
			if (path.kind === "busy") return { kind: "busy" };
			if (debounceTimerRef.current !== null) {
				window.clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
			opts?.onStart?.();

			// I251: no bound session (restored from history, released, fresh,
			// failed first connect). Restart the agent, then the acquisition a
			// first send runs: fork, kept id, or a new session.
			if (path.kind === "connect") {
				const result = await fireAcquisition({
					beforeAcquire: opts?.teardown,
				});
				return { kind: "connected", result };
			}

			const bound = runBoundReload(run);
			// Published already mapped, after the reload's own generation check:
			// a reload superseded by Restart agent reads `superseded`, not the
			// caller's run() result (I387).
			publishInFlight(
				bound.then(
					(r) => r.wake,
					() => "failed" as const,
				),
			);
			return bound.then((r) => r.outcome);
		},
		[fireAcquisition, publishInFlight, runBoundReload, startAllowed],
	);

	// ============================================================================
	// wakeNow — start the agent for an explicit intent (I387)
	// ============================================================================

	const wakeNow = useCallback(
		async (
			processUp: () => boolean,
			opts?: WakeNowOptions,
		): Promise<WakeOutcome> => {
			try {
				if (isAcquiringRef.current) {
					const inFlight = inFlightRef.current;
					return inFlight ? await inFlight : "failed";
				}
				if (sessionIdRef.current !== null) {
					return processUp() ? "ready" : "agent-stopped";
				}
				if (debounceTimerRef.current !== null) {
					window.clearTimeout(debounceTimerRef.current);
					debounceTimerRef.current = null;
				}
				return acquisitionToWake(
					await fireAcquisition({ bypassGate: opts?.explicit === true }),
				);
			} catch {
				return "failed";
			}
		},
		[fireAcquisition],
	);

	const continuesExistingSession = useCallback(
		() =>
			restoredSessionIdRef.current !== null ||
			forkFromSessionIdRef.current !== null,
		[],
	);

	// ============================================================================
	// Unmount: cancel the pending timer and supersede in-flight acquisition
	// ============================================================================

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			if (debounceTimerRef.current !== null) {
				window.clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
		};
	}, []);

	// One-shot eager acquisition for any explicitly eager origin. The
	// consumer gates this on agent initialization; fireAcquisition retains the
	// shared fork > restore > fresh precedence. Mark handled before firing so
	// rerenders, capability updates, and reset() cannot duplicate session/new.
	useEffect(() => {
		if (!eagerAcquire || eagerAcquireHandledRef.current) return;
		eagerAcquireHandledRef.current = true;
		// §2 Opening: attached tabs are excluded; adoptNow is their one trigger.
		if (attachedRef.current?.isAttached()) return;
		// A user may type while initialize is still resolving, before the consumer
		// can enable eagerAcquire. Cancel that older lazy timer so it cannot fire
		// a second session/new after this eager request completes.
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		if (sessionId === null && !isAcquiringRef.current) {
			void fireAcquisition();
		}
	}, [eagerAcquire, sessionId, fireAcquisition]);

	return {
		state: tabState.state,
		sessionId,
		releaseCause,
		isAcquiring,
		// Read at render: release(), reset() and a settled fallback all
		// re-render, so the ref is current when this is read.
		keptSessionId,
		isFallbackRecovery,
		fallbackReason,
		sessionGone,
		onComposerChange,
		onSendClick,
		onAttachIntent,
		recoverHistory,
		acquireNow,
		reloadNow,
		continuesExistingSession,
		reset,
		release,
		reconnectNow,
		adoptNow,
		detach,
		wakeNow,
		isAcquisitionPending,
		isReconnecting,
		markConnectFailed,
		// Expose state machine transitions for busy/permission — driven
		// by ChatPanel in response to agent events (isSending,
		// hasActivePermission). These are stable references from
		// useReducer dispatch (per Slice 2 design).
		startBusy: tabState.startBusy,
		endBusy: tabState.endBusy,
		requestPermission: tabState.requestPermission,
		resolvePermission: tabState.resolvePermission,
	};
}
