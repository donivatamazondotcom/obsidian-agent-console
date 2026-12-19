/**
 * I459 B3, B4: how a session bind (new, load, resume, server fork) leaves
 * the Obsidian briefing. Pure; the lifecycle owners feed it what the request
 * did and write the result to `ChatSession` with the `sessionId`.
 */
import type { SystemPromptText } from "../types/session";
import { isSameDirectory } from "../utils/platform";

export type SessionBindKind = "new" | "load" | "resume" | "fork";

export interface SystemPromptBindInput {
	kind: SessionBindKind;
	/** The agent advertises `sessionCapabilities.systemPrompt`. */
	takesSystemPrompt: boolean;
	/** A text was offered on the request (saved or freshly composed). */
	offered: boolean;
	/** `SessionResult.systemPromptSent`. */
	sent: boolean;
	/** The tab's transcript holds any `role: "user"` message, with or without `sentAt`. */
	hasAnyUserMessage: boolean;
	/**
	 * The chat's record says this session got systemPrompt at bind
	 * (`SavedSessionInfo.systemPromptSessionId`), so its history holds no
	 * in-prompt briefing even when it has user messages.
	 */
	boundWithSystemPrompt?: boolean;
}

export interface SystemPromptFlags {
	systemPromptDelivered: boolean;
	needsInPromptInstruction: boolean;
}

/**
 * - Delivered: the binding request carried the field and wasn't retried.
 * - Needs the in-prompt briefing: a load or resume on a capable agent that
 *   didn't deliver, when the saved text was refused, when there was none
 *   and the chat has no user message at all (restart before any send), or
 *   when the record says the session got systemPrompt at bind (its saved
 *   text was lost). Otherwise, with a user message and no saved text, the
 *   history already has the in-prompt briefing. A server fork arms it only
 *   when it offered the source's text and the agent refused it. New leaves
 *   this to `decideFirstMessage`.
 */
export function decideSystemPromptFlags(
	input: SystemPromptBindInput,
): SystemPromptFlags {
	const reconnect = input.kind === "load" || input.kind === "resume";
	const undelivered = !input.sent && input.takesSystemPrompt;
	return {
		systemPromptDelivered: input.sent,
		needsInPromptInstruction:
			undelivered &&
			// A server fork of a systemPrompt-born source that refused the
			// field: its copied history holds no in-prompt block (review L2).
			((input.kind === "fork" && input.offered) ||
				(reconnect &&
					(input.offered ||
						!input.hasAnyUserMessage ||
						input.boundWithSystemPrompt === true))),
	};
}

export type ReconnectSystemPrompt =
	| { kind: "none" }
	| { kind: "saved"; value: SystemPromptText }
	| { kind: "recomposed"; value: SystemPromptText };

/**
 * B4: the text a load or resume offers. The saved text when its paths are
 * this device's; otherwise a fresh compose for this device (the saved text
 * would state the wrong working directory), which the caller saves in its
 * place. No saved entry: nothing, unless the record says the session got
 * systemPrompt at bind (then a fresh compose).
 */
export function systemPromptForReconnect(input: {
	saved: SystemPromptText | undefined;
	cwd: string;
	vaultRoot: string;
	compose: () => string | null;
	/**
	 * The record marks this session as having got systemPrompt at bind
	 * (`SavedSessionInfo.systemPromptSessionId`). With no saved text, a fresh
	 * compose is offered and saved, so the session gets the briefing as
	 * systemPrompt again instead of an in-prompt block on every reconnect
	 * (code review r2 M2).
	 */
	boundWithSystemPrompt?: boolean;
}): ReconnectSystemPrompt {
	const { saved, cwd, vaultRoot } = input;
	if (!saved) {
		if (!input.boundWithSystemPrompt) return { kind: "none" };
		const text = input.compose();
		return text
			? { kind: "recomposed", value: { text, cwd, vaultRoot } }
			: { kind: "none" };
	}
	if (
		isSameDirectory(saved.cwd, cwd) &&
		isSameDirectory(saved.vaultRoot, vaultRoot)
	) {
		return { kind: "saved", value: saved };
	}
	const text = input.compose();
	if (!text) return { kind: "none" };
	return { kind: "recomposed", value: { text, cwd, vaultRoot } };
}
