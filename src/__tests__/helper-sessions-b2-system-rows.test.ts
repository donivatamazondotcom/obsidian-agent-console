/**
 * Agent-Spawned Sessions b2, §11 — rows the plugin writes into a transcript.
 *
 * The pure and service half of T23: `isTurnPrompt`, `hasConversation` and the
 * stamp carrier as truth tables; the turn-end stamp and jump-to-reply-start
 * reading the anchor; the load edge's check of the two new item types; and
 * export, search and carry-over treating system rows as the spec says.
 *
 * Spec: [[Agent-Spawned Sessions]] § 11 and T23.
 */
import { describe, expect, it, vi } from "vitest";


import type { ChatMessage, MessageContent } from "../types/chat";
import {
	findTurnStampCarriers,
	hasConversation,
	isTurnPrompt,
} from "../resolvers/turn-prompt";
import { deriveTurnEndStamp } from "../resolvers/turn-end-stamp";
import { deriveReplyStartTarget } from "../resolvers/reply-start-target";
import { buildIndexEntry, extractMessageText } from "../services/session-search";
import { buildCarryOverTranscript } from "../services/carry-over-builder";
import { buildCarriedOverPreview } from "../services/carried-over-preview";
import { SessionStorage, validateSystemMessage } from "../services/session-storage";
import { deriveTabLabel } from "../resolvers/deriveTabLabel";
import { deriveSessionTitle } from "../services/session-metadata";

const T = Date.UTC(2026, 11, 13, 18, 0, 0);

function user(id: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
	return {
		id,
		role: "user",
		content: [{ type: "text", text }],
		timestamp: new Date(T),
		...extra,
	};
}
function assistant(id: string, text: string): ChatMessage {
	return { id, role: "assistant", content: [{ type: "text", text }], timestamp: new Date(T) };
}
function anchor(id: string, extra: Partial<ChatMessage> = {}): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		timestamp: new Date(T),
		sentAt: T,
		...extra,
	};
}
function note(id: string, noteKind: string, text = "row"): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind, text } as MessageContent],
		timestamp: new Date(T),
	};
}
function notify(id: string, text = "please run the tests"): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: "helper-1",
				senderLabel: "Test runner",
				severity: "info",
				text,
				notifyId: "n1",
			},
		],
		timestamp: new Date(T),
	};
}

describe("isTurnPrompt", () => {
	it.each([
		["a user message", user("u", "hi"), true],
		["the engine-turn anchor", anchor("s"), true],
		["a detach row", note("d", "detached"), false],
		["a notify row", notify("n"), false],
		["an assistant message", assistant("a", "x"), false],
	])("%s → %s", (_label, message, expected) => {
		expect(isTurnPrompt(message)).toBe(expected);
	});
});

describe("hasConversation", () => {
	it.each([
		["empty", [], false],
		["only rows", [notify("n"), note("d", "detached"), anchor("s")], false],
		["a user message", [user("u", "hi")], true],
		["rows and an assistant reply", [anchor("s"), assistant("a", "x")], true],
	])("%s → %s", (_label, messages, expected) => {
		expect(hasConversation(messages as ChatMessage[])).toBe(expected);
	});
});

describe("findTurnStampCarriers", () => {
	function carriers(messages: ChatMessage[]): Record<string, string> {
		const out: Record<string, string> = {};
		for (const [index, prompt] of findTurnStampCarriers(messages)) {
			out[messages[index].id] = prompt.id;
		}
		return out;
	}

	it("measured order [prompt, reply, notify, anchor, text]: stamps under the reply and the wake's text", () => {
		const messages = [
			user("u1", "hi"),
			assistant("a1", "reply"),
			notify("n1"),
			anchor("s1"),
			assistant("a2", "wake text"),
		];
		expect(carriers(messages)).toEqual({ a1: "u1", a2: "s1" });
	});

	it("a detach row after an ended turn leaves the stamp under the reply", () => {
		const messages = [user("u1", "hi"), assistant("a1", "reply"), note("d", "detached")];
		expect(carriers(messages)).toEqual({ a1: "u1" });
	});

	it("a notify row in the middle of a turn: stamp under the last assistant message", () => {
		const messages = [
			user("u1", "hi"),
			assistant("a1", "part 1"),
			notify("n1"),
			assistant("a2", "part 2"),
		];
		expect(carriers(messages)).toEqual({ a2: "u1" });
	});

	it("a turn with no assistant message carries the stamp on its prompt", () => {
		expect(carriers([user("u1", "hi"), notify("n1")])).toEqual({ u1: "u1" });
		expect(carriers([anchor("s1")])).toEqual({ s1: "s1" });
	});

	it("rows before the first prompt carry nothing", () => {
		expect(carriers([notify("n1"), assistant("a0", "x")])).toEqual({});
	});
});

describe("readers of the turn prompt", () => {
	it("deriveTurnEndStamp reads an anchor's turn-end fields", () => {
		expect(
			deriveTurnEndStamp(
				anchor("s", { turnEndedAt: T + 5_000, turnEndKind: "stopped", turnMs: 5_000 }),
			),
		).toEqual({ kind: "stopped", at: T + 5_000, durationMs: 5_000 });
		expect(deriveTurnEndStamp(note("d", "detached"))).toEqual({ kind: "none" });
	});

	it("jump-to-reply-start stops at an anchor", () => {
		const messages = [user("u1", "hi"), assistant("a1", "old reply"), anchor("s1"), assistant("a2", "")];
		expect(deriveReplyStartTarget(messages)).toEqual({ kind: "row", messageId: "a2" });
		expect(deriveReplyStartTarget([user("u1", "hi"), assistant("a1", "r"), anchor("s1")])).toEqual({
			kind: "none",
		});
	});

	it("jump-to-reply-start skips a notify row inside the turn", () => {
		const messages = [user("u1", "hi"), assistant("a1", "reply"), notify("n1")];
		expect(deriveReplyStartTarget(messages)).toEqual({ kind: "text", messageId: "a1" });
	});
});

describe("validateSystemMessage (load edge)", () => {
	it("keeps a well-formed anchor, row and notify", () => {
		for (const m of [anchor("s"), note("d", "detached"), notify("n")]) {
			expect(validateSystemMessage(m)).toEqual({ ok: true });
		}
	});

	it("keeps an unknown noteKind and an item of a type this build doesn't know", () => {
		expect(validateSystemMessage(note("x", "future_kind"))).toEqual({ ok: true });
		const future = {
			...note("f", "x"),
			content: [{ type: "future_row", payload: 1 } as unknown as MessageContent],
		};
		expect(validateSystemMessage(future)).toEqual({ ok: true });
	});

	it.each([
		["a notify whose text isn't a string", { ...notify("n"), content: [{ ...(notify("n").content[0] as object), text: 4 }] }],
		["a notify whose callerSessionId is a number", { ...notify("n"), content: [{ ...(notify("n").content[0] as object), callerSessionId: 1 }] }],
		["a notify with no senderLabel", { ...notify("n"), content: [{ ...(notify("n").content[0] as object), senderLabel: undefined }] }],
		["a system_note with no noteKind", { ...note("d", "x"), content: [{ type: "system_note", text: "x" }] }],
		["a system message with no item", { ...note("d", "x"), content: [] }],
		["a system message with two items", { ...note("d", "x"), content: [...note("d", "x").content, ...note("d", "y").content] }],
		["a system message with a text item", { ...note("d", "x"), content: [{ type: "text", text: "x" }] }],
		["a user message holding a system_note item", { ...user("u", "x"), content: note("d", "x").content }],
	])("drops %s", (_label, message) => {
		expect(validateSystemMessage(message as unknown as ChatMessage).ok).toBe(false);
	});
});

describe("session-storage round trip", () => {
	function storageWith(files: Map<string, string>) {
		const adapter = {
			exists: vi.fn(async (p: string) => files.has(p)),
			read: vi.fn(async (p: string) => {
				const v = files.get(p);
				if (v === undefined) throw new Error(`not found: ${p}`);
				return v;
			}),
			write: vi.fn(async (p: string, data: string) => {
				files.set(p, data);
			}),
			mkdir: vi.fn(),
			remove: vi.fn(),
		};
		const plugin = {
			app: { vault: { adapter, configDir: "cfg" } },
			manifest: { id: "agent-console" },
		};
		const settingsAccess = { getSnapshot: vi.fn(), updateSettings: vi.fn() };
		return new SessionStorage(
			plugin as unknown as ConstructorParameters<typeof SessionStorage>[0],
			settingsAccess,
		);
	}

	it("the anchor, a notify row and a detach row survive save → load with their fields", async () => {
		const files = new Map<string, string>();
		const storage = storageWith(files);
		const saved = [
			user("u1", "hi", { sentAt: T, turnEndedAt: T + 1_000, turnEndKind: "done", turnMs: 1_000 }),
			assistant("a1", "reply"),
			notify("n1"),
			anchor("s1", { turnEndedAt: T + 9_000, turnEndKind: "failed", turnMs: 9_000 }),
			note("d1", "detached", "The parent tab stopped."),
		];
		await storage.saveSessionMessages("sess-1", "kiro", saved);
		const loaded = await storage.loadSessionMessages("sess-1");
		expect(loaded?.map((m) => [m.id, m.role])).toEqual([
			["u1", "user"],
			["a1", "assistant"],
			["n1", "system"],
			["s1", "system"],
			["d1", "system"],
		]);
		expect(loaded?.[2].content).toEqual(notify("n1").content);
		expect(loaded?.[3]).toMatchObject({
			sentAt: T,
			turnEndedAt: T + 9_000,
			turnEndKind: "failed",
			turnMs: 9_000,
			content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		});
		expect(loaded?.[4].content).toEqual([
			{ type: "system_note", noteKind: "detached", text: "The parent tab stopped." },
		]);
	});

	it("drops a corrupt row at load and keeps the rest", async () => {
		const files = new Map<string, string>();
		const storage = storageWith(files);
		files.set(
			"cfg/plugins/agent-console/sessions/sess-2.json",
			JSON.stringify({
				version: 1,
				sessionId: "sess-2",
				agentId: "kiro",
				savedAt: new Date(T).toISOString(),
				messages: [
					{ id: "u1", role: "user", content: [{ type: "text", text: "hi" }], timestamp: new Date(T).toISOString() },
					{
						id: "bad",
						role: "system",
						content: [{ type: "session_notification", callerSessionId: null, senderLabel: "x", severity: null, text: 7, notifyId: null }],
						timestamp: new Date(T).toISOString(),
					},
					{ id: "empty", role: "system", content: [], timestamp: new Date(T).toISOString() },
					{ id: "a1", role: "assistant", content: [{ type: "text", text: "r" }], timestamp: new Date(T).toISOString() },
				],
			}),
		);
		const loaded = await storage.loadSessionMessages("sess-2");
		expect(loaded?.map((m) => m.id)).toEqual(["u1", "a1"]);
	});

	it("a message with an unknown role and content type loads and is written back unchanged", async () => {
		const files = new Map<string, string>();
		const storage = storageWith(files);
		const future = { id: "f1", role: "narrator", content: [{ type: "future_row", x: 1 }], timestamp: new Date(T).toISOString() };
		files.set(
			"cfg/plugins/agent-console/sessions/sess-3.json",
			JSON.stringify({ version: 1, sessionId: "sess-3", agentId: "kiro", savedAt: new Date(T).toISOString(), messages: [future] }),
		);
		const loaded = await storage.loadSessionMessages("sess-3");
		expect(loaded).toHaveLength(1);
		await storage.saveSessionMessages("sess-3", "kiro", loaded as ChatMessage[]);
		const written = JSON.parse(files.get("cfg/plugins/agent-console/sessions/sess-3.json") as string) as {
			messages: unknown[];
		};
		expect(written.messages[0]).toMatchObject({ id: "f1", role: "narrator", content: [{ type: "future_row", x: 1 }] });
	});
});

describe("search and carry-over", () => {
	it("search indexes a notify's text and sender label, and a system_note's text", () => {
		expect(extractMessageText(notify("n1", "please run the tests"))).toContain("please run the tests");
		expect(extractMessageText(notify("n1"))).toContain("Test runner");
		expect(extractMessageText(note("d", "detached", "The parent tab stopped."))).toBe(
			"The parent tab stopped.",
		);
		const entry = buildIndexEntry("s", [user("u", "hi"), notify("n1", "needle here")]);
		expect(entry.haystack).toContain("needle here");
		expect(entry.messages[1].role).toBe("system");
	});

	it("carry-over includes a notify as `Message from ‹sender›: …` and leaves out a system_note", () => {
		const transcript = buildCarryOverTranscript([
			notify("n1", "run the tests"),
			anchor("s1"),
			assistant("a1", "done"),
			note("d", "detached", "The parent tab stopped."),
		]);
		expect(transcript).toBe("Message from Test runner: run the tests\n\nAssistant: done");
	});

	it("the carried-over preview includes a notify and leaves out a system_note", () => {
		const preview = buildCarriedOverPreview(
			[notify("n1", "run the tests"), anchor("s1"), assistant("a1", "done")],
			"Kiro",
		);
		expect(preview?.turns).toEqual([
			{ role: "system", text: "Message from Test runner: run the tests" },
			{ role: "assistant", text: "done" },
		]);
	});
});

describe("readers of the user's own words ignore system rows", () => {
	it("tab label and record title come from the first user message, not a row", () => {
		const messages = [notify("n1", "run the tests"), anchor("s1"), user("u1", "Plan the release")];
		expect(deriveTabLabel(messages)).toContain("Plan the release");
		expect(deriveSessionTitle(messages)).toContain("Plan the release");
	});
});
