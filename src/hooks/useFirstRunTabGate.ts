/**
 * First-run gates for one tab (design C § 6). ChatPanel's wiring, extracted
 * so the tested wiring is the shipped wiring (as `buildAiRenameDeps` does).
 *
 * - `useFirstRunTabGate` (called before the spawn gate and the lazy owner):
 *   subscribes to the facts store, seeding synchronously on first render, and
 *   returns `setupNeeded` for render plus `canStart` / `isSetupNeeded` for
 *   call time. Call-time reads go to live sources (the store snapshot, the
 *   tab's agent ref, the message-count ref), never to a flag written during
 *   render, because New chat clears messages and acquires in the same tick.
 * - `useFirstRunTabEffects` (called once the lazy owner and the queue exist):
 *   records a measured start (the session reached ready for this agent), and
 *   sends a message queued before the card appeared back to the composer as a
 *   draft through the queue's `editQueued` path.
 * - `useStoredFirstPrompt`: a stored first prompt (landing launch, `newTab:`
 *   quick prompt, URI) waits for the target's own `ready` answer, then fires
 *   or becomes a draft; text typed while it waited is never overwritten.
 *
 * Probes: an empty tab starts only today's `ready` probe (`detectAgents`).
 * The CLI, Node and path facts start (`ensure`) only once `ready` has answered
 * without a built-in target, so a machine whose agents work spawns nothing new.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { useCallback, useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import type { AgentClientPluginSettings } from "../plugin";
import type { FirstRunSnapshot, FirstRunStore } from "../services/first-run-store";
import { isBuiltInAgent, isFirstRunCardVisible } from "../services/first-run-gate";
import { isSessionLive } from "../resolvers/send-affordance";
import type { TabSessionState } from "../types/tab";

export type FirstRunGateStore = Pick<
	FirstRunStore,
	"getSnapshot" | "subscribe" | "ensure" | "detectAgents" | "currentReadyAnswer"
>;

export interface FirstRunTabGateArgs {
	store: FirstRunGateStore;
	getSettings: () => AgentClientPluginSettings;
	/** The tab's agent this render. */
	agentId: string;
	/** The tab's agent, read at call time (ChatPanel's `tabAgentIdRef`). */
	agentIdRef: { readonly current: string };
	/** Messages in the chat this render. */
	messageCount: number;
	/** The message count, read at call time (ChatPanel's `messageCountRef`). */
	messageCountRef: { readonly current: number };
}

export interface FirstRunTabGate {
	snapshot: FirstRunSnapshot;
	/** A card is visible for this tab this render (§ 6 `setupNeeded`). */
	setupNeeded: boolean;
	/** The same question at call time; `clearedChat` judges the chat after a clear. */
	isSetupNeeded: (opts?: { clearedChat?: boolean }) => boolean;
	/** `useLazySession`'s `canStart`. */
	canStart: (opts: { clearedChat?: boolean }) => boolean;
	/** The session reached ready for `agentId` (a measured start). */
	markReachedReady: (agentId: string) => void;
	/** This tab's session reached ready for this render's agent. The card reads it, so the card and the gates agree. */
	reachedReady: boolean;
}

export function useFirstRunTabGate(args: FirstRunTabGateArgs): FirstRunTabGate {
	const { store } = args;
	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
	const argsRef = useRef(args);
	argsRef.current = args;

	// Measured start, per tab at runtime: the agent whose session reached
	// ready here. Cleared on read when the tab's agent changed, so switching
	// agents (A → B → A) never inherits an old start.
	const reachedReadyForRef = useRef<string | null>(null);
	const [, rerender] = useReducer((n: number) => n + 1, 0);
	const reachedReady = (agentId: string): boolean => {
		if (reachedReadyForRef.current !== null && reachedReadyForRef.current !== agentId) {
			reachedReadyForRef.current = null;
		}
		return reachedReadyForRef.current === agentId;
	};

	const evaluate = useCallback(
		(agentId: string, messageCount: number): boolean => {
			const a = argsRef.current;
			return isFirstRunCardVisible(a.store.getSnapshot(), a.getSettings(), {
				targetAgentId: agentId,
				surface: "tab",
				messageCount,
				sessionReachedReady: reachedReady(agentId),
			});
		},
		[],
	);

	const isSetupNeeded = useCallback(
		(opts?: { clearedChat?: boolean }) => {
			const a = argsRef.current;
			return evaluate(
				a.agentIdRef.current,
				opts?.clearedChat === true ? 0 : a.messageCountRef.current,
			);
		},
		[evaluate],
	);
	const canStart = useCallback(
		(opts: { clearedChat?: boolean }) => !isSetupNeeded(opts),
		[isSetupNeeded],
	);
	const markReachedReady = useCallback((agentId: string) => {
		if (reachedReadyForRef.current === agentId) return;
		reachedReadyForRef.current = agentId;
		rerender();
	}, []);

	const setupNeeded = evaluate(args.agentId, args.messageCount);

	// Probes this tab asks for (§ 2 Lazy start), only while it could show a
	// card: an empty chat whose built-in agent hasn't started here.
	const couldShowCard =
		args.messageCount === 0 &&
		!reachedReady(args.agentId) &&
		isBuiltInAgent(args.getSettings(), args.agentId);
	const ready = snapshot.facts?.ready ?? null;
	const readyCurrent = ready !== null && snapshot.facts?.epoch === snapshot.epoch;
	const targetMissing = readyCurrent && !ready.has(args.agentId);
	useEffect(() => {
		if (!couldShowCard) return;
		if (targetMissing) store.ensure();
		else if (!readyCurrent) void store.detectAgents().catch(() => {});
	}, [couldShowCard, targetMissing, readyCurrent, snapshot.epoch, store]);

	return {
		snapshot,
		setupNeeded,
		isSetupNeeded,
		canStart,
		markReachedReady,
		reachedReady: reachedReady(args.agentId),
	};
}

export interface FirstRunTabEffectsArgs {
	gate: FirstRunTabGate;
	lazyState: TabSessionState;
	agentIdRef: { readonly current: string };
	/** A message sits in the queue-of-one. */
	isQueued: boolean;
	/** The queue's `editQueued`: unlock the composer, keep the text. */
	releaseQueued: () => void;
	/** Told once per measured start (ChatView's What's new hold, § 7). */
	onReachedReady?: (agentId: string) => void;
}

export function useFirstRunTabEffects(args: FirstRunTabEffectsArgs): void {
	const { gate, lazyState, agentIdRef, isQueued, releaseQueued } = args;
	const { markReachedReady, setupNeeded } = gate;
	const onReachedReadyRef = useRef(args.onReachedReady);
	onReachedReadyRef.current = args.onReachedReady;

	// A measured start removes the card for this agent, and an idle release
	// doesn't bring it back (§ 3 Visible).
	useEffect(() => {
		if (!isSessionLive(lazyState)) return;
		markReachedReady(agentIdRef.current);
		onReachedReadyRef.current?.(agentIdRef.current);
	}, [lazyState, markReachedReady, agentIdRef]);

	// A message queued on a cold store before the card appeared goes back to
	// the composer as a draft; no session reload (§ 6).
	useEffect(() => {
		if (setupNeeded && isQueued) releaseQueued();
	}, [setupNeeded, isQueued, releaseQueued]);
}

export interface StoredFirstPrompt {
	text: string;
	send?: boolean;
}

export interface StoredFirstPromptArgs {
	initialPrompt: StoredFirstPrompt | undefined;
	store: FirstRunGateStore;
	/** Re-run on every store change (the gate's snapshot). */
	snapshot: FirstRunSnapshot;
	getSettings: () => AgentClientPluginSettings;
	agentIdRef: { readonly current: string };
	getComposerText: () => string;
	setComposerText: (text: string) => void;
	/** The quick-prompt bridge's fireOrQueue (drafts under a card). */
	fireOrQueue: (text: string) => void;
	/** A seed that isn't sent (focus the composer). */
	onSeeded?: () => void;
}

export function useStoredFirstPrompt(args: StoredFirstPromptArgs): void {
	const consumedRef = useRef(false);
	const argsRef = useRef(args);
	argsRef.current = args;
	const { initialPrompt, snapshot } = args;

	useEffect(() => {
		const a = argsRef.current;
		if (consumedRef.current || !initialPrompt) return;
		if (initialPrompt.send !== true) {
			consumedRef.current = true;
			a.setComposerText(initialPrompt.text);
			a.onSeeded?.();
			return;
		}
		// A built-in target waits for its own answer (§ 6): "found" fires at
		// once; "not found" waits for the current epoch's `ready` set, so the
		// card is judged on settled facts and the prompt becomes a draft.
		// A "found" that lands while earlier facts without the target are on
		// screen also waits for the settle, or the stale card would draft it.
		const target = a.agentIdRef.current;
		if (isBuiltInAgent(a.getSettings(), target)) {
			const answer = a.store.currentReadyAnswer(target);
			const s = a.store.getSnapshot();
			const settled =
				s.facts?.ready != null && s.facts.epoch === s.epoch;
			const staleWithoutTarget =
				s.facts !== null && !settled && !(s.facts.ready?.has(target) ?? false);
			if (
				answer === null ||
				(!answer.found && !settled) ||
				(answer.found && staleWithoutTarget)
			) {
				void a.store.detectAgents().catch(() => {});
				return;
			}
		}
		consumedRef.current = true;
		const typed = a.getComposerText();
		if (typed.trim() !== "") {
			// The user typed while it waited: keep the draft, append, don't send.
			a.setComposerText(`${typed}\n${initialPrompt.text}`);
			return;
		}
		a.fireOrQueue(initialPrompt.text);
	}, [initialPrompt, snapshot]);
}
