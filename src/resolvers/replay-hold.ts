/**
 * I526: a tab's own `session/load` replay is history, held while the load is
 * in flight and committed once when it settles. These are the pure decisions
 * the message hook asks while a hold is open. Pure and total.
 */
import type { ChatMessage } from "../types/chat";
import type { SessionUpdate } from "../types/session";
import { hasConversation } from "./turn-prompt";

/**
 * Where a session update goes.
 * - `drop`: a replayed item for a hold a local restore replaced (the record
 *   is the transcript, as with suppression).
 * - `hold`: a replayed item while the tab's load is in flight.
 * - `queue`: everything else, batched per animation frame as today.
 */
export type QueueTarget = "drop" | "hold" | "queue";

export function decideQueueTarget(input: {
	/** The update arrived inside a load's replay window (`replayed: true`). */
	replayed: boolean;
	/** The tab's own load holds its replay. */
	holdOpen: boolean;
	/** A local restore replaced the transcript during this hold. */
	replaced: boolean;
}): QueueTarget {
	if (!input.replayed || !input.holdOpen) return "queue";
	return input.replaced ? "drop" : "hold";
}

/**
 * What the held (or already committed) replay of the current hold contains.
 * Read by code that runs after `await loadSession` and before React renders
 * the commit, where render-time refs still show the transcript from before.
 */
export interface ReplayFacts {
	hasConversation: boolean;
	hasUserMessage: boolean;
}

export const NO_REPLAY_FACTS: ReplayFacts = Object.freeze({
	hasConversation: false,
	hasUserMessage: false,
});

/** The facts after one more held item. Sticky: a fact once true stays true. */
export function addReplayFact(facts: ReplayFacts, type: SessionUpdate["type"]): ReplayFacts {
	const user = type === "user_message_chunk";
	const conversation =
		user ||
		type === "agent_message_chunk" ||
		type === "agent_thought_chunk" ||
		type === "tool_call" ||
		type === "tool_call_update" ||
		type === "plan";
	if (!conversation) return facts;
	if (facts.hasConversation && (facts.hasUserMessage || !user)) return facts;
	return { hasConversation: true, hasUserMessage: facts.hasUserMessage || user };
}

/** The facts of a restored transcript (a local restore replaces the replay). */
export function replayFactsOf(messages: readonly ChatMessage[]): ReplayFacts {
	if (messages.length === 0) return NO_REPLAY_FACTS;
	return {
		hasConversation: hasConversation(messages),
		hasUserMessage: messages.some((m) => m.role === "user"),
	};
}

/**
 * What a reader that runs right after `await loadSession` should take as on
 * screen: the transcript React last rendered, or the history this tab's
 * load holds (or just committed). ChatPanel's post-load readers use it.
 */
export function seenAtLoad(rendered: ReplayFacts, held: ReplayFacts): ReplayFacts {
	return {
		hasConversation: rendered.hasConversation || held.hasConversation,
		hasUserMessage: rendered.hasUserMessage || held.hasUserMessage,
	};
}
