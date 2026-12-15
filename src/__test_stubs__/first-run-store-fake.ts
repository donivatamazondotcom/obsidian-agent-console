/**
 * A real first-run facts store (`createFirstRunStore`) over fake probes, for
 * UI tests of the first-run card. Only the declared boundaries are faked
 * (R4): the raw detection probes, the installer, settings persistence, the
 * notice and the timer. Each `ready` probe waits until the test answers it.
 */
import { act } from "@testing-library/react";
import {
	createFirstRunStore,
	type FirstRunStore,
} from "../services/first-run-store";
import { DEFAULT_SETTINGS } from "../services/settings-normalizer";
import type { AgentClientPluginSettings } from "../plugin";
import type { InstallResult } from "../services/agent-installer";
import type { PathMissingFact } from "../resolvers/first-run-card";

export const CLAUDE = "claude-code-acp";
export const CODEX = "codex-acp";
export const KIRO = "kiro-cli";

export interface Deferred<T> {
	promise: Promise<T>;
	resolve: (v: T) => void;
	reject: (e: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

export interface FakeFacts {
	cliOnly?: string[];
	node?: boolean;
	pathMissing?: Map<string, PathMissingFact>;
}

export function makeFakeFirstRunStore(
	settingsOver: Partial<AgentClientPluginSettings> = {},
	rest: FakeFacts = {},
) {
	const settings = {
		...DEFAULT_SETTINGS,
		defaultAgentId: CLAUDE,
		...settingsOver,
	};
	const readyCalls: Array<{
		onResult: (id: string, found: boolean) => void;
		d: Deferred<Set<string>>;
	}> = [];
	const installs: Array<{ agentId: string; d: Deferred<InstallResult> }> = [];
	const notices: string[] = [];
	const settingsWrites: Array<Partial<AgentClientPluginSettings>> = [];
	const store: FirstRunStore = createFirstRunStore({
		probeReady: (onResult) => {
			const d = deferred<Set<string>>();
			readyCalls.push({ onResult, d });
			return d.promise;
		},
		probeCliOnly: async () => new Set(rest.cliOnly ?? []),
		probeNode: async () => rest.node ?? true,
		probePathMissing: async () => rest.pathMissing ?? new Map(),
		getSettings: () => settings,
		updateSettings: async (updates) => {
			settingsWrites.push(updates);
			Object.assign(settings, updates);
		},
		subscribeSettings: () => () => {},
		install: (agentId) => {
			const d = deferred<InstallResult>();
			installs.push({ agentId, d });
			return d.promise;
		},
		defaultCommandFor: () => null,
		notifyDefaultAgent: (agentId) => notices.push(agentId),
		setTimer: () => 0,
		clearTimer: () => {},
	});
	return { store, settings, readyCalls, installs, notices, settingsWrites };
}

export type FakeFirstRunStore = ReturnType<typeof makeFakeFirstRunStore>;

export const flush = () =>
	act(async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});

/** Answer the latest `ready` probe with `found` and let everything settle. */
export async function answerReady(
	s: FakeFirstRunStore,
	found: string[],
): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		const call = s.readyCalls[s.readyCalls.length - 1];
		call.d.resolve(new Set(found));
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});
}

/** Start the full fact set and answer `ready` with `found`. */
export async function warmFacts(
	s: FakeFirstRunStore,
	found: string[],
): Promise<void> {
	act(() => s.store.ensure());
	await answerReady(s, found);
}
