/**
 * First-run card § 6 in a tab (T11, T14, T2d, T2f, T6c–T6g).
 *
 * Seam (R2): the hooks ChatPanel calls, in ChatPanel's order, over a REAL
 * facts store (`createFirstRunStore`), the real lazy owner, eager initialize,
 * queue adapter and quick-prompt bridge. Fakes only at declared boundaries
 * (R4): the raw detection probes and the agent spawn (`initialize`,
 * `acquireNewSession`). Outcome (R3): how many times the agent was spawned,
 * the composer text, and what was sent.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRef, useState } from "react";
import {
	useFirstRunTabEffects,
	useFirstRunTabGate,
	useStoredFirstPrompt,
	type StoredFirstPrompt,
} from "../useFirstRunTabGate";
import { useLazySession } from "../useLazySession";
import { useEagerInitialize } from "../useEagerInitialize";
import { useQueueOrchestration } from "../useQueueOrchestration";
import { decideProcessHold } from "../../resolvers/process-hold";
import { deriveSendAffordance, isSessionLive } from "../../resolvers/send-affordance";
import { createQuickPromptBridge } from "../../ui/quick-prompt-bridge";
import { useFirstRunCard } from "../../ui/FirstRunCard";
import { runHelperAttach } from "../../ui/ChatPanel";
import {
	createFirstRunStore,
	type FirstRunStore,
} from "../../services/first-run-store";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";
import type { AgentClientPluginSettings } from "../../plugin";
import type { SessionAcquisitionResult } from "../useLazySession";

/** A missing agent's start fails (the spawn can't find the command). */
const failedStart = async (): Promise<SessionAcquisitionResult> => ({
	ok: false,
	error: new Error("command not found"),
});

// ── Store over fake probes ────────────────────────────────────────────────

interface Deferred<T> {
	promise: Promise<T>;
	resolve: (v: T) => void;
	reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const CLAUDE = "claude-code-acp";
const CODEX = "codex-acp";
const KIRO = "kiro-cli";

function makeStore(settingsOver: Partial<AgentClientPluginSettings> = {}) {
	const settings = {
		...DEFAULT_SETTINGS,
		defaultAgentId: CLAUDE,
		...settingsOver,
	} as AgentClientPluginSettings;
	const readyCalls: Array<{
		onResult: (id: string, found: boolean) => void;
		d: Deferred<Set<string>>;
	}> = [];
	const restCalls = { cli: 0, node: 0, path: 0 };
	const store: FirstRunStore = createFirstRunStore({
		probeReady: (onResult) => {
			const d = deferred<Set<string>>();
			readyCalls.push({ onResult, d });
			return d.promise;
		},
		probeCliOnly: async () => {
			restCalls.cli++;
			return new Set();
		},
		probeNode: async () => {
			restCalls.node++;
			return true;
		},
		probePathMissing: async () => {
			restCalls.path++;
			return new Map();
		},
		getSettings: () => settings,
		updateSettings: async () => {},
		subscribeSettings: () => () => {},
		install: async () => ({ ok: true }) as never,
		defaultCommandFor: () => null,
		notifyDefaultAgent: () => {},
		setTimer: () => 0,
		clearTimer: () => {},
	});
	return { store, settings, readyCalls, restCalls };
}

/** Answer the first `ready` probe with `found` and let everything settle. */
async function warm(
	s: ReturnType<typeof makeStore>,
	found: string[],
	how: "ensure" | "detect" = "ensure",
): Promise<void> {
	await act(async () => {
		if (how === "ensure") s.store.ensure();
		else void s.store.detectAgents();
		await Promise.resolve();
		s.readyCalls[0].d.resolve(new Set(found));
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});
}

const flush = () =>
	act(async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});

// ── The tab, wired as ChatPanel wires it ──────────────────────────────────

interface TabProps {
	agentId: string;
	messages: unknown[];
	initialPrompt?: StoredFirstPrompt;
}

function mountTab(
	s: ReturnType<typeof makeStore>,
	props: TabProps,
	opts: { eager?: boolean; acquire?: () => Promise<SessionAcquisitionResult> } = {},
) {
	const spawn = { initialize: 0, acquire: 0, load: 0 };
	const sent: string[] = [];
	const hook = renderHook(
		(p: TabProps) => {
			const agentIdRef = useRef(p.agentId);
			agentIdRef.current = p.agentId;
			const messageCountRef = useRef(p.messages.length);
			messageCountRef.current = p.messages.length;
			const [composer, setComposer] = useState("");
			const composerRef = useRef(composer);
			composerRef.current = composer;

			const gate = useFirstRunTabGate({
				store: s.store,
				getSettings: () => s.settings,
				agentId: p.agentId,
				agentIdRef,
				messageCount: p.messages.length,
				messageCountRef,
			});
			useEagerInitialize({
				decision: decideProcessHold({
					isActive: true,
					origin: "fresh",
					hasForkSource: false,
					liveSession: false,
					idleMs: 0,
					busy: [],
					setupNeeded: gate.setupNeeded,
				}),
				isInitialized: () => false,
				initialize: async () => {
					spawn.initialize++;
				},
			});
			const lazy = useLazySession({
				acquireNewSession: async () => {
					spawn.acquire++;
					return opts.acquire ? opts.acquire() : { ok: true, sessionId: "s1" };
				},
				loadExistingSession: async (id: string) => {
					spawn.load++;
					return { ok: true, sessionId: id };
				},
				sendPrompt: async () => {},
				eagerAcquire: opts.eager ?? true,
				canStart: gate.canStart,
			});
			const lazyStateRef = useRef(lazy.state);
			lazyStateRef.current = lazy.state;
			const queue = useQueueOrchestration({
				acquire: () => lazy.onSendClick(""),
				flushDispatch: (m) => sent.push(m.content),
				clearComposer: () => setComposer(""),
				cancelTurn: () => {},
			});
			const isQueuedRef = useRef(queue.isQueued);
			isQueuedRef.current = queue.isQueued;
			const liveRef = useRef({ lazy, queue, gate });
			liveRef.current = { lazy, queue, gate };
			useFirstRunTabEffects({
				gate,
				lazyState: lazy.state,
				agentIdRef,
				isQueued: queue.isQueued,
				releaseQueued: () => queue.dispatch({ type: "editQueued" }),
			});
			const [bridge] = useState(() =>
					createQuickPromptBridge({
						getComposerText: () => composerRef.current,
						getSelectionText: () => null,
						isSending: () => false,
						isSessionLive: () => isSessionLive(lazyStateRef.current),
						isQueued: () => isQueuedRef.current,
						setComposerText: setComposer,
						queueMessage: (text) => {
							liveRef.current.queue.dispatch({
								type: "sendWhilePreReady",
								message: { content: text },
							});
							liveRef.current.lazy.onSendClick(text);
						},
						sendMessage: (text) => sent.push(text),
						openInNewTab: () => {},
						getContainer: () => null,
						notify: () => {},
						getActiveAgentId: () => agentIdRef.current,
						getActiveModes: () => null,
						getAgents: () => [],
						isSetupNeeded: () => liveRef.current.gate.isSetupNeeded(),
					}),
			);
			useStoredFirstPrompt({
				initialPrompt: p.initialPrompt,
				store: s.store,
				snapshot: gate.snapshot,
				getSettings: () => s.settings,
				agentIdRef,
				getComposerText: () => composerRef.current,
				setComposerText: setComposer,
				fireOrQueue: bridge.fireOrQueue,
			});
			const send = (text: string) => {
				const a = deriveSendAffordance({
					lazyState: lazy.state,
					isSending: false,
					isQueued: queue.isQueued,
					hasContent: text.trim() !== "",
					isRestoringSession: false,
					setupNeeded: gate.setupNeeded,
				});
				return a;
			};
			// The card, wired as ChatPanel wires it: same snapshot, same
			// measured start, Try anyway through wakeNow({ explicit }).
			const firstRunCard = useFirstRunCard({
				store: s.store,
				getSettings: () => s.settings,
				snapshot: gate.snapshot,
				surface: {
					targetAgentId: p.agentId,
					surface: "tab",
					messageCount: p.messages.length,
					sessionReachedReady: gate.reachedReady,
				},
				actions: {
					chat: () => {},
					openSettings: () => {},
					openUrl: () => {},
					copyText: async () => {},
					tryAnyway: () => {
						void liveRef.current.lazy.wakeNow(() => true, { explicit: true });
					},
				},
			});
			return {
				gate,
				lazy,
				queue,
				composer,
				setComposer,
				bridge,
				send,
				card: firstRunCard.card,
				onCardAction: firstRunCard.onAction,
			};
		},
		{ initialProps: props },
	);
	return { hook, spawn, sent };
}

// ── T11 / T14: nothing spawns under a card ────────────────────────────────

describe("rendered boundary: nothing spawns under a card (T11)", () => {
	it("an active fresh tab on a missing built-in, warm store: no spawn at mount, send, typing or attach", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await flush();
		expect(hook.result.current.gate.setupNeeded).toBe(true);
		await act(async () => {
			hook.result.current.lazy.onComposerChange("h");
			hook.result.current.lazy.onSendClick("hello");
			hook.result.current.lazy.onAttachIntent();
			await new Promise((r) => setTimeout(r, 300));
		});
		expect(spawn).toEqual({ initialize: 0, acquire: 0, load: 0 });
		expect(hook.result.current.send("hello")).toMatchObject({
			canSend: false,
			buttonDisabled: true,
			reason: "setup-needed",
		});
	});

	it("Try anyway starts exactly once; the card goes and send unblocks (T2d)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await flush();
		await act(async () => {
			await hook.result.current.lazy.wakeNow(() => true, { explicit: true });
		});
		await flush();
		expect(spawn.acquire).toBe(1);
		expect(hook.result.current.gate.setupNeeded).toBe(false);
		expect(hook.result.current.send("hello").canSend).toBe(true);
	});

	it("after a measured start an idle release brings no card back; switching agents does (T2f)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await act(async () => {
			await hook.result.current.lazy.wakeNow(() => true, { explicit: true });
		});
		await flush();
		act(() => {
			hook.result.current.lazy.release();
		});
		await flush();
		expect(hook.result.current.lazy.state).toBe("released");
		expect(hook.result.current.gate.setupNeeded).toBe(false);

		hook.rerender({ agentId: CODEX, messages: [] });
		await flush();
		expect(hook.result.current.gate.setupNeeded).toBe(true);
		hook.rerender({ agentId: CLAUDE, messages: [] });
		await flush();
		expect(hook.result.current.gate.setupNeeded).toBe(true);
	});

	it("New chat from a chat with messages on a missing built-in starts nothing (T14)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn } = mountTab(
			s,
			{ agentId: CLAUDE, messages: [{ id: "m1" }] },
			{ eager: false },
		);
		await flush();
		expect(hook.result.current.gate.setupNeeded).toBe(false);
		let outcome: unknown;
		await act(async () => {
			outcome = await hook.result.current.lazy.acquireNow({ clearedChat: true });
		});
		hook.rerender({ agentId: CLAUDE, messages: [] });
		await flush();
		expect(outcome).toBe("blocked");
		expect(spawn.acquire).toBe(0);
		expect(hook.result.current.gate.setupNeeded).toBe(true);
	});

	it("a working agent gets no card and its empty tab starts no CLI, Node or path probe", async () => {
		const s = makeStore();
		// Warmed the way the landing picker warms it: the ready probe only.
		await warm(s, [CLAUDE], "detect");
		const { hook, spawn } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await flush();
		expect(hook.result.current.gate.setupNeeded).toBe(false);
		expect(spawn.acquire).toBe(1);
		expect(s.restCalls).toEqual({ cli: 0, node: 0, path: 0 });
	});
});

// ── T6c / T6e: send paths and the queue ───────────────────────────────────

describe("send paths under a card", () => {
	it("a quick prompt under a card lands in the composer and nothing sends (T6c)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn, sent } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await flush();
		act(() => hook.result.current.bridge.fireOrQueue("summarize"));
		await flush();
		expect(hook.result.current.composer).toBe("summarize");
		expect(sent).toEqual([]);
		expect(hook.result.current.queue.isQueued).toBe(false);
		expect(spawn.acquire).toBe(0);
	});

	it("a message queued on a cold store returns to the composer as a draft when the card appears (T6e)", async () => {
		const s = makeStore();
		const pending = deferred<{ ok: true; sessionId: string }>();
		const { hook, sent } = mountTab(
			s,
			{ agentId: CLAUDE, messages: [] },
			{ eager: false, acquire: () => pending.promise },
		);
		await flush();
		// Cold store: no facts yet, so the send isn't blocked and queues.
		act(() => {
			hook.result.current.setComposer("first message");
		});
		act(() => {
			hook.result.current.bridge.fireOrQueue("first message");
		});
		await flush();
		expect(hook.result.current.queue.isQueued).toBe(true);

		await act(async () => {
			s.readyCalls[0].d.resolve(new Set([KIRO]));
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		expect(hook.result.current.gate.setupNeeded).toBe(true);
		expect(hook.result.current.queue.isQueued).toBe(false);
		expect(hook.result.current.composer).toBe("first message");
		expect(sent).toEqual([]);
	});
});

// ── T6d / T6f / T6g: stored first prompts ─────────────────────────────────

describe("stored first prompt (T6d, T6f, T6g)", () => {
	it("warm store, missing built-in: the prompt becomes a draft and nothing spawns (T6d)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn, sent } = mountTab(s, {
			agentId: CLAUDE,
			messages: [],
			initialPrompt: { text: "plan my week", send: true },
		});
		await flush();
		expect(hook.result.current.composer).toBe("plan my week");
		expect(sent).toEqual([]);
		expect(spawn).toEqual({ initialize: 0, acquire: 0, load: 0 });
	});

	it("cold store: waits for the target's own answer, then fires before the slowest agent answers (T6f)", async () => {
		const s = makeStore();
		const { hook, sent } = mountTab(s, {
			agentId: CLAUDE,
			messages: [],
			initialPrompt: { text: "hello", send: true },
		});
		await flush();
		expect(sent).toEqual([]);
		expect(s.readyCalls).toHaveLength(1);
		await act(async () => {
			s.readyCalls[0].onResult(CLAUDE, true);
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		// The probe hasn't settled (other agents pending); the prompt went.
		await flush();
		expect(hook.result.current.composer).toBe("");
		expect(hook.result.current.queue.isQueued || sent.includes("hello")).toBe(true);
	});

	it("a re-probe with stale facts on screen: the target's own found answer waits for the settle, then fires (L1)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		// A Settings fix or Re-detect: new epoch, the old facts (no Claude
		// Code) stay on screen while the new probe runs.
		act(() => s.store.clear());
		const { hook, sent } = mountTab(s, {
			agentId: CLAUDE,
			messages: [],
			initialPrompt: { text: "hello", send: true },
		});
		await flush();
		const call = s.readyCalls[s.readyCalls.length - 1];
		await act(async () => {
			call.onResult(CLAUDE, true);
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		// Not turned into a draft on the stale card.
		expect(hook.result.current.composer).toBe("");
		await act(async () => {
			call.d.resolve(new Set([KIRO, CLAUDE]));
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		// Fired (queued for the connecting session, or sent), not drafted.
		expect(hook.result.current.queue.isQueued || sent.includes("hello")).toBe(true);
	});

	it("text typed while the prompt waits survives, with the stored text appended (T6f)", async () => {
		const s = makeStore();
		const { hook, sent } = mountTab(s, {
			agentId: CLAUDE,
			messages: [],
			initialPrompt: { text: "stored", send: true },
		});
		await flush();
		act(() => hook.result.current.setComposer("my own words"));
		await act(async () => {
			s.readyCalls[0].onResult(CLAUDE, true);
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		expect(hook.result.current.composer).toBe("my own words\nstored");
		expect(sent).toEqual([]);
		expect(hook.result.current.queue.isQueued).toBe(false);
	});

	it("a rejecting ready probe settles and the prompt becomes a draft, not a forever wait (T6g)", async () => {
		const s = makeStore();
		// Cold store: today's eager start still runs before facts (§ 2 First
		// paint) and fails; the prompt itself starts nothing more.
		const { hook, sent, spawn } = mountTab(
			s,
			{
				agentId: CLAUDE,
				messages: [],
				initialPrompt: { text: "draft me", send: true },
			},
			{ acquire: failedStart },
		);
		await flush();
		await act(async () => {
			s.readyCalls[0].d.reject(new Error("probe failed"));
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		expect(hook.result.current.composer).toBe("draft me");
		expect(sent).toEqual([]);
		expect(spawn.acquire).toBe(1);
	});

	it("a blank-command built-in becomes a draft once the probe settles (T6g)", async () => {
		const base = makeStore();
		const s = makeStore({
			gemini: { ...base.settings.gemini, command: "" },
		});
		const { hook, sent } = mountTab(
			s,
			{
				agentId: "gemini-cli",
				messages: [],
				initialPrompt: { text: "blank", send: true },
			},
			{ acquire: failedStart },
		);
		await flush();
		await act(async () => {
			s.readyCalls[0].d.resolve(new Set([KIRO]));
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		expect(hook.result.current.composer).toBe("blank");
		expect(sent).toEqual([]);
	});

	it("a tab mounted after the settle at a working agent fires on mount (T6g)", async () => {
		const s = makeStore();
		await warm(s, [CLAUDE]);
		const { hook, sent } = mountTab(s, {
			agentId: CLAUDE,
			messages: [],
			initialPrompt: { text: "go", send: true },
		});
		await flush();
		expect(hook.result.current.queue.isQueued || sent.includes("go")).toBe(true);
	});
});

// ── The card in the tab (T2d, T2f UI part) ────────────────────────────────

describe("the card in a tab", () => {
	it("shows exactly when the gate blocks; Try anyway from the card starts once and removes it (T2d)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook, spawn } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await flush();
		expect(hook.result.current.card).not.toBeNull();
		expect(hook.result.current.gate.setupNeeded).toBe(true);
		await act(async () => {
			hook.result.current.onCardAction({ kind: "try-anyway", agentId: CLAUDE });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		expect(spawn.acquire).toBe(1);
		expect(hook.result.current.card).toBeNull();
		expect(hook.result.current.gate.setupNeeded).toBe(false);
	});

	it("after a measured start an idle release brings no card back (T2f)", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook } = mountTab(s, { agentId: CLAUDE, messages: [] });
		await act(async () => {
			hook.result.current.onCardAction({ kind: "try-anyway", agentId: CLAUDE });
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		act(() => {
			hook.result.current.lazy.release();
		});
		await flush();
		expect(hook.result.current.card).toBeNull();
		hook.rerender({ agentId: CODEX, messages: [] });
		await flush();
		expect(hook.result.current.card).not.toBeNull();
	});

	it("a chat with messages never shows a card", async () => {
		const s = makeStore();
		await warm(s, [KIRO]);
		const { hook } = mountTab(s, { agentId: CLAUDE, messages: [{ id: "m1" }] }, { eager: false });
		await flush();
		expect(hook.result.current.card).toBeNull();
	});
});

// ── Helper tabs (Agent-Spawned Sessions) meet the gate ────────────────────

describe("an attached helper tab", () => {
	it("an attach counts as a measured start: the helper loads, no card, send allowed (review round 7 M1)", async () => {
		const s = makeStore();
		// Settled facts that lack the agent the helper's process is running.
		await warm(s, [KIRO]);
		const { hook, spawn } = mountTab(s, { agentId: CLAUDE, messages: [] }, { eager: false });
		await flush();
		expect(hook.result.current.card).not.toBeNull();
		await act(async () => {
			runHelperAttach(
				{ attached: true, helperId: "helper-1", epoch: 1, stoppedHelpers: 0, parentSessionId: null, turnId: null },
				{
					applyInitCapabilities: () => {},
					markStarted: () => hook.result.current.gate.markReachedReady(CLAUDE),
					adoptNow: (id) => void hook.result.current.lazy.adoptNow(id),
					appendRow: () => {},
					parentLabel: () => null,
					attachedAsHelper: () => true,
					claimRunsInRow: () => true,
				},
			);
			for (let i = 0; i < 10; i++) await Promise.resolve();
		});
		await flush();
		expect(spawn.load).toBe(1);
		expect(hook.result.current.card).toBeNull();
		expect(hook.result.current.gate.isSetupNeeded()).toBe(false);
		expect(hook.result.current.send("hello").reason).not.toBe("setup-needed");
	});
});
