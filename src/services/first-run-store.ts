/**
 * First-run facts store (design C).
 *
 * The plugin owns detection; surfaces only read it. This module holds the
 * four detection caches (`ready`, `cliOnly`, `nodeAvailable`, `pathMissing`),
 * the `detectionEpoch` every probe is tagged with, each agent's own `ready`
 * answer (`readyById`), the in-flight setup registry and its settlement, and
 * the debounced Settings re-detect (I-FRO5). `plugin.ts` creates one store
 * and delegates to it, so first-run onboarding, the landing picker and the
 * card share one cache, one epoch and one registry.
 *
 * Every dependency is injected (the raw, uncached probes, settings, the
 * installer, the notice, a timer), so the store is unit-testable without a
 * Plugin harness, like `createWhatsNewForcedStore`.
 *
 * Rules (spec § 1–5):
 * - A probe result is applied only when its start epoch is the current one,
 *   so a probe started before a clear never lands after it.
 * - A clear keeps the previous facts until the new probe answers (no null
 *   reset). It starts a `ready` probe at once when a surface is subscribed or
 *   the clear comes from the store's own setup step.
 * - `detectAgents()` starts only the `ready` probe. `cliOnly`, Node and path
 *   facts start only through `ensure()`, which a surface calls when it could
 *   show a card, so a machine whose agents work spawns nothing new.
 * - Only the store settles setup entries, and only on facts from a probe
 *   started at or after the entry's `awaitEpoch` (`settlePending`).
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */

import type { AgentClientPluginSettings } from "../plugin";
import type { InstallResult } from "./agent-installer";
import {
	settlePending,
	type FirstRunFacts,
	type PathMissingFact,
	type SetupAction,
	type SetupEntry,
} from "../resolvers/first-run-card";
import {
	BUILT_IN_AGENT_KEYS,
	agentDetectionInputKey,
	agentEnvPath,
	detectionInputKey,
} from "./builtin-agents";
import { findAgentSettings, getAvailableAgentsFromSettings } from "./session-helpers";
import type { AgentSearchInputs } from "../utils/paths";

export type { AgentSearchInputs };

/** One agent's own answer from a `ready` probe. */
export interface ReadyAnswer {
	/** The epoch at which the probe that answered started. */
	epoch: number;
	found: boolean;
	/** The agent's detection input key when that probe started. */
	inputKey: string;
}

export interface FirstRunStoreDeps {
	/** Uncached `ready` probe; reports each agent as its answer lands. */
	probeReady: (onResult: (agentId: string, found: boolean) => void) => Promise<Set<string>>;
	/** Uncached CLI-without-connector probe; needs `ready`. */
	probeCliOnly: (ready: ReadonlySet<string>) => Promise<Set<string>>;
	/** Uncached `npm` probe. */
	probeNode: () => Promise<boolean>;
	/** Uncached missing-absolute-path probe. */
	probePathMissing: () => Promise<Map<string, PathMissingFact>>;
	getSettings: () => AgentClientPluginSettings;
	updateSettings: (updates: Partial<AgentClientPluginSettings>) => Promise<void>;
	subscribeSettings: (listener: () => void) => () => void;
	/** Run the agent's npm install (connector or one-step install). */
	install: (agentId: string, action: SetupAction) => Promise<InstallResult>;
	/** The built-in's default command, or null for a non-built-in. */
	defaultCommandFor: (agentId: string) => string | null;
	/** "<Agent> is now your default agent. Change in Settings." */
	notifyDefaultAgent: (agentId: string) => void;
	setTimer: (fn: () => void, ms: number) => number;
	clearTimer: (id: number) => void;
}

/** Immutable snapshot, replaced on every change (`useSyncExternalStore`). */
export interface FirstRunSnapshot {
	/** The latest applied facts, or null before any probe answered. */
	facts: FirstRunFacts | null;
	/** The current `detectionEpoch`. */
	epoch: number;
	/** A probe for the current epoch is running. */
	probing: boolean;
	setups: ReadonlyMap<string, SetupEntry>;
}

export interface FirstRunStore {
	getSnapshot: () => FirstRunSnapshot;
	subscribe: (listener: () => void) => () => void;
	/** Start the facts a card needs, when none exist or run for this epoch. */
	ensure: () => void;
	/** The `ready` set for the current epoch (memoized, fail-soft). */
	detectAgents: () => Promise<Set<string>>;
	/**
	 * Bump the epoch and drop the caches. `origin` is a setup's agent id when
	 * the store clears after its own setup step; failed and unreachable
	 * entries of any other agent are removed.
	 */
	clear: (origin?: string) => void;
	/** User Re-detect. From an unreachable card it re-arms that setup. */
	redetect: (fromAgentId?: string) => void;
	/** The agent's latest answer from any epoch, or null. */
	readyAnswer: (agentId: string) => ReadyAnswer | null;
	/**
	 * An answer usable now (§ 6): one from the current epoch, or a "found"
	 * from an earlier epoch whose detection inputs haven't changed since.
	 */
	currentReadyAnswer: (agentId: string) => ReadyAnswer | null;
	startSetup: (agentId: string, action: SetupAction) => void;
	setDefaultAgentFromCard: (agentId: string) => Promise<void>;
	searchInputsFor: (agentId: string) => AgentSearchInputs;
	globalSearchInputs: () => AgentSearchInputs;
	/**
	 * Settings Auto-detect's inputs (I407): an agent's row searches with
	 * {@link searchInputsFor}; the Node.js row (`null`) searches the global
	 * inputs without its own value, so it can find a different `node`.
	 */
	autoDetectInputs: (agentId: string | null) => AgentSearchInputs;
	dispose: () => void;
}

/** Settings fields save per keystroke; one probe round once typing stops. */
export const DETECTION_DEBOUNCE_MS = 600;

export function createFirstRunStore(deps: FirstRunStoreDeps): FirstRunStore {
	let epoch = 0;
	let facts: FirstRunFacts | null = null;
	const setups = new Map<string, SetupEntry>();
	const readyById = new Map<string, ReadyAnswer>();
	const listeners = new Set<() => void>();
	let disposed = false;

	/** The current epoch's running probes (null once cleared). */
	let readyRun: { epoch: number; promise: Promise<Set<string>>; settled: boolean } | null = null;
	let restRun: { epoch: number; settled: boolean } | null = null;

	let lastInputKey = detectionInputKey(deps.getSettings());
	let debounceTimer: number | null = null;

	let snapshot: FirstRunSnapshot = buildSnapshot();

	function buildSnapshot(): FirstRunSnapshot {
		const probing =
			(readyRun?.epoch === epoch && !readyRun.settled) ||
			(restRun?.epoch === epoch && !restRun.settled);
		return { facts, epoch, probing, setups: new Map(setups) };
	}

	function emit(): void {
		if (disposed) return;
		snapshot = buildSnapshot();
		for (const l of [...listeners]) l();
	}

	function agentKey(agentId: string): string {
		const settings = deps.getSettings();
		const agent = findAgentSettings(settings, agentId);
		return agent ? agentDetectionInputKey(agent, settings) : "";
	}

	// ── Probes ────────────────────────────────────────────────────────────

	function startReady(): Promise<Set<string>> {
		if (readyRun?.epoch === epoch) return readyRun.promise;
		const runEpoch = epoch;
		const settings = deps.getSettings();
		const keys = new Map<string, string>();
		for (const a of getAvailableAgentsFromSettings(settings)) {
			const s = findAgentSettings(settings, a.id);
			if (s) keys.set(a.id, agentDetectionInputKey(s, settings));
		}
		// `notify`: an answer that lands mid-probe emits, so a stored prompt
		// waiting on its target fires on that agent's own answer, not the
		// slowest one's (§ 6). The settle loop below emits once instead.
		const record = (id: string, found: boolean, notify = true) => {
			if (disposed || runEpoch !== epoch) return;
			const prev = readyById.get(id);
			if (prev && prev.epoch === runEpoch) return;
			readyById.set(id, { epoch: runEpoch, found, inputKey: keys.get(id) ?? "" });
			if (notify) emit();
		};
		const run = {
			epoch: runEpoch,
			settled: false,
			promise: deps
				.probeReady((id, found) => record(id, found))
				.catch(() => new Set<string>())
				.then((ready) => {
					run.settled = true;
					if (disposed || runEpoch !== epoch) return ready;
					for (const id of keys.keys()) record(id, ready.has(id), false);
					facts = {
						epoch: runEpoch,
						ready,
						rest: facts?.epoch === runEpoch ? facts.rest : null,
						lastRest: facts?.rest ?? facts?.lastRest ?? null,
					};
					settleSetups();
					emit();
					return ready;
				}),
		};
		readyRun = run;
		emit();
		return run.promise;
	}

	function startRest(): void {
		if (restRun?.epoch === epoch) return;
		const runEpoch = epoch;
		const run = { epoch: runEpoch, settled: false };
		restRun = run;
		const node = deps.probeNode().catch(() => false);
		const paths = deps
			.probePathMissing()
			.catch(() => new Map<string, PathMissingFact>());
		const cli = startReady().then((ready) =>
			deps.probeCliOnly(ready).catch(() => new Set<string>()),
		);
		void Promise.all([cli, node, paths]).then(([cliOnly, nodeAvailable, pathMissing]) => {
			run.settled = true;
			if (disposed || runEpoch !== epoch) return;
			// `ready` for this epoch has landed: cliOnly waited on it.
			const rest = { cliOnly, nodeAvailable, pathMissing };
			facts = {
				epoch: runEpoch,
				ready: facts?.epoch === runEpoch ? facts.ready : null,
				rest,
				lastRest: rest,
			};
			emit();
		});
		emit();
	}

	function ensure(): void {
		if (disposed) return;
		void startReady();
		startRest();
	}

	// ── Clear and settlement ──────────────────────────────────────────────

	function clear(origin?: string): void {
		if (disposed) return;
		if (debounceTimer !== null) {
			deps.clearTimer(debounceTimer);
			debounceTimer = null;
		}
		epoch += 1;
		readyRun = null;
		restRun = null;
		for (const [id, entry] of setups) {
			if (id === origin) continue;
			if (entry.phase === "failed" || entry.phase === "unreachable") setups.delete(id);
		}
		const hasChecking = [...setups.values()].some((e) => e.phase === "checking");
		if (listeners.size > 0 || origin !== undefined || hasChecking) {
			void startReady();
		} else {
			emit();
		}
	}

	function settleSetups(): void {
		for (const [id, entry] of [...setups]) {
			const outcome = settlePending(entry, facts);
			if (outcome === "ready") {
				setups.delete(id);
				void setDefaultAgentFromCard(id);
			} else if (outcome === "unreachable") {
				setups.set(id, { agentId: id, action: entry.action, phase: "unreachable" });
			}
		}
	}

	function armChecking(agentId: string, action: SetupAction): void {
		setups.set(agentId, { agentId, action, phase: "checking", awaitEpoch: epoch + 1 });
		clear(agentId);
	}

	function redetect(fromAgentId?: string): void {
		if (disposed) return;
		const entry = fromAgentId ? setups.get(fromAgentId) : undefined;
		if (fromAgentId && entry?.phase === "unreachable") {
			armChecking(fromAgentId, entry.action);
			return;
		}
		clear();
	}

	// ── Setup steps ───────────────────────────────────────────────────────

	function startSetup(agentId: string, action: SetupAction): void {
		if (disposed) return;
		const current = setups.get(agentId);
		if (current && (current.phase === "running" || current.phase === "checking")) return;
		setups.set(agentId, { agentId, action, phase: "running" });
		emit();
		if (action === "use-default") {
			void useDefaultCommand(agentId);
			return;
		}
		void deps.install(agentId, action).then(
			(result) => {
				if (disposed) return;
				if (result.ok) {
					armChecking(agentId, action);
				} else {
					setups.set(agentId, {
						agentId,
						action,
						phase: "failed",
						message: result.message ?? "",
					});
					emit();
				}
			},
			(error: unknown) => {
				if (disposed) return;
				setups.set(agentId, {
					agentId,
					action,
					phase: "failed",
					message: error instanceof Error ? error.message : String(error),
				});
				emit();
			},
		);
	}

	/**
	 * Point a built-in back at its default command. Records the new input key
	 * before writing, so the write's own notification arms no debounce, then
	 * clears once after the write settles, resolved or rejected.
	 */
	async function useDefaultCommand(agentId: string): Promise<void> {
		const settings = deps.getSettings();
		const command = deps.defaultCommandFor(agentId);
		const key = BUILT_IN_AGENT_KEYS.find((k) => settings[k].id === agentId);
		if (!command || !key) {
			setups.set(agentId, { agentId, action: "use-default", phase: "failed", message: "" });
			emit();
			return;
		}
		const updates = { [key]: { ...settings[key], command } } as Partial<AgentClientPluginSettings>;
		lastInputKey = detectionInputKey({ ...settings, ...updates });
		if (debounceTimer !== null) {
			deps.clearTimer(debounceTimer);
			debounceTimer = null;
		}
		let failure: string | null = null;
		try {
			await deps.updateSettings(updates);
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
		}
		if (disposed) return;
		if (failure !== null) {
			setups.set(agentId, { agentId, action: "use-default", phase: "failed", message: failure });
			clear(agentId);
			return;
		}
		armChecking(agentId, "use-default");
	}

	async function setDefaultAgentFromCard(agentId: string): Promise<void> {
		if (disposed) return;
		if (deps.getSettings().defaultAgentId === agentId) return;
		try {
			await deps.updateSettings({ defaultAgentId: agentId });
		} catch {
			return;
		}
		if (!disposed) deps.notifyDefaultAgent(agentId);
	}

	// ── Settings debounce ─────────────────────────────────────────────────

	function onSettingsChange(): void {
		if (disposed) return;
		const key = detectionInputKey(deps.getSettings());
		if (key === lastInputKey) return;
		lastInputKey = key;
		if (debounceTimer !== null) deps.clearTimer(debounceTimer);
		debounceTimer = deps.setTimer(() => {
			debounceTimer = null;
			clear();
		}, DETECTION_DEBOUNCE_MS);
	}

	const unsubscribeSettings = deps.subscribeSettings(onSettingsChange);

	// ── Search inputs ─────────────────────────────────────────────────────

	function globalSearchInputs(): AgentSearchInputs {
		const s = deps.getSettings();
		return { envPath: undefined, nodePath: s.nodePath, wslMode: s.windowsWslMode };
	}

	function searchInputsFor(agentId: string): AgentSearchInputs {
		const settings = deps.getSettings();
		const agent = findAgentSettings(settings, agentId);
		return {
			...globalSearchInputs(),
			envPath: agent ? agentEnvPath(agent) : undefined,
		};
	}

	function autoDetectInputs(agentId: string | null): AgentSearchInputs {
		return agentId === null
			? { ...globalSearchInputs(), nodePath: "" }
			: searchInputsFor(agentId);
	}

	return {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		ensure,
		detectAgents: () => {
			if (disposed) return Promise.resolve(new Set<string>());
			if (readyRun?.epoch === epoch) return readyRun.promise;
			if (facts?.epoch === epoch && facts.ready) return Promise.resolve(new Set(facts.ready));
			return startReady();
		},
		clear,
		redetect,
		readyAnswer: (agentId) => readyById.get(agentId) ?? null,
		currentReadyAnswer: (agentId) => {
			const answer = readyById.get(agentId);
			if (!answer) return null;
			if (answer.epoch === epoch) return answer;
			return answer.found && answer.inputKey === agentKey(agentId) ? answer : null;
		},
		startSetup,
		setDefaultAgentFromCard,
		searchInputsFor,
		globalSearchInputs,
		autoDetectInputs,
		dispose: () => {
			if (disposed) return;
			if (debounceTimer !== null) {
				deps.clearTimer(debounceTimer);
				debounceTimer = null;
			}
			unsubscribeSettings();
			setups.clear();
			listeners.clear();
			snapshot = buildSnapshot();
			disposed = true;
		},
	};
}
