/**
 * Pure orchestration for the header Reload control (soft reload).
 *
 * Spec: `Agent Console Reload Control`. The browser-mirror UX principle maps
 * the header ↻ button to "reload", not "new chat" (the `+` tab owns new):
 *
 *   - Soft reload (plain click, ⌘R analog): resume the SAME session under a
 *     fresh harness (subprocess respawned, MCP reloaded), transcript preserved.
 *   - Hard reload (Shift-click, ⌘⇧R analog): fresh session, handled separately
 *     in `useChatActions.handleReload` via the existing restart path.
 *
 * This function owns only the soft-reload decision + sequencing. All I/O is
 * injected so it is unit-testable without rendering ChatPanel, mirroring
 * `loadExistingSessionFlow`. The agent's resume capability
 * (`agentCapabilities.loadSession`) and the loaded transcript are NOT touched
 * here — the caller keeps the on-screen transcript regardless of outcome.
 */

import {
	decideEngineRestore,
	type EngineChangeReason,
	type SessionEngine,
	type SessionFallbackReason,
} from "../resolvers/session-engine";
import type { KiroEngineFallback } from "../types/session";
import type { TranslationKey } from "../i18n";
import { decideLoadReplay } from "../resolvers/load-replay";

/**
 * Thrown by `resumeSameSession` when the load succeeded but replayed no
 * conversation while a transcript is on screen: the agent doesn't have the
 * chat (Kiro V3 opens an empty session for an unknown id, I264). The flow
 * treats it as a failed resume and starts fresh; the transcript goes with the
 * next send.
 */
export class EmptyLoadError extends Error {
	constructor(readonly sessionId: string) {
		super(`Session ${sessionId} loaded with no conversation`);
		this.name = "EmptyLoadError";
	}
}

/**
 * Soft-reload replay check, run by `resumeSameSession` right after its load
 * and before the session is applied. Reads the same resolver as a restored
 * tab (`decideLoadReplay`).
 */
export function assertLoadReplayed(
	sessionId: string,
	replayedConversationUpdates: number | undefined,
	haveLocalHistory: boolean,
): void {
	const decision = decideLoadReplay({
		replayedConversationUpdates,
		expectsConversation: haveLocalHistory,
	});
	if (decision.kind === "empty") throw new EmptyLoadError(sessionId);
}

/**
 * Thrown by `resumeSameSession` when the session ran on an engine the
 * re-initialized agent can't open (D2: a V3 chat after the agent was switched
 * to V2). The flow then starts fresh with `reason: "engine-changed"` instead
 * of treating it as a failed resume.
 */
export class EngineChangedError extends Error {
	constructor(
		readonly from: SessionEngine,
		readonly to: SessionEngine,
		/** Why (D2, or I302's too-old kiro-cli). */
		readonly reason: EngineChangeReason = "engine-changed",
	) {
		super(`Session ran on Kiro ${from}; this agent now runs ${to}`);
		this.name = "EngineChangedError";
	}
}

/**
 * Soft-reload engine check, run by `resumeSameSession` right after it
 * re-initializes and before it loads. Reads the same resolver as a restored
 * tab (`decideEngineRestore`); throws `EngineChangedError` on start-fresh.
 */
export function assertEngineCanResume(
	stored: SessionEngine | undefined,
	running: SessionEngine | undefined,
	runningFallback?: KiroEngineFallback,
): void {
	const decision = decideEngineRestore({ stored, running, runningFallback });
	if (decision.kind === "start-fresh") {
		throw new EngineChangedError(decision.from, decision.to, decision.reason);
	}
}

/**
 * Thrown by a reload step that finds the reload superseded: the tab was
 * attached to a helper while the step waited ([[Agent-Spawned Sessions]] §2
 * "Soft reload's run"), or a New chat, an agent switch or a close moved the
 * start counter (I502). The flow returns `superseded` and never starts
 * fresh, because `disconnect()` on a client that became attached drops the
 * new attachment, and a fresh session would bind over the newer chat.
 */
export class ReloadSupersededError extends Error {
	constructor() {
		super("Soft reload superseded");
		this.name = "ReloadSupersededError";
	}
}

/**
 * I478 slice 2: the agent's process ended while a start or a reload was
 * re-applying picks, so no session is live. A soft reload fails on the kept
 * id instead of starting fresh (the agent still has the session).
 */
export class ProcessEndedError extends Error {
	constructor() {
		super("The agent process ended while the session was starting");
		this.name = "ProcessEndedError";
	}
}

export interface ReloadSessionFlowArgs {
	/** Current session id, or null when the tab never connected. */
	sessionId: string | null;
	/** Whether the agent advertised `loadSession` (can resume on the wire). */
	canResume: boolean;
	/**
	 * Disconnect the subprocess, re-initialize (fresh harness), and resume the
	 * SAME session id. Resolves to the id the agent resumed. Throws if resume
	 * fails at any step.
	 */
	resumeSameSession: (sessionId: string) => Promise<string>;
	/**
	 * Disconnect the subprocess and create a brand-new session (fresh harness).
	 * Used both when the agent cannot resume and as the fallback when a resume
	 * attempt throws. The on-screen transcript stays visible (local history).
	 * Resolves to the new session id, or null when none could be created.
	 */
	freshSession: () => Promise<string | null>;
	/**
	 * Suppress the agent's history replay while resuming. Set `true` before the
	 * resume (which calls `loadSession`, emitting the conversation as
	 * `session/update` events) and `false` after, so the replay does not
	 * duplicate the preserved on-screen transcript. Optional — mirrors the
	 * `setIgnoreUpdates` suppress/release pattern in `loadExistingSessionFlow`.
	 * (I86)
	 */
	setIgnoreUpdates?: (ignore: boolean) => void;
	/**
	 * Called with the error when a resume attempt throws, before the fresh
	 * fallback. Lets the caller log it; the flow itself stays I/O-free. (I230)
	 */
	onResumeError?: (error: unknown) => void;
	/**
	 * False once the reload is superseded (the tab's attachment epoch moved).
	 * Checked in the `catch` before any fallback and before every
	 * `freshSession`. Optional; absent means always current.
	 */
	stillCurrent?: () => boolean;
}

/**
 * Every result carries the live `sessionId` after the reload (the resumed id,
 * the fallback's new id, or null when no session could be created), so the
 * lazy-session owner can bind it without reading a stale React snapshot. (I229)
 *
 * - `resumed: true` — the same session came back.
 * - `reason: "unsupported"` — no session to resume, or the agent can't load
 *   one; a fresh session was created by design.
 * - `reason: "resume-failed"` — the agent CAN resume but this attempt threw;
 *   a fresh session was created as a fallback. Not a capability gap. (I230)
 * - `reason: "engine-changed"` — the session ran on Kiro V3 and the agent now
 *   runs V2, so it was never sent; a fresh session was created. (D2)
 * - `reason: "engine-changed-old-cli"` — the same, because the kiro-cli is
 *   too old for V3 and the Default engine fell back to V2. (I302)
 */
export type ReloadSessionFlowResult =
	| { resumed: true; sessionId: string }
	| {
			resumed: false;
			reason: "unsupported" | "resume-failed" | EngineChangeReason;
			sessionId: string | null;
	  }
	/** The tab was attached mid-reload: nothing was started or torn down. */
	| { resumed: false; reason: "superseded"; sessionId: null };

const SUPERSEDED = {
	resumed: false,
	reason: "superseded",
	sessionId: null,
} as const satisfies ReloadSessionFlowResult;

/**
 * Run the soft-reload flow. The result says whether the session resumed and,
 * if not, why, so the caller can surface the right notice.
 */
export async function reloadSessionFlow(
	args: ReloadSessionFlowArgs,
): Promise<ReloadSessionFlowResult> {
	const {
		sessionId,
		canResume,
		resumeSameSession,
		freshSession,
		setIgnoreUpdates,
		onResumeError,
		stillCurrent = () => true,
	} = args;

	// Start fresh only while current; a step that finds the reload
	// superseded throws ReloadSupersededError.
	const fresh = async (): Promise<
		{ ok: true; id: string | null } | { ok: false }
	> => {
		if (!stillCurrent()) return { ok: false };
		try {
			return { ok: true, id: await freshSession() };
		} catch (error) {
			if (error instanceof ReloadSupersededError) return { ok: false };
			throw error;
		}
	};

	// Resume only when there is a session AND the agent can load it.
	if (sessionId && canResume) {
		// Suppress the agent's history replay (the `session/update` events
		// emitted by `loadSession`) for the duration of the resume so it does
		// not duplicate the transcript that is intentionally kept on screen.
		// Release in `finally`, mirroring `loadExistingSessionFlow`. (I86)
		setIgnoreUpdates?.(true);
		try {
			const resumedId = await resumeSameSession(sessionId);
			return { resumed: true, sessionId: resumedId };
		} catch (error) {
			// An attach in place tore the process down under a pending step
			// (an in-flight session/load rejects then): superseded, before any
			// fallback.
			if (error instanceof ReloadSupersededError || !stillCurrent()) {
				return SUPERSEDED;
			}
			// I478 slice 2: the process ended during the re-apply. Fail the
			// reload on the kept id; a fresh session would drop a session the
			// agent still has.
			if (error instanceof ProcessEndedError) throw error;
			// D2: the engine changed — not a failed resume, so not reported as
			// one. Start fresh; the transcript stays on screen.
			if (error instanceof EngineChangedError) {
				const started = await fresh();
				if (!started.ok) return SUPERSEDED;
				return { resumed: false, reason: error.reason, sessionId: started.id };
			}
			// Resume failed mid-flight → degrade to a fresh session, keeping
			// the transcript on screen (mirrors the lazy loadSession fallback).
			onResumeError?.(error);
			const started = await fresh();
			if (!started.ok) return SUPERSEDED;
			return { resumed: false, reason: "resume-failed", sessionId: started.id };
		} finally {
			setIgnoreUpdates?.(false);
		}
	}

	// No session, or agent can't resume → fresh session under a fresh harness.
	const started = await fresh();
	if (!started.ok) return SUPERSEDED;
	return { resumed: false, reason: "unsupported", sessionId: started.id };
}

/**
 * Map a soft-reload result to the lazy-session owner's acquisition result
 * (I229): a live session id means the tab is ready again; no id means the
 * reload left the tab without a session (→ `error`).
 */
export function reloadResultToAcquisition(
	result: ReloadSessionFlowResult,
):
	| {
			ok: true;
			sessionId: string;
			lossy?: true;
			fallbackReason?: SessionFallbackReason;
	  }
	| { ok: false; error: Error; failure?: "superseded" } {
	// I502: a reload a New chat, agent switch or close overtook is not a
	// failure; the lazy owner ends it silently.
	if (!result.resumed && result.reason === "superseded") {
		return {
			ok: false,
			failure: "superseded",
			error: new Error("Soft reload superseded"),
		};
	}
	if (!result.sessionId) {
		return { ok: false, error: new Error("Soft reload created no session") };
	}
	if (result.resumed) return { ok: true, sessionId: result.sessionId };
	// Started fresh: the agent has none of the conversation, so the owner
	// reports a fallback and the transcript goes with the next send (I246).
	return {
		ok: true,
		sessionId: result.sessionId,
		lossy: true,
		fallbackReason: reloadFallbackReason(result.reason),
	};
}

type ReloadFreshReason = Extract<ReloadSessionFlowResult, { resumed: false }>["reason"];

function reloadFallbackReason(reason: ReloadFreshReason): SessionFallbackReason {
	switch (reason) {
		case "engine-changed":
		case "engine-changed-old-cli":
			return reason;
		// "superseded" is never reached: it has no session ID, so it maps to a
		// failed acquisition before the fallback reason is read.
		case "unsupported":
		case "resume-failed":
		case "superseded":
			return "unavailable";
		default: {
			const unhandled: never = reason;
			return unhandled;
		}
	}
}

/** Which toast a soft reload that didn't resume shows (I230, D2, I302). */
export function reloadNoticeKey(
	result: Extract<ReloadSessionFlowResult, { resumed: false }>,
): TranslationKey {
	switch (result.reason) {
		case "resume-failed":
			return "notices.sessionReloadResumeFailed";
		case "engine-changed":
			return "notices.sessionReloadEngineChanged";
		case "engine-changed-old-cli":
			return "notices.sessionReloadEngineChangedOldCli";
		case "unsupported":
			return "notices.sessionReloadedFresh";
		// handleReload writes the stop row and never asks for a notice.
		case "superseded":
			return "notices.sessionReloadFailed";
		default: {
			const unhandled: never = result;
			return unhandled;
		}
	}
}
