/**
 * Helper-sessions block at the real send seam
 * ([[Obsidian System Prompt – helper sessions block]] T7).
 *
 * Driven as ChatPanel wires it (the i265 harness): the real `useLazySession`,
 * `useChatActions` and `useAgentMessages`, which builds the prompt the agent
 * receives. Only the ACP, settings and vault ports are faked. The session's
 * tools are set the way useAgentSession sets them: `statedTools` on a created
 * session, cleared on a load, and the session's own config options when Kiro
 * reports them (I480). Asserts the text of the prompt on the wire (R3).
 *
 * I479/I480/I481 additions: T5 (Local sessions turned off in the composer
 * before the first send), T6/T6b (Conductor), T11 (a helper tab whose own
 * Local sessions is on). The composer write itself is pinned in
 * helper-block-session-fact.test.ts (T1).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useLazySession } from "../useLazySession";
import {
	reconnectExistingSession,
	type ReconnectClientPort,
} from "../loadExistingSessionFlow";
import { useChatActions, type HelperTabActionPorts } from "../useChatActions";
import { useAgentMessages } from "../useAgentMessages";
import { HELPER_SESSIONS_BLOCK } from "../../utils/obsidian-system-prompt";
import { NO_AGENT_CAPABILITIES, type SessionResult } from "../../types/session";
import type { ChatMessage, PromptContent } from "../../types/chat";

const INSTRUCTION = "<obsidian_system_instruction>";

function textOf(block: PromptContent | undefined): string {
	if (!block) return "";
	if (block.type === "text") return block.text;
	if (block.type === "resource") return block.resource.text ?? "";
	return "";
}

type CAParams = Parameters<typeof useChatActions>;
type AMParams = Parameters<typeof useAgentMessages>;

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

function fakeClient(known: string[]) {
	let initialized = false;
	const client: ReconnectClientPort = {
		isInitialized: () => initialized,
		getInitializeResult: () =>
			initialized
				? { capabilities: { ...NO_AGENT_CAPABILITIES, restoresViaLoad: true }, kiroEngine: "v3" }
				: null,
		loadSession: vi.fn(async (sid: string): Promise<SessionResult> => {
			if (known.includes(sid)) return { sessionId: sid, replayedConversationUpdates: 2 };
			throw new Error("Session not found");
		}),
		resumeSession: vi.fn(async (sid: string): Promise<SessionResult> => ({ sessionId: sid })),
	};
	return { client, initialize: vi.fn(async () => { initialized = true; }) };
}

type OnOff = "on" | "off";

function option(id: string, value: OnOff) {
	return {
		id,
		name: id,
		type: "select",
		currentValue: value,
		options: [
			{ value: "on", name: "On" },
			{ value: "off", name: "Off" },
		],
	};
}

interface TabOptions {
	/** Local sessions stated on the session this tab creates. */
	statesHelpers: boolean;
	/** The session's own config options at send time (Kiro V3 reports them). */
	optionsAtSend?: Record<string, OnOff>;
	/** The setting at send time (the send must not read it). */
	settingAtSend?: boolean;
	restoredSessionId?: string | null;
	knownToAgent?: string[];
	transcript?: ChatMessage[];
	helperTab?: boolean;
	/** b4: a restored helper tab, marked but not attached (detached). */
	helperDetached?: boolean;
}

function mountTab(opts: TabOptions) {
	const wire = vi.fn(async (_sid: string, _content: PromptContent[]) => {});
	const acp = fakeClient(opts.knownToAgent ?? []);
	const transcript = opts.transcript ?? [];
	const live = {
		sessionId: null as string | null,
		statedTools: undefined as Record<string, boolean> | undefined,
		configOptions: undefined as ReturnType<typeof option>[] | undefined,
	};
	const atSend = opts.optionsAtSend
		? Object.entries(opts.optionsAtSend).map(([id, v]) => option(id, v))
		: undefined;
	const continuesRef: { current: (() => boolean) | null } = { current: null };
	const helperTabRef: { current: HelperTabActionPorts | null } = {
		current: opts.helperTab
			? ({
					isAttached: () => !opts.helperDetached,
					getEpoch: () => 0,
					helperId: () => opts.restoredSessionId ?? null,
					isHelperTab: () => true,
					adoptNow: vi.fn(),
					refuseHardReload: vi.fn(),
					stopAction: vi.fn(),
				} as HelperTabActionPorts)
			: null,
	};
	const snapshot = {
		titleStrategy: "first-message",
		windowsWslMode: false,
		customAgents: [
			{ id: "kiro-cli", command: "kiro-cli", engine: "v3", kiroSessionTools: { local: opts.settingAtSend ?? opts.statesHelpers } },
		],
	};

	const hook = renderHook(() => {
		const agentMessages = useAgentMessages(
			{ sendPrompt: wire } as unknown as AMParams[0],
			{ getSnapshot: () => snapshot } as unknown as AMParams[1],
			{ getAllFiles: () => [], readNote: vi.fn() } as unknown as AMParams[2],
			{
				sessionId: live.sessionId,
				statedTools: live.statedTools,
				configOptions: live.configOptions,
				promptCapabilities: { embeddedContext: false },
				authMethods: [],
			} as unknown as AMParams[3],
			vi.fn(),
		);
		const actions = useChatActions(
			deepMock({
				app: deepMock({ metadataCache: deepMock({ getFirstLinkpathDest: () => null }) }),
			}) as CAParams[0],
			deepMock({ clearError: vi.fn(), sendMessage: agentMessages.sendMessage }) as CAParams[1],
			deepMock({ saveSessionLocally: vi.fn(async () => {}) }) as CAParams[2],
			deepMock() as CAParams[3],
			{ sessionId: live.sessionId, agentId: "kiro-cli", promptCapabilities: { embeddedContext: false } } as unknown as CAParams[4],
			transcript,
			{ activeNoteAsDefaultContext: false } as unknown as CAParams[6],
			"/vault",
			{ notes: [], add: vi.fn() } as unknown as CAParams[8],
			null,
			null,
			false,
			{ current: null } as CAParams[12],
			"/vault",
			"/vault",
			undefined,
			continuesRef,
			undefined,
			helperTabRef,
		);
		const lazy = useLazySession({
			restoredSessionId: opts.restoredSessionId ?? null,
			forkFromSessionId: null,
			acquireNewSession: async () => {
				live.sessionId = "new-1";
				live.statedTools = opts.statesHelpers ? { local: true } : {};
				live.configOptions = atSend;
				return { ok: true, sessionId: "new-1" };
			},
			loadExistingSession: (id) =>
				reconnectExistingSession({
					sessionId: id,
					cwd: "/vault",
					client: acp.client,
					initialize: acp.initialize,
					haveLocalHistory: () => transcript.length > 0,
					onLoaded: (r) => {
						live.sessionId = r.sessionId;
						live.statedTools = undefined;
						live.configOptions = atSend;
					},
					setIgnoreUpdates: () => {},
					storedEngine: "v3",
				}),
			onSessionFallback: actions.armFallbackCarryOver,
			onReset: actions.clearFallbackCarryOver,
			sendPrompt: vi.fn(),
			debounceMs: 0,
		});
		continuesRef.current = lazy.continuesExistingSession;
		return { lazy, actions };
	});

	async function send(text: string) {
		await act(async () => {
			hook.result.current.lazy.onSendClick(text);
		});
		await waitFor(() => expect(hook.result.current.lazy.state).toBe("ready"));
		hook.rerender();
		await act(async () => {
			await hook.result.current.actions.handleSendMessage(text);
		});
	}
	const sent = (n: number) => wire.mock.calls[n][1].map(textOf).join("\n\n");
	return { send, sent, wire };
}

function msg(role: "user" | "assistant", text: string, id: string): ChatMessage {
	return { id, role, content: [{ type: "text", text }], timestamp: new Date("2026-12-15T10:00:00Z") };
}

describe("helper-sessions block on the first prompt (T7)", () => {
	it("(1) a fresh tab whose session has Local sessions on gets the block", async () => {
		const tab = mountTab({ statesHelpers: true });
		await tab.send("hi");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).toContain(HELPER_SESSIONS_BLOCK);
	});

	it("(1b) a fresh tab whose session didn't state it gets no block", async () => {
		const tab = mountTab({ statesHelpers: false });
		await tab.send("hi");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).not.toContain("Helper sessions are on");
	});

	it("(2) a restored tab whose load fails: the fresh session's fact decides", async () => {
		const prior = [msg("user", "earlier", "u1"), msg("assistant", "ok", "a1")];
		for (const statesHelpers of [true, false]) {
			const tab = mountTab({ statesHelpers, restoredSessionId: "gone-1", transcript: prior });
			await tab.send("again");
			const text = tab.sent(0);
			expect(text).toContain(INSTRUCTION);
			if (statesHelpers) expect(text).toContain(HELPER_SESSIONS_BLOCK);
			else expect(text).not.toContain("Helper sessions are on");
		}
	});

	it("(3) a helper tab's first send gets the system instruction but no block (loaded session)", async () => {
		const tab = mountTab({
			statesHelpers: true,
			restoredSessionId: "helper-1",
			knownToAgent: ["helper-1"],
			helperTab: true,
		});
		await tab.send("status?");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).not.toContain("Helper sessions are on");
	});

	it("(4) the setting turned off after the session was created doesn't drop the block", async () => {
		const tab = mountTab({ statesHelpers: true, settingAtSend: false });
		await tab.send("hi");
		expect(tab.sent(0)).toContain(HELPER_SESSIONS_BLOCK);
	});

	it("I479 T5: Local sessions turned off in the composer before the first send: no block", async () => {
		const tab = mountTab({ statesHelpers: true, optionsAtSend: { sessionToolsLocal: "off" } });
		await tab.send("hi");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).not.toContain("Helper sessions are on");
	});

	it("I479 T5b: Local sessions turned on in the composer before the first send: the block", async () => {
		const tab = mountTab({ statesHelpers: false, optionsAtSend: { sessionToolsLocal: "on" } });
		await tab.send("hi");
		expect(tab.sent(0)).toContain(HELPER_SESSIONS_BLOCK);
	});

	it("I481 T6: Kiro offers Conductor (all four on): no block", async () => {
		const tab = mountTab({
			statesHelpers: true,
			optionsAtSend: {
				sessionToolsLocal: "on",
				sessionToolsAwareness: "on",
				sessionToolsMessaging: "on",
				sessionToolsConductor: "on",
			},
		});
		await tab.send("hi");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).not.toContain("Helper sessions are on");
	});

	it("I481 T6b: Conductor on with Session messaging off: the block stays", async () => {
		const tab = mountTab({
			statesHelpers: true,
			optionsAtSend: {
				sessionToolsLocal: "on",
				sessionToolsAwareness: "on",
				sessionToolsMessaging: "off",
				sessionToolsConductor: "on",
			},
		});
		await tab.send("hi");
		expect(tab.sent(0)).toContain(HELPER_SESSIONS_BLOCK);
	});

	it("I480 T11: a helper tab whose own Local sessions is on gets no block", async () => {
		const tab = mountTab({
			statesHelpers: true,
			restoredSessionId: "helper-1",
			knownToAgent: ["helper-1"],
			helperTab: true,
			optionsAtSend: { sessionToolsLocal: "on" },
		});
		await tab.send("status?");
		expect(tab.sent(0)).toContain(INSTRUCTION);
		expect(tab.sent(0)).not.toContain("Helper sessions are on");
	});
});

describe("b4 T20b: the first send in a restored helper tab (prompt boundary)", () => {
	const replayedTask = (): ChatMessage => msg("user", "Run the tests", "u-replayed");
	const reply = (): ChatMessage => msg("assistant", "Tests pass.", "a-1");

	// The harness transcript is fixed, so the "once" half (no instruction
	// after a sent row) is case (b).
	it("(a) only replayed user rows: the first send carries the instruction once", async () => {
		const tab = mountTab({
			statesHelpers: false,
			restoredSessionId: "helper-1",
			knownToAgent: ["helper-1"],
			transcript: [replayedTask(), reply()],
			helperTab: true,
			helperDetached: true,
		});
		await tab.send("status?");
		expect(tab.sent(0).split(INSTRUCTION).length - 1).toBe(1);
	});

	it("(b) a user row the plugin sent (sentAt): no instruction", async () => {
		const sent: ChatMessage = { ...msg("user", "Check the build", "u-sent"), sentAt: Date.parse("2026-12-15T10:01:00Z") };
		const tab = mountTab({
			statesHelpers: false,
			restoredSessionId: "helper-1",
			knownToAgent: ["helper-1"],
			transcript: [replayedTask(), reply(), sent],
			helperTab: true,
			helperDetached: true,
		});
		await tab.send("status?");
		expect(tab.sent(0)).not.toContain(INSTRUCTION);
	});

	it("(c) an unmarked restored tab is unchanged: continuing, no instruction", async () => {
		const tab = mountTab({
			statesHelpers: false,
			restoredSessionId: "helper-1",
			knownToAgent: ["helper-1"],
			transcript: [replayedTask(), reply()],
		});
		await tab.send("status?");
		expect(tab.sent(0)).not.toContain(INSTRUCTION);
	});
});
