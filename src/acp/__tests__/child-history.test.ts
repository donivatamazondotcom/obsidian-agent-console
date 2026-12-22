/**
 * [[Claude Code sub-agent tabs]] R1 (the bounded history) and R19 (the
 * append's hot-path bar).
 */
import { describe, expect, it } from "vitest";
import {
	CHILD_HISTORY_MAX_CHARS,
	CHILD_HISTORY_MAX_ITEMS,
	CHILD_HISTORY_TOTAL_CHARS,
	ChildHistories,
} from "../child-history";

const chunk = (text: string, kind = "agent_message_chunk", messageId?: string) => ({
	sessionUpdate: kind,
	content: { type: "text", text },
	...(messageId ? { messageId } : {}),
});
const tool = (id: string, pad = 0) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: id,
	status: "in_progress",
	rawOutput: { out: "x".repeat(pad) },
});

describe("R1 child history", () => {
	it("keeps the kept kinds and skips the rest", () => {
		const h = new ChildHistories();
		h.start("c", 1, false);
		for (const kind of [
			"tool_call",
			"tool_call_update",
			"plan",
			"session_message",
			"session_message_chunk",
			"config_option_update",
			"available_commands_update",
			"usage_update",
			"session_info_update",
		]) {
			h.append("c", { sessionUpdate: kind, toolCallId: kind });
		}
		h.append("c", chunk("a", "agent_thought_chunk"));
		expect(h.take("c")!.items.map((u) => u.sessionUpdate)).toEqual([
			"tool_call",
			"tool_call_update",
			"plan",
			"session_message",
			"session_message_chunk",
			"agent_thought_chunk",
		]);
	});

	it("coalesces text by kind and messageId, not across kinds or tool items", () => {
		const h = new ChildHistories();
		h.start("c", 1, false);
		h.append("c", chunk("Hel"));
		h.append("c", chunk("lo"));
		h.append("c", chunk("think", "agent_thought_chunk"));
		h.append("c", chunk(" more", "agent_thought_chunk"));
		h.append("c", tool("t1"));
		h.append("c", chunk("A", "agent_message_chunk", "m1"));
		h.append("c", chunk("B", "agent_message_chunk", "m2"));
		const texts = h
			.take("c")!
			.items.map((u) => (u.content as { text?: string } | undefined)?.text ?? u.sessionUpdate);
		expect(texts).toEqual(["Hello", "think more", "tool_call_update", "A", "B"]);
	});

	it("the item bound drops oldest first and counts drops", () => {
		const h = new ChildHistories();
		h.start("c", 1, false);
		for (let i = 0; i < CHILD_HISTORY_MAX_ITEMS + 5; i++) h.append("c", tool(`t${i}`));
		const t = h.take("c")!;
		expect(t.items).toHaveLength(CHILD_HISTORY_MAX_ITEMS);
		expect(t.dropped).toBe(5);
		expect(t.items[0].toolCallId).toBe("t5");
	});

	it("the character bound drops oldest first", () => {
		const h = new ChildHistories();
		h.start("c", 1, false);
		const big = Math.floor(CHILD_HISTORY_MAX_CHARS / 3);
		h.append("c", tool("a", big));
		h.append("c", tool("b", big));
		h.append("c", tool("c", big));
		h.append("c", tool("d", big));
		const t = h.take("c")!;
		expect(t.items.map((u) => u.toolCallId)).toEqual(["c", "d"]);
		expect(t.dropped).toBe(2);
	});

	it("the connection total drops an ended child's whole history first, earliest end first, then the largest's oldest", () => {
		const h = new ChildHistories();
		const n = 11;
		const each = Math.floor(CHILD_HISTORY_TOTAL_CHARS / 10) - 100;
		for (let i = 0; i < n; i++) h.start(`c${i}`, i, i === 3);
		// Two idle children: c1 ended at 50, c2 at 20.
		for (let i = 0; i < 10; i++) {
			const per = Math.floor(each / 4);
			for (let k = 0; k < 4; k++) h.append(`c${i}`, tool(`${i}-${k}`, per - 80));
		}
		h.markEnded("c1", 50);
		h.markEnded("c2", 20);
		h.markEnded("c3", 10);
		for (let k = 0; k < 4; k++) h.append("c10", tool(`10-${k}`, Math.floor(each / 4) - 80));
		expect(h.totalChars()).toBeLessThanOrEqual(CHILD_HISTORY_TOTAL_CHARS);
		// c3 ended earliest: gone first; it keeps its facts and its count.
		expect(h.take("c3")!.items).toEqual([]);
		expect(h.take("c3")!.dropped).toBe(4);
		expect(h.facts("c3")).toEqual({ startedAt: 3, fromReplay: true, dropped: 4, savedTakeDropped: null });
		expect(h.take("c0")!.items.length).toBeGreaterThan(0);
		// Appended to again, it keeps startedAt and fromReplay.
		h.append("c3", tool("again"));
		expect(h.take("c3")).toMatchObject({ startedAt: 3, fromReplay: true, dropped: 4 });
	});

	it("when every child works, the total trims the largest history's oldest items", () => {
		const h = new ChildHistories();
		h.start("big", 1, false);
		h.start("small", 2, false);
		const per = CHILD_HISTORY_MAX_CHARS - 1000;
		for (let i = 0; i < 9; i++) {
			h.start(`w${i}`, 3, false);
			h.append(`w${i}`, tool(`w${i}`, per));
		}
		h.append("big", tool("b1", per));
		h.append("small", tool("s1", 10));
		h.append("small", tool("s2", per));
		expect(h.totalChars()).toBeLessThanOrEqual(CHILD_HISTORY_TOTAL_CHARS);
		expect(h.take("small")!.items.length).toBeGreaterThan(0);
	});

	it("clear empties one child only", () => {
		const h = new ChildHistories();
		h.start("a", 1, false);
		h.start("b", 1, false);
		h.append("a", tool("x"));
		h.append("b", tool("y"));
		h.clear(["a"]);
		expect(h.take("a")).toBeNull();
		expect(h.take("b")!.items).toHaveLength(1);
	});

	it("R19: 1,000 recorded tool_call_update frames (about 0.6 KB) append in under 20 ms", () => {
		const h = new ChildHistories();
		h.start("c", 1, false);
		const frames = Array.from({ length: 1000 }, (_, i) => tool(`t${i}`, 520));
		const t0 = performance.now();
		for (const f of frames) h.append("c", f);
		const ms = performance.now() - t0;
		expect(h.take("c")!.items).toHaveLength(1000);
		expect(ms).toBeLessThan(20);
	});
});
