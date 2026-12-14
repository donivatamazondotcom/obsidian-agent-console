/**
 * I269 — one chat keeps one history record across every fallback
 * ([[I269 A fallback leaves two history entries for one chat]]).
 *
 * Before the fix, `savedSessions` records were keyed by the agent's session
 * id. A fallback mints a new agent id, so the next turn save found no record
 * and created a second one, titled from the transcript's first message.
 *
 * Seams (R2):
 * - `useLazySession`: the real acquisition owner. Its fallback report is
 *   wired the way ChatPanel wires it (rebind the record, then arm the
 *   carry-over, which the I246/I265 suites cover).
 * - `useSessionHistory`: the real hook every tab save goes through.
 * - `SessionStore` + `SessionStorage`: the real single writer and the real
 *   store. Only the Obsidian vault adapter and the settings snapshot are
 *   in-memory fakes (R4).
 *
 * Assertions are on the persisted `savedSessions` array, the message files on
 * disk and the history list the modal renders (R3). Expected values are
 * literals (R5).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, useRef } from "react";

import { useLazySession, type UseLazySessionOptions } from "../useLazySession";
import { reloadResultToAcquisition } from "../reloadSessionFlow";
import { useSessionHistory } from "../useSessionHistory";
import { SessionStorage } from "../../services/session-storage";
import { SessionStore } from "../../services/session-store";
import type { ISettingsAccess } from "../../services/settings-service";
import type { AcpClient } from "../../acp/acp-client";
import type { ChatSession, SavedSessionInfo } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";
import {
	applyRecordIdReport,
	buildTabIdentitySignature,
	resolveRecordIdForSave,
} from "../../services/session-helpers";
import type { AgentClientPluginSettings } from "../../plugin";
import { runChatLinkCopy } from "../../services/chat-link-copy";
import { useOpenChatBridge } from "../useOpenChatBridge";
import { useTabManager } from "../useTabManager";
import { deriveChatTarget } from "../../resolvers/chat-target";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function msg(role: "user" | "assistant", text: string, id: string): ChatMessage {
	return {
		id,
		role,
		content: [{ type: "text", text }],
		timestamp: new Date("2026-11-02T10:00:00Z"),
	};
}

const REMEMBER_7: ChatMessage[] = [
	msg("user", "Remember the number 7.", "u1"),
	msg("assistant", "Got it, I will remember 7.", "a1"),
];
const AFTER_FALLBACK: ChatMessage[] = [
	...REMEMBER_7,
	msg("user", "What number did I ask you to remember?", "u2"),
	msg("assistant", "7.", "a2"),
];
const OTHER_CHAT: ChatMessage[] = [
	msg("user", "Plan the Q3 offsite.", "o1"),
	msg("assistant", "Sure.", "o2"),
];

const SESSIONS_DIR = ".obsidian/plugins/agent-console/sessions";
const fileOf = (id: string) => `${SESSIONS_DIR}/${id}.json`;

/** A migrated (pre-I269) record: its record id is its first agent id. */
const ORIGINAL: SavedSessionInfo = {
	recordId: "sess-x",
	sessionId: "sess-x",
	agentId: "kiro",
	cwd: "/vault",
	title: "Number memory test",
	createdAt: "2026-11-02T09:00:00.000Z",
	updatedAt: "2026-11-02T09:05:00.000Z",
};

// ---------------------------------------------------------------------------
// Real store over an in-memory vault + settings snapshot
// ---------------------------------------------------------------------------

function makeStore(seed: SavedSessionInfo[] = []) {
	const files = new Map<string, string>();
	/** Paths whose writes fail (every retry). */
	const failWrites = new Set<string>();
	/** Writes to any path that fail next (Chat ID T24). */
	let failNext = 0;
	let state = {
		savedSessions: seed,
	} as unknown as AgentClientPluginSettings;
	const adapter = {
		exists: vi.fn(async (p: string) => files.has(p) || p === SESSIONS_DIR),
		mkdir: vi.fn(async () => {}),
		read: vi.fn(async (p: string) => {
			const v = files.get(p);
			if (v === undefined) throw new Error(`ENOENT ${p}`);
			return v;
		}),
		write: vi.fn(async (p: string, data: string) => {
			if (failWrites.has(p)) throw new Error(`EIO ${p}`);
			if (failNext > 0) {
				failNext--;
				throw new Error(`EIO ${p}`);
			}
			files.set(p, data);
		}),
		remove: vi.fn(async (p: string) => {
			files.delete(p);
		}),
		// I202: deletes move the transcript to the trash.
		trashSystem: vi.fn(async (p: string) => (files.delete(p), true)),
		trashLocal: vi.fn(async (p: string) => {
			files.delete(p);
		}),
	};
	const plugin = {
		app: { vault: { configDir: ".obsidian", adapter } },
		manifest: { id: "agent-console" },
	} as unknown as AgentClientPlugin;
	const snapshotAccess = {
		getSnapshot: () => state,
		updateSettings: async (u: Partial<AgentClientPluginSettings>) => {
			state = { ...state, ...u };
		},
	};
	const storage = new SessionStorage(plugin, snapshotAccess);
	/** When > 0, metadata writes are dropped (a quit before they land). */
	let dropMetadataWrites = 0;
	const facade = {
		getSnapshot: () => state,
		updateSettings: snapshotAccess.updateSettings,
		subscribe: () => () => {},
		getSavedSessions: (agentId?: string, cwd?: string) =>
			storage.getSavedSessions(agentId, cwd),
		saveSession: async (info: SavedSessionInfo) => {
			if (dropMetadataWrites > 0) {
				dropMetadataWrites--;
				return;
			}
			await storage.saveSession(info);
		},
		deleteSession: (id: string) => storage.deleteSession(id),
		deleteSessionMessages: (id: string) => storage.deleteSessionMessages(id),
		saveSessionMessages: (
			...args: Parameters<SessionStorage["saveSessionMessages"]>
		) => storage.saveSessionMessages(...args),
		loadSessionMessages: (sessionId: string, recordId?: string | null) =>
			(
				storage.loadSessionMessages as (
					s: string,
					r?: string | null,
				) => Promise<ChatMessage[] | null>
			)(sessionId, recordId),
		loadSessionContextNotes: (sessionId: string, recordId?: string | null) =>
			(
				storage.loadSessionContextNotes as (
					s: string,
					r?: string | null,
				) => Promise<unknown>
			)(sessionId, recordId),
	} as Record<string, unknown>;
	facade.sessionStore = new SessionStore(
		facade as unknown as ConstructorParameters<typeof SessionStore>[0],
	);
	return {
		settings: facade as unknown as ISettingsAccess,
		storage,
		files,
		records: () => state.savedSessions,
		setRecords: (r: SavedSessionInfo[]) => {
			state = { ...state, savedSessions: r };
		},
		dropNextMetadataWrite: () => {
			dropMetadataWrites = 1;
		},
		failWritesTo: (id: string) => failWrites.add(fileOf(id)),
		failNextWrites: (n: number) => {
			failNext = n;
		},
		messagesIn: (id: string): number | null => {
			const raw = files.get(fileOf(id));
			return raw ? (JSON.parse(raw) as { messages: unknown[] }).messages.length : null;
		},
	};
}

type Store = ReturnType<typeof makeStore>;

async function settle() {
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

// ---------------------------------------------------------------------------
// One tab: the lazy owner + the history hook, wired as ChatPanel wires them
// ---------------------------------------------------------------------------

type HistoryWithBinding = ReturnType<typeof useSessionHistory> & {
	rebindRecord?: (sessionId: string, kiroEngine?: "v2" | "v3") => void;
	resetRecordBinding?: () => void;
	getRecordId?: () => string | null;
};

function mountTab(
	store: Store,
	opts: {
		restoredSessionId?: string;
		restoredRecordId?: string | null;
		agentId?: string;
		lazy?: Partial<UseLazySessionOptions>;
		/** Every record-binding report the tab makes to ChatView. */
		reports?: Array<string | null>;
		/** Each report as it happens (Chat ID: fed to a panel's maps). */
		onReport?: (id: string | null) => void;
		/**
		 * Wire the restore-failure inputs as ChatPanel does (I282): a local
		 * record is the tab's binding; nothing is on screen.
		 */
		restoreFailureInputs?: boolean;
		/**
		 * A history fork tab, wired as ChatView + ChatPanel wire one: no
		 * restored ids, `forkFromSessionId` set, and the branch persisted
		 * through the history hook right after it's created.
		 */
		fork?: { from: string; branchId: string; seed: ChatMessage[]; title: string };
		/** Mount under React StrictMode, which replays mount effects. */
		strict?: boolean;
	} = {},
) {
	const agentId = opts.agentId ?? "kiro";
	return renderHook(() => {
		const historyRef = useRef<HistoryWithBinding | null>(null);
		const lazy = useLazySession({
			acquireNewSession: vi
				.fn()
				.mockResolvedValue({ ok: true, sessionId: "new-1" }),
			loadExistingSession: vi.fn().mockResolvedValue({
				ok: true,
				sessionId: opts.restoredSessionId ?? "loaded-1",
			}),
			sendPrompt: vi.fn().mockResolvedValue(undefined),
			debounceMs: 0,
			restoredSessionId: opts.restoredSessionId,
			...(opts.restoreFailureInputs
				? {
						hasLocalRecord: () =>
							(historyRef.current?.getRecordId?.() ?? null) !== null,
						haveLocalHistory: () => false,
					}
				: {}),
			...(opts.fork
				? {
						forkFromSessionId: opts.fork.from,
						forkExistingSession: async () => {
							const f = opts.fork!;
							void historyRef.current?.saveSessionMessages(
								f.branchId,
								f.seed,
								undefined,
								f.title,
							);
							return { ok: true, sessionId: f.branchId, lossy: true };
						},
					}
				: {}),
			...opts.lazy,
			// ChatPanel: rebind the record to the new agent session, then arm
			// the carry-over (covered by the I246 / I265 suites).
			onSessionFallback: ((_reason: unknown, sessionId?: string) => {
				if (sessionId) historyRef.current?.rebindRecord?.(sessionId);
			}) as UseLazySessionOptions["onSessionFallback"],
			onReset: () => historyRef.current?.resetRecordBinding?.(),
		});
		const session = {
			sessionId: lazy.sessionId,
			agentId,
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
		const history = useSessionHistory({
			agentClient: { getLaunchKey: () => null } as unknown as AcpClient,
			session,
			settingsAccess: store.settings,
			agentCwd: "/vault",
			onSessionLoad: vi.fn(),
			restoredSessionId: opts.restoredSessionId ?? null,
			restoredRecordId: opts.restoredRecordId ?? null,
			onRecordIdChange: (id: string | null) => {
				opts.reports?.push(id);
				opts.onReport?.(id);
			},
		} as Parameters<typeof useSessionHistory>[0]) as HistoryWithBinding;
		historyRef.current = history;
		return { lazy, history };
	}, opts.strict ? { wrapper: StrictMode } : undefined);
}

type Tab = ReturnType<typeof mountTab>;

async function send(tab: Tab, text: string) {
	await act(async () => {
		tab.result.current.lazy.onSendClick(text);
	});
	await waitFor(() => expect(tab.result.current.lazy.state).toBe("ready"));
}

async function turnSave(
	tab: Tab,
	messages: ChatMessage[],
	suggestedTitle?: string,
) {
	await act(async () => {
		const sid = tab.result.current.lazy.sessionId;
		if (!sid) throw new Error("no live session to save");
		await tab.result.current.history.saveSessionMessages(
			sid,
			messages,
			undefined,
			suggestedTitle,
		);
		await settle();
	});
}

/** What the tab writes to `perLeafTabStates` (sessionId + recordId). */
function persistedTab(tab: Tab) {
	return {
		sessionId: tab.result.current.lazy.sessionId,
		recordId: tab.result.current.history.getRecordId?.() ?? null,
	};
}

/** Restored tab whose load fails, so it falls back to a new session. */
function failingLoad(reason?: "engine-changed") {
	return vi.fn().mockResolvedValue({
		ok: false,
		error: new Error("Session not found"),
		...(reason ? { fallbackReason: reason } : {}),
	});
}

/** The full I269 contract after one fallback on the original record. */
async function expectOneRecordAfterFallback(store: Store, newId: string) {
	const records = store.records();
	expect(records).toHaveLength(1);
	expect(records[0]).toMatchObject({
		recordId: "sess-x",
		sessionId: newId,
		title: "Number memory test",
		agentId: "kiro",
		cwd: "/vault",
	});
	// The transcript lives under the record id.
	expect(store.messagesIn("sess-x")).toBe(4);
	expect(store.messagesIn(newId)).toBeNull();
}

async function seededStore() {
	const store = makeStore([ORIGINAL]);
	await store.storage.saveSessionMessages("sess-x", "kiro", REMEMBER_7);
	return store;
}

// ---------------------------------------------------------------------------
// 1. Every fallback path keeps one record
// ---------------------------------------------------------------------------

describe("I269 — a fallback keeps one history record", () => {
	it("failed load: one record, original title, new session id, restores after restart", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: { loadExistingSession: failingLoad() },
		});
		await send(tab, "What number did I ask you to remember?");
		await turnSave(tab, AFTER_FALLBACK);
		await expectOneRecordAfterFallback(store, "new-1");

		// Restart: the tab restores from what it persisted.
		const saved = persistedTab(tab);
		expect(saved).toEqual({ sessionId: "new-1", recordId: "sess-x" });
		const restored = await store.settings.loadSessionMessages(
			saved.sessionId!,
			saved.recordId,
		);
		expect(restored?.map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2"]);

		// The history list (what the modal renders) has one row.
		const reopened = mountTab(store, {
			restoredSessionId: saved.sessionId!,
			restoredRecordId: saved.recordId,
		});
		await act(async () => {
			await reopened.result.current.history.fetchSessions("local");
		});
		expect(
			reopened.result.current.history.sessions.map((s) => s.title),
		).toEqual(["Number memory test"]);
	});

	it("engine change: one record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: { loadExistingSession: failingLoad("engine-changed") },
		});
		await send(tab, "What number did I ask you to remember?");
		await turnSave(tab, AFTER_FALLBACK);
		await expectOneRecordAfterFallback(store, "new-1");
	});

	it("empty load (I264, reported as a failed load): one record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: {
				loadExistingSession: vi.fn().mockResolvedValue({
					ok: false,
					error: new Error("Empty load"),
				}),
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "empty-new" }),
			},
		});
		await send(tab, "What number did I ask you to remember?");
		await turnSave(tab, AFTER_FALLBACK);
		await expectOneRecordAfterFallback(store, "empty-new");
	});

	it("soft reload that starts fresh: one record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, { restoredSessionId: "sess-x" });
		await send(tab, "hi");
		expect(tab.result.current.lazy.sessionId).toBe("sess-x");
		await act(async () => {
			await tab.result.current.lazy.reloadNow(async () =>
				reloadResultToAcquisition({
					resumed: false,
					reason: "resume-failed",
					sessionId: "fresh-2",
				}),
			);
		});
		await turnSave(tab, AFTER_FALLBACK);
		await expectOneRecordAfterFallback(store, "fresh-2");
	});

	it("I280: a retry after the fallback's own new session failed rebinds the one record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: {
				loadExistingSession: failingLoad(),
				acquireNewSession: vi
					.fn()
					.mockResolvedValueOnce({
						ok: false,
						error: new Error("Session creation failed"),
					})
					.mockResolvedValue({ ok: true, sessionId: "new-1" }),
			},
		});
		await act(async () => {
			tab.result.current.lazy.onSendClick("What number did I ask you to remember?");
		});
		await settle();
		expect(tab.result.current.lazy.state).toBe("error");

		await send(tab, "What number did I ask you to remember?");
		await settle();
		// Rebound before any turn save: the record follows the chat.
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]?.sessionId).toBe("new-1");

		await turnSave(tab, AFTER_FALLBACK);
		await expectOneRecordAfterFallback(store, "new-1");
	});

	it("quit after the fallback, before any send: the tab still restores", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: { loadExistingSession: failingLoad() },
		});
		await send(tab, "What number did I ask you to remember?");
		await settle();
		// No turn save. The tab persisted the new id.
		const saved = persistedTab(tab);
		expect(saved.sessionId).toBe("new-1");
		const restored = await store.settings.loadSessionMessages(
			saved.sessionId!,
			saved.recordId,
		);
		expect(restored?.map((m) => m.id)).toEqual(["u1", "a1"]);
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]?.sessionId).toBe("new-1");
	});
});

// ---------------------------------------------------------------------------
// 2. Paths that must not merge or move records
// ---------------------------------------------------------------------------

describe("I269 — negative and guard cases", () => {
	it("a real load keeps one record and its id", async () => {
		const store = await seededStore();
		const tab = mountTab(store, { restoredSessionId: "sess-x" });
		await send(tab, "What number did I ask you to remember?");
		await turnSave(tab, AFTER_FALLBACK);
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]).toMatchObject({
			recordId: "sess-x",
			sessionId: "sess-x",
			title: "Number memory test",
		});
	});

	it("New chat after a restore starts a new record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "chat-2" }),
			},
		});
		await send(tab, "hi");
		act(() => tab.result.current.lazy.reset());
		await send(tab, "Plan the Q3 offsite.");
		await turnSave(tab, OTHER_CHAT);
		const records = store.records();
		expect(records).toHaveLength(2);
		const original = records.find((r) => r.sessionId === "sess-x");
		const fresh = records.find((r) => r.sessionId === "chat-2");
		expect(original?.title).toBe("Number memory test");
		expect(fresh?.title).toBe("Plan the Q3 offsite.");
		expect(fresh?.recordId).not.toBe("sess-x");
		expect(store.messagesIn("sess-x")).toBe(2);
	});

	it("regression guard: a local fork gets exactly one record of its own", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "fork-1" }),
			},
		});
		await send(tab, "x");
		// forkExistingSession's eager persist, then the turn save.
		await turnSave(tab, REMEMBER_7, "Fork: Number memory test");
		act(() => tab.result.current.history.rebindRecord?.("fork-1"));
		await turnSave(tab, AFTER_FALLBACK);
		const records = store.records();
		expect(records).toHaveLength(2);
		expect(records.find((r) => r.sessionId === "sess-x")?.title).toBe(
			"Number memory test",
		);
		expect(records.find((r) => r.sessionId === "fork-1")?.title).toBe(
			"Fork: Number memory test",
		);
		expect(store.messagesIn("sess-x")).toBe(2);
	});
});

// ---------------------------------------------------------------------------
// 3. Cases added by the design review
// ---------------------------------------------------------------------------

describe("I269 — design-review cases", () => {
	it("H1: the abandoned agent id restored in a second tab never shares the record", async () => {
		const store = await seededStore();
		const first = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: { loadExistingSession: failingLoad() },
		});
		await send(first, "What number did I ask you to remember?");
		await turnSave(first, AFTER_FALLBACK);

		// The agent still lists sess-x; the user opens it in a new tab.
		expect(await store.settings.loadSessionMessages("sess-x")).toBeNull();
		const second = mountTab(store, { restoredSessionId: "sess-x" });
		await send(second, "Plan the Q3 offsite.");
		await turnSave(second, OTHER_CHAT);

		const records = store.records();
		expect(records).toHaveLength(2);
		const a = records.find((r) => r.recordId === "sess-x");
		expect(a?.sessionId).toBe("new-1");
		expect(store.messagesIn("sess-x")).toBe(4);
		const b = records.find((r) => r.sessionId === "sess-x");
		expect(b?.recordId).not.toBe("sess-x");
	});

	it("H2: the message file lands but the record write is lost; the tab still restores", async () => {
		const store = makeStore();
		const tab = mountTab(store, {
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		store.dropNextMetadataWrite();
		await turnSave(tab, REMEMBER_7);
		expect(store.records()).toHaveLength(0);
		const saved = persistedTab(tab);
		expect(saved.recordId).toBeTruthy();

		const reopened = mountTab(store, {
			restoredSessionId: saved.sessionId!,
			restoredRecordId: saved.recordId,
		});
		const restored = await store.settings.loadSessionMessages(
			saved.sessionId!,
			saved.recordId,
		);
		expect(restored?.map((m) => m.id)).toEqual(["u1", "a1"]);
		await send(reopened, "What number?");
		await turnSave(reopened, AFTER_FALLBACK);
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]?.recordId).toBe(saved.recordId);
	});

	it("H2: a restart after a rebind but before the tab-state save still restores", async () => {
		const store = makeStore();
		const first = mountTab(store, {
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(first, "Remember the number 7.");
		await turnSave(first, REMEMBER_7);
		const before = persistedTab(first);

		// Restored, the load fails, the record is rebound to f-1 ...
		const second = mountTab(store, {
			restoredSessionId: before.sessionId!,
			restoredRecordId: before.recordId,
			lazy: {
				loadExistingSession: failingLoad(),
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "f-1" }),
			},
		});
		await send(second, "What number?");
		await settle();
		expect(store.records()[0]?.sessionId).toBe("f-1");

		// ... and Obsidian quits before the tab state is written again.
		const restored = await store.settings.loadSessionMessages(
			before.sessionId!,
			before.recordId,
		);
		expect(restored?.map((m) => m.id)).toEqual(["u1", "a1"]);
	});

	it("H3: agent-only restore, history rename, then a turn save: one record", async () => {
		const store = makeStore();
		const tab = mountTab(store, { restoredSessionId: "agent-9" });
		await send(tab, "hi");
		await act(async () => {
			await tab.result.current.history.updateSessionTitle(
				"agent-9",
				"Renamed in history",
				"/vault",
			);
			await settle();
		});
		await turnSave(tab, REMEMBER_7);
		const records = store.records();
		expect(records).toHaveLength(1);
		expect(records[0]?.title).toBe("Renamed in history");
		expect(store.messagesIn(records[0]!.recordId)).toBe(2);
	});

	it("H4: renaming another agent's row keeps that row's agent", async () => {
		const claude: SavedSessionInfo = {
			recordId: "rec-claude",
			sessionId: "claude-1",
			agentId: "claude-code-acp",
			cwd: "/vault",
			title: "Claude chat",
			createdAt: "2026-11-01T00:00:00.000Z",
			updatedAt: "2026-11-01T00:00:00.000Z",
		};
		const store = makeStore([claude]);
		const kiroTab = mountTab(store, { agentId: "kiro" });
		await act(async () => {
			await kiroTab.result.current.history.updateSessionTitle(
				"claude-1",
				"Claude chat, renamed",
				"/vault",
			);
			await settle();
		});
		expect(store.records()).toEqual([
			{ ...claude, title: "Claude chat, renamed", titleIsCustom: true, updatedAt: expect.any(String) },
		]);
	});

	it("M1: a tab rename right after a fallback renames the one record", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			lazy: { loadExistingSession: failingLoad() },
		});
		await send(tab, "What number did I ask you to remember?");
		await settle();
		// ChatView.applyTabRename: the tab's record id when it has one.
		await act(async () => {
			await store.settings.sessionStore.renameSession({
				recordId: tab.result.current.history.getRecordId?.() ?? null,
				sessionId: "new-1",
				agentId: "kiro",
				cwd: "",
				title: "Renamed tab",
				createIfMissing: false,
			});
			await settle();
		});
		await turnSave(tab, AFTER_FALLBACK);
		const records = store.records();
		expect(records).toHaveLength(1);
		expect(records[0]?.title).toBe("Renamed tab");
	});

	it("M3: a bound record that was evicted is recreated under the same id", async () => {
		const store = makeStore();
		const tab = mountTab(store, {
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		await turnSave(tab, REMEMBER_7);
		const recordId = store.records()[0]?.recordId;
		expect(recordId).toBeTruthy();
		store.setRecords([]);
		await turnSave(tab, AFTER_FALLBACK);
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]?.recordId).toBe(recordId);
		expect(store.messagesIn(recordId!)).toBe(4);
	});
});

// ---------------------------------------------------------------------------
// 4. Cases added by the code review (what ChatView persists)
// ---------------------------------------------------------------------------

describe("I269 — code-review cases", () => {
	/** ChatView's persisted record id for a tab: the report wins once made. */
	function persistedRecordId(
		reports: Array<string | null>,
		restored: string | null,
	): string {
		return resolveRecordIdForSave(
			{ has: reports.length > 0, id: reports.at(-1) ?? null },
			restored,
		);
	}

	it("a reset in a restored tab never persists the old chat's record id", async () => {
		const store = await seededStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			restoredRecordId: "sess-x",
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "chat-2" }),
			},
		});
		await send(tab, "hi");
		expect(persistedRecordId(reports, "sess-x")).toBe("sess-x");

		// Hard reload / New chat / agent switch all reset the lazy owner.
		act(() => tab.result.current.lazy.reset());
		expect(persistedRecordId(reports, "sess-x")).toBe("");
		await send(tab, "Plan the Q3 offsite.");
		await turnSave(tab, OTHER_CHAT);

		const fresh = persistedRecordId(reports, "sess-x");
		expect(fresh).not.toBe("sess-x");
		expect(store.records().find((r) => r.recordId === fresh)?.sessionId).toBe(
			"chat-2",
		);
		// The old chat is untouched: same session, same transcript.
		expect(store.records().find((r) => r.recordId === "sess-x")).toMatchObject({
			sessionId: "sess-x",
			title: "Number memory test",
		});
		expect(store.messagesIn("sess-x")).toBe(2);
	});

	it("a tab rename after a reset leaves the old chat's title alone", async () => {
		const store = await seededStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			restoredRecordId: "sess-x",
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "chat-2" }),
			},
		});
		await send(tab, "hi");
		act(() => tab.result.current.lazy.reset());
		await send(tab, "x");
		// ChatView.applyTabRename.
		await act(async () => {
			await store.settings.sessionStore.renameSession({
				recordId: persistedRecordId(reports, "sess-x") || null,
				sessionId: "chat-2",
				agentId: "kiro",
				cwd: "",
				title: "New tab name",
				createIfMissing: false,
			});
			await settle();
		});
		expect(store.records().find((r) => r.recordId === "sess-x")?.title).toBe(
			"Number memory test",
		);
	});

	it("minting a record id changes the tab-state signature, so it is saved", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		const sessions = new Map([["T1", "s-1"]]);
		const before = buildTabIdentitySignature(
			sessions,
			new Map([["T1", reports.at(-1) ?? null]]),
		);
		store.dropNextMetadataWrite();
		await turnSave(tab, REMEMBER_7);
		const minted = reports.at(-1);
		expect(minted).toBeTruthy();
		const after = buildTabIdentitySignature(
			sessions,
			new Map([["T1", minted ?? null]]),
		);
		expect(after).not.toBe(before);
	});

	it("a turn save that adopts another record writes the transcript under that record", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		await turnSave(tab, REMEMBER_7);
		const minted = reports.at(-1)!;
		// Elsewhere, the tab's record goes away and another record for the
		// same agent session appears (an Agent-row rename with createIfMissing).
		store.setRecords([
			{
				recordId: "rec-q",
				sessionId: "s-1",
				agentId: "kiro",
				cwd: "/vault",
				title: "Renamed elsewhere",
				createdAt: "2026-11-03T00:00:00.000Z",
				updatedAt: "2026-11-03T00:00:00.000Z",
			},
		]);
		await turnSave(tab, AFTER_FALLBACK);
		expect(store.records()).toHaveLength(1);
		expect(store.records()[0]?.title).toBe("Renamed elsewhere");
		expect(reports.at(-1)).toBe("rec-q");
		expect(store.messagesIn("rec-q")).toBe(4);
		expect(minted).not.toBe("rec-q");
		// The minted id's file names no record any more: removed.
		await act(async () => {
			await settle();
		});
		expect(store.messagesIn(minted)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 5. Cases added by the second delta review
// ---------------------------------------------------------------------------

describe("I269 — remount and adopt cleanup", () => {
	it("a remount after New chat in a restored tab never mixes the two chats", async () => {
		const store = await seededStore();
		// ChatView's maps for tab T1, restored with record sess-x.
		const reports = new Map<string, string | null>();
		const restored = new Map([["T1", "sess-x"]]);
		const seen: Array<string | null> = [];
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			restoredRecordId: restored.get("T1"),
			reports: seen,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "chat-2" }),
			},
		});
		await send(tab, "hi");
		act(() => tab.result.current.lazy.reset());
		await send(tab, "Plan the Q3 offsite.");
		await turnSave(tab, OTHER_CHAT);
		for (const id of seen) applyRecordIdReport(reports, restored, "T1", id);
		const newChat = reports.get("T1")!;
		expect(newChat).not.toBe("sess-x");
		tab.unmount();

		// Error-boundary retry: same tab, same restore-time session and
		// messages, record id from the restore-source map.
		const remounted = mountTab(store, {
			restoredSessionId: "sess-x",
			restoredRecordId: restored.get("T1") ?? null,
		});
		await send(remounted, "What number did I ask you to remember?");
		await turnSave(remounted, AFTER_FALLBACK);
		// The old chat continues in its own record; the new chat is untouched.
		expect(store.messagesIn("sess-x")).toBe(4);
		expect(store.messagesIn(newChat)).toBe(2);
		expect(store.records().find((r) => r.recordId === newChat)?.sessionId).toBe(
			"chat-2",
		);
	});

	it("a tab still holding the minted id after an adopt loads the adopted record's file", async () => {
		const store = makeStore([
			{
				recordId: "rec-q",
				sessionId: "s-1",
				agentId: "kiro",
				cwd: "/vault",
				title: "Q",
				createdAt: "2026-11-03T00:00:00.000Z",
				updatedAt: "2026-11-03T00:00:00.000Z",
			},
		]);
		await store.storage.saveSessionMessages("rec-q", "kiro", REMEMBER_7);
		// Tab state saved {sessionId s-1, recordId u-minted}; u-minted.json is gone.
		const restored = await store.settings.loadSessionMessages("s-1", "u-minted");
		expect(restored?.map((m) => m.id)).toEqual(["u1", "a1"]);
	});

	it("a record id that a record still claims keeps its own file", async () => {
		const store = makeStore([
			{
				recordId: "rec-r",
				sessionId: "s-other",
				agentId: "kiro",
				cwd: "/vault",
				title: "R",
				createdAt: "2026-11-03T00:00:00.000Z",
				updatedAt: "2026-11-03T00:00:00.000Z",
			},
		]);
		await store.storage.saveSessionMessages("rec-r", "kiro", REMEMBER_7);
		expect(
			(await store.settings.loadSessionMessages("s-whatever", "rec-r"))?.length,
		).toBe(2);
	});
});

describe("I269 — adopt cleanup keeps the only copy", () => {
	it("the minted file stays when the copy under the adopted record fails to write", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		await turnSave(tab, REMEMBER_7);
		const minted = reports.at(-1)!;
		store.setRecords([
			{
				recordId: "rec-q",
				sessionId: "s-1",
				agentId: "kiro",
				cwd: "/vault",
				title: "Renamed elsewhere",
				createdAt: "2026-11-03T00:00:00.000Z",
				updatedAt: "2026-11-03T00:00:00.000Z",
			},
		]);
		store.failWritesTo("rec-q");
		await turnSave(tab, AFTER_FALLBACK);
		await act(async () => {
			await settle();
		});
		expect(store.messagesIn("rec-q")).toBeNull();
		// This turn's only copy is under the minted id: not trashed.
		expect(store.messagesIn(minted)).toBe(4);
	});
});

// ---------------------------------------------------------------------------
// 6. Chat ID: Copy link, forks, agent switch and links to open chats
// ([[Agent Console Chat ID]]). Copy link runs the real `runChatLinkCopy`
// on the binding ChatView reads (`getRecordIdForTab`'s rule over the tab's
// reports); links to open chats run the real bridge over a real tab manager
// and the real `deriveChatTarget`.
// ---------------------------------------------------------------------------

describe("Chat ID — Copy link reads only a recorded ID", () => {
	/** ChatView's `getRecordIdForTab` for a tab: the report wins once made. */
	function boundId(reports: Array<string | null>, restored: string | null) {
		return resolveRecordIdForSave(
			{ has: reports.length > 0, id: reports.at(-1) ?? null },
			restored,
		);
	}

	/** Copy link to chat as ChatView runs it, with the clipboard and notices recorded. */
	async function copyLink(
		store: Store,
		reports: Array<string | null>,
		restored: string | null = null,
	) {
		const clip: string[] = [];
		const notices: string[] = [];
		const outcome = await runChatLinkCopy(
			{
				recordId: boundId(reports, restored),
				records: store.records(),
				title: "Chat",
				vaultName: "Vault",
			},
			{
				writeText: async (t) => {
					clip.push(t);
				},
				notify: (m) => notices.push(m),
				logError: () => {},
				refocus: () => {},
			},
		);
		return { outcome, clip, notices };
	}

	const SEND_FIRST =
		"[Agent Console] Send a message first to get a link to this chat.";

	it("T5: a tab with no record copies nothing, shows the notice and creates no record", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		const r = await copyLink(store, reports);
		expect(r.outcome).toBe("no-id");
		expect(r.clip).toEqual([]);
		expect(r.notices).toEqual([SEND_FIRST]);
		await act(async () => {
			await settle();
		});
		expect(store.records()).toHaveLength(0);
		expect(store.files.size).toBe(0);
		expect(tab.result.current.history.getRecordId?.()).toBeNull();
	});

	it("T6: after Copy link on an agent-only row, a rejected load still says gone (I282)", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const acquireNewSession = vi
			.fn()
			.mockResolvedValue({ ok: true, sessionId: "fresh-1" });
		const tab = mountTab(store, {
			restoredSessionId: "agent-only",
			reports,
			restoreFailureInputs: true,
			lazy: {
				acquireNewSession,
				loadExistingSession: vi.fn().mockResolvedValue({
					ok: false,
					error: new Error("Session not found"),
					failure: "rejected",
				}),
			},
		});
		const r = await copyLink(store, reports);
		expect(r.outcome).toBe("no-id");
		expect(r.clip).toEqual([]);
		await act(async () => {
			tab.result.current.lazy.onSendClick("hello");
		});
		await waitFor(() => expect(tab.result.current.lazy.sessionGone).toBe(true));
		expect(acquireNewSession).not.toHaveBeenCalled();
		expect(store.records()).toHaveLength(0);
		expect(tab.result.current.history.getRecordId?.()).toBeNull();
	});

	it("T9: after an adopt during the first turn's save, Copy link gives the adopted ID", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		await act(async () => {
			const save = tab.result.current.history.saveSessionMessages(
				"s-1",
				REMEMBER_7,
			);
			// Mid-save, a record for the same agent session appears elsewhere
			// (an Agent-row rename with createIfMissing).
			store.setRecords([
				{
					recordId: "rec-q",
					sessionId: "s-1",
					agentId: "kiro",
					cwd: "/vault",
					title: "Renamed elsewhere",
					createdAt: "2026-11-03T00:00:00.000Z",
					updatedAt: "2026-11-03T00:00:00.000Z",
				},
			]);
			await save;
			await settle();
		});
		expect(reports.at(-1)).toBe("rec-q");
		const r = await copyLink(store, reports);
		expect(r.outcome).toBe("copied");
		expect(r.clip).toEqual([
			"[Chat](obsidian://agent-console-chat?vault=Vault&id=rec-q)",
		]);
	});

	it("T24 (Copy link half): no link while the first turn's record is pending", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		let pending: Awaited<ReturnType<typeof copyLink>> | undefined;
		await act(async () => {
			const save = tab.result.current.history.saveSessionMessages(
				"s-1",
				REMEMBER_7,
			);
			// The binding is minted synchronously; the record isn't written yet.
			expect(reports.at(-1)).toBeTruthy();
			pending = await copyLink(store, reports);
			await save;
			await settle();
		});
		expect(pending?.outcome).toBe("no-id");
		expect(pending?.clip).toEqual([]);
		const minted = reports.at(-1)!;
		const after = await copyLink(store, reports);
		expect(after.outcome).toBe("copied");
		expect(after.clip).toEqual([
			`[Chat](obsidian://agent-console-chat?vault=Vault&id=${minted})`,
		]);
	});

	it("T24 (Copy link half): no link after a failed transcript write", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		store.failNextWrites(2); // the storage retries once
		await turnSave(tab, REMEMBER_7);
		expect(store.records()).toHaveLength(0);
		const r = await copyLink(store, reports);
		expect(r.outcome).toBe("no-id");
		expect(r.clip).toEqual([]);
		expect(r.notices).toEqual([SEND_FIRST]);
	});
});

describe("Chat ID — forks and agent switches get their own ID", () => {
	it("T7: a fork gets its own ID when the branch is created, never the parent's", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			fork: {
				from: "sess-x",
				branchId: "fork-1",
				seed: REMEMBER_7,
				title: "Fork: Number memory test",
			},
		});
		await send(tab, "x");
		await act(async () => {
			await settle();
		});
		const forkId = tab.result.current.history.getRecordId?.() ?? null;
		expect(forkId).toBeTruthy();
		expect(forkId).not.toBe("sess-x");
		expect(store.records().find((r) => r.recordId === forkId)).toMatchObject({
			sessionId: "fork-1",
			title: "Fork: Number memory test",
		});
		// The parent is untouched.
		expect(store.records().find((r) => r.recordId === "sess-x")).toMatchObject({
			sessionId: "sess-x",
			title: "Number memory test",
		});
		expect(store.messagesIn("sess-x")).toBe(2);
	});

	it("T7: a fork with an empty seed gets its ID on the first turn save", async () => {
		const store = await seededStore();
		const tab = mountTab(store, {
			fork: {
				from: "sess-x",
				branchId: "fork-1",
				seed: [],
				title: "Fork: Number memory test",
			},
		});
		await send(tab, "x");
		await act(async () => {
			await settle();
		});
		expect(tab.result.current.history.getRecordId?.() ?? null).toBeNull();
		expect(store.records()).toHaveLength(1);
		await turnSave(tab, OTHER_CHAT);
		const forkId = tab.result.current.history.getRecordId?.() ?? null;
		expect(forkId).toBeTruthy();
		expect(forkId).not.toBe("sess-x");
		expect(store.records().find((r) => r.recordId === forkId)?.sessionId).toBe(
			"fork-1",
		);
		expect(store.messagesIn("sess-x")).toBe(2);
	});

	it("T11: switching to another agent with carry-over gives a new ID (D9)", async () => {
		const store = await seededStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			restoredSessionId: "sess-x",
			restoredRecordId: "sess-x",
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "claude-1" }),
			},
		});
		await send(tab, "hi");
		expect(tab.result.current.history.getRecordId?.()).toBe("sess-x");
		// Agent switch: ChatPanel resets the lazy owner (the switch carry-over
		// blocks live in useChatActions and don't touch the binding).
		act(() => tab.result.current.lazy.reset());
		await send(tab, "What number did I ask you to remember?");
		await turnSave(tab, AFTER_FALLBACK);
		const switched = tab.result.current.history.getRecordId?.() ?? null;
		expect(switched).toBeTruthy();
		expect(switched).not.toBe("sess-x");
		expect(store.records()).toHaveLength(2);
		expect(store.records().find((r) => r.recordId === "sess-x")).toMatchObject({
			sessionId: "sess-x",
			title: "Number memory test",
		});
		expect(store.messagesIn("sess-x")).toBe(2);
	});
});

describe("Chat ID — a link to a chat deleted while its tab is open (T8)", () => {
	it("open-tab while open, the same ID after the next turn, history once closed", async () => {
		const store = makeStore();
		const panel = renderHook(() => {
			const tm = useTabManager("kiro");
			const tabRecordIdsRef = useRef(new Map<string, string | null>());
			const persistedRecordIdsRef = useRef(new Map<string, string>());
			const persistedSessionIdsRef = useRef(new Map<string, string | null>());
			const getRecordIdForTab = (tabId: string) =>
				resolveRecordIdForSave(
					{
						has: tabRecordIdsRef.current.has(tabId),
						id: tabRecordIdsRef.current.get(tabId) ?? null,
					},
					persistedRecordIdsRef.current.get(tabId) ?? null,
				);
			const bridge = useOpenChatBridge({
				tabs: tm.tabs,
				tabRecordIdsRef,
				persistedRecordIdsRef,
				persistedSessionIdsRef,
				getRecordIdForTab,
				setActiveTab: tm.setActiveTab,
				getSavedSessions: () => store.records(),
				openRecordInTab: vi.fn(),
			});
			return { tm, bridge, tabRecordIdsRef, persistedRecordIdsRef };
		});
		const tabId = panel.result.current.tm.tabs[0].tabId;
		const tab = mountTab(store, {
			onReport: (id) =>
				applyRecordIdReport(
					panel.result.current.tabRecordIdsRef.current,
					panel.result.current.persistedRecordIdsRef.current,
					tabId,
					id,
				),
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		const target = (id: string) =>
			deriveChatTarget(id, store.records(), {
				liveLeaves: [
					{ leafId: "leaf-1", bound: panel.result.current.bridge.boundChatIds() },
				],
				savedTabStates: [],
				restoreTabsOnStartup: true,
			});

		await send(tab, "Remember the number 7.");
		await turnSave(tab, REMEMBER_7);
		const chatId = store.records()[0]!.recordId;

		// Delete the chat from history while its tab is open.
		await act(async () => {
			await store.storage.deleteSession("s-1", chatId);
		});
		expect(store.records()).toHaveLength(0);
		expect(target(chatId)).toEqual({
			kind: "open-tab",
			leafId: "leaf-1",
			tabId,
		});

		// Its next turn recreates the record under the same ID.
		await turnSave(tab, AFTER_FALLBACK);
		expect(store.records().map((r) => r.recordId)).toEqual([chatId]);

		// Close the tab (ChatView: removeClient, then removeTab).
		act(() => {
			panel.result.current.tabRecordIdsRef.current.delete(tabId);
			panel.result.current.tm.removeTab(tabId);
		});
		tab.unmount();
		expect(target(chatId)).toMatchObject({
			kind: "history",
			record: { recordId: chatId, sessionId: "s-1" },
		});
	});
});

describe("Chat ID — binding reports survive a replayed mount effect (T40)", () => {
	it("under StrictMode, a binding minted after mount is still reported", async () => {
		const store = makeStore();
		const reports: Array<string | null> = [];
		const tab = mountTab(store, {
			strict: true,
			reports,
			lazy: {
				acquireNewSession: vi
					.fn()
					.mockResolvedValue({ ok: true, sessionId: "s-1" }),
			},
		});
		await send(tab, "Remember the number 7.");
		await turnSave(tab, REMEMBER_7);
		const minted = tab.result.current.history.getRecordId?.() ?? null;
		expect(minted).toBeTruthy();
		expect(reports.at(-1)).toBe(minted);
	});
});
