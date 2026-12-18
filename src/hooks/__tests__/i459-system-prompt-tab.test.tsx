/**
 * I459 Part B at the tab: the prompt the agent receives.
 *
 * Driven as ChatPanel wires it: the real useAgentSession (owns the B3 flags
 * and the B4 store calls), the real useLazySession owner, the real
 * reconnectExistingSession (with the saved text and the settle step, as
 * ChatPanel's lazy reconnect passes them), the real useChatActions send
 * decision and the real useAgentMessages prompt builder. Only the ACP port,
 * the settings port and the store's storage are faked.
 *
 * Spec: I459 spec delta, tests T06, T07, T08 (create → persist → unmount →
 * remount → load/resume sends the saved text), T11c, T12c, T12f; code review
 * M1 and M2.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useAgentSession } from "../useAgentSession";
import { useLazySession } from "../useLazySession";
import { reconnectExistingSession } from "../loadExistingSessionFlow";
import { useChatActions } from "../useChatActions";
import { useAgentMessages } from "../useAgentMessages";
import { SessionStore, type SessionStorePort } from "../../services/session-store";
import {
	EMPTY_SYSTEM_PROMPT_STORE,
	type SystemPromptStore,
} from "../../services/system-prompt-store";
import { NO_AGENT_CAPABILITIES, type SavedSessionInfo, type SessionResult } from "../../types/session";
import type { ChatMessage, PromptContent } from "../../types/chat";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

const AGENT = "claude-code-acp";
const INSTRUCTION = "<obsidian_system_instruction>";
const RUBRIC_MARK = "<title>";

function msg(role: "user" | "assistant", text: string, id: string): ChatMessage {
	return { id, role, content: [{ type: "text", text }], timestamp: new Date("2026-12-17T10:00:00Z") };
}
const HISTORY: ChatMessage[] = [msg("user", "Remember 7.", "u1"), msg("assistant", "Got it.", "a1")];

function textOf(b: PromptContent | undefined): string {
	if (!b) return "";
	if (b.type === "text") return b.text;
	if (b.type === "resource") return b.resource.text ?? "";
	return "";
}

function deepMock(overrides: Record<string, unknown> = {}): unknown {
	const cache: Record<string, unknown> = { ...overrides };
	return new Proxy(function () {}, {
		get(_t, p: string | symbol) {
			if (typeof p === "symbol") return undefined;
			if (!(p in cache)) cache[p] = deepMock();
			return cache[p];
		},
		apply: () => undefined,
	});
}

/** Plugin data shared across mounts (the "disk"). */
function makeDisk() {
	const disk = {
		store: EMPTY_SYSTEM_PROMPT_STORE as SystemPromptStore,
		records: [] as SavedSessionInfo[],
	};
	const port: SessionStorePort = {
		getSavedSessions: () => disk.records,
		saveSession: async (r) => {
			disk.records = [...disk.records.filter((x) => x.recordId !== r.recordId), r];
		},
		getSystemPromptStore: () => disk.store,
		saveSystemPromptStore: async (s) => {
			disk.store = JSON.parse(JSON.stringify(s)) as SystemPromptStore;
		},
	};
	return { disk, port };
}

interface AgentOpts {
	capable: boolean;
	/** Lifecycle methods that refuse the field. */
	refuse?: Array<"new" | "load" | "resume">;
	resume?: boolean;
}

function fakeAgent(opts: AgentOpts) {
	const calls: Array<{ method: string; systemPrompt?: string }> = [];
	const wire = vi.fn(async (_sid: string, _content: PromptContent[]) => {});
	let n = 0;
	const sent = (m: "new" | "load" | "resume", sp?: string) =>
		opts.capable && !!sp && !(opts.refuse ?? []).includes(m);
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(async () => null),
		acceptsInitialConfigPicks: () => false,
		takesSystemPrompt: () => opts.capable,
		getInitializeResult: () => ({
			capabilities: {
				...NO_AGENT_CAPABILITIES,
				restoresViaLoad: true,
				restoresViaResume: opts.resume === true,
			},
			promptCapabilities: { image: false, audio: false, embeddedContext: false },
		}),
		newSession: vi.fn(async (_c: string, _p?: unknown, _t?: unknown, o?: { systemPrompt?: string }) => {
			calls.push({ method: "new", systemPrompt: o?.systemPrompt });
			n += 1;
			return { sessionId: `s${n}`, systemPromptSent: sent("new", o?.systemPrompt) } as SessionResult;
		}),
		loadSession: vi.fn(async (sid: string, _c: string, o?: { systemPrompt?: string }) => {
			calls.push({ method: "load", systemPrompt: o?.systemPrompt });
			return { sessionId: sid, replayedConversationUpdates: 2, systemPromptSent: sent("load", o?.systemPrompt) } as SessionResult;
		}),
		resumeSession: vi.fn(async (sid: string, _c: string, o?: { systemPrompt?: string }) => {
			calls.push({ method: "resume", systemPrompt: o?.systemPrompt });
			return { sessionId: sid, systemPromptSent: sent("resume", o?.systemPrompt) } as SessionResult;
		}),
		sendPrompt: wire,
		setSessionConfigOption: vi.fn(async () => []),
		setSessionMode: vi.fn(async () => {}),
		setSessionModel: vi.fn(async () => {}),
	};
	return { client: client as unknown as AcpClient & typeof client, calls, wire };
}

function makeSettings(store: SessionStore, disk: ReturnType<typeof makeDisk>["disk"]): ISettingsAccess {
	const base: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: AGENT, displayName: "Claude Code", command: "x", args: [], env: [], apiKeySecretId: "" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {}, lastUsedModes: {}, lastUsedThoughtLevels: {},
		titleStrategy: "agent-suggested",
		windowsWslMode: false,
	};
	return {
		getSnapshot: () => ({ ...base, savedSessions: disk.records }),
		updateSettings: vi.fn(async () => {}),
		sessionStore: store,
	} as unknown as ISettingsAccess;
}

type CAParams = Parameters<typeof useChatActions>;
type AMParams = Parameters<typeof useAgentMessages>;

function mountTab(opts: {
	agent: AgentOpts;
	disk: ReturnType<typeof makeDisk>;
	restoredSessionId?: string | null;
	transcript: ChatMessage[];
}) {
	const agent = fakeAgent(opts.agent);
	const store = new SessionStore(opts.disk.port);
	const settings = makeSettings(store, opts.disk.disk);
	const transcript = JSON.parse(JSON.stringify(opts.transcript)) as ChatMessage[];
	const continuesRef: { current: (() => boolean) | null } = { current: null };

	const hook = renderHook(() => {
		const s = useAgentSession(agent.client, settings, "/v", () => {}, AGENT, undefined, undefined, "/v");
		const messages = useAgentMessages(
			agent.client as unknown as AMParams[0],
			settings as unknown as AMParams[1],
			{ getAllFiles: () => [], readNote: vi.fn() } as unknown as AMParams[2],
			s.session as unknown as AMParams[3],
			vi.fn(),
		);
		const actions = useChatActions(
			deepMock({ app: deepMock({ metadataCache: deepMock({ getFirstLinkpathDest: () => null }) }) }) as CAParams[0],
			deepMock({
				clearError: vi.fn(),
				sendMessage: messages.sendMessage,
				takeInPromptInstruction: s.takeInPromptInstruction,
			}) as CAParams[1],
			deepMock({ saveSessionLocally: vi.fn(async () => {}) }) as CAParams[2],
			deepMock() as CAParams[3],
			s.session as unknown as CAParams[4],
			transcript,
			{ activeNoteAsDefaultContext: false } as unknown as CAParams[6],
			"/v",
			{ notes: [], add: vi.fn() } as unknown as CAParams[8],
			null,
			null,
			false,
			{ current: null } as CAParams[12],
			"/v",
			"/v",
			undefined,
			continuesRef,
		);
		const lazy = useLazySession({
			restoredSessionId: opts.restoredSessionId ?? null,
			forkFromSessionId: null,
			acquireNewSession: async () => {
				const sid = await s.createSession();
				return sid ? { ok: true, sessionId: sid } : { ok: false, error: new Error("no session") };
			},
			// As ChatPanel's lazy reconnect: offer the saved text, settle after.
			loadExistingSession: (id) => {
				const offered = s.systemPromptForReconnect(id, "/v");
				return reconnectExistingSession({
					sessionId: id,
					cwd: "/v",
					client: agent.client,
					initialize: async () => {},
					haveLocalHistory: () => transcript.length > 0,
					systemPrompt: offered.kind === "none" ? undefined : offered.value.text,
					onLoaded: (r) =>
						void s.updateSessionFromLoad(
							r.sessionId,
							r.modes,
							r.models,
							r.configOptions,
							s.settleSystemPrompt({
								kind: "load",
								offered,
								result: r,
								hasAnyUserMessage: transcript.some((m) => m.role === "user"),
							}),
						),
					setIgnoreUpdates: () => {},
				});
			},
			onSessionFallback: actions.armFallbackCarryOver,
			onReset: actions.clearFallbackCarryOver,
			sendPrompt: vi.fn(),
			debounceMs: 0,
		});
		continuesRef.current = lazy.continuesExistingSession;
		return { s, lazy, actions };
	});

	async function send(text: string) {
		await act(async () => {
			hook.result.current.lazy.onSendClick(text);
		});
		await waitFor(() => expect(hook.result.current.lazy.state).toBe("ready"));
		await waitFor(() => expect(hook.result.current.s.session.state).toBe("ready"));
		hook.rerender();
		await act(async () => {
			await hook.result.current.actions.handleSendMessage(text);
		});
	}
	async function sendAgain(text: string) {
		// The earlier turn is on screen now.
		transcript.push(msg("user", "earlier", `u${transcript.length}`), msg("assistant", "ok", `a${transcript.length}`));
		hook.rerender();
		await act(async () => {
			await hook.result.current.actions.handleSendMessage(text);
		});
	}
	/** Two sends from one render: a steer before React re-renders. */
	async function sendTwiceSameRender(a: string, b: string) {
		hook.rerender();
		const { handleSendMessage } = hook.result.current.actions;
		await act(async () => {
			await handleSendMessage(a);
			await handleSendMessage(b);
		});
	}
	const prompt = (i: number) => agent.wire.mock.calls[i][1].map(textOf).join("\n\n");
	const count = (t: string) => t.split(INSTRUCTION).length - 1;
	return { hook, agent, store, send, sendAgain, sendTwiceSameRender, prompt, count };
}

async function settle(store: SessionStore) {
	// Let the fire-and-forget bind land in the store's queue.
	await act(async () => {
		await store.pruneSystemPrompts(new Set(["s1", "s2"]));
	});
}

describe("I459 B1–B3 at the tab: the prompt the agent receives", () => {
	it("T06: capable agent, new chat → systemPrompt on session/new; the first prompt has no wrapper but keeps the title rubric", async () => {
		const tab = mountTab({ agent: { capable: true }, disk: makeDisk(), transcript: [] });
		await tab.send("Hello");
		expect(tab.agent.calls[0]).toEqual({ method: "new", systemPrompt: expect.stringContaining("/v") });
		expect(tab.count(tab.prompt(0))).toBe(0);
		expect(tab.prompt(0)).toContain(RUBRIC_MARK);
	});

	it("T07: non-capable agent → no field; the first prompt carries the wrapper once", async () => {
		const tab = mountTab({ agent: { capable: false }, disk: makeDisk(), transcript: [] });
		await tab.send("Hello");
		expect(tab.agent.calls[0].systemPrompt).toBeUndefined();
		expect(tab.count(tab.prompt(0))).toBe(1);
		await tab.sendAgain("Again");
		expect(tab.count(tab.prompt(1))).toBe(0);
	});

	it("T11: a refused field on new → the first prompt carries the wrapper", async () => {
		const tab = mountTab({ agent: { capable: true, refuse: ["new"] }, disk: makeDisk(), transcript: [] });
		await tab.send("Hello");
		expect(tab.count(tab.prompt(0))).toBe(1);
	});
});

describe("I459 B4: create → persist → unmount → remount", () => {
	async function createAndClose(disk: ReturnType<typeof makeDisk>) {
		const first = mountTab({ agent: { capable: true }, disk, transcript: [] });
		await first.send("Hello");
		await settle(first.store);
		const text = first.agent.calls[0].systemPrompt;
		first.hook.unmount();
		return text;
	}

	it("T08 (load): the remounted tab's session/load sends the saved text byte for byte; no wrapper", async () => {
		const disk = makeDisk();
		const text = await createAndClose(disk);
		const tab = mountTab({ agent: { capable: true }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await tab.send("What number?");
		expect(tab.agent.calls[0]).toEqual({ method: "load", systemPrompt: text });
		expect(tab.hook.result.current.s.session.systemPromptDelivered).toBe(true);
		expect(tab.count(tab.prompt(0))).toBe(0);
	});

	it("T08 (resume, Claude-shaped): session/resume sends the saved text; no wrapper", async () => {
		const disk = makeDisk();
		const text = await createAndClose(disk);
		const tab = mountTab({ agent: { capable: true, resume: true }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await tab.send("What number?");
		expect(tab.agent.calls[0]).toEqual({ method: "resume", systemPrompt: text });
		expect(tab.count(tab.prompt(0))).toBe(0);
	});

	it("T11c + T12f + T12c: a resume that refused the field → the wrapper once; a steer and the next send carry none", async () => {
		const disk = makeDisk();
		await createAndClose(disk);
		const tab = mountTab({
			agent: { capable: true, resume: true, refuse: ["resume"] },
			disk,
			restoredSessionId: "s1",
			transcript: HISTORY,
		});
		await tab.send("What number?");
		expect(tab.agent.calls.map((c) => c.method)).toEqual(["resume"]);
		expect(tab.count(tab.prompt(0))).toBe(1);
		expect(tab.prompt(0)).not.toContain(RUBRIC_MARK);
		await tab.sendTwiceSameRender("Steer", "Next");
		expect(tab.count(tab.prompt(1))).toBe(0);
		expect(tab.count(tab.prompt(2))).toBe(0);
	});

	it("T12f steer: the arming load, then two sends from the same render → the wrapper on the first only", async () => {
		const disk = makeDisk();
		await createAndClose(disk);
		const tab = mountTab({ agent: { capable: true, refuse: ["load"] }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await act(async () => {
			tab.hook.result.current.lazy.onSendClick("First");
		});
		await waitFor(() => expect(tab.hook.result.current.s.session.needsInPromptInstruction).toBe(true));
		await tab.sendTwiceSameRender("First", "Steer");
		expect(tab.count(tab.prompt(0))).toBe(1);
		expect(tab.count(tab.prompt(1))).toBe(0);
	});

	it("review M2 (r2): the saved text was lost, but the record marks the session → a fresh compose goes as systemPrompt and is saved; no wrapper, twice", async () => {
		const disk = makeDisk();
		await createAndClose(disk);
		disk.disk.records = [
			{
				recordId: "r1",
				sessionId: "s1",
				agentId: AGENT,
				cwd: "/v",
				title: "Hello",
				createdAt: "2026-12-17T00:00:00Z",
				updatedAt: "2026-12-17T00:00:00Z",
				systemPromptSessionId: "s1",
			},
		];
		disk.disk.store = EMPTY_SYSTEM_PROMPT_STORE;
		const tab = mountTab({ agent: { capable: true }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await tab.send("What number?");
		expect(tab.agent.calls[0]).toEqual({ method: "load", systemPrompt: expect.stringContaining("/v") });
		expect(tab.count(tab.prompt(0))).toBe(0);
		await settle(tab.store);
		expect(Object.keys(disk.disk.store.sessionSystemPrompts)).toEqual(["s1"]);
		tab.hook.unmount();
		// Next restart: the re-saved text, still no wrapper.
		const again = mountTab({ agent: { capable: true }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await again.send("And now?");
		expect(again.agent.calls[0].systemPrompt).toBe(tab.agent.calls[0].systemPrompt);
		expect(again.count(again.prompt(0))).toBe(0);
	});

	it("review M2 (r2): marker set, text lost, the agent refuses the field → the wrapper once", async () => {
		const disk = makeDisk();
		disk.disk.records = [
			{
				recordId: "r1", sessionId: "s1", agentId: AGENT, cwd: "/v", title: "Hello",
				createdAt: "2026-12-17T00:00:00Z", updatedAt: "2026-12-17T00:00:00Z",
				systemPromptSessionId: "s1",
			},
		];
		const tab = mountTab({ agent: { capable: true, refuse: ["load"] }, disk, restoredSessionId: "s1", transcript: HISTORY });
		await tab.send("What number?");
		expect(tab.count(tab.prompt(0))).toBe(1);
	});

	it("T09: no entry, no marker, a user message in the history → no field and no wrapper", async () => {
		const tab = mountTab({ agent: { capable: true }, disk: makeDisk(), restoredSessionId: "old", transcript: HISTORY });
		await tab.send("What number?");
		expect(tab.agent.calls[0]).toEqual({ method: "load", systemPrompt: undefined });
		expect(tab.count(tab.prompt(0))).toBe(0);
	});
});
