/**
 * I526: a `session/load` replay is history, committed once when the tab's
 * load settles, not painted per animation frame as it streams.
 *
 * Reported path (first describe): a real `AcpClient` whose ACP wire is
 * faked (R4). Its `session/load` request streams replayed notifications
 * through the real handler across several animation frames, then answers.
 * The real `useAgentMessages` hook listens, as the panel does. The load runs
 * through `reconnectHoldingReplay`, the runner ChatPanel's kept-id reconnect
 * calls. Assertions are on message state (R3), with literal texts (R5).
 *
 * The rest pin the hold's paths at the hook's public API: untagged items,
 * sends, Stop, resets, local restores, nesting, the held flag and the facts.
 */
import * as acp from "@agentclientprotocol/sdk";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import { reconnectHoldingReplay } from "../../ui/ChatPanel";
import { useAgentMessages } from "../useAgentMessages";
import type AgentClientPlugin from "../../plugin";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

const settingsAccess = {
	getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
} as unknown as ISettingsAccess;

const SID = "H";

function hookFor(agentClient: AcpClient) {
	const session = {
		sessionId: SID,
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}

function fakeClient() {
	return {
		sendPrompt: vi.fn(async () => ({ stopReason: "end_turn" })),
		beginRetire: vi.fn(),
		holdsRequest: () => false,
		isAttached: () => false,
	} as unknown as AcpClient;
}

/** The hold API; optional so this file also runs (red) on a build without it. */
type Hold = {
	beginReplayHold?: () => () => void;
	replayHeld?: boolean;
	replayFacts?: () => { hasConversation: boolean; hasUserMessage: boolean };
};
const hold = (h: { current: unknown }) => h.current as Hold;

async function frame() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

const text = (m: ChatMessage) =>
	m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
/** One string per message; an assistant message lists its blocks joined by "+". */
const shape = (msgs: ChatMessage[]) =>
	msgs.map((m) => {
		const c = m.content[0];
		if (c?.type === "system_note") return `note:${c.noteKind}`;
		if (c?.type === "session_notification") return `notify:${c.text}`;
		if (m.role !== "assistant") return `${m.role}:${text(m)}`;
		return m.content
			.map((b) => (b.type === "tool_call" ? `tool:${b.toolCallId}:${b.status ?? ""}` : b.type === "text" ? `assistant:${b.text}` : b.type))
			.join("+");
	});

const r = <T extends SessionUpdate>(u: T): T => ({ ...u, replayed: true });
const userChunk = (t: string) => r({ type: "user_message_chunk", sessionId: SID, text: t } as SessionUpdate);
const agentChunk = (t: string) => r({ type: "agent_message_chunk", sessionId: SID, text: t } as SessionUpdate);
const tool = (id: string) =>
	r({ type: "tool_call", sessionId: SID, toolCallId: id, title: `Run ${id}`, status: "pending" } as SessionUpdate);
const toolDone = (id: string) =>
	r({ type: "tool_call_update", sessionId: SID, toolCallId: id, status: "completed" } as SessionUpdate);
const info = () => r({ type: "session_info_update", sessionId: SID } as SessionUpdate);

// =============================================================================
// The reported path, through a real client load
// =============================================================================

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};

type Internals = {
	agentProcess: unknown;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	handler: { sessionUpdate: (p: acp.SessionNotification) => Promise<void> };
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

/** A client whose `session/load` streams `notes`, one per frame, then answers. */
function loadingClient(notes: Record<string, unknown>[], answer: "ok" | "reject" = "ok") {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const onFrame: string[][] = [];
	const heldOnFrame: boolean[] = [];
	let hook: ReturnType<typeof hookFor> | null = null;
	const request = vi.fn(async (method: string) => {
		if (method !== acp.methods.agent.session.load) return {};
		for (const update of notes) {
			await c.handler.sessionUpdate({ sessionId: SID, update } as unknown as acp.SessionNotification);
			await frame();
			onFrame.push(shape(hook?.result.current.messages ?? []));
			heldOnFrame.push(hold(hook!.result).replayHeld === true);
		}
		if (answer === "reject") throw new Error("ACP connection closed");
		return {};
	});
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } };
	c.currentConfig = V3;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	hook = hookFor(client);
	client.onSessionUpdate((u) => hook!.result.current.enqueueUpdate(u));
	return { client, hook, onFrame, heldOnFrame };
}

const HISTORY = [
	{ sessionUpdate: "user_message_chunk", content: { type: "text", text: "Build slice 2" } },
	{ sessionUpdate: "tool_call", toolCallId: "t1", title: "Run t1", status: "pending" },
	{ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" },
	{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Slice 2 is built." } },
];
const HISTORY_SHAPE = ["user:Build slice 2", "tool:t1:completed+assistant:Slice 2 is built."];

/** The panel's runner around the load. Not inside act: each replayed frame commits on its own. */
async function heldLoad(client: AcpClient, h: ReturnType<typeof hookFor>["result"]) {
	// On a build without the hold the port does nothing, so this shows today's behavior.
	const port = {
		beginReplayHold: () => {
			const release = hold(h).beginReplayHold?.() ?? (() => {});
			return () => act(() => release());
		},
	};
	try {
		await reconnectHoldingReplay(port, () => client.loadSession(SID, "/vault"));
	} catch {
		// a failed load still released
	}
	// Let any frame-scheduled flush (the unheld path) land before asserting.
	await frame();
}

describe("I526: a helper's history replay lands in one commit", () => {
	it("no row shows while the replay streams; the whole history shows at the answer, in order", async () => {
		const { client, hook, onFrame, heldOnFrame } = loadingClient(HISTORY);
		await heldLoad(client, hook.result);
		// Fails on main: rows appear after the first replayed frame.
		expect(onFrame).toEqual([[], [], [], []]);
		// Meanwhile the empty state reads "Restoring session...".
		expect(heldOnFrame).toEqual([true, true, true, true]);
		expect(shape(hook.result.current.messages)).toEqual(HISTORY_SHAPE);
		expect(hold(hook.result).replayHeld).toBe(false);
	});

	it("T5: a load that rejects mid-replay (process exit) still releases: the held items commit and nothing stays held", async () => {
		const { client, hook } = loadingClient(HISTORY.slice(0, 2), "reject");
		await heldLoad(client, hook.result);
		expect(shape(hook.result.current.messages)).toEqual(["user:Build slice 2", "tool:t1:pending"]);
		expect(hold(hook.result).replayHeld).toBe(false);
	});
});

// =============================================================================
// The hold's paths, at the hook's API
// =============================================================================

describe("I526 hold paths", () => {
	it("T1: held across frames, committed once at release; replayHeld is true only while items are held", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("Build slice 2")));
		expect(hold(result).replayHeld).toBe(true);
		await frame();
		act(() => result.current.enqueueUpdate(tool("t1")));
		await frame();
		act(() => result.current.enqueueUpdate(agentChunk("Done.")));
		await frame();
		expect(result.current.messages).toEqual([]);
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Build slice 2", "tool:t1:pending+assistant:Done."]);
		expect(hold(result).replayHeld).toBe(false);
	});

	it("T2: an untagged notify row inside the window commits the history held so far first", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(userChunk("Build slice 2"));
			result.current.enqueueUpdate({
				type: "session_notification",
				sessionId: SID,
				callerSessionId: null,
				severity: null,
				message: "Parent says hi",
				notifyId: "n1",
			} as SessionUpdate);
			result.current.enqueueUpdate(agentChunk("Done."));
		});
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Build slice 2", "notify:Parent says hi"]);
		act(() => release());
		expect(shape(result.current.messages)).toEqual([
			"user:Build slice 2",
			"notify:Parent says hi",
			"assistant:Done.",
		]);
	});

	it("T2: an untagged permission row inside the window commits the history held so far first", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(userChunk("Build slice 2"));
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: SID,
				toolCallId: "p1",
				title: "Run p1",
				status: "pending",
				permissionRequest: { requestId: "r1", options: [], isActive: true },
			} as SessionUpdate);
			result.current.enqueueUpdate(agentChunk("Done."));
		});
		// The queued request's frame flush commits everything held, in arrival order.
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Build slice 2", "tool:p1:pending+assistant:Done."]);
		expect(hold(result).replayHeld).toBe(false);
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Build slice 2", "tool:p1:pending+assistant:Done."]);
	});

	it("T3: a send inside the window lands below the history held so far; later replayed items land at release", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(userChunk("Old prompt"));
			result.current.enqueueUpdate(agentChunk("Old answer."));
		});
		await act(async () => {
			await result.current.sendMessage("hi", { vaultBasePath: "/vault", contextNotes: [], isFirstMessage: false });
		});
		act(() => result.current.enqueueUpdate(tool("t9")));
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Old prompt", "assistant:Old answer.", "user:hi"]);
		act(() => release());
		expect(shape(result.current.messages)).toEqual([
			"user:Old prompt",
			"assistant:Old answer.",
			"user:hi",
			"tool:t9:pending",
		]);
	});

	it("T4: an engine-turn start inside the window (adopt at load settle) finds the history committed and adopts the replayed prompt, no anchor row", () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(r({ type: "user_message_chunk", sessionId: SID, text: "Open turn prompt", messageId: "m1" } as SessionUpdate));
			result.current.enqueueUpdate(tool("t1"));
			result.current.enqueueUpdate({
				type: "engine_turn_effect",
				sessionId: SID,
				effect: "start",
				turnId: "k1",
				startedAt: 1_000,
				promptId: "m1",
			} as SessionUpdate);
		});
		expect(shape(result.current.messages)).toEqual(["user:Open turn prompt", "tool:t1:pending"]);
		expect(result.current.messages[0]?.id).toBe("m1");
		expect(result.current.isSending).toBe(true);
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Open turn prompt", "tool:t1:pending"]);
	});

	it("T6/T14: a local restore during the hold replaces the transcript; later replayed items are dropped; facts follow the record", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(tool("stale")));
		const record: ChatMessage[] = [
			{ id: "u1", role: "user", content: [{ type: "text", text: "Saved prompt" }], timestamp: new Date(0) },
		];
		act(() => result.current.setMessagesFromLocal(record));
		act(() => result.current.enqueueUpdate(agentChunk("late replay")));
		await frame();
		act(() => release());
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Saved prompt"]);
		expect(hold(result).replayHeld).toBe(false);
		expect(hold(result).replayFacts!()).toEqual({ hasConversation: true, hasUserMessage: true });
		// A later untagged update doesn't bring the stale replay back.
		act(() => result.current.enqueueUpdate({ type: "agent_message_chunk", sessionId: SID, text: "live" } as SessionUpdate));
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Saved prompt", "assistant:live"]);
	});

	it("T14 (code review M1): replayed items moved into the queue by a live item, then a local restore before the frame: only the record and the live item show", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		const record: ChatMessage[] = [
			{ id: "u1", role: "user", content: [{ type: "text", text: "Saved prompt" }], timestamp: new Date(0) },
		];
		act(() => {
			result.current.enqueueUpdate(tool("stale"));
			result.current.enqueueUpdate({ type: "agent_message_chunk", sessionId: SID, text: "live" } as SessionUpdate);
			result.current.setMessagesFromLocal(record);
		});
		await frame();
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Saved prompt", "assistant:live"]);
		expect(hold(result).replayHeld).toBe(false);
	});

	it("Stop with history still held (nothing moved yet) commits it; the rest of the replay is held again", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("Old prompt")));
		act(() => result.current.clearPendingUpdates());
		expect(shape(result.current.messages)).toEqual(["user:Old prompt"]);
		act(() => result.current.enqueueUpdate(agentChunk("Old answer.")));
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Old prompt"]);
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Old prompt", "assistant:Old answer."]);
	});

	it("T14: a clear after the restore, still inside the hold, holds and commits later replayed items again", () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.setMessagesFromLocal([]));
		act(() => result.current.clearMessages());
		act(() => result.current.enqueueUpdate(userChunk("Replayed")));
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Replayed"]);
	});

	it("T7: a reset during the hold drops the held items; the release commits nothing", () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("Old chat")));
		act(() => result.current.clearMessages({ retiring: true }));
		expect(hold(result).replayHeld).toBe(false);
		act(() => release());
		expect(result.current.messages).toEqual([]);
		expect(hold(result).replayFacts!()).toEqual({ hasConversation: false, hasUserMessage: false });
	});

	it("T8: Stop during the window keeps the replayed history", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("Old prompt")));
		await act(async () => {
			await result.current.sendMessage("hi", { vaultBasePath: "/vault", contextNotes: [], isFirstMessage: false });
		});
		act(() => {
			result.current.enqueueUpdate(tool("t2"));
			result.current.enqueueUpdate(toolDone("t2"));
		});
		act(() => {
			result.current.clearPendingUpdates();
			result.current.discardPendingTurn(10);
		});
		act(() => release());
		expect(shape(result.current.messages)).toEqual(["user:Old prompt", "user:hi", "tool:t2:completed"]);
	});

	it("T9: held items that render nothing, flushed by an untagged item, leave nothing held", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(info());
			result.current.enqueueUpdate(info());
		});
		expect(hold(result).replayHeld).toBe(true);
		act(() => result.current.enqueueUpdate({ type: "agent_message_chunk", sessionId: SID, text: "live" } as SessionUpdate));
		// Moved into the queue but not committed yet: still reads as held (code review L6).
		expect(hold(result).replayHeld).toBe(true);
		await frame();
		expect(hold(result).replayHeld).toBe(false);
		expect(shape(result.current.messages)).toEqual(["assistant:live"]);
		act(() => release());
	});

	it("T10: overlapping holds commit at the last release; a second call of a release does nothing", () => {
		const { result } = hookFor(fakeClient());
		const a = hold(result).beginReplayHold!();
		const b = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("One")));
		act(() => a());
		act(() => a());
		expect(result.current.messages).toEqual([]);
		act(() => b());
		expect(shape(result.current.messages)).toEqual(["user:One"]);
	});

	it("T13: a queued first send after the release lands below the committed history", async () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => {
			result.current.enqueueUpdate(userChunk("Old prompt"));
			result.current.enqueueUpdate(agentChunk("Old answer."));
		});
		act(() => release());
		await act(async () => {
			await result.current.sendMessage("hi", { vaultBasePath: "/vault", contextNotes: [], isFirstMessage: false });
		});
		expect(shape(result.current.messages)).toEqual(["user:Old prompt", "assistant:Old answer.", "user:hi"]);
	});

	it("facts: a held user chunk is known before the commit renders, and a new hold resets them", () => {
		const { result } = hookFor(fakeClient());
		const release = hold(result).beginReplayHold!();
		act(() => result.current.enqueueUpdate(userChunk("Prompt")));
		expect(hold(result).replayFacts!()).toEqual({ hasConversation: true, hasUserMessage: true });
		act(() => release());
		act(() => result.current.clearMessages());
		const again = hold(result).beginReplayHold!();
		expect(hold(result).replayFacts!()).toEqual({ hasConversation: false, hasUserMessage: false });
		act(() => again());
	});

	it("with no hold open, replayed items still paint per frame (live behavior unchanged)", async () => {
		const { result } = hookFor(fakeClient());
		act(() => result.current.enqueueUpdate(userChunk("Replayed")));
		await frame();
		expect(shape(result.current.messages)).toEqual(["user:Replayed"]);
	});
});
