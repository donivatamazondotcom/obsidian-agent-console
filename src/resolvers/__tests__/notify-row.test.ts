/**
 * I422: the folded helper-result row's pure decisions.
 *
 * T1 deriveNotifyExcerpt, T2 findFoldedAnchors, T5 resolveSessionToken.
 *
 * Spec: [[I422 spec – helper results in the parent chat]] §1, §2, §3.
 */
import { describe, expect, it } from "vitest";
import {
	deriveNotifyExcerpt,
	findFoldedAnchors,
	resolveSessionToken,
} from "../notify-row";
import type { ChatMessage } from "../../types/chat";

describe("T1 deriveNotifyExcerpt", () => {
	it.each([
		["**Bottom line:** use marked\nmore", "Bottom line: use marked", true],
		["## marked v15\n\nbody", "marked v15", true],
		["- first item\n- second", "first item", true],
		["1. first step\n2. next", "first step", true],
		["> quoted line\nrest", "quoted line", true],
		["See [the docs](https://x.test/a) now\nmore", "See the docs now", true],
		["```ts\nconst a = 1;\n```\nAfter code", "const a = 1;", true],
		["| a | b |\n|---|---|\n| 1 | 2 |\nSummary row", "Summary row", true],
		["\n\n   \nfirst real line\nsecond", "first real line", true],
		["Use `marked` for __speed__ and *size*", "Use marked for speed and size", false],
	])("%j → %j (hasMore %s)", (text, excerpt, hasMore) => {
		expect(deriveNotifyExcerpt(text)).toEqual({ excerpt, hasMore });
	});

	it("a single 300-character line has no more and keeps its full text", () => {
		const line = "x".repeat(300);
		expect(deriveNotifyExcerpt(line)).toEqual({ excerpt: line, hasMore: false });
	});

	it("text of only fences and table rows gives an empty excerpt with more", () => {
		expect(deriveNotifyExcerpt("```\n```")).toEqual({ excerpt: "", hasMore: true });
		expect(deriveNotifyExcerpt("| a |\n| b |")).toEqual({ excerpt: "", hasMore: true });
	});

	it("empty text has no excerpt and nothing more", () => {
		expect(deriveNotifyExcerpt("")).toEqual({ excerpt: "", hasMore: false });
		expect(deriveNotifyExcerpt("  \n \n")).toEqual({ excerpt: "", hasMore: false });
	});
});

const TS = new Date(0);
function notify(id: string, caller: string | null = "sess_aaaaaaaa-1", label = "Helper"): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: caller,
				senderLabel: label,
				severity: null,
				text: "done",
				notifyId: null,
			},
		],
		timestamp: TS,
	};
}
function anchor(id: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		timestamp: TS,
		sentAt: 1_000,
	};
}
function tool(id: string): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [
			{
				type: "tool_call",
				toolCallId: "t",
				title: "x",
				status: "completed",
			} as ChatMessage["content"][number],
		],
		timestamp: TS,
	};
}
function user(id: string): ChatMessage {
	return { id, role: "user", content: [{ type: "text", text: "hi" }], timestamp: TS, sentAt: 1 };
}

function folded(messages: ChatMessage[]): Array<[number, string]> {
	return [...findFoldedAnchors(messages).entries()].map(([i, m]) => [i, m.id]);
}

describe("T2 findFoldedAnchors", () => {
	it("a notify followed directly by an anchor folds the anchor into it", () => {
		expect(folded([user("u"), notify("n"), anchor("s")])).toEqual([[1, "s"]]);
	});
	it("a tool row between them keeps both rows", () => {
		expect(folded([notify("n"), tool("t"), anchor("s")])).toEqual([]);
	});
	it("an anchor first in the transcript folds into nothing", () => {
		expect(folded([anchor("s"), user("u")])).toEqual([]);
	});
	it("two notifies then an anchor: only the second folds", () => {
		expect(folded([notify("n1"), notify("n2"), anchor("s")])).toEqual([[1, "s"]]);
	});
	it("a notify inside a prompted turn with no anchor folds nothing", () => {
		expect(folded([user("u"), notify("n"), tool("t")])).toEqual([]);
	});
});

const FULL_A = "sess_495c9bc6-3b95-44b3-bcf8-107443ed390f";
const FULL_B = "sess_495c9bc6-aaaa-44b3-bcf8-107443ed390f";
const FULL_C = "sess_0437b960-3b95-44b3-bcf8-107443ed390f";

describe("T5 resolveSessionToken", () => {
	const names: Record<string, Array<string | null>> = {
		[FULL_A]: ["Parser research: marked"],
		[FULL_C]: [null, "sess_043", "remark helper"],
	};
	const nameOf = (id: string) => names[id] ?? [];

	it("a full ID resolves", () => {
		expect(resolveSessionToken(FULL_A, [FULL_A, FULL_C], nameOf)).toEqual({
			id: FULL_A,
			name: "Parser research: marked",
		});
	});
	it("a unique 8-hex prefix resolves", () => {
		expect(resolveSessionToken("sess_495c9bc6", [FULL_A, FULL_C], nameOf)?.id).toBe(FULL_A);
	});
	it("a prefix shared by two known sessions stays raw", () => {
		expect(resolveSessionToken("sess_495c9bc6", [FULL_A, FULL_B], nameOf)).toBeNull();
	});
	it("an unknown ID stays raw", () => {
		expect(resolveSessionToken("sess_deadbeef", [FULL_A], nameOf)).toBeNull();
	});
	it("a token that isn't a session ID stays raw", () => {
		expect(resolveSessionToken("sess_49", [FULL_A], nameOf)).toBeNull();
		expect(resolveSessionToken("npm test", [FULL_A], nameOf)).toBeNull();
	});
	it("a candidate equal to the short ID falls through to the next source", () => {
		const id = FULL_C;
		const fromShort = (x: string) => (x === id ? ["sess_043", " ", "remark helper"] : []);
		expect(resolveSessionToken("sess_0437b960", [id], fromShort)?.name).toBe("remark helper");
	});
	it("a session named only by its short ID stays raw", () => {
		const only = (x: string) => (x === FULL_C ? ["sess_043", null, " ", FULL_C] : []);
		expect(resolveSessionToken(FULL_C, [FULL_C], only)).toBeNull();
	});
	it("the first naming source wins (a rename comes before the engine title)", () => {
		const order = (x: string) => (x === FULL_A ? ["My rename", "Engine title"] : []);
		expect(resolveSessionToken(FULL_A, [FULL_A], order)?.name).toBe("My rename");
	});
	it("duplicate known IDs don't make a prefix ambiguous", () => {
		expect(resolveSessionToken("sess_495c9bc6", [FULL_A, FULL_A], nameOf)?.id).toBe(FULL_A);
	});
});
