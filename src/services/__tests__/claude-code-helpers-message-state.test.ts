/**
 * [[Claude Code Helpers]] pure message-state halves: U9 (session-message
 * rows), U15 (a mirrored child's calls across turn ends), U17 (export and
 * search of a "Message to" row), and the `endedBy` read in
 * `deriveToolRowTime`. Outcome assertions on the rendered fields (R3).
 */
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../../types/chat";
import {
	applySingleUpdate,
	applyTurnEnd,
	cancelActivePermissions,
	closeChildCalls,
	upsertSessionMessageRow,
} from "../message-state";
import { deriveToolRowTime } from "../../resolvers/turn-activity";
import { ChatExporter } from "../chat-exporter";
import { extractMessageText } from "../session-search";

const C = "child-1";
const notifyOf = (m: ChatMessage[]) =>
	m.map((x) => x.content[0]).filter((c) => c?.type === "session_notification") as Array<
		Extract<ChatMessage["content"][number], { type: "session_notification" }>
	>;

describe("U9 upsertSessionMessageRow", () => {
	it("writes from, to and another-session rows keyed by messageId", () => {
		let m: ChatMessage[] = [];
		m = upsertSessionMessageRow(m, { messageId: "a", direction: "to", peerSessionId: C, label: "Count files", text: "Run ls" }, 1);
		m = upsertSessionMessageRow(m, { messageId: "b", direction: "from", peerSessionId: C, label: "Count files", text: "12" }, 2);
		m = upsertSessionMessageRow(m, { messageId: "c", direction: "other", peerSessionId: "x", text: "hi" }, 3);
		const rows = notifyOf(m);
		expect(rows.map((r) => [r.direction, r.callerSessionId, r.senderLabel, r.text])).toEqual([
			["to", C, "Count files", "Run ls"],
			["from", C, "Count files", "12"],
			["other", "x", "", "hi"],
		]);
		expect(m[0].id).toBe("msg:a");
	});

	it("a later update with the same ID replaces text; a chunk appends; direction is kept", () => {
		let m = upsertSessionMessageRow([], { messageId: "a", direction: "from", peerSessionId: C, label: "A", text: "" }, 1);
		m = upsertSessionMessageRow(m, { messageId: "a", appendText: "Hel" }, 2);
		m = upsertSessionMessageRow(m, { messageId: "a", appendText: "lo" }, 3);
		m = upsertSessionMessageRow(m, { messageId: "a", direction: "to", peerSessionId: "z", label: "Z" }, 4);
		expect(m).toHaveLength(1);
		const r = notifyOf(m)[0];
		expect(r.text).toBe("Hello");
		expect(r.direction).toBe("from");
		expect(r.senderLabel).toBe("A");
		m = upsertSessionMessageRow(m, { messageId: "a", text: "replaced" }, 5);
		expect(notifyOf(m)[0].text).toBe("replaced");
	});

	it("probe-10 Codex: a to view with no content, then a patch with neither, keeps Message to with no excerpt", () => {
		let m = upsertSessionMessageRow([], { messageId: "amsg_1", direction: "to", peerSessionId: C, label: "One", text: "" }, 1);
		const same = upsertSessionMessageRow(m, { messageId: "amsg_1" }, 2);
		expect(same).toBe(m);
		m = same;
		const r = notifyOf(m)[0];
		expect(r.direction).toBe("to");
		expect(r.text).toBe("");
	});

	it("a row first seen with neither sender nor recipient becomes Message to when a later update names the child", () => {
		let m = upsertSessionMessageRow([], { messageId: "a", text: "task" }, 1);
		expect(notifyOf(m)[0].direction).toBeUndefined();
		m = upsertSessionMessageRow(m, { messageId: "a", direction: "to", peerSessionId: C, label: "One" }, 2);
		expect(notifyOf(m)[0]).toMatchObject({ direction: "to", callerSessionId: C, senderLabel: "One", text: "task" });
	});

	it("an update for an unknown ID with no direction and no content writes nothing", () => {
		const prev: ChatMessage[] = [];
		expect(upsertSessionMessageRow(prev, { messageId: "nope" }, 1)).toBe(prev);
		expect(upsertSessionMessageRow(prev, { messageId: "nope", text: "" }, 1)).toBe(prev);
	});
});

function prompt(id: string, at: number): ChatMessage {
	return { id, role: "user", content: [{ type: "text", text: "go" }], timestamp: new Date(at), sentAt: at };
}

function withChildCall(status: "pending" | "in_progress" = "in_progress"): ChatMessage[] {
	const index = new Map<string, number>();
	let m: ChatMessage[] = [prompt("p1", 0)];
	m = applySingleUpdate(
		m,
		{ type: "tool_call", sessionId: "P", toolCallId: "toolu_1", title: "Bash", status, askedBy: C },
		index,
		undefined,
		{ now: 10, lastUpdateBefore: null },
	);
	return m;
}

const callOf = (m: ChatMessage[]) =>
	m.flatMap((x) => x.content).find((c) => c.type === "tool_call") as Extract<
		ChatMessage["content"][number],
		{ type: "tool_call" }
	>;

describe("U15 a mirrored child's calls across turn ends", () => {
	it("a child call open at the parent's turn end isn't interrupted", () => {
		const m = applyTurnEnd(withChildCall(), { promptId: "p1", now: 20, kind: "completed", waitMs: 0 });
		expect(callOf(m).interrupted).toBeUndefined();
	});

	it("after the child's idle cancelled it reads Stopped after a normal parent end", () => {
		let m = applyTurnEnd(withChildCall(), { promptId: "p1", now: 20, kind: "completed", waitMs: 0 });
		m = closeChildCalls(m, [C], "stopped", 30);
		const call = callOf(m);
		expect(call.interrupted).toBe(true);
		expect(deriveToolRowTime(call, "completed")).toMatchObject({ kind: "interrupted", label: "stopped" });
	});

	it("after the child's idle end_turn an open call reads Open at turn end after a parent Stop", () => {
		let m = closeChildCalls(withChildCall(), [C], "open", 30);
		m = applyTurnEnd(m, { promptId: "p1", now: 40, kind: "stopped", waitMs: 0 });
		expect(deriveToolRowTime(callOf(m), "stopped")).toMatchObject({ kind: "interrupted", label: "openAtTurnEnd" });
	});

	it("closeChildCalls touches only the named children's open calls", () => {
		const index = new Map<string, number>();
		let m = withChildCall();
		m = applySingleUpdate(m, { type: "tool_call", sessionId: "P", toolCallId: "own", title: "Own", status: "in_progress" }, index);
		m = applySingleUpdate(m, { type: "tool_call", sessionId: "P", toolCallId: "other", title: "O", status: "in_progress", askedBy: "c2" }, index);
		m = closeChildCalls(m, [C], "open", 50);
		const calls = m.flatMap((x) => x.content).filter((c) => c.type === "tool_call") as Array<{ toolCallId: string; interrupted?: boolean }>;
		expect(calls.map((c) => [c.toolCallId, c.interrupted === true])).toEqual([
			["toolu_1", true],
			["own", false],
			["other", false],
		]);
	});

	it("a permission row merging into a mirrored call keeps askedBy; an update before its tool_call creates a marked row", () => {
		const index = new Map<string, number>();
		let m: ChatMessage[] = [];
		m = applySingleUpdate(m, { type: "tool_call_update", sessionId: "P", toolCallId: "toolu_9", status: "in_progress", askedBy: C }, index);
		expect(callOf(m).askedBy).toBe(C);
		m = applySingleUpdate(
			m,
			{
				type: "tool_call",
				sessionId: "P",
				toolCallId: "toolu_9",
				title: "Helper X wants to: Bash",
				permissionRequest: { requestId: "r", options: [], isActive: true },
			},
			index,
		);
		expect(callOf(m).askedBy).toBe(C);
		expect(callOf(m).permissionRequest?.isActive).toBe(true);
	});

	it("U16 (pure half) cancelActivePermissions keeps a helper's block its asker still holds", () => {
		const index = new Map<string, number>();
		let m: ChatMessage[] = [];
		m = applySingleUpdate(m, { type: "tool_call", sessionId: "P", toolCallId: "h", askedBy: C, permissionRequest: { requestId: "r1", options: [], isActive: true } }, index);
		m = applySingleUpdate(m, { type: "tool_call", sessionId: "P", toolCallId: "own", permissionRequest: { requestId: "r2", options: [], isActive: true } }, index);
		m = cancelActivePermissions(m, undefined, { keepAskedBy: (id) => id === C });
		const blocks = m.flatMap((x) => x.content).filter((c) => c.type === "tool_call") as Array<{ toolCallId: string; permissionRequest?: { isActive?: boolean } }>;
		expect(blocks.map((b) => [b.toolCallId, b.permissionRequest?.isActive])).toEqual([
			["h", true],
			["own", false],
		]);
	});
});

describe("U17 export and search", () => {
	const m = upsertSessionMessageRow([], { messageId: "a", direction: "to", peerSessionId: C, label: "Count files", text: "Run ls" }, 1);
	it("search indexes a to row as Message to ‹label›", () => {
		expect(extractMessageText(m[0])).toContain("Message to Count files");
	});
	it("export renders a to row as Message to ‹label›", async () => {
		const exporter = new ChatExporter({} as never) as unknown as {
			convertContentToMarkdown: (c: unknown, ctx: unknown) => Promise<string>;
		};
		const out = await exporter.convertContentToMarkdown(m[0].content[0], {});
		expect(out.startsWith("Message to Count files")).toBe(true);
	});
});
