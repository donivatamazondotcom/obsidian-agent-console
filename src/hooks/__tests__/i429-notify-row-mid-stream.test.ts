/**
 * I429: a row another session sends this tab (a notify: a peer's message or
 * a helper's result) that arrives while the tab's agent is streaming text
 * must not split the agent's text. The text block stays one item, and the
 * row sits right after the block it arrived in.
 *
 * Seam (R2): the public `useAgentMessages` API, fed the updates `acp/` emits
 * through `useAgent.handleSessionUpdate` (`enqueueUpdate`). Only the ACP port
 * is faked (R4). Real message-sender and message-state run. Assertions are on
 * the transcript the tab saves (R3).
 *
 * Note: [[I429 A message row splits the agent's streaming text]].
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate, TurnStopKind } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import { findFoldedAnchors } from "../../resolvers/notify-row";

const T0 = Date.UTC(2026, 11, 17, 18, 0, 0);

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

type Prompt = {
	resolve: (r: { stopKind: TurnStopKind }) => void;
	reject: (e: unknown) => void;
};

function setup() {
	const prompts: Prompt[] = [];
	const sendPrompt = vi.fn(
		() =>
			new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => {
				prompts.push({ resolve, reject });
			}),
	);
	const agentClient = {
		sendPrompt,
		isAttached: () => true,
		cancel: vi.fn(async () => undefined),
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	return { ...hook, prompts };
}

type Result = { current: ReturnType<typeof useAgentMessages> };

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feed(result: Result, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) result.current.enqueueUpdate(u);
	});
	await flushBatch();
}

/** Send a prompt and wait until its user message is in the transcript. */
async function send(result: Result, text = "ask B") {
	act(() => {
		void result.current.sendMessage(text, { vaultBasePath: "/vault", contextNotes: [] });
	});
	await flushBatch();
}

async function answer(prompts: Prompt[], stopKind: TurnStopKind = "endTurn") {
	await act(async () => {
		prompts[prompts.length - 1].resolve({ stopKind });
		await Promise.resolve();
	});
	await flushBatch();
}

const chunk = (text: string, outputId?: string): SessionUpdate =>
	({ type: "agent_message_chunk", sessionId: "s1", text, ...(outputId ? { outputId } : {}) }) as SessionUpdate;
const thought = (text: string, outputId?: string): SessionUpdate =>
	({ type: "agent_thought_chunk", sessionId: "s1", text, ...(outputId ? { outputId } : {}) }) as SessionUpdate;
const tool = (id: string): SessionUpdate =>
	({ type: "tool_call", sessionId: "s1", toolCallId: id, title: id, status: "in_progress" }) as SessionUpdate;
const notify = (message: string, notifyId: string | null = "n1", caller = "sess_bbbbbbbb-1"): SessionUpdate =>
	({
		type: "session_notification",
		sessionId: "s1",
		callerSessionId: caller,
		severity: "info",
		message,
		notifyId,
	}) as SessionUpdate;
const start = (turnId: string): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "start", turnId }) as SessionUpdate;
const endTurn = (turnId: string): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "end", turnId, cause: "turn_end" }) as SessionUpdate;

/** The transcript as kinds: `user`, `text:<text>`, `thought:<text>`, `notify:<text>`, `tool:<id>`, `note:<kind>`. */
function shape(ms: ChatMessage[]): string[] {
	return ms.map((m) => {
		if (m.role === "user") return "user";
		const items = m.content.map((c) => {
			switch (c.type) {
				case "text":
					return `text:${c.text}`;
				case "agent_thought":
					return `thought:${c.text}`;
				case "session_notification":
					return `notify:${c.text}`;
				case "tool_call":
					return `tool:${c.toolCallId}`;
				case "system_note":
					return `note:${c.noteKind}`;
				default:
					return c.type;
			}
		});
		return items.join("+");
	});
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("I429: a notify mid-stream keeps the agent's text in one block", () => {
	it("T28 without output IDs: a peer's reply between two chunks of one sentence joins above the row", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob"));
		await feed(result, notify("42"));
		// T28's recorded text with no output IDs: the approved rule joins it raw above the row. With Kiro V3 IDs the reaction goes below the row (Amendment 1 tests).
		await feed(result, chunk("e T02b to session B."), chunk("The probe session replied: 42."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Sent probe T02b to session B.The probe session replied: 42.",
			"notify:42",
		]);
		await answer(prompts);
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Sent probe T02b to session B.The probe session replied: 42.",
			"notify:42",
		]);
	});

	it("the notify and the next chunk in the same batch", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("Sent prob"), notify("42"), chunk("e T02b."));
		expect(shape(result.current.messages)).toEqual(["user", "text:Sent probe T02b.", "notify:42"]);
	});

	it("a helper's result mid-stream in an engine-started turn", async () => {
		const { result } = setup();
		await feed(result, start("t1"), chunk("Waiting for the hel"));
		await feed(result, notify("All 12 tests pass.", "n2", "sess_cccccccc-1"));
		await feed(result, chunk("per to finish."));
		expect(shape(result.current.messages)).toEqual([
			"note:engine_turn",
			"text:Waiting for the helper to finish.",
			"notify:All 12 tests pass.",
		]);
	});

	it("two rows in a row: the text passes both, and they keep their order", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("one "), notify("first", "n1"), notify("second", "n2"), chunk("two"));
		expect(shape(result.current.messages)).toEqual(["user", "text:one two", "notify:first", "notify:second"]);
	});

	it("a thought mid-stream stays one thought", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, thought("Let me th"), notify("42"), thought("ink."));
		expect(shape(result.current.messages)).toEqual(["user", "thought:Let me think.", "notify:42"]);
	});

	it("the text block's end places the row: a tool call after it goes below the row", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("Running the tests"), notify("42"), tool("c1"), chunk("Done."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Running the tests",
			"notify:42",
			// Text after a tool call joins the call's message (unchanged).
			"tool:c1+text:Done.",
		]);
	});

	it("a thought after the row starts a new block below it", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("Hello"), notify("42"), thought("hmm"), chunk(" again"));
		const s = shape(result.current.messages);
		expect(s.slice(0, 3)).toEqual(["user", "text:Hello", "notify:42"]);
		expect(s[3]).toMatch(/^thought:hmm/);
	});

	it("a row between turns never joins the next turn's text to the last turn's", async () => {
		const { result, prompts } = setup();
		await send(result, "first");
		await feed(result, chunk("Answer one."));
		await answer(prompts);
		await feed(result, notify("42"));
		await send(result, "second");
		await feed(result, chunk("Answer two."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Answer one.",
			"notify:42",
			"user",
			"text:Answer two.",
		]);
	});

	it("an engine turn's anchor is never passed: its text starts below the anchor", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Answer."));
		await answer(prompts);
		await feed(result, notify("42"), start("t1"), chunk("Woken."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Answer.",
			"notify:42",
			"note:engine_turn",
			"text:Woken.",
		]);
	});

	it("the row a held wake follows stays next to its anchor, so the anchor folds into it", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob"), notify("42"));
		// The reply wakes the session while the prompted turn is live: the
		// start is held until the prompted turn ends.
		await feed(result, start("t1"), chunk("e T02b."));
		await answer(prompts);
		await feed(result, chunk("Thanks."), endTurn("t1"));
		const ms = result.current.messages;
		expect(shape(ms)).toEqual(["user", "text:Sent probe T02b.", "notify:42", "note:engine_turn", "text:Thanks."]);
		expect([...findFoldedAnchors(ms).keys()]).toEqual([2]);
	});

	it("a turn cancelled after the row keeps the row once", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob"), notify("42"), chunk("e"));
		await answer(prompts, "cancelled");
		const s = shape(result.current.messages);
		expect(s.filter((x) => x === "notify:42")).toHaveLength(1);
		expect(s).toEqual(["user", "text:Sent probe", "notify:42"]);
	});

	it("a helper-limit row mid-stream doesn't split the text either", async () => {
		const { result } = setup();
		await send(result);
		await feed(
			result,
			chunk("Starting hel"),
			{ type: "helper_spawn_note", sessionId: "s1", note: "limit_rejected", count: 8 } as SessionUpdate,
			chunk("pers."),
		);
		expect(shape(result.current.messages)).toEqual(["user", "text:Starting helpers.", "note:helper_limit_rejected"]);
	});

	it("a no-reply row mid-stream doesn't split the text either", async () => {
		const { result } = setup();
		await send(result);
		await feed(
			result,
			chunk("Asked the hel"),
			{ type: "helper_no_reply", sessionId: "s1", helperSessionId: "sess_dddddddd-1", stopReason: "end_turn" } as SessionUpdate,
			chunk("per."),
		);
		expect(shape(result.current.messages)).toEqual(["user", "text:Asked the helper.", "note:helper_no_reply"]);
	});

	it("design review M1: a [text, thought] message keeps its text item open past the row", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("a"), thought("t"), chunk("b"));
		await feed(result, notify("42"), chunk("c"));
		expect(shape(result.current.messages)).toEqual(["user", "text:a\n\nbc+thought:t", "notify:42"]);
	});
});

describe("I429: the text never joins across a turn or a load", () => {
	const noReply: SessionUpdate = {
		type: "helper_no_reply",
		sessionId: "s1",
		helperSessionId: "sess_dddddddd-1",
		stopReason: "end_turn",
	} as SessionUpdate;

	it("design review M2: a row written in a load's suppression and a dropped wake don't join the next text to the last turn", async () => {
		const { result, prompts } = setup();
		await send(result, "first");
		await feed(result, chunk("Answer one."));
		await answer(prompts);
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, noReply, start("t1"));
		act(() => result.current.setIgnoreUpdates(false));
		await feed(result, chunk("Woken."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Answer one.",
			"note:helper_no_reply",
			"text:Woken.",
		]);
	});

	it("design review r2 L2: the load reset on its own (a chunk after the turn end, then a load)", async () => {
		const { result, prompts } = setup();
		await send(result, "first");
		await feed(result, chunk("Answer one."));
		await answer(prompts);
		await feed(result, chunk(" Late."));
		act(() => result.current.setIgnoreUpdates(true));
		await feed(result, noReply);
		act(() => result.current.setIgnoreUpdates(false));
		await feed(result, chunk("Next."));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Answer one. Late.",
			"note:helper_no_reply",
			"text:Next.",
		]);
	});
});

describe("I429: the turn's last batch is applied against that turn's tracker (design review r2 M1)", () => {
	it("prompted turn: chunk, row, chunk and the turn end in one act", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob"));
		// The row write leaves an update pending on the hook, so the turn
		// end's flush updater runs after the tracker reset.
		await act(async () => {
			result.current.enqueueUpdate(notify("42"));
			result.current.enqueueUpdate(chunk("e T02b."));
			prompts[prompts.length - 1].resolve({ stopKind: "endTurn" });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flushBatch();
		expect(shape(result.current.messages)).toEqual(["user", "text:Sent probe T02b.", "notify:42"]);
	});

	it("engine-started turn: chunk, row, chunk and the end effect in one act", async () => {
		const { result } = setup();
		await feed(result, start("t1"), chunk("Sent prob"));
		await act(async () => {
			result.current.enqueueUpdate(notify("42"));
			result.current.enqueueUpdate(chunk("e T02b."));
			result.current.enqueueUpdate(endTurn("t1"));
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flushBatch();
		expect(shape(result.current.messages)).toEqual(["note:engine_turn", "text:Sent probe T02b.", "notify:42"]);
	});
});

describe("I429 Amendment 1: a new model output after a row starts below it (Kiro V3 output IDs)", () => {
	it("T28 with output IDs: the interrupted sentence stays above the row, the reaction starts below it", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob", "A-say"));
		await feed(result, notify("42"));
		await feed(result, chunk("e T02b to session B.", "A-say"), chunk("The probe session replied: 42.", "B-say"));
		await answer(prompts);
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Sent probe T02b to session B.",
			"notify:42",
			"text:The probe session replied: 42.",
		]);
	});

	it("two outputs with no row join raw, as today", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("One.", "A-say"), chunk("Two.", "B-say"));
		expect(shape(result.current.messages)).toEqual(["user", "text:One.Two."]);
	});

	it("an ID on only one side counts as the same output", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, chunk("Sent prob", "A-say"), notify("42"), chunk("e."));
		expect(shape(result.current.messages)).toEqual(["user", "text:Sent probe.", "notify:42"]);
	});

	it("thoughts: the same ID across a row merges above it; a different ID opens a new message below it", async () => {
		const { result } = setup();
		await send(result);
		await feed(result, thought("Let me th", "A-say"), notify("42", "n1"), thought("ink.", "A-say"));
		await feed(result, notify("43", "n2"), thought("New idea.", "B-say"));
		const s = shape(result.current.messages);
		expect(s).toEqual(["user", "thought:Let me think.", "notify:42", "notify:43", "thought:New idea."]);
	});

	it("text: the same ID across a row merges above it", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Answer", "A-say"), notify("42"), chunk(" continues", "A-say"));
		await answer(prompts);
		expect(shape(result.current.messages)).toEqual(["user", "text:Answer continues", "notify:42"]);
	});

	it("replay then live, no row between, joins raw", async () => {
		const { result } = setup();
		await send(result);
		await feed(
			result,
			{ ...chunk("Repl", "R-say"), replayed: true } as SessionUpdate,
			chunk("ayed and live.", "L-say"),
		);
		expect(shape(result.current.messages)).toEqual(["user", "text:Replayed and live."]);
	});

	it("held wake: the prompted turn's reaction in a new output goes below the row; the wake's anchor follows it", async () => {
		const { result, prompts } = setup();
		await send(result);
		await feed(result, chunk("Sent prob", "A-say"), notify("42"), start("t1"));
		await feed(result, chunk("e.", "A-say"), chunk("Got 42.", "B-say"));
		await answer(prompts);
		await feed(result, chunk("Woken.", "C-say"), endTurn("t1"));
		expect(shape(result.current.messages)).toEqual([
			"user",
			"text:Sent probe.",
			"notify:42",
			"text:Got 42.",
			"note:engine_turn",
			"text:Woken.",
		]);
	});
});

