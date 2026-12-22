/**
 * Pure decision helpers for agent switching on a tab.
 *
 * Extracted as pure functions (no React, no Obsidian) so the agent-switch
 * decision and the lazy-acquisition agent selection are unit-testable in
 * isolation — the seam behind the "switch agent on a new tab, then type,
 * connects to the OLD agent" bug.
 *
 * This is the stopgap slice of the larger
 * [[Tab Agent Identity and Session Acquisition Unification]] design: the lazy
 * state machine should be the single owner of session acquisition, and the
 * tab's current agent the single source of truth the acquisition reads.
 */

export type AgentSwitchDecision =
	/** Requested agent equals the current agent — nothing to do. */
	| { kind: "noop" }
	/**
	 * Idle, no-session, no-message tab: swap the tab's agent in place WITHOUT
	 * creating a session. The lazy path acquires the (now-updated) agent on
	 * first send. Avoids the eager createSession that desyncs the lazy state
	 * machine and clobbers the switch.
	 */
	| { kind: "swap-idle" }
	/**
	 * Tab has an active session or messages: a genuine teardown + recreate is
	 * the right semantics (this is "new chat with a different agent").
	 */
	| { kind: "recreate" };

export interface DecideAgentSwitchParams {
	/** Agent the user picked in the switch menu. */
	requestedAgentId: string;
	/** Agent the tab is currently bound to (session.agentId). */
	currentAgentId: string;
	/** Whether an ACP session already exists for this tab (sessionId != null). */
	hasSession: boolean;
	/** Number of messages already in the tab. */
	messageCount: number;
}

/**
 * Decide how to handle an agent switch on a tab.
 *
 * - same agent              → noop
 * - different, idle+empty   → swap-idle (no eager session)
 * - different, has session  → recreate
 * - different, has messages → recreate
 */
export function decideAgentSwitch(
	params: DecideAgentSwitchParams,
): AgentSwitchDecision {
	const { requestedAgentId, currentAgentId, hasSession, messageCount } =
		params;

	if (requestedAgentId === currentAgentId) {
		return { kind: "noop" };
	}
	if (!hasSession && messageCount === 0) {
		return { kind: "swap-idle" };
	}
	return { kind: "recreate" };
}

/**
 * Choose which agent the lazy session-acquisition path should connect to.
 *
 * The live session agent (updated by a switch) wins over the mount-time
 * fallback (`config?.agent || initialAgentId`). Reading the mount-time prop
 * alone was the clobber: after switching to Claude Code, acquisition still
 * used the original default agent.
 */
export function selectAcquisitionAgent(
	sessionAgentId: string | null | undefined,
	fallbackAgentId: string | null | undefined,
): string | undefined {
	return sessionAgentId || fallbackAgentId || undefined;
}

// ============================================================================
// decideSessionIntent — the unified pure decision for the
// "useLazySession is the sole owner of session/new" refactor
// ([[Tab Agent Identity and Session Acquisition Unification]] design item #1).
//
// Every "create / recreate / restart / reload a session" entry point in the
// UI (switch agent, new chat, new chat in directory, restart agent, hard/soft
// reload) maps to ONE of these intents. The decision says what should happen
// to (a) the tab's agent binding, (b) the live session, and (c) the lazy
// state machine — WITHOUT any handler calling `agent.createSession` directly.
// The caller (ChatPanel) executes the decision and lets the lazy path acquire
// the (correct) agent on the next send.
// ============================================================================

/**
 * What happens to the tab's OLD live session before the next session/new
 * (I210). A fresh chat on the same process must not leave the old session
 * running: Kiro V2 keeps a full MCP set alive per session until the process
 * exits.
 * - `none`    — no live session (or the tab is attached to a helper).
 * - `close`   — same agent; it advertises session/close.
 * - `respawn` — disconnect and re-initialize: the agent can't close
 *               sessions, a helper is linked, or the tab switches to a
 *               different agent ([[Pending approvals when a chat clears]]
 *               §2: the switch never waits on the agent being left).
 */
export type SessionRetirement = "none" | "close" | "respawn";

/** The user/UI action being applied to a tab. */
export type SessionIntent =
	/** User picked a (possibly different) agent from the switch menu. */
	| "switch-agent"
	/** "New chat" — clear the transcript and acquire a fresh session now. */
	| "new-chat"
	/** "New chat in directory…" — same agent, new cwd, acquire now. */
	| "new-chat-in-directory"
	/** "Restart agent" — respawn the subprocess (disconnect), same agent. */
	| "restart-agent"
	/** Hard reload — fresh session under a fresh harness, transcript cleared. */
	| "hard-reload"
	/** Soft reload — resume the SAME session under a fresh harness (loadSession). */
	| "soft-reload";

export type SessionIntentDecision =
	/** Nothing to do (e.g. switch to the same agent, or "new chat" on an
	 *  already-empty idle tab, or soft-reload with no live session). */
	| { kind: "noop" }
	/** Idle, no-session, no-message tab: swap the agent binding in place,
	 *  create NO session. The lazy path acquires `agentId` on first send. */
	| { kind: "swap-idle"; agentId: string }
	/** Clear the transcript + reset the lazy machine to idle + defer
	 *  acquisition to first send. `agentId` is the agent the next acquisition
	 *  must bind to; `retire` says what to do with the old live session first. */
	| { kind: "recreate-lazy"; agentId: string; retire: SessionRetirement }
	/** Clear the transcript + acquire a fresh session immediately through the
	 *  lazy-session owner. Used by deliberate New chat actions. `retire` runs
	 *  before the acquisition. */
	| { kind: "recreate-eager"; agentId: string; retire: SessionRetirement }
	/** Disconnect the subprocess (genuine respawn) + reset the lazy machine
	 *  + defer acquisition. Used by Restart agent / hard reload. */
	| { kind: "respawn-lazy"; agentId: string }
	/** Resume the SAME live session (soft reload — loadSession, not
	 *  session/new). Transcript preserved; not part of the new-session owner. */
	| { kind: "resume" };

export interface DecideSessionIntentParams {
	/** Which UI action is being applied. */
	intent: SessionIntent;
	/** Agent the tab is currently bound to (the source of truth, TabInfo.agentId). */
	currentAgentId: string;
	/**
	 * Agent the user picked, when the intent carries one (switch-agent, or a
	 * new-chat invoked with an explicit agent). Undefined → keep current.
	 */
	requestedAgentId?: string;
	/** Whether an ACP session already exists for this tab (sessionId != null). */
	hasSession: boolean;
	/** Number of messages already in the tab. */
	messageCount: number;
	/** The live agent advertises session/close (AgentCapabilities.closesSessions). */
	closesSessions: boolean;
	/**
	 * The tab runs a helper on its parent's process ([[Agent-Spawned
	 * Sessions]] §2 Decisions). New chat and agent switch then always
	 * recreate (never noop or swap-idle), and nothing is retired: the
	 * helper branch drops the attachment instead, and no `session/close`
	 * goes to the helper on the parent's connection.
	 */
	attached?: boolean;
	/**
	 * A helper is linked on this tab's process ([[Agent-Spawned Sessions]]
	 * §7). Every recreate then ends the process (`respawn`), an agent
	 * switch included, so each helper detaches and no closed parent is left
	 * for a helper's reply to wake unseen. Missing means none.
	 */
	hasLinkedHelpers?: boolean;
	/**
	 * I470: the tab's client names a session (`AcpClient.getSessionId() !==
	 * null`) though none may be bound: true while a load or resume is in
	 * flight, and after one failed (the ID is pre-assigned before the
	 * request). Such a tab still has that session loaded on its process, so
	 * a reset retires it, and it is never an idle empty no-op. Missing means
	 * false.
	 */
	clientHoldsSession?: boolean;
	/**
	 * I470: the tab's kept-ID load is in flight, still at the release gate
	 * or in `initialize()` (`useLazySession.isReconnecting()`). New chat
	 * and a same-agent pick then reset instead of a no-op, so the reconnect
	 * is superseded before it loads. Not part of the retire rule: nothing
	 * is loaded yet. Only New chat's dispatcher passes it. Missing means
	 * false.
	 */
	reconnectInFlight?: boolean;
}

/**
 * Resolve a UI action against the tab's current state into a single,
 * exhaustively-testable decision. Total function — every input maps to a
 * known `kind`; never throws.
 *
 * The returned `agentId` (when present) is always the agent the next
 * acquisition must bind to, so the caller never has to recompute it.
 */
export function decideSessionIntent(
	params: DecideSessionIntentParams,
): SessionIntentDecision {
	const {
		intent,
		currentAgentId,
		requestedAgentId,
		hasSession,
		messageCount,
		closesSessions,
		attached = false,
		hasLinkedHelpers = false,
		clientHoldsSession = false,
		reconnectInFlight = false,
	} = params;

	const targetAgent = requestedAgentId || currentAgentId;
	const isSwitch = targetAgent !== currentAgentId;
	// An attached tab with an adopt in flight has no session yet, but it is
	// not an idle tab: it runs the helper.
	// I470: a tab whose client holds a session, or whose kept-ID load is
	// still starting, is not idle: a reset must supersede it.
	const isIdleEmpty =
		!attached &&
		!hasSession &&
		messageCount === 0 &&
		!clientHoldsSession &&
		!reconnectInFlight;
	// I210: a recreate must not leave the old session loaded on the old
	// process. I470: an agent switch retires it the same way (close, else
	// respawn), because the old process runs until the new agent's first
	// send and would keep it loaded there. With no bound session but one
	// held by the client (a load in flight or failed), only a respawn ends
	// it. §7: with a linked helper, end the process whatever the agent can do.
	// [[Pending approvals when a chat clears]] §2: a different agent respawns,
	// because a `session/close` to the agent being left has no timeout and
	// the new agent's initialize replaces that process anyway; the respawn's
	// cancel also answers the old session's held requests.
	const retire: SessionRetirement = attached
		? "none"
		: hasLinkedHelpers
			? "respawn"
			: !hasSession
				? clientHoldsSession
					? "respawn"
					: "none"
				: closesSessions && !isSwitch
					? "close"
					: "respawn";

	switch (intent) {
		case "soft-reload":
			// Resume the same session; nothing to resume on an idle tab.
			return hasSession ? { kind: "resume" } : { kind: "noop" };

		case "restart-agent":
		case "hard-reload":
			// Genuine subprocess respawn, same agent, defer re-acquire.
			return { kind: "respawn-lazy", agentId: targetAgent };

		case "new-chat-in-directory":
			// Directory change is deliberate fresh-chat intent. The caller sets
			// the cwd, then acquires through useLazySession immediately.
			return { kind: "recreate-eager", agentId: targetAgent, retire };

		case "new-chat":
			// A no-op on an already-new tab; otherwise deliberately start the
			// fresh conversation now.
			return isIdleEmpty && !isSwitch
				? { kind: "noop" }
				: { kind: "recreate-eager", agentId: targetAgent, retire };

		case "switch-agent": {
			if (!isSwitch) {
				// Same agent. "New chat" on an already-empty idle tab is a noop;
				// otherwise clear + reset + defer.
				return isIdleEmpty
					? { kind: "noop" }
					: { kind: "recreate-lazy", agentId: targetAgent, retire };
			}
			// Different agent: swap in place when idle+empty (no eager session),
			// otherwise teardown + reset + defer ("new chat with a different agent").
			return isIdleEmpty
				? { kind: "swap-idle", agentId: targetAgent }
				: { kind: "recreate-lazy", agentId: targetAgent, retire };
		}
	}
}
