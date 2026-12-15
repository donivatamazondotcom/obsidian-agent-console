/**
 * Whether "Rename with AI" can run on a tab (I210, I387).
 *
 * Rename with AI asks the tab's agent for a title in a throwaway side session.
 * An agent that can't close that side session (no session/close — Kiro V2
 * today) keeps a full MCP set alive for it until the tab closes, so the action
 * is disabled there.
 *
 * `closesSessions` comes from `resolveClosesSessions`: the running process,
 * else the launch-keyed cache, so an asleep Kiro V2 tab is disabled without
 * starting anything. Unknown (`null`, a launch that never initialized) stays
 * enabled: the click wakes the tab and checks again (I387). This differs on
 * purpose from `decideAiRenameStart`, which never opens a side session on an
 * unknown live client.
 *
 * One resolver, two consumers: the tab context menu and the command path
 * (via `runAiRename`'s `unsupported` result). Pure and total.
 */

export type AiRenameAffordance =
	| { kind: "enabled" }
	| { kind: "disabled"; reason: "in-flight" | "agent-cannot-close" }
	/**
	 * An attached tab ([[Agent-Spawned Sessions]] §2): the side session's
	 * stream would arrive on the parent's handler, so the menu hides it.
	 */
	| { kind: "hidden" };

export interface AiRenameAffordanceInput {
	/** See `resolveClosesSessions`; null = unknown launch. */
	closesSessions: boolean | null;
	/** A Rename with AI request is already running for this tab. */
	inFlight: boolean;
	/** The tab runs on another tab's Kiro process (a helper tab). */
	attached?: boolean;
}

export function deriveAiRenameAffordance(
	input: AiRenameAffordanceInput,
): AiRenameAffordance {
	if (input.attached) return { kind: "hidden" };
	if (input.inFlight) return { kind: "disabled", reason: "in-flight" };
	return input.closesSessions === false
		? { kind: "disabled", reason: "agent-cannot-close" }
		: { kind: "enabled" };
}
