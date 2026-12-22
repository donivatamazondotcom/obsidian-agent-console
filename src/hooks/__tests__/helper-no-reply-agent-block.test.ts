/**
 * I415 fix (a) §3, "Telling the agent": the prompt the parent's agent
 * receives after a helper ended a turn the parent started without
 * messaging it. Drives `useAgentMessages.sendMessage` on the live send
 * shape (`contextNotes: []`) with the real `createHelperStatusPort` over a
 * real registry (driven through `recordMarker` / `recordHelperNotify`) and
 * a real `SessionStore`, and asserts the content handed to `sendPrompt`,
 * the I415 symptom's boundary (like delta-3 T41).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { SessionStore, type SessionStorePort } from "../../services/session-store";
import { createHelperStatusPort } from "../../services/helper-status-port";
import {
	EMPTY_HELPER_REGISTRY,
	linkHelper,
	linkedHelperIds,
	listNoReplies,
	markNoRepliesNoted,
	recordHelperNotify,
	recordMarker,
	type HelperRegistry,
	KIRO_V3_TRAITS,
} from "../../acp/helper-sessions";
import type { PromptContent } from "../../types/chat";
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

const CHAT = rec({ recordId: "chat", sessionId: "P", title: "Parent" });

interface Opts {
	records?: SavedSessionInfo[];
	chatSessionId?: string;
	sendPrompt?: (sid: string, content: PromptContent[]) => Promise<unknown>;
}

function mount(opts: Opts = {}) {
	let records = [...(opts.records ?? [CHAT])];
	const port: SessionStorePort = {
		getSavedSessions: () => records,
		saveSession: async (info) => {
			records = [...records.filter((r) => r.recordId !== info.recordId), info];
		},
	};
	const store = new SessionStore(port);
	const proc = { reg: EMPTY_HELPER_REGISTRY as HelperRegistry, t: 0 };
	const sent: PromptContent[][] = [];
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
		getSavedSessions: () => records,
		getChatSessionId: () => opts.chatSessionId ?? "P",
		getChatRecordId: () => "chat",
		getLiveIds: () => linkedHelperIds(proc.reg),
		isHeldByTab: () => false,
		markHelperEndsNoted: (e) => store.markHelperEndsNoted(e),
		getNoReplies: (chat) => listNoReplies(proc.reg, chat, (id) => `Helper ${id}`),
		markNoRepliesNoted: (entries) => {
			proc.reg = markNoRepliesNoted(proc.reg, entries);
		},
	});
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	const send = async (text: string) => {
		await act(async () => {
			await hook.result.current.sendMessage(text, {
				vaultBasePath: "/vault",
				contextNotes: [],
				helperStatus,
			});
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0));
		});
	};
	const link = (h: string, parent = "P") => {
		proc.reg = linkHelper(proc.reg, h, parent, ++proc.t, KIRO_V3_TRAITS);
	};
	/** `from` messages h, h's turn runs and ends without messaging `from`. */
	const silent = (h: string, from = "P") => {
		proc.reg = recordHelperNotify(proc.reg, from, h);
		const turn = `${h}-${++proc.t}`;
		proc.reg = recordMarker(proc.reg, h, { type: "engine_turn", phase: "start", turnId: turn }).registry;
		proc.reg = recordMarker(proc.reg, h, { type: "engine_turn", phase: "end", turnId: turn, stopReason: "end_turn" }, proc.t).registry;
	};
	const notify = (from: string, to: string) => {
		proc.reg = recordHelperNotify(proc.reg, from, to);
	};
	return { sent, send, link, silent, notify, hook, proc };
}

const statusText = (content: PromptContent[] | undefined) =>
	(content ?? [])
		.map((b) => (b.type === "text" ? b.text : ""))
		.find((t) => t.startsWith("<obsidian_helper_status>")) ?? null;

const NO_REPLY =
	"These helper sessions ended a turn you started without messaging you:";

/**
 * The first prompt ends when the test says (`started` resolves once it was
 * sent); later prompts end at once.
 */
function deferredPrompt() {
	let resolve!: (v?: unknown) => void;
	let called!: () => void;
	let first = true;
	const started = new Promise<void>((r) => (called = r));
	return {
		sendPrompt: () => {
			if (!first) return Promise.resolve(undefined);
			first = false;
			return new Promise((r) => {
				resolve = r;
				called();
			});
		},
		started,
		finish: (v?: unknown) => resolve(v),
	};
}

describe("the no-reply sentence on the parent's sends (§3, I415)", () => {
	it("names the helper once, with only the second sentence when nothing else is listed", async () => {
		const m = mount();
		m.link("H");
		m.silent("H");
		await m.send("is everyone done?");
		expect(statusText(m.sent[0])).toBe(
			`<obsidian_helper_status>\n${NO_REPLY} Helper H (H).\n</obsidian_helper_status>`,
		);
		await m.send("and now?");
		expect(statusText(m.sent[1])).toBeNull();
	});

	it("an owing end during an in-flight send is listed on the next send", async () => {
		const d = deferredPrompt();
		const m = mount({ sendPrompt: d.sendPrompt });
		m.link("H");
		m.silent("H");
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await d.started;
		});
		m.silent("H");
		d.finish();
		await done;
		await m.send("y");
		expect(statusText(m.sent[1])).toContain("Helper H (H).");
	});

	it("an error marks nothing; the next send lists it again", async () => {
		let fail = true;
		const m = mount({
			sendPrompt: async () => {
				if (fail) throw new Error("boom");
			},
		});
		m.link("H");
		m.silent("H");
		await m.send("first");
		expect(statusText(m.sent[0])).toContain(NO_REPLY);
		fail = false;
		await m.send("second");
		expect(statusText(m.sent[1])).toContain(NO_REPLY);
	});

	it("a reset during the turn marks nothing", async () => {
		const d = deferredPrompt();
		const m = mount({ sendPrompt: d.sendPrompt });
		m.link("H");
		m.silent("H");
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await d.started;
		});
		act(() => m.hook.result.current.clearMessages());
		d.finish({ stopKind: "cancelled" });
		await done;
		await m.send("y");
		expect(statusText(m.sent[1])).toContain(NO_REPLY);
	});

	it("a user stop (cancelled) with only the no-reply list counts as told", async () => {
		const m = mount({ sendPrompt: async () => ({ stopKind: "cancelled" }) });
		m.link("H");
		m.silent("H");
		await m.send("x");
		expect(statusText(m.sent[0])).toContain(NO_REPLY);
		await m.send("y");
		expect(statusText(m.sent[1])).toBeNull();
	});

	it("a send a newer one superseded still marks (before the discard)", async () => {
		const d = deferredPrompt();
		const m = mount({ sendPrompt: d.sendPrompt });
		m.link("H");
		m.silent("H");
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await d.started;
		});
		act(() => m.hook.result.current.discardPendingTurn(0));
		d.finish();
		await done;
		expect(statusText(m.sent[0])).toContain(NO_REPLY);
		expect(m.proc.reg.sessions.H.unnotedNoReply).toBe(0);
	});

	it("a slash command carries no block; the next send does", async () => {
		const m = mount();
		m.link("H");
		m.silent("H");
		await m.send("/compact");
		expect(statusText(m.sent[0])).toBeNull();
		await m.send("hello");
		expect(statusText(m.sent[1])).toContain(NO_REPLY);
	});

	it("both lists: delta-3's sentences, then this one, in one block; an error marks neither", async () => {
		let fail = true;
		const A = rec({ sessionId: "a", helperOf: "P", title: "Research A", helperLinks: 1 });
		const m = mount({
			records: [CHAT, A],
			sendPrompt: async () => {
				if (fail) throw new Error("boom");
			},
		});
		m.link("H");
		m.silent("H");
		await m.send("x");
		const block = statusText(m.sent[0])!;
		const notRunning = block.indexOf("are not running in your current Kiro process: Research A (a).");
		const noReply = block.indexOf(`${NO_REPLY} Helper H (H).`);
		expect(notRunning).toBeGreaterThan(0);
		expect(noReply).toBeGreaterThan(notRunning);
		expect(m.sent[0].filter((b) => b.type === "text" && b.text.startsWith("<obsidian_helper_status>"))).toHaveLength(1);
		fail = false;
		await m.send("y");
		const again = statusText(m.sent[1])!;
		expect(again).toContain("Research A (a)");
		expect(again).toContain(NO_REPLY);
	});

	it("a helper→parent notify after the end means no sentence", async () => {
		const m = mount();
		m.link("H");
		m.silent("H");
		m.notify("H", "P");
		await m.send("x");
		expect(statusText(m.sent[0])).toBeNull();
	});

	it("a message, a new request and a new silent end during the send keep the helper listed", async () => {
		const d = deferredPrompt();
		const m = mount({ sendPrompt: d.sendPrompt });
		m.link("H");
		m.silent("H");
		const done = act(async () => {
			await m.send("x");
		});
		await act(async () => {
			await d.started;
		});
		m.notify("H", "P");
		m.silent("H");
		d.finish();
		await done;
		await m.send("y");
		expect(statusText(m.sent[1])).toContain("Helper H (H).");
	});

	it("names 10 of 11 and ends with 'and 1 more'; marks all 11", async () => {
		const m = mount();
		for (let i = 0; i < 11; i++) {
			m.link(`h${i}`);
			m.silent(`h${i}`);
		}
		await m.send("x");
		expect(statusText(m.sent[0])).toContain(", and 1 more.");
		await m.send("y");
		expect(statusText(m.sent[1])).toBeNull();
	});

	it("an attached helper tab lists its own silent helper, not the parent's others", async () => {
		const asChat = rec({ recordId: "chat", sessionId: "A", helperOf: "P", title: "A" });
		const m = mount({ records: [CHAT, asChat], chatSessionId: "A" });
		m.link("A");
		m.link("B");
		m.silent("B");
		m.link("C", "A");
		m.silent("C", "A");
		await m.send("are your helpers done?");
		const block = statusText(m.sent[0])!;
		expect(block).toContain("Helper C (C)");
		expect(block).not.toContain("(B)");
	});
});
