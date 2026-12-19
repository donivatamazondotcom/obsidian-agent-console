/**
 * Agent-Spawned Sessions b3, commit 6, the hook seams of the on-demand open
 * (§2 steps 3–4, When the record is replaced, failed load).
 *
 * - `reconnectExistingSession` on a client attached for a load: the tab's
 *   transcript is cleared and the replay start noted before `session/load`
 *   (a retry shows only the replay); any load error is the attached failure,
 *   never a fallback to a new session.
 * - `useLazySession`: after a failed attached load, a keystroke retries the
 *   load on the kept helper ID (T28e keystroke half).
 * - `useSessionHistory.noteReplayStale`: a save for the noted session passes
 *   the noted `helperStale` value, so `helperSynced` rises to it; a save for
 *   another session passes none (T31d store half is commit 2's).
 *
 * Seams (R2): the public reconnect function, the `useLazySession` and
 * `useSessionHistory` hook APIs. Only the client port and the settings port
 * are faked (R4); the real SessionStore runs.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §2.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { reconnectExistingSession, type ReconnectClientPort } from "../loadExistingSessionFlow";
import { useLazySession, type UseLazySessionOptions } from "../useLazySession";
import { useSessionHistory } from "../useSessionHistory";
import type { ISettingsAccess } from "../../services/settings-service";
import type { AcpClient } from "../../acp/acp-client";
import type { ChatSession, SavedSessionInfo } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

function loadPort(load: (id: string) => Promise<unknown>, order: string[]) {
	return {
		isInitialized: () => true,
		isAttached: () => true,
		isAttachedForLoad: () => true,
		getInitializeResult: () => ({ capabilities: {} as never, kiroEngine: "v3" as const }),
		loadSession: vi.fn(async (id: string) => {
			order.push("load");
			return load(id);
		}),
		resumeSession: vi.fn(),
	} as unknown as ReconnectClientPort;
}

describe("reconnectExistingSession on a client attached for a load (§2 step 4)", () => {
	it("starts the replay (clear + note) before session/load", async () => {
		const order: string[] = [];
		const client = loadPort(async (id) => ({ sessionId: id, replayedConversationUpdates: 2 }), order);
		const result = await reconnectExistingSession({
			sessionId: "H",
			cwd: "/v",
			client,
			initialize: vi.fn(),
			haveLocalHistory: () => true,
			onLoaded: vi.fn(),
			setIgnoreUpdates: vi.fn(),
			onAttachedReplay: () => order.push("replay-start"),
		});
		expect(result).toEqual({ ok: true, sessionId: "H" });
		expect(order).toEqual(["replay-start", "load"]);
	});

	it("an adopt-mode attached client starts no replay", async () => {
		const order: string[] = [];
		const client = {
			...loadPort(async (id) => ({ sessionId: id }), order),
			isAttachedForLoad: () => false,
		} as unknown as ReconnectClientPort;
		await reconnectExistingSession({
			sessionId: "H",
			cwd: "/v",
			client,
			initialize: vi.fn(),
			haveLocalHistory: () => true,
			onLoaded: vi.fn(),
			setIgnoreUpdates: vi.fn(),
			onAttachedReplay: () => order.push("replay-start"),
		});
		expect(order).toEqual(["load"]);
	});

	it("any session/load error on an attached client is the attached failure (no fallback)", async () => {
		const client = loadPort(async () => {
			throw new Error("Session not found");
		}, []);
		const result = await reconnectExistingSession({
			sessionId: "H",
			cwd: "/v",
			client,
			initialize: vi.fn(),
			haveLocalHistory: () => false,
			onLoaded: vi.fn(),
			setIgnoreUpdates: vi.fn(),
		});
		expect(result.ok).toBe(false);
		expect(!result.ok && result.failure).toBe("attached");
	});
});

describe("useLazySession: a keystroke retries a failed attached load (T28e)", () => {
	it("after the attached failure, typing loads the kept helper ID again; no new session", async () => {
		vi.useFakeTimers();
		try {
			const port = {
				isAttached: () => true,
				getEpoch: () => 1,
				deliverAdoptQueue: vi.fn(async () => ({ delivered: true, dropped: 0 })),
			};
			const loadExistingSession = vi
				.fn()
				.mockResolvedValueOnce({ ok: false, error: new Error("x"), failure: "attached" })
				.mockImplementation(async (id: string) => ({ ok: true, sessionId: id }));
			const onAttachedFailure = vi.fn();
			const options: UseLazySessionOptions = {
				acquireNewSession: vi.fn().mockResolvedValue({ ok: true, sessionId: "own" }),
				loadExistingSession,
				sendPrompt: vi.fn().mockResolvedValue(undefined),
				attached: port,
				onAttachedFailure,
			};
			const { result } = renderHook((p: UseLazySessionOptions) => useLazySession(p), {
				initialProps: options,
			});
			await act(async () => {
				await result.current.adoptNow("H");
			});
			expect(onAttachedFailure).toHaveBeenCalledTimes(1);
			act(() => result.current.onComposerChange("h"));
			await act(async () => {
				await vi.runAllTimersAsync();
			});
			expect(loadExistingSession).toHaveBeenCalledTimes(2);
			expect(loadExistingSession).toHaveBeenLastCalledWith("H", expect.any(Function));
			expect(options.acquireNewSession).not.toHaveBeenCalled();
			expect(result.current.sessionId).toBe("H");
		} finally {
			vi.useRealTimers();
		}
	});
});

function makeSettings(initial: SavedSessionInfo[]) {
	let savedSessions = initial;
	const api = {
		getSavedSessions: () => savedSessions,
		getSnapshot: () => ({ savedSessions }),
		saveSession: vi.fn(async (info: SavedSessionInfo) => {
			savedSessions = [...savedSessions.filter((s) => s.recordId !== info.recordId), info];
		}),
		saveSessionMessages: vi.fn(async () => true),
		loadSessionMessages: vi.fn(async () => null),
		loadSessionContextNotes: vi.fn(async () => null),
		subscribe: vi.fn(() => () => {}),
		get saved() {
			return savedSessions;
		},
	};
	return api as unknown as ISettingsAccess & typeof api;
}

const session = {
	sessionId: "H",
	agentId: "kiro",
	state: "ready",
	authMethods: [],
	capabilities: {
		listsSessions: false,
		restoresViaLoad: true,
		restoresViaResume: false,
		forks: false,
		closesSessions: false,
		reportsModels: false,
	},
} as unknown as ChatSession;

const msgs: ChatMessage[] = [
	{ id: "u", role: "user", content: [{ type: "text", text: "task" }], timestamp: new Date() },
];

describe("useSessionHistory.noteReplayStale (§2 When the record is replaced)", () => {
	function mount(record: SavedSessionInfo) {
		const settings = makeSettings([record]);
		const hook = renderHook(() =>
			useSessionHistory({
				agentClient: { getLaunchKey: () => null } as unknown as AcpClient,
				session,
				settingsAccess: settings,
				cwd: "/vault",
				agentCwd: "/vault",
				onSessionLoad: vi.fn(),
				restoredSessionId: record.sessionId,
				restoredRecordId: record.recordId,
			} as Parameters<typeof useSessionHistory>[0]),
		);
		return { hook, settings };
	}
	const helperRecord: SavedSessionInfo = {
		recordId: "rec-H",
		sessionId: "H",
		agentId: "kiro",
		cwd: "/vault",
		title: "Helper",
		createdAt: "2026-12-14T00:00:00Z",
		updatedAt: "2026-12-14T00:00:00Z",
		helperOf: "P",
		helperStale: 3,
		helperSynced: 1,
	};

	it("a save for the noted session raises helperSynced to the noted value", async () => {
		const { hook, settings } = mount(helperRecord);
		act(() => hook.result.current.noteReplayStale("H", 2));
		await act(async () => {
			await hook.result.current.saveSessionMessages("H", msgs);
			await new Promise((r) => setTimeout(r, 0));
		});
		const rec = settings.saved.find((s) => s.recordId === "rec-H");
		expect(rec?.helperSynced).toBe(2);
		expect(rec?.helperStale).toBe(3);
	});

	it("without a note, or for another session, helperSynced is unchanged", async () => {
		const { hook, settings } = mount(helperRecord);
		await act(async () => {
			await hook.result.current.saveSessionMessages("H", msgs);
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(settings.saved.find((s) => s.recordId === "rec-H")?.helperSynced).toBe(1);
		act(() => hook.result.current.noteReplayStale("OTHER", 3));
		await act(async () => {
			await hook.result.current.saveSessionMessages("H", msgs);
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(settings.saved.find((s) => s.recordId === "rec-H")?.helperSynced).toBe(1);
	});
});
