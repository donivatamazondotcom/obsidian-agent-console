/**
 * I526: where a session update goes while a tab's own `session/load` is in
 * flight (T12). Table test of the pure decision and the replay facts.
 */
import { describe, expect, it } from "vitest";

import {
	NO_REPLAY_FACTS,
	addReplayFact,
	decideQueueTarget,
	replayFactsOf,
} from "../replay-hold";
import type { ChatMessage } from "../../types/chat";

describe("decideQueueTarget", () => {
	it.each([
		[{ replayed: false, holdOpen: false, replaced: false }, "queue"],
		[{ replayed: false, holdOpen: true, replaced: false }, "queue"],
		[{ replayed: false, holdOpen: true, replaced: true }, "queue"],
		[{ replayed: true, holdOpen: false, replaced: false }, "queue"],
		[{ replayed: true, holdOpen: false, replaced: true }, "queue"],
		[{ replayed: true, holdOpen: true, replaced: false }, "hold"],
		[{ replayed: true, holdOpen: true, replaced: true }, "drop"],
	] as const)("%o → %s", (input, expected) => {
		expect(decideQueueTarget(input)).toBe(expected);
	});
});

describe("replay facts", () => {
	it("a user chunk is a conversation and a user message", () => {
		expect(addReplayFact(NO_REPLAY_FACTS, "user_message_chunk")).toEqual({
			hasConversation: true,
			hasUserMessage: true,
		});
	});

	it("agent output is a conversation, not a user message", () => {
		for (const t of ["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update", "plan"] as const) {
			expect(addReplayFact(NO_REPLAY_FACTS, t)).toEqual({
				hasConversation: true,
				hasUserMessage: false,
			});
		}
	});

	it("session-level updates add nothing", () => {
		for (const t of ["session_info_update", "available_commands_update", "config_option_update"] as const) {
			expect(addReplayFact(NO_REPLAY_FACTS, t)).toBe(NO_REPLAY_FACTS);
		}
	});

	it("facts are sticky once set", () => {
		const f = addReplayFact(NO_REPLAY_FACTS, "user_message_chunk");
		expect(addReplayFact(f, "session_info_update")).toBe(f);
	});

	it("facts of a restored list follow the list", () => {
		const user = { id: "u", role: "user", content: [{ type: "text", text: "hi" }], timestamp: new Date(0) } as ChatMessage;
		const sys = {
			id: "s",
			role: "system",
			content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
			timestamp: new Date(0),
		} as ChatMessage;
		expect(replayFactsOf([user])).toEqual({ hasConversation: true, hasUserMessage: true });
		expect(replayFactsOf([sys])).toEqual({ hasConversation: false, hasUserMessage: false });
		expect(replayFactsOf([])).toEqual(NO_REPLAY_FACTS);
	});
});
