/**
 * Executor for `decideSessionIntent`'s `retire` field (I210).
 *
 * The decision says WHAT happens to the old live session before a fresh chat
 * on the same process; this runs it. Kept out of the resolver so the decision
 * stays pure, and out of ChatPanel so the side effect is testable.
 *
 * A failed session/close falls back to a respawn: a leaked session (on Kiro
 * V2, a full MCP set) costs more than a one-to-two second respawn.
 *
 * I259: before any of that, `discardUnsent` deletes a session this process
 * created and never sent to (see `decideUnsentDiscard`). It runs for every
 * retire value, including `none` (no live session, or an attached tab), and
 * never throws. An agent switch to a different agent is a `respawn`
 * ([[Pending approvals when a chat clears]] §2).
 */

import type { SessionRetirement } from "../resolvers/agent-switch";
import type { UnsentDiscardDecision } from "../resolvers/unsent-discard";
import { UNSENT_DELETE_DEADLINE_MS } from "../acp/acp-client";

export interface SessionRetirementPort {
	/** session/close the tab's live session on the current process. */
	closeLiveSession: () => Promise<void>;
	/** Tear the subprocess down (disconnect); the next acquisition re-initializes. */
	respawn: () => Promise<void>;
	/** Logger hook for the close-failed fallback. */
	warn: (message: string, error: unknown) => void;
	/**
	 * I259: delete a never-sent session first. Bound to a decision taken
	 * before the caller cleared any state; resolves even when the delete
	 * fails.
	 */
	discardUnsent?: () => Promise<unknown>;
	/**
	 * b3 §7: working helpers on this process, read right before the
	 * teardown, so a helper that linked while a confirm was open counts.
	 */
	countWorkingHelpers?: () => number;
	/** b3 §7: after a teardown that stopped working helpers ("Stopped ‹N›"). */
	onHelpersStopped?: (count: number) => void;
	/**
	 * b3 §7: a helper is linked on this process now. Read at the retire
	 * step, so one that linked while a confirm was open still forces the
	 * respawn the decision would have chosen.
	 */
	hasLinkedHelpers?: () => boolean;
	/**
	 * I470: the tab's client holds a session now (`clientHoldsSessionToRetire`).
	 * Read at the retire step, so a load started or a session bound while a
	 * confirm was open turns a `none` into a respawn.
	 */
	holdsSession?: () => boolean;
}

/** The AcpClient surface `clientHoldsSessionToRetire` reads. */
export interface HoldsSessionClient {
	isAttached: () => boolean;
	getSessionId: () => string | null;
}

/**
 * I470: an unattached client that names a session (bound, loading, or left
 * by a failed load) still has it on its process. An attached tab's helper
 * branch has dropped the attachment and forgotten the helper ID by the
 * retire step, so it reads false.
 */
export function clientHoldsSessionToRetire(client: HoldsSessionClient): boolean {
	return !client.isAttached() && client.getSessionId() !== null;
}

export type SessionRetirementOutcome =
	| "none"
	| "closed"
	| "respawned"
	| "respawned-after-close-failed";

export async function retireLiveSession(
	retire: SessionRetirement,
	port: SessionRetirementPort,
): Promise<SessionRetirementOutcome> {
	await port.discardUnsent?.();
	// §7: while any helper is linked, every one of these ends the process.
	if (retire !== "respawn" && port.hasLinkedHelpers?.() === true) {
		await respawnCountingHelpers(port);
		return "respawned";
	}
	switch (retire) {
		case "none":
			// I470: decided with nothing held; something got loaded since.
			if (port.holdsSession?.() === true) {
				await respawnCountingHelpers(port);
				return "respawned";
			}
			return "none";
		case "respawn":
			await respawnCountingHelpers(port);
			return "respawned";
		case "close":
			try {
				await port.closeLiveSession();
				return "closed";
			} catch (error) {
				port.warn(
					"session/close failed; respawning the agent instead",
					error,
				);
				await respawnCountingHelpers(port);
				return "respawned-after-close-failed";
			}
	}
}

async function respawnCountingHelpers(port: SessionRetirementPort): Promise<void> {
	const stopped = port.countWorkingHelpers?.() ?? 0;
	await port.respawn();
	if (stopped > 0) port.onHelpersStopped?.(stopped);
}

// ============================================================================
// I259: delete a never-sent session
// ============================================================================

/** Upper bound on a `session/delete`: measured 3–72 ms on Kiro V3 and Claude. */
export const UNSENT_DELETE_TIMEOUT_MS = UNSENT_DELETE_DEADLINE_MS;

export interface UnsentDiscardPort {
	/** AcpClient.isUnsentSession, re-checked right before the request. */
	isUnsentSession: (sessionId: string) => boolean;
	/** AcpClient.deleteUnsentSession; rejects on failure. */
	deleteSession: (sessionId: string) => Promise<void>;
	warn: (message: string, error: unknown) => void;
}

export type UnsentDiscardOutcome = "none" | "deleted" | "failed";

/**
 * Run a `decideUnsentDiscard` decision. Never throws and never waits longer
 * than `timeoutMs`: a failed or slow delete is logged and retirement goes on.
 * No notice, no retry.
 */
export async function discardUnsentSession(
	decision: UnsentDiscardDecision,
	port: UnsentDiscardPort,
	timeoutMs: number = UNSENT_DELETE_TIMEOUT_MS,
): Promise<UnsentDiscardOutcome> {
	if (decision.kind !== "delete") return "none";
	// A send that slipped in since the snapshot makes it a real session.
	if (!port.isUnsentSession(decision.sessionId)) return "none";
	let timer: number | undefined;
	try {
		await Promise.race([
			port.deleteSession(decision.sessionId),
			new Promise<never>((_, reject) => {
				timer = window.setTimeout(
					() => reject(new Error("session/delete timed out")),
					timeoutMs,
				);
			}),
		]);
		return "deleted";
	} catch (error) {
		port.warn("[I259] session/delete failed", error);
		return "failed";
	} finally {
		window.clearTimeout(timer);
	}
}

/** The AcpClient surface the I259 discard needs. */
export interface UnsentDiscardClient {
	isUnsentSession: (sessionId: string) => boolean;
	deleteUnsentSession: (sessionId: string) => Promise<void>;
}

export function unsentDiscardPortFor(
	client: UnsentDiscardClient,
	warn: (message: string, error: unknown) => void,
): UnsentDiscardPort {
	return {
		isUnsentSession: (id) => client.isUnsentSession(id),
		deleteSession: (id) => client.deleteUnsentSession(id),
		warn,
	};
}

/** The AcpClient surface the close route needs (I259, b3 §5). */
export interface ClosingTabClient extends UnsentDiscardClient {
	retire: () => void;
	disconnect: () => Promise<void>;
	isAttached: () => boolean;
	getAttachedHelperId: () => string | null;
	releaseView: () => void;
}

/** What the close route did: released a helper (b3 §5), or null. */
export type ClosedTabRetirement = { releasedHelperId: string } | null;

/**
 * Tab close (I259): delete a never-sent session, then kill the tab's agent
 * process. Called from every close route (tab close, pane close, view
 * unmount; the latter pass `keep`, because their tab state survives and
 * comes back on restore).
 *
 * b3 §5: a client still attached after the discard step is released, not
 * disconnected, so closing a helper's tab never stops the helper; a client
 * that detached meanwhile is disconnected. The helper ID is read before
 * the release, and a release that throws after it detached still returns
 * it (round-4 L1), so the caller can raise the record's `helperStale`.
 */
export async function retireClosedTabClient(
	client: ClosingTabClient,
	decision: UnsentDiscardDecision,
	warn: (message: string, error: unknown) => void,
): Promise<ClosedTabRetirement> {
	// I388: first, so nothing on the way out can start the agent again.
	client.retire();
	await discardUnsentSession(decision, unsentDiscardPortFor(client, warn));
	const helperId = client.isAttached() ? client.getAttachedHelperId() : null;
	if (helperId) {
		try {
			client.releaseView();
		} catch (error) {
			warn("[b3] Helper release failed after it detached", error);
		}
		return { releasedHelperId: helperId };
	}
	await client.disconnect();
	return null;
}
