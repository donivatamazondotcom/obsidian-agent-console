/**
 * Agent-Spawned Sessions b2, step 3c — the readers of a turn's end at the
 * ChatPanel edge (§3 A message queued when the turn ends, The unseen mark
 * across a wake, How an engine-started turn's end is recorded, Busy signal;
 * §11 Counting messages).
 *
 * Seams (R2): the public `useAgentMessages` API (its turn-close facts, read by
 * ChatPanel at the `isSending` true→false edge), and the pure owners ChatPanel
 * hands those facts to: the queue reducer, `shouldNotifySystem`,
 * `nextTabUnseen` / `useTabUnseen`, `hasFailedTurnBanner` / `deriveTabState`
 * and `decideProcessHold`. Only the ACP port is faked (R4). Assertions are on
 * the decisions and persisted fields (R3); expected values are literals (R5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import { useTabUnseen } from "../useTabUnseen";
import {
	queueOrchestrationReducer,
	type QueueOrchestrationState,
} from "../../services/queue-orchestration-reducer";
import { shouldNotifySystem } from "../../resolvers/notify-gate";
import { nextTabUnseen } from "../../resolvers/tab-unseen";
import { deriveTabState, hasFailedTurnBanner } from "../../resolvers/tab-state";
import { decideProcessHold } from "../../resolvers/process-hold";
import { hasMessagesToKeep } from "../../resolvers/turn-prompt";
import { decideLoadReplay } from "../../resolvers/load-replay";
import { hasConversation } from "../../resolvers/turn-prompt";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type {
	ChatSession,
	EngineStopKind,
	SessionUpdate,
	TeardownCause,
	TurnEnd,
	TurnStopKind,
} from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const T0 = Date.UTC(2026, 11, 13, 20, 0, 0);

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

type Prompt = {
	resolve: (r: { stopKind: TurnStopKind }) => void;
	reject: (e: unknown) => void;
};

function setup(opts: { attached?: boolean } = {}) {
	const prompts: Prompt[] = [];
	const sendPrompt = vi.fn(
		() =>
			new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => {
				prompts.push({ resolve, reject });
			}),
	);
	const state = { attached: opts.attached ?? false };
	const agentClient = {
		sendPrompt,
		isAttached: () => state.attached,
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	return { ...hook, prompts, state };
}

type Result = { current: ReturnType<typeof useAgentMessages> };

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feed(result: Result, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) result.current.enqueueUpdate(u);
	});
	await flushBatch();
}

function send(result: Result, text = "go") {
	let p!: Promise<void>;
	act(() => {
		p = result.current.sendMessage(text, { vaultBasePath: "/vault", contextNotes: [] });
	});
	return p;
}

async function answer(prompts: Prompt[], stopKind: TurnStopKind = "endTurn") {
	await act(async () => {
		prompts[prompts.length - 1].resolve({ stopKind });
		await Promise.resolve();
	});
	await flushBatch();
}

async function fail(prompts: Prompt[], p: Promise<void>) {
	await act(async () => {
		prompts[prompts.length - 1].reject(new Error("boom"));
		await p;
	});
	await flushBatch();
}

const start = (turnId: string): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "start", turnId }) as SessionUpdate;
const endTurn = (turnId: string, stopKind?: EngineStopKind): SessionUpdate =>
	({
		type: "engine_turn_effect",
		sessionId: "s1",
		effect: "end",
		turnId,
		cause: "turn_end",
		...(stopKind ? { stopKind } : {}),
	}) as SessionUpdate;
const endTeardown = (turnId: string, teardownCause: TeardownCause): SessionUpdate =>
	({
		type: "engine_turn_effect",
		sessionId: "s1",
		effect: "end",
		turnId,
		cause: "teardown",
		teardownCause,
	}) as SessionUpdate;
const settle = (turnId: string): SessionUpdate =>
	({ type: "engine_turn_effect", sessionId: "s1", effect: "settle", turnId }) as SessionUpdate;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Message state: the facts ChatPanel reads at the isSending edge
// ---------------------------------------------------------------------------

describe("turn close: set in the same step that turns isSending false", () => {
	it("a prompted turn's response is reported with its outcome", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		expect(result.current.promptSending).toBe(true);
		expect(result.current.engineTurnLive).toBe(false);
		await answer(prompts, "endTurn");
		expect(result.current.isSending).toBe(false);
		expect(result.current.getTurnClose()).toEqual({
			reported: true,
			outcome: "endTurn",
			prompted: true,
			synthetic: false,
			attached: false,
		});
	});

	it("a prompted turn's error is reported as failed", async () => {
		const { result, prompts } = setup();
		const p = send(result);
		await flushBatch();
		await fail(prompts, p);
		expect(result.current.getTurnClose()).toMatchObject({
			reported: true,
			outcome: "failed",
			prompted: true,
		});
	});

	it("Stop in a prompted turn is not reported", async () => {
		const { result } = setup();
		void send(result);
		await flushBatch();
		act(() => result.current.discardPendingTurn());
		expect(result.current.isSending).toBe(false);
		expect(result.current.getTurnClose()).toMatchObject({
			reported: false,
			prompted: true,
		});
	});

	const synthRows: Array<[string, SessionUpdate, boolean, string | null]> = [
		["turn_end end_turn", endTurn("t1", "endTurn"), true, "endTurn"],
		["turn_end cancelled (no Stop)", endTurn("t1", "cancelled"), true, "cancelled"],
		["turn_end error", endTurn("t1", "error"), true, "failed"],
		["a process exit", endTeardown("t1", "exited"), false, "failed"],
		["a plugin-ended turn", endTeardown("t1", "ended-by-plugin"), false, "cancelled"],
	];
	for (const [name, end, reported, outcome] of synthRows) {
		it(`an engine-started turn ended by ${name}: reported ${reported}, outcome ${outcome}`, async () => {
			const { result } = setup();
			await feed(result, start("t1"));
			expect(result.current.engineTurnLive).toBe(true);
			expect(result.current.promptSending).toBe(false);
			await feed(result, end, settle("t1"));
			expect(result.current.isSending).toBe(false);
			expect(result.current.getTurnClose()).toEqual({
				reported,
				outcome,
				prompted: false,
				synthetic: true,
				attached: false,
			});
		});
	}

	it("Stop in an engine-started turn is not reported", async () => {
		const { result } = setup();
		await feed(result, start("t1"));
		act(() => result.current.discardPendingTurn());
		expect(result.current.getTurnClose()).toMatchObject({
			reported: false,
			synthetic: true,
			prompted: false,
		});
	});

	it("New chat and a local restore during an engine-started turn are not reported", async () => {
		const a = setup();
		await feed(a.result, start("t1"));
		act(() => a.result.current.clearMessages());
		expect(a.result.current.getTurnClose()).toMatchObject({ reported: false, outcome: null });

		const b = setup();
		await feed(b.result, start("t1"));
		act(() => b.result.current.setMessagesFromLocal([]));
		expect(b.result.current.getTurnClose()).toMatchObject({ reported: false, outcome: null });
	});

	it("a reset when no turn is live leaves the last close as it was", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		await answer(prompts, "endTurn");
		act(() => result.current.clearPendingUpdates());
		act(() => result.current.clearMessages());
		expect(result.current.getTurnClose()).toMatchObject({ reported: true, outcome: "endTurn" });
	});

	it("rule-3 order: the run held a prompted turn, and the close is the wake's", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		await feed(result, start("t9"));
		await answer(prompts, "endTurn");
		expect(result.current.isSending).toBe(true);
		expect(result.current.engineTurnLive).toBe(true);
		expect(result.current.promptSending).toBe(false);
		await feed(result, endTurn("t9", "error"), settle("t9"));
		expect(result.current.getTurnClose()).toEqual({
			reported: true,
			outcome: "failed",
			prompted: true,
			synthetic: true,
			attached: false,
		});
	});

	it("a later wake on its own starts a new run with no prompted turn", async () => {
		const { result, prompts } = setup();
		void send(result);
		await flushBatch();
		await answer(prompts, "endTurn");
		await feed(result, start("t2"), endTurn("t2", "endTurn"), settle("t2"));
		expect(result.current.getTurnClose()).toMatchObject({ prompted: false, synthetic: true });
	});

	it("an attached helper tab's close says so", async () => {
		const { result } = setup({ attached: true });
		await feed(result, start("t1"), endTurn("t1", "endTurn"), settle("t1"));
		expect(result.current.getTurnClose()).toMatchObject({ attached: true, synthetic: true });
	});
});

describe("lastTurnEnd across a wake", () => {
	it("a synthetic end is marked synthetic", async () => {
		const { result } = setup();
		await feed(result, start("t1"), endTurn("t1", "endTurn"), settle("t1"));
		expect(result.current.lastTurnEnd?.synthetic).toBe(true);
	});

	it("a wake after a failed prompt keeps the prompt's banner on the record", async () => {
		const { result, prompts } = setup();
		const p = send(result);
		await flushBatch();
		await fail(prompts, p);
		const banner = result.current.lastTurnEnd?.errorInfo;
		expect(banner).toBeDefined();
		await feed(result, start("t1"), endTurn("t1", "endTurn"), settle("t1"));
		expect(result.current.lastTurnEnd?.outcome).toBe("endTurn");
		expect(result.current.lastTurnEnd?.errorInfo).toBe(banner);
		// The user's next prompted turn ends the vouching.
		void send(result);
		await flushBatch();
		await answer(prompts, "endTurn");
		expect(result.current.lastTurnEnd?.errorInfo).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// The queue: send only after a reported end that isn't failed (Decision 17)
// ---------------------------------------------------------------------------

describe("queue reducer: turnEnded { reported, outcome }", () => {
	const held: QueueOrchestrationState = {
		pending: { content: "queued" },
	} as QueueOrchestrationState;
	const kinds = (s: QueueOrchestrationState, reported: boolean, outcome: TurnEnd["outcome"] | null) =>
		queueOrchestrationReducer(s, { type: "turnEnded", reported, outcome }).effects.map(
			(e) => e.kind,
		);

	const table: Array<[boolean, TurnEnd["outcome"] | null, "sent" | "draft"]> = [
		[true, "endTurn", "sent"],
		[true, "cancelled", "sent"],
		[true, "maxTokens", "sent"],
		[true, "unknown", "sent"],
		[true, "failed", "draft"],
		[false, "endTurn", "draft"],
		[false, "cancelled", "draft"],
		[false, "failed", "draft"],
		[false, null, "draft"],
	];
	for (const [reported, outcome, want] of table) {
		it(`reported ${reported}, outcome ${outcome}: ${want}`, () => {
			const effects = kinds(held, reported, outcome);
			if (want === "sent") expect(effects).toContain("flushDispatch");
			else expect(effects).not.toContain("flushDispatch");
		});
	}

	it("the steer branch stays first: a steer-held message waits even on a reported end", () => {
		const steer = { pending: { content: "redirect" }, steering: true } as QueueOrchestrationState;
		const r = queueOrchestrationReducer(steer, {
			type: "turnEnded",
			reported: true,
			outcome: "endTurn",
		});
		expect(r.effects).toEqual([]);
		expect(r.state.pending).not.toBeNull();
	});

	it("nothing queued: nothing happens", () => {
		expect(kinds({ pending: null } as QueueOrchestrationState, true, "endTurn")).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// The completion notification: one owner, an outcome input at turn end only
// ---------------------------------------------------------------------------

describe("shouldNotifySystem: the turn-end facts", () => {
	const away = { visibilityState: "hidden" as const, hasFocus: false, enabled: true };
	const facts = (
		prompted: boolean,
		synthetic: boolean,
		outcome: TurnEnd["outcome"] | null,
		attached = false,
	) => ({ ...away, turnEnd: { prompted, synthetic, outcome, attached } });

	it("without the turn input (the permission site) it decides as before", () => {
		expect(shouldNotifySystem(away)).toBe(true);
	});

	for (const outcome of ["endTurn", "unknown"] as const) {
		it(`a wake that ends ${outcome} notifies`, () => {
			expect(shouldNotifySystem(facts(false, true, outcome))).toBe(true);
		});
	}
	for (const outcome of ["failed", "cancelled", "maxTokens", null] as const) {
		it(`a wake that ends ${outcome} doesn't notify`, () => {
			expect(shouldNotifySystem(facts(false, true, outcome))).toBe(false);
		});
	}

	it("an attached helper tab's wake never notifies", () => {
		expect(shouldNotifySystem(facts(false, true, "endTurn", true))).toBe(false);
	});

	it("a run the user prompted notifies, also in a helper tab and when its wake failed", () => {
		expect(shouldNotifySystem(facts(true, false, "endTurn"))).toBe(true);
		expect(shouldNotifySystem(facts(true, false, "endTurn", true))).toBe(true);
		expect(shouldNotifySystem(facts(true, true, "failed"))).toBe(true);
		expect(shouldNotifySystem(facts(true, true, "failed", true))).toBe(true);
	});

	it("the user looking still wins", () => {
		expect(
			shouldNotifySystem({
				visibilityState: "visible",
				hasFocus: true,
				enabled: true,
				turnEnd: { prompted: false, synthetic: true, outcome: "endTurn", attached: false },
			}),
		).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// The unseen mark across a wake
// ---------------------------------------------------------------------------

describe("unseen mark: a wake never clears it", () => {
	const ended = (outcome: TurnEnd["outcome"], synthetic: boolean) =>
		({ type: "turnEnded", outcome, viewed: false, synthetic }) as const;

	it("a stopped-early mark survives a wake that ends end_turn and one that ends cancelled", () => {
		const stopped = { kind: "stopped" } as const;
		expect(nextTabUnseen(stopped, ended("endTurn", true))).toEqual(stopped);
		expect(nextTabUnseen(stopped, ended("cancelled", true))).toEqual(stopped);
	});

	it("a finished mark survives a wake that ends cancelled", () => {
		const done = { kind: "done" } as const;
		expect(nextTabUnseen(done, ended("cancelled", true))).toEqual(done);
	});

	it("a wake with no mark before gives finished or stopped early as a prompted turn would", () => {
		expect(nextTabUnseen(null, ended("endTurn", true))).toEqual({ kind: "done" });
		expect(nextTabUnseen(null, ended("failed", true))).toEqual({ kind: "stopped" });
		expect(nextTabUnseen(null, ended("maxTokens", true))).toEqual({ kind: "stopped" });
		expect(nextTabUnseen(null, ended("cancelled", true))).toBeNull();
	});

	it("a prompted turn keeps today's rules", () => {
		expect(nextTabUnseen({ kind: "stopped" }, ended("endTurn", false))).toEqual({ kind: "done" });
		expect(nextTabUnseen({ kind: "done" }, ended("cancelled", false))).toBeNull();
	});

	it("useTabUnseen: an engine-started turn's start doesn't clear the mark; the user's own send does", () => {
		const containerRef = { current: null };
		const turn = (seq: number, outcome: TurnEnd["outcome"], synthetic?: boolean): TurnEnd => ({
			seq,
			outcome,
			...(synthetic ? { synthetic: true } : {}),
		});
		const props = {
			lastTurnEnd: null as TurnEnd | null,
			isUserSending: false,
			isActive: false,
			containerRef,
		};
		const { result, rerender } = renderHook((p: typeof props) => useTabUnseen(p), {
			initialProps: props,
		});
		rerender({ ...props, lastTurnEnd: turn(1, "failed") });
		expect(result.current).toEqual({ kind: "stopped" });
		// A wake runs: the combined isSending goes true, the user's doesn't.
		rerender({ ...props, lastTurnEnd: turn(1, "failed"), isUserSending: false });
		rerender({ ...props, lastTurnEnd: turn(2, "endTurn", true) });
		expect(result.current).toEqual({ kind: "stopped" });
		rerender({ ...props, lastTurnEnd: turn(2, "endTurn", true), isUserSending: true });
		expect(result.current).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// The tab keeps `failed` while a failed prompt's banner is up (I316)
// ---------------------------------------------------------------------------

describe("tab state: failed kept under a failed prompt's banner", () => {
	it("a wake after a failed prompt keeps the tab failed while the banner is up", () => {
		const banner = { title: "Send failed", message: "boom" };
		const afterWake: TurnEnd = { seq: 2, outcome: "endTurn", synthetic: true, errorInfo: banner };
		expect(hasFailedTurnBanner(afterWake, banner)).toBe(true);
		expect(
			deriveTabState({
				releaseCause: null,
				lifecycle: "ready",
				isSending: false,
				hasActivePermission: false,
				unseen: null,
				hasHeldSession: false,
				hasFailedTurnBanner: hasFailedTurnBanner(afterWake, banner),
			}),
		).toBe("failed");
		// Dismissing the banner clears it.
		expect(hasFailedTurnBanner(afterWake, null)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Busy signal (§3)
// ---------------------------------------------------------------------------

describe("decideProcessHold: engineTurn", () => {
	it("a background tab with a live engine-started turn holds its process", () => {
		expect(
			decideProcessHold({
				isActive: false,
				origin: "restored",
				hasForkSource: false,
				liveSession: true,
				idleMs: 2 * 60 * 60_000,
				busy: ["engineTurn"],
			}),
		).toEqual({ kind: "hold", reason: "busy", signal: "engineTurn" });
	});
});

// ---------------------------------------------------------------------------
// T23's ChatPanel cases (§11 Counting messages)
// ---------------------------------------------------------------------------

describe("a tab that holds only rows", () => {
	const rowsOnly: ChatMessage[] = [
		{
			id: "n1",
			role: "system",
			content: [
				{
					type: "session_notification",
					callerSessionId: "helper-1",
					senderLabel: "Helper",
					severity: null,
					text: "hi",
					notifyId: null,
				},
			],
			timestamp: new Date(T0),
		},
	];

	it("a load into it that replays nothing isn't judged empty", () => {
		expect(
			decideLoadReplay({
				replayedConversationUpdates: 0,
				expectsConversation: hasConversation(rowsOnly),
			}),
		).toEqual({ kind: "loaded" });
	});

	it("keeps its session ID across an idle release", () => {
		expect(hasMessagesToKeep(rowsOnly)).toBe(true);
		expect(hasMessagesToKeep([])).toBe(false);
	});
});
