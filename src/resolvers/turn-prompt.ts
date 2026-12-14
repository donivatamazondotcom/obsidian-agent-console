/**
 * Turn prompts, stamp carriers and "is a conversation on screen" (pure).
 *
 * A transcript can hold rows the plugin wrote (`role: "system"`): the anchor
 * of a turn the engine started ("Kiro started a turn"), a message from
 * another session, a detach row. Readers that find a turn's prompt or count a
 * conversation read these functions instead of `role === "user"` or the
 * message count, so a row never moves a stamp or counts as a conversation.
 *
 * Readers that want the user's own words (tab label, record title, composer
 * history, the AI-title excerpt, the a2ui answer scan) keep reading
 * `role === "user"`.
 *
 * Spec: [[Agent-Spawned Sessions]] § 11 (The anchor is a turn prompt, Where
 * the end stamp goes, Counting messages).
 */
import type { ChatMessage } from "../types/chat";

/** True for a user message and for the anchor of an engine-started turn. */
export function isTurnPrompt(message: ChatMessage): boolean {
	if (message.role === "user") return true;
	if (message.role !== "system") return false;
	const item = message.content[0];
	return (
		message.content.length === 1 &&
		item?.type === "system_note" &&
		item.noteKind === "engine_turn"
	);
}

/** A transcript holds a conversation when any message isn't a system row. */
export function hasConversation(messages: readonly ChatMessage[]): boolean {
	return messages.some((m) => m.role !== "system");
}

/**
 * A transcript gives a released tab something to resume: any message, system
 * rows included. A session that got a message or ran a turn must never be
 * deleted as never-sent (§11 Counting messages), so the idle-release keep
 * rule counts every message, unlike {@link hasConversation}.
 */
export function hasMessagesToKeep(messages: readonly ChatMessage[]): boolean {
	return messages.length > 0;
}

/**
 * Where each turn's end stamp goes: under the turn's last assistant message,
 * or under its turn prompt when the turn has none. A system row that isn't a
 * turn prompt never carries a stamp. Messages before the first prompt belong
 * to no turn.
 *
 * Returns carrier index → the turn's prompt. One backward pass.
 */
export function findTurnStampCarriers(
	messages: readonly ChatMessage[],
): Map<number, ChatMessage> {
	const carriers = new Map<number, ChatMessage>();
	let lastAssistant = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (isTurnPrompt(message)) {
			carriers.set(lastAssistant === -1 ? i : lastAssistant, message);
			lastAssistant = -1;
		} else if (message.role === "assistant" && lastAssistant === -1) {
			lastAssistant = i;
		}
	}
	return carriers;
}
