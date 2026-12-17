/**
 * Agent-Spawned Sessions b3 delta-3 §14 (T41, T41b, T41c): the prompt a
 * restored chat's agent receives. Drives `useAgentMessages.sendMessage` with
 * the real `createHelperStatusPort` over a real `SessionStore` and asserts
 * the content handed to `sendPrompt` (the I416 symptom's boundary).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { SessionStore, type SessionStorePort } from "../../services/session-store";
import { createHelperStatusPort } from "../../services/helper-status-port";
import { buildCarryOverBlocks } from "../../services/carry-over-builder";
import type { ChatMessage, PromptContent } from "../../types/chat";
import type { SavedSessionInfo } from "../../types/session";

type AMParams = Parameters<typeof useAgentMessages>;

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: `r-${over.sessionId}`,
	sessionId: "x",
	agentId: "kiro",
	cwd: "/vault",
	title: `Title ${over.sessionId}`,
	createdAt: "2026-12-16T10:00:00.000Z",
	updatedAt: "2026-12-16T10:00:00.000Z",
	...over,
});

function memoryPort(initial: SavedSessionInfo[]) {
	let records = [...initial];
	let gate: Promise<void> | null = null;
	const port: SessionStorePort = {
		getSavedSessions: () => records,
		saveSession: async (info) => {
			if (gate) await gate;
			records = [...records.filter((r) => r.recordId !== info.recordId), info];
		},
	};
	return {
		port,
		get records() {
			return records;
		},
		hold() {
			let release!: () => void;
			gate = new Promise<void>((r) => (release = r));
			return () => {
				gate = null;
				release();
			};
		},
	};
}

interface Opts {
	records: SavedSessionInfo[];
	chatSessionId?: string;
	liveIds?: string[];
	held?: string[];
	sendPrompt?: (sid: string, content: PromptContent[]) => Promise<unknown>;
}

function mount(opts: Opts) {
	const mem = memoryPort(opts.records);
	const store = new SessionStore(mem.port);
	const sent: PromptContent[][] = [];
	const live = { ids: opts.liveIds ?? [] };
	const agentClient = {
		sendPrompt: vi.fn(async (sid: string, content: PromptContent[]) => {
			sent.push(content);
			return opts.sendPrompt ? opts.sendPrompt(sid, content) : undefined;
		}),
	} as unknown as AMParams[0];
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "off", windowsWslMode: false }),
	} as unknown as AMParams[1];
	const vaultAccess = { getAllFiles: () => [], readNote: async () => "" } as unknown as AMParams[2];
	const session = {
		sessionId: opts.chatSessionId ?? "P",
		promptCapabilities: { embeddedContext: false },
		authMethods: [],
	} as unknown as AMParams[3];
	const helperStatus = createHelperStatusPort({
		getSavedSessions: () => mem.records,
		getChatSessionId: () => opts.chatSessionId ?? "P",
		getChatRecordId: () => "chat",
		getLiveIds: () => live.ids,
		isHeldByTab: (id) => (opts.held ?? []).includes(id),
		markHelperEndsNoted: (e) => store.markHelperEndsNoted(e),
		getNoReplies: () => [],
		markNoRepliesNoted: () => {},
	});
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	const send = async (text: string, extra: Record<string, unknown> = {}) => {
		await act(async () => {
			await hook.result.current.sendMessage(text, {
				vaultBasePath: "/vault",
				// The live send path (ChatPanel always passes context notes).
				contextNotes: [],
				helperStatus,
				...extra,
			});
		});
		// Let the store's queued writes land.
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
	};
	return { mem, store, sent, send, live, hook };
}

const statusText = (content: PromptContent[] | undefined) =>
	(content ?? [])
		.map((b) => (b.type === "text" ? b.text : ""))
		.find((t) => t.startsWith("<obsidian_helper_status>")) ?? null;

const CHAT = rec({ recordId: "chat", sessionId: "P", title: "Parent" });
const A = rec({ sessionId: "a", helperOf: "P", title: "Research A", helperLinks: 1, createdAt: "2026-12-16T09:00:00.000Z" });
const B = rec({ sessionId: "b", helperOf: "P", title: "Research B", helperLinks: 1, createdAt: "2026-12-16T09:30:00.000Z" });

describe("the status block on a restored chat's sends (T41, I416)", () => {
	it("the first send carries both helpers and marks them; the second carries none", async () => {
		const m = mount({ records: [CHAT, A, B] });
		await m.send("is everyone still working?");
		const block = statusText(m.sent[0]);
		expect(block).toContain("Research B (b), Research A (a).");
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBe(1);
		expect(m.mem.records.find((r) => r.sessionId === "b")?.helperEndNoted).toBe(1);
		await m.send("and now?");
		expect(statusText(m.sent[1])).toBeNull();
	});

	it("a relink then a process end lists the helper again", async () => {
		const m = mount({ records: [CHAT, A] });
		await m.send("one");
		await m.store.noteHelperLinked("a", "P");
		m.live.ids = ["a"];
		await m.send("while it runs");
		expect(statusText(m.sent[1])).toBeNull();
		m.live.ids = [];
		await m.send("after it ended");
		expect(statusText(m.sent[2])).toContain("Research A (a)");
	});

	it("an error marks nothing, and the next send carries the block again", async () => {
		let fail = true;
		const m = mount({
			records: [CHAT, A],
			sendPrompt: async () => {
				if (fail) throw new Error("boom");
			},
		});
		await m.send("first");
		expect(statusText(m.sent[0])).not.toBeNull();
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBeUndefined();
		fail = false;
		await m.send("second");
		expect(statusText(m.sent[1])).toContain("Research A (a)");
	});

	it("a user stop (cancelled) counts as sent", async () => {
		const m = mount({ records: [CHAT, A], sendPrompt: async () => ({ stopKind: "cancelled" }) });
		await m.send("x");
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBe(1);
	});

	it("leaves out a helper a tab holds (not marked) and a nested helper", async () => {
		const C = rec({ sessionId: "c", helperOf: "a", title: "Nested C" });
		const m = mount({ records: [CHAT, A, B, C], held: ["b"] });
		await m.send("x");
		const block = statusText(m.sent[0])!;
		expect(block).toContain("Research A (a)");
		expect(block).not.toContain("(b)");
		expect(block).not.toContain("(c)");
		expect(m.mem.records.find((r) => r.sessionId === "b")?.helperEndNoted).toBeUndefined();
	});

	it("marks every helper the block covers, past the 10 it names", async () => {
		const many = Array.from({ length: 12 }, (_, i) =>
			rec({ sessionId: `h${i}`, helperOf: "P", helperLinks: 1, createdAt: `2026-12-16T09:${String(i).padStart(2, "0")}:00.000Z` }),
		);
		const m = mount({ records: [CHAT, ...many] });
		await m.send("x");
		expect(statusText(m.sent[0])).toContain("and 2 more.");
		expect(m.mem.records.filter((r) => r.helperEndNoted === 1)).toHaveLength(12);
	});

	it("a slash command carries no block and marks nothing; the next send carries it", async () => {
		const m = mount({ records: [CHAT, A] });
		await m.send("/compact");
		expect(statusText(m.sent[0])).toBeNull();
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBeUndefined();
		await m.send("hello");
		expect(statusText(m.sent[1])).toContain("Research A (a)");
	});

	it("a chat with no helpers sends nothing new", async () => {
		const m = mount({ records: [CHAT] });
		await m.send("x");
		expect(statusText(m.sent[0])).toBeNull();
	});
});

describe("fallback (T41b) and nested (T41c)", () => {
	it("a fallback send whose rebind write hasn't landed carries the block after the carry-over", async () => {
		const m = mount({ records: [CHAT, A], chatSessionId: "NEW" });
		const release = m.mem.hold();
		void m.store.rebindSession({ recordId: "chat", sessionId: "NEW" });
		const carry: ChatMessage[] = [
			{ id: "u", role: "user", content: [{ type: "text", text: "start helpers" }], timestamp: new Date() },
			{ id: "r", role: "assistant", content: [{ type: "text", text: "Research A is still working." }], timestamp: new Date() },
		];
		const carryOverBlocks = buildCarryOverBlocks(carry, false);
		await m.send("are they done?", { sendsSystemInstruction: true, carryOverBlocks });
		const texts = m.sent[0].map((b) => (b.type === "text" ? b.text : ""));
		const at = texts.findIndex((t) => t.startsWith("<obsidian_helper_status>"));
		expect(at).toBe(1 + carryOverBlocks.length);
		release();
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		const chat = m.mem.records.find((r) => r.recordId === "chat")!;
		expect(chat.sessionId).toBe("NEW");
		expect(chat.priorSessionIds).toEqual(["P"]);
	});

	it("an intermediate helper's own tab lists its children", async () => {
		const C = rec({ sessionId: "c", helperOf: "a", title: "Nested C", helperLinks: 1 });
		const asChat = { ...A, recordId: "chat" };
		const m = mount({ records: [CHAT, asChat, C], chatSessionId: "a", liveIds: ["a"] });
		await m.send("are your helpers working?");
		expect(statusText(m.sent[0])).toContain("Nested C (c)");
	});
});

describe("the mark follows the send's outcome (T41, review r1 M1)", () => {
	function deferredPrompt() {
		let resolve!: (v?: unknown) => void;
		const pending: Promise<unknown>[] = [];
		const sendPrompt = () => {
			const p = new Promise((r) => (resolve = r));
			pending.push(p);
			return p;
		};
		return { sendPrompt, finish: (v?: unknown) => resolve(v) };
	}
	it("a reset during the turn marks nothing", async () => {
		const d = deferredPrompt();
		const m = mount({ records: [CHAT, A], sendPrompt: d.sendPrompt });
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(statusText(m.sent[0])).not.toBeNull();
		act(() => m.hook.result.current.clearMessages());
		d.finish({ stopKind: "cancelled" });
		await done;
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBeUndefined();
	});

	it("a send whose result a newer one superseded still marks (before the discard)", async () => {
		const d = deferredPrompt();
		const m = mount({ records: [CHAT, A], sendPrompt: d.sendPrompt });
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		act(() => m.hook.result.current.discardPendingTurn(0));
		d.finish();
		await done;
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(m.mem.records.find((r) => r.sessionId === "a")?.helperEndNoted).toBe(1);
	});
});
