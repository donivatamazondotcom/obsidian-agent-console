/**
 * I549 T7: when Kiro's Review changes names one edit of a file edited by
 * several calls, the card also shows the other edits of that file that are
 * still open in the live turn, and nothing from earlier turns, other
 * sessions or closed calls.
 *
 * Seams (R2): the writer's public `applySingleUpdate` with the live turn's
 * prompt id (as `flushPendingUpdates` passes it), and the public
 * `useAgentMessages` API (`sendMessage`, `enqueueUpdate`, `setMessagesFromLocal`)
 * with the review row emitted by a real `PermissionManager`. Only the ACP
 * port is faked (R4). Asserted: the review row's `reviewFiles` diffs (R3).
 *
 * Spec: [[I549 Accept or Reject changes card shows no diff]] step 3, T7.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { PermissionManager } from "../../acp/permission-handler";
import { applySingleUpdate } from "../../services/message-state";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, EngineTurnEffectUpdate, SessionUpdate, TurnStopKind } from "../../types/session";
import type { ChatMessage, DiffContent, MessageContent } from "../../types/chat";
import { REVIEW_ID, reviewRequest } from "../../acp/__tests__/i549-fixtures";
import { createPendingPort } from "./fake-pending-port";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const FILE = "/vault/My Notes/plan.md";
const URI = "file:///vault/My%20Notes/plan.md";

function diffUpdate(sessionId: string, id: string, oldText: string, newText: string, path = URI): SessionUpdate[] {
	return [
		{ type: "tool_call", sessionId, toolCallId: id, title: "Replace in File", status: "in_progress", kind: "edit" },
		{ type: "tool_call_update", sessionId, toolCallId: id, status: "pending", content: [{ type: "diff", path, oldText, newText }] },
	] as SessionUpdate[];
}

const review = (named: string) => reviewRequest([{ path: FILE, toolCallId: named }]);

function reviewDiffs(messages: ChatMessage[]): string[] {
	for (const m of messages) {
		for (const c of m.content) {
			if (c.type === "tool_call" && c.toolCallId === REVIEW_ID) {
				return ((c as ToolCall).reviewFiles ?? []).flatMap((f) => (f.diffs ?? []).map((d: DiffContent) => d.newText));
			}
		}
	}
	throw new Error("no review row");
}

/** The writer path: rows, then the manager's review row, with a live prompt id. */
function writerRun(start: ChatMessage[], updates: SessionUpdate[], livePromptId?: string) {
	let messages = start;
	const index = new Map<string, number>();
	messages.forEach((m, i) => m.content.forEach((c) => c.type === "tool_call" && index.set(c.toolCallId, i)));
	const apply = (u: SessionUpdate) => {
		messages = applySingleUpdate(messages, u, index, undefined, undefined, livePromptId);
	};
	for (const u of updates) apply(u);
	const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
	void manager.request(review("e2"));
	return messages;
}

const prompt = (id: string): ChatMessage => ({ id, role: "user", content: [{ type: "text", text: "go" }], timestamp: new Date(0) });
const anchor = (id: string): ChatMessage =>
	({ id, role: "system", content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }], timestamp: new Date(0) }) as ChatMessage;

describe("I549 T7 (writer): same-path edits of the live turn", () => {
	it("base: both open edits of the file show, in transcript order; a %-encoded path with a space matches", () => {
		const msgs = writerRun([prompt("p1")], [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")], "p1");
		expect(reviewDiffs(msgs)).toEqual(["b", "c"]);
	});

	it("(a) an earlier turn's completed edit, before an engine-turn anchor, is not shown", () => {
		const earlier = writerRun([prompt("p0")], [
			...diffUpdate("s1", "e0", "x", "a"),
			{ type: "tool_call_update", sessionId: "s1", toolCallId: "e0", status: "completed" } as SessionUpdate,
		]);
		const msgs = writerRun([...earlier.filter((m) => !m.content.some((c) => c.type === "tool_call" && c.toolCallId === REVIEW_ID)), anchor("a1")], diffUpdate("s1", "e2", "b", "c"), "a1");
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});

	it("(b) a row with askedBy carrying a same-path diff is not shown", () => {
		const helperRow: ChatMessage = {
			id: "h",
			role: "assistant",
			content: [{ type: "tool_call", toolCallId: "H:e1", status: "pending", askedBy: "H", content: [{ type: "diff", path: URI, oldText: "a", newText: "helper" }] } as ToolCall],
			timestamp: new Date(0),
		};
		const msgs = writerRun([prompt("p1"), helperRow], diffUpdate("s1", "e2", "b", "c"), "p1");
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});

	it("(c) an interrupted, not reopened, same-path row is not shown", () => {
		const closed: ChatMessage = {
			id: "c",
			role: "assistant",
			content: [{ type: "tool_call", toolCallId: "e1", status: "pending", interrupted: true, content: [{ type: "diff", path: URI, oldText: "a", newText: "closed" }] } as ToolCall],
			timestamp: new Date(0),
		};
		const msgs = writerRun([prompt("p1"), closed], diffUpdate("s1", "e2", "b", "c"), "p1");
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});

	it("(e) a restored pending same-path row before the live prompt is not shown", () => {
		const dead: ChatMessage = {
			id: "d",
			role: "assistant",
			content: [{ type: "tool_call", toolCallId: "e1", status: "pending", content: [{ type: "diff", path: URI, oldText: "a", newText: "dead" }] } as ToolCall],
			timestamp: new Date(0),
		};
		const msgs = writerRun([dead, prompt("p1")], diffUpdate("s1", "e2", "b", "c"), "p1");
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});

	it("(h) a live id not in the transcript: only the named row's diff", () => {
		const msgs = writerRun([prompt("p1")], [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")], "gone");
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});

	it("(i) Kiro lists the file once per edit: one path line, each diff once", () => {
		let messages: ChatMessage[] = [prompt("p1")];
		const index = new Map<string, number>();
		const apply = (u: SessionUpdate) => {
			messages = applySingleUpdate(messages, u, index, undefined, undefined, "p1");
		};
		for (const u of [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")]) apply(u);
		const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
		void manager.request(reviewRequest([{ path: FILE, toolCallId: "e1" }, { path: FILE, toolCallId: "e2" }]));
		const row = messages.flatMap((m) => m.content).find(
			(c): c is ToolCall => c.type === "tool_call" && c.toolCallId === REVIEW_ID,
		)!;
		expect(row.reviewFiles?.map((f) => f.path)).toEqual([FILE]);
		expect(reviewDiffs(messages)).toEqual(["b", "c"]);
	});

	it("(j) a call that edits two files gives each file only its own diff", () => {
		const other = "/vault/other.md";
		const both: ChatMessage = {
			id: "x",
			role: "assistant",
			content: [{
				type: "tool_call",
				toolCallId: "e9",
				status: "pending",
				content: [
					{ type: "diff", path: URI, oldText: "a", newText: "mine" },
					{ type: "diff", path: `file://${other}`, oldText: "a", newText: "theirs" },
				],
			} as ToolCall],
			timestamp: new Date(0),
		};
		let messages: ChatMessage[] = [prompt("p1"), both];
		const index = new Map<string, number>([["e9", 1]]);
		const apply = (u: SessionUpdate) => {
			messages = applySingleUpdate(messages, u, index, undefined, undefined, "p1");
		};
		const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
		void manager.request(reviewRequest([{ path: FILE, toolCallId: "e9" }, { path: other, toolCallId: "e9" }]));
		const row = messages.flatMap((m) => m.content).find(
			(c): c is ToolCall => c.type === "tool_call" && c.toolCallId === REVIEW_ID,
		)!;
		expect(row.reviewFiles?.map((f) => (f.diffs ?? []).map((d) => d.newText))).toEqual([["mine"], ["theirs"]]);
	});

	it("(k) a re-sent request with no live turn keeps the diffs the row already shows", () => {
		const first = writerRun([prompt("p1")], [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")], "p1");
		expect(reviewDiffs(first)).toEqual(["b", "c"]);
		let messages = first;
		const index = new Map<string, number>();
		messages.forEach((m, i) => m.content.forEach((c) => c.type === "tool_call" && index.set(c.toolCallId, i)));
		const apply = (u: SessionUpdate) => {
			messages = applySingleUpdate(messages, u, index);
		};
		const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
		void manager.request(review("e2"));
		expect(reviewDiffs(messages)).toEqual(["b", "c"]);
	});

	it("no live turn: only the named row's diff", () => {
		const msgs = writerRun([prompt("p1")], [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")]);
		expect(reviewDiffs(msgs)).toEqual(["c"]);
	});
});

// ---- hook level ----

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup(sessionId: string) {
	const sendPrompt = vi.fn(() => new Promise<{ stopKind: TurnStopKind }>(() => {}));
	const pendingPort = createPendingPort(sessionId);
	const agentClient = { sendPrompt, isAttached: () => true, ...pendingPort.port } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId,
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() => useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()));
}

type Hook = ReturnType<typeof setup>;

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feedTurn(tab: Hook, sessionId: string, updates: SessionUpdate[]) {
	const manager = new PermissionManager({ onSessionUpdate: (u) => tab.result.current.enqueueUpdate(u) }, () => false);
	act(() => {
		for (const u of updates) tab.result.current.enqueueUpdate(u);
		void manager.request({ ...review("e2"), sessionId });
	});
	await flushBatch();
}

function start(sessionId: string, turnId: string): EngineTurnEffectUpdate {
	return { type: "engine_turn_effect", sessionId, effect: "start", turnId, startedAt: 1_000 };
}

describe("I549 T7 (hook): the live turn's prompt id reaches the writer", () => {
	it("base, after a user send: both edits show", async () => {
		const tab = setup("s1");
		act(() => {
			void tab.result.current.sendMessage("go", { vaultBasePath: "/vault", contextNotes: [], isFirstMessage: false });
		});
		await flushBatch();
		await feedTurn(tab, "s1", [...diffUpdate("s1", "e1", "a", "b"), ...diffUpdate("s1", "e2", "b", "c")]);
		expect(reviewDiffs(tab.result.current.messages)).toEqual(["b", "c"]);
	});

	it("(g) in an engine turn Kiro started: both edits show", async () => {
		const tab = setup("B");
		act(() => tab.result.current.enqueueUpdate(start("B", "T1")));
		await flushBatch();
		await feedTurn(tab, "B", [...diffUpdate("B", "e1", "a", "b"), ...diffUpdate("B", "e2", "b", "c")]);
		expect(reviewDiffs(tab.result.current.messages)).toEqual(["b", "c"]);
	});

	it("(f) a rejoin: a reopened same-path row after the anchor is shown", async () => {
		const first = setup("B");
		act(() => first.result.current.enqueueUpdate(start("B", "T1")));
		await flushBatch();
		act(() => {
			for (const u of diffUpdate("B", "e1", "a", "b")) first.result.current.enqueueUpdate(u);
		});
		await flushBatch();
		const saved = first.result.current.messages;
		first.unmount();
		const tab = setup("B");
		act(() => tab.result.current.setMessagesFromLocal(saved));
		act(() => tab.result.current.enqueueUpdate(start("B", "T1")));
		await flushBatch();
		const reopened = tab.result.current.messages.flatMap((m) => m.content).find(
			(c): c is ToolCall => c.type === "tool_call" && c.toolCallId === "e1",
		);
		expect(reopened?.reopened).toBe(true);
		await feedTurn(tab, "B", diffUpdate("B", "e2", "b", "c"));
		expect(reviewDiffs(tab.result.current.messages)).toEqual(["b", "c"]);
	});
});
