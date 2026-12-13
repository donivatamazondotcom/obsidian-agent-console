/**
 * Searchable tab list T11: a chat's last-activity time is its last saved
 * TURN (`lastTurnAt`), not its last change.
 *
 * Only the turn-end save (`saveSessionMessages(..., { turnEnded: true })`,
 * passed by ChatPanel when `isSending` goes false) stamps it. A tab rename,
 * an AI title, a context-note save, a fork and a debounced save all write
 * the record and must leave it alone. Records without it (or with junk) fall
 * back to `updatedAt`.
 *
 * Seams (R2/R4): the real useSessionHistory → SessionStore path with a
 * faked settings port; SessionStore's own rename and AI-title writers.
 * Spec: [[Agent Console Type to Filter Tab List]] § Last activity.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSessionHistory } from "../useSessionHistory";
import { SessionStore } from "../../services/session-store";
import { lastActivityOf } from "../../resolvers/tab-search";
import type { ChatSession, SavedSessionInfo } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

const AGENT = "test-agent";
const CWD = "/vault";
const SID = "sess_1";

function makeSettings() {
	let savedSessions: SavedSessionInfo[] = [];
	const api = {
		getSavedSessions: () => savedSessions,
		getSnapshot: () => ({ savedSessions }),
		saveSession: vi.fn(async (info: SavedSessionInfo) => {
			savedSessions = [
				...savedSessions.filter((s) => s.recordId !== info.recordId),
				info,
			];
		}),
		saveSessionMessages: vi.fn(async () => true),
		deleteSessionMessages: vi.fn(async () => true),
		loadSessionMessages: vi.fn(async () => null),
		loadSessionContextNotes: vi.fn(async () => null),
		subscribe: vi.fn(() => () => {}),
		get saved() {
			return savedSessions;
		},
	};
	return api as unknown as ISettingsAccess & typeof api;
}

const TURN: ChatMessage[] = [
	{ id: "u", role: "user", content: [{ type: "text", text: "hello" }], timestamp: new Date() },
	{ id: "a", role: "assistant", content: [{ type: "text", text: "hi" }], timestamp: new Date() },
];

const session = {
	sessionId: SID,
	agentId: AGENT,
	state: "ready",
	authMethods: [],
	capabilities: {},
} as unknown as ChatSession;

function mount(settings = makeSettings()) {
	const hook = renderHook(() =>
		useSessionHistory({
			agentClient: { getLaunchKey: () => null } as unknown as AcpClient,
			session,
			settingsAccess: settings,
			cwd: CWD,
			agentCwd: CWD,
			onSessionLoad: vi.fn(),
		} as Parameters<typeof useSessionHistory>[0]),
	);
	return { hook, settings };
}

async function flush() {
	await act(async () => {
		await new Promise((r) => setTimeout(r, 0));
		await new Promise((r) => setTimeout(r, 0));
	});
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
	vi.useRealTimers();
});

describe("T11 lastTurnAt is written only by the turn-end save", () => {
	it("a turn-end save writes lastTurnAt; later non-turn writes keep it", async () => {
		const { hook, settings } = mount();
		at("2026-11-01T10:00:00.000Z");
		await act(async () => {
			await hook.result.current.saveSessionMessages(SID, TURN, [], undefined, {
				turnEnded: true,
			});
		});
		await flush();
		const record = () => settings.saved.find((s) => s.sessionId === SID);
		expect(record()?.lastTurnAt).toBe("2026-11-01T10:00:00.000Z");

		// Debounced save and a context-note save: plain saveSessionMessages.
		at("2026-11-20T09:00:00.000Z");
		await act(async () => {
			await hook.result.current.saveSessionMessages(SID, TURN);
			await hook.result.current.saveSessionMessages(SID, TURN, [
				{ path: "a.md", name: "a" } as never,
			]);
		});
		await flush();
		expect(record()?.updatedAt).toBe("2026-11-20T09:00:00.000Z");
		expect(record()?.lastTurnAt).toBe("2026-11-01T10:00:00.000Z");

		// AI title and a tab rename go through the store's own writers.
		const store = new SessionStore(settings);
		at("2026-12-01T09:00:00.000Z");
		await store.applySuggestedTitle({
			recordId: record()?.recordId,
			sessionId: SID,
			agentId: AGENT,
			cwd: CWD,
			suggestedTitle: "An AI title",
		});
		await store.renameSession({
			recordId: record()?.recordId,
			sessionId: SID,
			agentId: AGENT,
			cwd: CWD,
			title: "Renamed",
			createIfMissing: false,
		});
		expect(record()?.title).toBe("Renamed");
		expect(record()?.updatedAt).toBe("2026-12-01T09:00:00.000Z");
		expect(record()?.lastTurnAt).toBe("2026-11-01T10:00:00.000Z");
		expect(lastActivityOf(record())).toBe(Date.UTC(2026, 10, 1, 10));

		// The next turn-end save moves it.
		at("2026-12-02T08:00:00.000Z");
		await act(async () => {
			await hook.result.current.saveSessionMessages(SID, TURN, [], undefined, {
				turnEnded: true,
			});
		});
		await flush();
		expect(record()?.lastTurnAt).toBe("2026-12-02T08:00:00.000Z");
	});

	it("a fork's first save (no turn yet) writes no lastTurnAt, so the row shows the fork time", async () => {
		const { hook, settings } = mount();
		at("2026-12-05T12:00:00.000Z");
		await act(async () => {
			// ChatPanel's fork persist: saveSessionMessages with the fork title.
			await hook.result.current.saveSessionMessages(SID, TURN, [], "Fork: hi");
		});
		await flush();
		const r = settings.saved[0];
		expect(r.title).toBe("Fork: hi");
		expect("lastTurnAt" in r).toBe(false);
		expect(lastActivityOf(r)).toBe(Date.UTC(2026, 11, 5, 12));
	});

	it("an unparseable lastTurnAt falls back to updatedAt", () => {
		expect(
			lastActivityOf({ lastTurnAt: "not a date", updatedAt: "2026-03-01T00:00:00.000Z" }),
		).toBe(Date.UTC(2026, 2, 1));
	});
});
