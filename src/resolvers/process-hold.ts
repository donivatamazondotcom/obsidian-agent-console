/**
 * Pure resolver: may this tab hold an agent process right now?
 *
 * One decision, one owner (I208 spawn rules, I209 idle release). Every caller
 * that spawns, keeps or releases an agent subprocess for a tab must read this
 * — never re-derive "is active / is fresh / is idle" inline.
 *
 * Precedence:
 * 0. A first-run card is visible (design C § 6): defer, ahead of everything,
 *    so a tab under a card never spawns the missing agent. It never returns
 *    `release`, so an idle release can't kill a process a Try starting
 *    <Target> anyway start is using.
 * 1. The active tab holds (composer affordances: slash commands,
 *    capabilities, image paste ready before typing — Decision #10). The
 *    active tab is never released.
 * 2. Anything in progress holds (`busy`, first signal reported).
 * 2b. An attached helper tab holds ([[Agent-Spawned Sessions]] §7): it runs
 *    on its parent's process, so it has nothing to release, and a release
 *    would only drop its attachment.
 * 3. A tab with a live session (process up AND a session bound) is released
 *    once it has been idle for {@link IDLE_RELEASE_MS}; until then it holds
 *    warm and reports the time left, so the caller can arm one timer.
 * 4. No live session → the I208 spawn rules: a fresh tab or a fork may hold
 *    one; a restored tab in the background defers (Connection-free reading —
 *    its transcript is local, so it stays process-free until activated or
 *    sent to).
 *
 * `release` never spawns: `useEagerInitialize` acts only on `kind === "hold"`.
 *
 * Total and side-effect free. No React, no Obsidian.
 */
import type { TabOrigin } from "../types/tab";

/** Fixed idle threshold: one hour, no setting (I209 spec decision). */
export const IDLE_RELEASE_MS = 60 * 60_000;

/** Work in progress that keeps a background tab's process alive. */
export type BusySignal =
	| "streaming"
	| "permission"
	| "queued"
	| "acquiring"
	| "history-loading"
	| "ai-rename"
	| "terminals"
	| "draft"
	/** A turn the engine started is live ([[Agent-Spawned Sessions]] §3). */
	| "engineTurn"
	/**
	 * A helper on this tab's process is working, or a tab attached to it is
	 * active, has a draft or a queued send ([[Agent-Spawned Sessions]] §7).
	 */
	| "helpers";

/**
 * The §7 `helpers` busy signal: a linked helper is working (§1, through
 * `AcpClient.countWorkingHelpers`), or a tab attached to this connection
 * holds (`HelperConnectionStore.isHolding`). A helper whose last roster
 * status is `waiting_on_user` after its `turn_end` is not working, so it
 * doesn't hold the process (T17).
 */
export function deriveHelpersBusy(input: {
	workingHelpers: number;
	attachedTabHolding: boolean;
}): boolean {
	return input.workingHelpers > 0 || input.attachedTabHolding;
}

export interface ProcessHoldInput {
	/** The tab is the visible tab in its view. */
	isActive: boolean;
	/** How the tab came to exist in this run. */
	origin: TabOrigin;
	/** The tab is a fork-in-new-tab that must branch from a source session. */
	hasForkSource: boolean;
	/**
	 * b3 §2: the tab was opened to load a helper that isn't live from the
	 * engine (`restoredHelperLoad`), so it acquires at once like a fork.
	 * Missing means no.
	 */
	helperLoad?: boolean;
	/** The agent process is up AND a session is bound to this tab. */
	liveSession: boolean;
	/**
	 * The tab's client is attached to a parent tab's process (a helper tab,
	 * [[Agent-Spawned Sessions]] §2). Missing means not attached.
	 */
	attached?: boolean;
	/** Time since max(last activity, last deactivation). */
	idleMs: number;
	/** Work in progress. Empty = nothing in progress. */
	busy: readonly BusySignal[];
	/**
	 * Debug-only override of {@link IDLE_RELEASE_MS} for smoke tests (honored
	 * by the caller only in debug mode — never a setting). A missing, zero,
	 * negative or non-finite value means the fixed hour.
	 */
	thresholdMs?: number;
	/** A first-run card is visible for this tab (design C § 6). */
	setupNeeded?: boolean;
	/** Sub-agent tabs §4: a read-only tab that isn't attached. */
	readOnlyDetached?: boolean;
}

export type ProcessHoldDecision =
	| { kind: "hold"; reason: "active" | "fresh" | "fork" | "helper-load" | "attached" }
	| { kind: "hold"; reason: "busy"; signal: BusySignal }
	| { kind: "hold"; reason: "warm"; remainingMs: number }
	| { kind: "defer"; reason: "background-restored" | "setup-needed" | "read-only" }
	| { kind: "release"; reason: "idle" };

export function decideProcessHold(input: ProcessHoldInput): ProcessHoldDecision {
	if (input.setupNeeded === true) return { kind: "defer", reason: "setup-needed" };
	// [[Claude Code sub-agent tabs]] §4: a sub-agent tab that isn't attached
	// can't start anything, so focusing it starts no process.
	if (input.readOnlyDetached === true) return { kind: "defer", reason: "read-only" };
	if (input.isActive) return { kind: "hold", reason: "active" };
	const signal = input.busy[0];
	if (signal !== undefined) return { kind: "hold", reason: "busy", signal };
	if (input.attached === true) return { kind: "hold", reason: "attached" };
	if (input.liveSession) {
		const o = input.thresholdMs;
		const threshold =
			o !== undefined && Number.isFinite(o) && o > 0 ? o : IDLE_RELEASE_MS;
		if (input.idleMs >= threshold) return { kind: "release", reason: "idle" };
		return {
			kind: "hold",
			reason: "warm",
			remainingMs: threshold - input.idleMs,
		};
	}
	if (input.hasForkSource) return { kind: "hold", reason: "fork" };
	if (input.helperLoad === true) return { kind: "hold", reason: "helper-load" };
	if (input.origin === "fresh") return { kind: "hold", reason: "fresh" };
	return { kind: "defer", reason: "background-restored" };
}
