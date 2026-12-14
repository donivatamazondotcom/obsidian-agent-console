/**
 * [[Agent-Spawned Sessions]] b2 step 4d: the pure decisions behind the
 * actions in a helper tab (§2 "How these actions are built"; T11b truth
 * tables, T9c's resolver rows).
 */
import { describe, expect, it } from "vitest";
import {
	decideEpochStop,
	hasSentUserMessage,
	rowForkBlocked,
} from "../helper-tab";
import { decideFirstMessage } from "../first-message";
import { decideSessionIntent } from "../agent-switch";
import type { ChatMessage } from "../../types/chat";

function msg(partial: Partial<ChatMessage> & Pick<ChatMessage, "role">): ChatMessage {
	return {
		id: Math.random().toString(36).slice(2),
		content: [{ type: "text", text: "x" }],
		timestamp: new Date(0),
		...partial,
	};
}

describe("decideEpochStop (§2 epoch guard)", () => {
	it("is null while the epoch is unchanged", () => {
		expect(decideEpochStop({ epoch: 3 }, { epoch: 3, attached: true })).toBeNull();
		expect(decideEpochStop({ epoch: 3 }, { epoch: 3, attached: false })).toBeNull();
	});

	it("says started when the tab is attached now", () => {
		expect(decideEpochStop({ epoch: 3 }, { epoch: 4, attached: true })).toBe("started");
	});

	it("says stopped when the tab isn't attached now", () => {
		expect(decideEpochStop({ epoch: 3 }, { epoch: 4, attached: false })).toBe("stopped");
	});

	it("says started after a detach and a re-attach of the same helper", () => {
		expect(decideEpochStop({ epoch: 3 }, { epoch: 5, attached: true })).toBe("started");
	});
});

describe("rowForkBlocked (§2 Fork)", () => {
	it("blocks the attached helper's own row", () => {
		expect(rowForkBlocked("helper-1", "helper-1")).toBe(true);
	});

	it("leaves other rows alone", () => {
		expect(rowForkBlocked("other", "helper-1")).toBe(false);
	});

	it("blocks nothing when the tab runs no helper", () => {
		expect(rowForkBlocked("helper-1", null)).toBe(false);
	});
});

describe("hasSentUserMessage (§2 First send by the user)", () => {
	it("is false with no user rows", () => {
		expect(hasSentUserMessage([msg({ role: "assistant" }), msg({ role: "system" })])).toBe(false);
	});

	it("is false for a replayed user row without sentAt", () => {
		expect(hasSentUserMessage([msg({ role: "user" }), msg({ role: "user", sentAt: null })])).toBe(false);
	});

	it("is true once a user row carries sentAt", () => {
		expect(hasSentUserMessage([msg({ role: "user" }), msg({ role: "user", sentAt: 1000 })])).toBe(true);
	});

	it("doesn't count a system anchor that carries sentAt", () => {
		expect(hasSentUserMessage([msg({ role: "system", sentAt: 1000 })])).toBe(false);
	});
});

describe("decideFirstMessage with helperTabUnsent (§2 First send)", () => {
	it("makes the first user send in a helper tab a new agent session", () => {
		expect(
			decideFirstMessage({
				transcriptLength: 4,
				continuesExistingSession: true,
				freshSessionAfterFallback: false,
				helperTabUnsent: true,
			}),
		).toBe("new-agent-session");
	});

	it("leaves a helper tab that already sent continuing", () => {
		expect(
			decideFirstMessage({
				transcriptLength: 4,
				continuesExistingSession: true,
				freshSessionAfterFallback: false,
				helperTabUnsent: false,
			}),
		).toBe("continuing");
	});

	it("keeps a brand-new chat a new chat", () => {
		expect(
			decideFirstMessage({
				transcriptLength: 0,
				continuesExistingSession: false,
				freshSessionAfterFallback: false,
				helperTabUnsent: false,
			}),
		).toBe("new-chat");
	});
});

describe("decideSessionIntent with attached (§2 Decisions)", () => {
	const base = {
		currentAgentId: "kiro",
		hasSession: true,
		messageCount: 3,
		closesSessions: true,
		attached: true,
	};

	it("retires nothing for New chat in an attached tab", () => {
		expect(decideSessionIntent({ ...base, intent: "new-chat" })).toEqual({
			kind: "recreate-eager",
			agentId: "kiro",
			retire: "none",
		});
	});

	it("retires nothing for New chat in directory in an attached tab", () => {
		expect(decideSessionIntent({ ...base, intent: "new-chat-in-directory" })).toEqual({
			kind: "recreate-eager",
			agentId: "kiro",
			retire: "none",
		});
	});

	it("retires nothing for a same-agent switch in an attached tab", () => {
		expect(decideSessionIntent({ ...base, intent: "switch-agent", requestedAgentId: "kiro" })).toEqual({
			kind: "recreate-lazy",
			agentId: "kiro",
			retire: "none",
		});
	});

	it("never returns noop for New chat while an adopt is in flight", () => {
		expect(
			decideSessionIntent({ ...base, hasSession: false, messageCount: 0, intent: "new-chat" }),
		).toEqual({ kind: "recreate-eager", agentId: "kiro", retire: "none" });
	});

	it("never returns swap-idle for an agent switch while an adopt is in flight", () => {
		expect(
			decideSessionIntent({
				...base,
				hasSession: false,
				messageCount: 0,
				intent: "switch-agent",
				requestedAgentId: "claude",
			}),
		).toEqual({ kind: "recreate-lazy", agentId: "claude", retire: "none" });
	});

	it("never returns noop for a same-agent switch while an adopt is in flight", () => {
		expect(
			decideSessionIntent({
				...base,
				hasSession: false,
				messageCount: 0,
				intent: "switch-agent",
				requestedAgentId: "kiro",
			}),
		).toEqual({ kind: "recreate-lazy", agentId: "kiro", retire: "none" });
	});

	it("keeps today's retire when not attached", () => {
		expect(
			decideSessionIntent({ ...base, attached: false, intent: "new-chat" }),
		).toEqual({ kind: "recreate-eager", agentId: "kiro", retire: "close" });
	});
});
