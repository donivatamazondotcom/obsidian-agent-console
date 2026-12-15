/**
 * Agent-Spawned Sessions b3, commit 8: opening a helper that isn't live
 * (§2 "Opening a helper that isn't live", T31b, T31e).
 *
 * - `decideNotLiveHelperOpen`: a record with `helperOf` that is stale opens
 *   as a load from the engine; any other record is an ordinary restore.
 * - `planRestorePayload`: the load-from-engine open mounts with an empty
 *   transcript and the record's messages held as the fallback.
 * - `decideProcessHold`: the `helperLoad` open flag holds a background tab
 *   so it acquires at once, beside the `fresh` and fork rules.
 * - `reconnectExistingSession` with `helperRecordLoad`: the replay renders
 *   (never suppressed), `helperStale` is noted before the load, an empty
 *   replay with held messages is the I264 `empty` failure, and every
 *   failure puts the record's transcript on screen before the fallback.
 *
 * Seams: the resolvers, ChatView's payload planner, and the reconnect flow
 * ChatPanel's lazy owner calls, with only the ACP client port faked (R2,
 * R4). Assertions are on the result and what the UI is told (R3).
 * Literals only (R5).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §2.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import {
	reconnectExistingSession,
	type ReconnectClientPort,
} from "../loadExistingSessionFlow";
import { decideNotLiveHelperOpen } from "../../resolvers/helper-tab";
import { decideProcessHold } from "../../resolvers/process-hold";
import { planRestorePayload } from "../../ui/ChatView";
import { NO_AGENT_CAPABILITIES, type SessionResult } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const HELD = [
	{ id: "m1", role: "user", content: [{ type: "text", text: "Look into it" }] },
	{ id: "m2", role: "assistant", content: [{ type: "text", text: "Working" }] },
] as unknown as ChatMessage[];

function client(opts: { replayed?: number; fail?: boolean; log?: string[] }): ReconnectClientPort {
	return {
		isInitialized: () => true,
		getInitializeResult: () => ({
			capabilities: { ...NO_AGENT_CAPABILITIES, restoresViaLoad: true, restoresViaResume: true },
			kiroEngine: "v3",
		}),
		loadSession: vi.fn(async (sid: string): Promise<SessionResult> => {
			opts.log?.push("load");
			if (opts.fail) throw new Error("Session not found");
			return { sessionId: sid, replayedConversationUpdates: opts.replayed ?? 0 };
		}),
		resumeSession: vi.fn(async (sid: string) => ({ sessionId: sid })),
	};
}

async function open(
	c: ReconnectClientPort,
	held: ChatMessage[],
	log: string[] = [],
	initialize: () => Promise<void> = async () => {},
) {
	const onLoaded = vi.fn();
	const setIgnoreUpdates = vi.fn();
	const showRecord = vi.fn((messages: ChatMessage[]) => log.push(`show ${messages.length}`));
	const result = await reconnectExistingSession({
		sessionId: "H",
		cwd: "/vault",
		client: c,
		initialize,
		haveLocalHistory: () => false,
		onLoaded,
		setIgnoreUpdates,
		storedEngine: "v3",
		helperRecordLoad: {
			held,
			onReplayStart: () => log.push("note"),
			showRecord,
		},
	});
	return { result, onLoaded, setIgnoreUpdates, showRecord, log };
}

describe("decideNotLiveHelperOpen", () => {
	it("a stale helper record loads from the engine", () => {
		expect(decideNotLiveHelperOpen({ helperOf: "P", stale: true })).toEqual({ kind: "load-from-engine" });
	});
	it("a synced helper record is an ordinary restore with the record on screen", () => {
		expect(decideNotLiveHelperOpen({ helperOf: "P", stale: false })).toEqual({ kind: "ordinary" });
	});
	it("a record that isn't a helper's is an ordinary restore", () => {
		expect(decideNotLiveHelperOpen({ helperOf: undefined, stale: false })).toEqual({ kind: "ordinary" });
	});
});

describe("planRestorePayload (the open payload)", () => {
	it("a stale helper record mounts empty with its messages held", () => {
		expect(
			planRestorePayload({
				sessionId: "H",
				messages: HELD,
				contextNotes: [],
				record: { helperOf: "P", helperStale: 3, helperSynced: 2 },
			}),
		).toEqual({ sessionId: "H", messages: [], contextNotes: [], helperLoad: { held: HELD } });
	});
	it("a synced helper record restores its messages on screen", () => {
		expect(
			planRestorePayload({
				sessionId: "H",
				messages: HELD,
				contextNotes: [],
				record: { helperOf: "P", helperStale: 2, helperSynced: 2 },
			}),
		).toEqual({ sessionId: "H", messages: HELD, contextNotes: [] });
	});
	it("an ordinary record restores as before", () => {
		expect(
			planRestorePayload({ sessionId: "S", messages: HELD, contextNotes: [], record: {} }),
		).toEqual({ sessionId: "S", messages: HELD, contextNotes: [] });
	});
});

describe("decideProcessHold: the helperLoad open flag", () => {
	it("holds a background restored tab opened to load a helper", () => {
		expect(
			decideProcessHold({
				isActive: false,
				origin: "restored",
				hasForkSource: false,
				helperLoad: true,
				liveSession: false,
				idleMs: 0,
				busy: [],
			}),
		).toEqual({ kind: "hold", reason: "helper-load" });
	});
	it("a background restored tab without the flag still defers", () => {
		expect(
			decideProcessHold({
				isActive: false,
				origin: "restored",
				hasForkSource: false,
				liveSession: false,
				idleMs: 0,
				busy: [],
			}),
		).toEqual({ kind: "defer", reason: "background-restored" });
	});
});

describe("reconnectExistingSession with helperRecordLoad (T31b)", () => {
	it("a replay with conversation renders: noted before the load, never suppressed, never resumed", async () => {
		const c = client({ replayed: 4 });
		const log: string[] = [];
		(c.loadSession as ReturnType<typeof vi.fn>).mockImplementation(async (sid: string) => {
			log.push("load");
			return { sessionId: sid, replayedConversationUpdates: 4 };
		});
		const { result, onLoaded, setIgnoreUpdates, showRecord } = await open(c, HELD, log);
		expect(result).toEqual({ ok: true, sessionId: "H" });
		expect(log).toEqual(["note", "load"]);
		expect(onLoaded).toHaveBeenCalledTimes(1);
		expect(setIgnoreUpdates).not.toHaveBeenCalledWith(true);
		expect(c.resumeSession).not.toHaveBeenCalled();
		expect(showRecord).not.toHaveBeenCalled();
	});

	it("an empty replay with held messages is the empty failure, and the record goes on screen", async () => {
		const { result, onLoaded, showRecord } = await open(client({ replayed: 0 }), HELD);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.failure).toBe("empty");
		expect(onLoaded).not.toHaveBeenCalled();
		expect(showRecord).toHaveBeenCalledWith(HELD);
	});

	it("an empty replay with no held messages loads (an empty helper chat)", async () => {
		const { result, showRecord } = await open(client({ replayed: 0 }), []);
		expect(result).toEqual({ ok: true, sessionId: "H" });
		expect(showRecord).not.toHaveBeenCalled();
	});

	it("a failed load puts the record on screen before the fallback", async () => {
		const { result, showRecord } = await open(client({ fail: true }), HELD);
		expect(result.ok).toBe(false);
		expect(showRecord).toHaveBeenCalledWith(HELD);
	});

	it("an initialize that fails puts the record on screen", async () => {
		const stopped = { ...client({ replayed: 4 }), isInitialized: () => false };
		const { result, showRecord } = await open(stopped, HELD, [], async () => {
			throw new Error("spawn failed");
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.failure).toBe("initialize");
		expect(showRecord).toHaveBeenCalledWith(HELD);
	});
});
