/**
 * First-run facts store (design C, slice b): T1, T3c, T7 (plugin level),
 * T7c, T7d and the T16 move of the `createDetectionCache` cases.
 *
 * The store is exercised through its public API with the raw probes,
 * settings and installer injected (the declared boundaries), so no Plugin
 * harness is needed.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */

import { describe, it, expect } from "vitest";
import {
	createFirstRunStore,
	type FirstRunStoreDeps,
} from "../first-run-store";
import { DEFAULT_SETTINGS } from "../settings-normalizer";
import type { AgentClientPluginSettings } from "../../plugin";
import type { InstallResult } from "../agent-installer";

// ── Harness ───────────────────────────────────────────────────────────────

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

const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** One ready-probe call the test resolves by hand. */
interface ReadyCall {
	onResult: (id: string, found: boolean) => void;
	d: Deferred<Set<string>>;
}

function harness(opts: { settings?: Partial<AgentClientPluginSettings> } = {}) {
	let settings: AgentClientPluginSettings = {
		...DEFAULT_SETTINGS,
		...opts.settings,
	} as AgentClientPluginSettings;
	const settingsListeners = new Set<() => void>();
	const readyCalls: ReadyCall[] = [];
	const cliCalls: Deferred<Set<string>>[] = [];
	const nodeCalls: Deferred<boolean>[] = [];
	const pathCalls: Deferred<Map<string, { configured: string; defaultResolves: boolean }>>[] = [];
	const installs: { agentId: string; d: Deferred<InstallResult> }[] = [];
	const notices: string[] = [];
	const writes: Partial<AgentClientPluginSettings>[] = [];
	let writeGate: Deferred<void> | null = null;
	const timers = new Map<number, () => void>();
	let nextTimer = 1;

	const deps: FirstRunStoreDeps = {
		probeReady: (onResult) => {
			const d = deferred<Set<string>>();
			readyCalls.push({ onResult, d });
			return d.promise;
		},
		probeCliOnly: () => {
			const d = deferred<Set<string>>();
			cliCalls.push(d);
			return d.promise;
		},
		probeNode: () => {
			const d = deferred<boolean>();
			nodeCalls.push(d);
			return d.promise;
		},
		probePathMissing: () => {
			const d = deferred<Map<string, { configured: string; defaultResolves: boolean }>>();
			pathCalls.push(d);
			return d.promise;
		},
		getSettings: () => settings,
		updateSettings: async (updates) => {
			writes.push(updates);
			settings = { ...settings, ...updates };
			for (const l of settingsListeners) l();
			if (writeGate) await writeGate.promise;
		},
		subscribeSettings: (listener) => {
			settingsListeners.add(listener);
			return () => settingsListeners.delete(listener);
		},
		install: (agentId) => {
			const d = deferred<InstallResult>();
			installs.push({ agentId, d });
			return d.promise;
		},
		defaultCommandFor: (agentId) =>
			agentId === "claude-code-acp" ? "claude-agent-acp" : null,
		notifyDefaultAgent: (agentId) => notices.push(agentId),
		setTimer: (fn) => {
			const id = nextTimer++;
			timers.set(id, fn);
			return id;
		},
		clearTimer: (id) => {
			timers.delete(id);
		},
	};

	const store = createFirstRunStore(deps);
	return {
		store,
		readyCalls,
		cliCalls,
		nodeCalls,
		pathCalls,
		installs,
		notices,
		writes,
		timers,
		settingsListeners,
		get settings() {
			return settings;
		},
		/** Settings edit as the Settings tab makes it (in-memory merge + notify). */
		edit(updates: Partial<AgentClientPluginSettings>) {
			settings = { ...settings, ...updates };
			for (const l of settingsListeners) l();
		},
		gateWrites() {
			writeGate = deferred<void>();
			return writeGate;
		},
		fireTimers() {
			const fns = [...timers.values()];
			timers.clear();
			for (const fn of fns) fn();
		},
	};
}

const subscribeSurface = (h: ReturnType<typeof harness>) => h.store.subscribe(() => {});

const emptyPaths = () => new Map<string, { configured: string; defaultResolves: boolean }>();

// ── T1: store, epochs, ensure ─────────────────────────────────────────────

describe("T1 first-run store: one probe per epoch, epochs drop stale results", () => {
	it("a clear while a surface is subscribed starts a ready probe at once", () => {
		const h = harness();
		subscribeSurface(h);
		expect(h.readyCalls).toHaveLength(0);
		h.store.clear();
		expect(h.readyCalls).toHaveLength(1);
	});

	it("a clear with nobody subscribed starts nothing; the next ensure does", () => {
		const h = harness();
		h.store.clear();
		expect(h.readyCalls).toHaveLength(0);
		h.store.ensure();
		expect(h.readyCalls).toHaveLength(1);
	});

	it("ensure starts at most one probe round per epoch", async () => {
		const h = harness();
		h.store.ensure();
		h.store.ensure();
		expect(h.readyCalls).toHaveLength(1);
		expect(h.nodeCalls).toHaveLength(1);
		expect(h.pathCalls).toHaveLength(1);
		h.readyCalls[0].d.resolve(new Set(["kiro-cli"]));
		await flush();
		expect(h.cliCalls).toHaveLength(1); // cliOnly needs ready
		h.cliCalls[0].resolve(new Set());
		h.nodeCalls[0].resolve(true);
		h.pathCalls[0].resolve(emptyPaths());
		await flush();
		h.store.ensure();
		expect(h.readyCalls).toHaveLength(1);
		expect(h.store.getSnapshot().facts?.rest?.nodeAvailable).toBe(true);
	});

	it("publishes ready first, then the other three facts together", async () => {
		const h = harness();
		h.store.ensure();
		h.readyCalls[0].d.resolve(new Set(["kiro-cli"]));
		await flush();
		const afterReady = h.store.getSnapshot().facts;
		expect(afterReady?.ready).toEqual(new Set(["kiro-cli"]));
		expect(afterReady?.rest).toBeNull();
		h.nodeCalls[0].resolve(false);
		h.pathCalls[0].resolve(emptyPaths());
		await flush();
		expect(h.store.getSnapshot().facts?.rest).toBeNull(); // cliOnly still out
		h.cliCalls[0].resolve(new Set(["claude-code-acp"]));
		await flush();
		expect(h.store.getSnapshot().facts?.rest?.cliOnly).toEqual(new Set(["claude-code-acp"]));
	});

	it("a result from an older epoch is dropped, and the previous facts stay until the new probe answers", async () => {
		const h = harness();
		subscribeSurface(h);
		h.store.ensure();
		h.readyCalls[0].d.resolve(new Set(["kiro-cli"]));
		await flush();
		const first = h.store.getSnapshot().facts;
		expect(first?.epoch).toBe(0);

		h.store.clear(); // epoch 1, probe 2 starts
		expect(h.store.getSnapshot().facts).toBe(first); // no null reset
		expect(h.store.getSnapshot().probing).toBe(true);

		h.store.clear(); // epoch 2, probe 3 starts; probe 2 is now stale
		h.readyCalls[1].d.resolve(new Set(["codex-acp"]));
		await flush();
		expect(h.store.getSnapshot().facts?.ready).toEqual(new Set(["kiro-cli"]));

		h.readyCalls[2].d.resolve(new Set(["gemini-cli"]));
		await flush();
		expect(h.store.getSnapshot().facts).toMatchObject({ epoch: 2 });
		expect(h.store.getSnapshot().facts?.ready).toEqual(new Set(["gemini-cli"]));
	});

	it("a rejected ready probe settles as an empty set (fail-soft)", async () => {
		const h = harness();
		const ready = h.store.detectAgents();
		h.readyCalls[0].d.reject(new Error("boom"));
		expect(await ready).toEqual(new Set());
		expect(h.store.getSnapshot().facts?.ready).toEqual(new Set());
	});

	it("each rest fact settles fail-soft, so the card never waits on a rejected fact", async () => {
		const h = harness();
		h.store.ensure();
		h.readyCalls[0].d.resolve(new Set());
		h.nodeCalls[0].reject(new Error("x"));
		h.pathCalls[0].reject(new Error("y"));
		await flush();
		h.cliCalls[0].reject(new Error("z"));
		await flush();
		expect(h.store.getSnapshot().facts?.rest).toEqual({
			cliOnly: new Set(),
			nodeAvailable: false,
			pathMissing: new Map(),
		});
	});

	it("a probe started through detectAgents() fills readyById per agent, tagged with its start epoch", async () => {
		const h = harness();
		const ready = h.store.detectAgents();
		h.readyCalls[0].onResult("kiro-cli", true);
		expect(h.store.readyAnswer("kiro-cli")).toMatchObject({ epoch: 0, found: true });
		expect(h.store.readyAnswer("codex-acp")).toBeNull();
		h.readyCalls[0].d.resolve(new Set(["kiro-cli"]));
		await ready;
		await flush();
		// The settle answers every configured agent, blank-command ones included.
		for (const id of ["codex-acp", "gemini-cli", "claude-code-acp", "opencode-acp", "antigravity-acp"]) {
			expect(h.store.readyAnswer(id)).toMatchObject({ epoch: 0, found: false });
		}
		expect(h.store.readyAnswer("kiro-cli")).toMatchObject({ found: true });
	});

	it("a per-agent result that lands after a clear is ignored", () => {
		const h = harness();
		void h.store.detectAgents();
		h.store.clear();
		h.readyCalls[0].onResult("kiro-cli", true);
		expect(h.store.readyAnswer("kiro-cli")).toBeNull();
	});

	it("detectAgents() alone starts no cliOnly, Node or path probe", async () => {
		const h = harness();
		void h.store.detectAgents();
		h.readyCalls[0].d.resolve(new Set(["kiro-cli"]));
		await flush();
		expect(h.nodeCalls).toHaveLength(0);
		expect(h.pathCalls).toHaveLength(0);
		expect(h.cliCalls).toHaveLength(0);
	});

	// T16: the createDetectionCache cases, moved here.
	it("memoizes one ready probe per epoch and re-probes after clear (I-FRO5)", async () => {
		const h = harness();
		const a = h.store.detectAgents();
		const b = h.store.detectAgents();
		expect(h.readyCalls).toHaveLength(1);
		h.readyCalls[0].d.resolve(new Set());
		expect(await a).toEqual(new Set());
		expect(await b).toEqual(new Set());
		expect(await h.store.detectAgents()).toEqual(new Set());
		expect(h.readyCalls).toHaveLength(1);

		h.store.clear();
		const c = h.store.detectAgents();
		expect(h.readyCalls).toHaveLength(2);
		h.readyCalls[1].d.resolve(new Set(["kiro-cli"]));
		expect(await c).toEqual(new Set(["kiro-cli"]));
	});

	it("notifies subscribers on changes, with a new snapshot object each time", async () => {
		const h = harness();
		const seen: unknown[] = [];
		h.store.subscribe(() => seen.push(h.store.getSnapshot()));
		const s0 = h.store.getSnapshot();
		expect(h.store.getSnapshot()).toBe(s0); // stable between changes
		h.store.ensure();
		h.readyCalls[0].d.resolve(new Set());
		await flush();
		expect(seen.length).toBeGreaterThan(0);
		expect(h.store.getSnapshot()).not.toBe(s0);
	});
});

// ── T7 / T7d: the Settings debounce ───────────────────────────────────────

describe("T7 / T7d: detection-input changes clear once, 600 ms after the last change", () => {
	const withClaude = (h: ReturnType<typeof harness>, patch: Partial<AgentClientPluginSettings["claude"]>) =>
		h.edit({ claude: { ...h.settings.claude, ...patch } });

	it("ten command-key changes inside the debounce clear once", () => {
		const h = harness();
		subscribeSurface(h);
		for (let i = 1; i <= 10; i++) withClaude(h, { command: `/opt/claude-${"x".repeat(i)}` });
		expect(h.timers.size).toBe(1);
		expect(h.readyCalls).toHaveLength(0);
		h.fireTimers();
		expect(h.readyCalls).toHaveLength(1);
		expect(h.store.getSnapshot().epoch).toBe(1);
	});

	it("a settings save that doesn't change the detection inputs arms nothing", () => {
		const h = harness();
		h.edit({ defaultAgentId: "kiro-cli" });
		h.edit({ debugMode: true });
		expect(h.timers.size).toBe(0);
	});

	it("a WSL toggle clears", () => {
		const h = harness();
		h.edit({ windowsWslMode: true });
		h.fireTimers();
		expect(h.store.getSnapshot().epoch).toBe(1);
	});

	it("editing an agent's env PATH or nodePath clears once after the debounce", () => {
		const h = harness();
		withClaude(h, { env: [{ key: "PATH", value: "/opt/a" }] });
		h.fireTimers();
		expect(h.store.getSnapshot().epoch).toBe(1);
		h.edit({ nodePath: "/opt/node/bin/node" });
		h.fireTimers();
		expect(h.store.getSnapshot().epoch).toBe(2);
		// A non-PATH env row is not a detection input.
		withClaude(h, { env: [{ key: "PATH", value: "/opt/a" }, { key: "FOO", value: "1" }] });
		expect(h.timers.size).toBe(0);
	});

	it("editing a custom agent's command in place clears once after the debounce", () => {
		const custom = { id: "my-agent", displayName: "Mine", command: "mine", args: [], env: [] };
		const h = harness({ settings: { customAgents: [custom] } });
		// In-place mutation, as flushSettings does: identity can't be used.
		h.settings.customAgents[0].command = "mine2";
		h.edit({ customAgents: h.settings.customAgents });
		expect(h.timers.size).toBe(1);
		h.fireTimers();
		expect(h.store.getSnapshot().epoch).toBe(1);
	});

	it("dispose cancels a pending debounce, so no clear fires after it", () => {
		const h = harness();
		withClaude(h, { command: "/opt/x" });
		expect(h.timers.size).toBe(1);
		h.store.dispose();
		expect(h.timers.size).toBe(0);
		expect(h.settingsListeners.size).toBe(0);
		h.edit({ nodePath: "/x" });
		expect(h.timers.size).toBe(0);
	});

	it("a not-found answer from before a Re-detect is not reused as current", async () => {
		const h = harness();
		void h.store.detectAgents();
		h.readyCalls[0].d.resolve(new Set());
		await flush();
		expect(h.store.readyAnswer("kiro-cli")).toMatchObject({ epoch: 0, found: false });
		h.store.redetect();
		expect(h.store.currentReadyAnswer("kiro-cli")).toBeNull();
	});

	it("an earlier found answer is reused only while the agent's detection inputs are unchanged", async () => {
		const h = harness();
		void h.store.detectAgents();
		h.readyCalls[0].d.resolve(new Set(["claude-code-acp"]));
		await flush();
		h.store.redetect();
		expect(h.store.currentReadyAnswer("claude-code-acp")).toMatchObject({ found: true });
		withClaude(h, { command: "/opt/elsewhere" });
		expect(h.store.currentReadyAnswer("claude-code-acp")).toBeNull();
	});
});

// ── T7c / T3c / T3b: the setup registry ───────────────────────────────────

describe("T7c setup registry: one install, plugin-settled, shared by every surface", () => {
	async function settleRound(h: ReturnType<typeof harness>, idx: number, ready: string[]) {
		h.readyCalls[idx].d.resolve(new Set(ready));
		await flush();
	}

	it("a second start while running is ignored; one install runs", () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "add-connector");
		h.store.startSetup("claude-code-acp", "add-connector");
		expect(h.installs).toHaveLength(1);
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "running" });
	});

	it("install ok → checking at the new epoch → ready: entry removed, default moved once, one notice", async () => {
		const h = harness({ settings: { defaultAgentId: "kiro-cli" } });
		subscribeSurface(h);
		subscribeSurface(h); // two surfaces
		h.store.startSetup("claude-code-acp", "add-connector");
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		const entry = h.store.getSnapshot().setups.get("claude-code-acp");
		expect(entry).toMatchObject({ phase: "checking", awaitEpoch: 1 });
		expect(h.store.getSnapshot().epoch).toBe(1);
		expect(h.readyCalls).toHaveLength(1); // the settling probe runs
		await settleRound(h, 0, ["claude-code-acp"]);
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
		expect(h.writes.filter((w) => "defaultAgentId" in w)).toEqual([{ defaultAgentId: "claude-code-acp" }]);
		expect(h.notices).toEqual(["claude-code-acp"]);
	});

	it("no default write and no notice when the agent already is the default", async () => {
		const h = harness({ settings: { defaultAgentId: "claude-code-acp" } });
		h.store.startSetup("claude-code-acp", "add-connector");
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		await settleRound(h, 0, ["claude-code-acp"]);
		expect(h.writes).toHaveLength(0);
		expect(h.notices).toHaveLength(0);
	});

	it("a probe started before the click never settles the entry (the spike race)", async () => {
		const h = harness();
		void h.store.detectAgents(); // epoch 0 probe in flight
		h.store.startSetup("claude-code-acp", "add-connector");
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		h.readyCalls[0].d.resolve(new Set(["claude-code-acp"])); // epoch 0 lands late
		await flush();
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "checking" });
		await settleRound(h, 1, ["claude-code-acp"]);
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
	});

	it("the probe not finding it → unreachable; Re-detect from it re-arms checking", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "add-connector");
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		await settleRound(h, 0, []);
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "unreachable" });
		h.store.redetect("claude-code-acp");
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "checking", awaitEpoch: 2 });
		await settleRound(h, 1, ["claude-code-acp"]);
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
	});

	it("tab closed mid-install with no surface subscribed: the plugin still probes and settles", async () => {
		const h = harness();
		const unsub = subscribeSurface(h);
		h.store.startSetup("claude-code-acp", "install");
		unsub();
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		expect(h.readyCalls).toHaveLength(1);
		await settleRound(h, 0, ["claude-code-acp"]);
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
	});

	it("install failure → failed with the installer's message", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.installs[0].d.resolve({ ok: false, exitCode: 243, message: "Permission denied" });
		await flush();
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toEqual({
			agentId: "claude-code-acp",
			action: "install",
			phase: "failed",
			message: "Permission denied",
		});
	});

	it("T3c: a failed entry survives a clear from its own setup and is removed by a foreign one", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.installs[0].d.resolve({ ok: false, exitCode: 1, message: "nope" });
		await flush();
		h.store.clear("claude-code-acp");
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "failed" });
		h.store.redetect(); // another surface's Re-detect
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
	});

	it("a Settings change removes a failed entry once its debounce fires", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.installs[0].d.resolve({ ok: false, exitCode: 1, message: "nope" });
		await flush();
		h.edit({ nodePath: "/opt/node" });
		h.fireTimers();
		expect(h.store.getSnapshot().setups.has("claude-code-acp")).toBe(false);
	});

	it("Re-detect and other clears never touch a running entry", () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.store.redetect();
		h.store.clear();
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "running" });
	});

	it("starting another setup replaces a failed entry", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.installs[0].d.resolve({ ok: false, exitCode: 1, message: "nope" });
		await flush();
		h.store.startSetup("claude-code-acp", "install");
		expect(h.installs).toHaveLength(2);
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "running" });
	});

	it("dispose drops the registry and late results land nowhere", async () => {
		const h = harness();
		h.store.startSetup("claude-code-acp", "install");
		h.store.dispose();
		expect(h.store.getSnapshot().setups.size).toBe(0);
		h.installs[0].d.resolve({ ok: true, exitCode: 0 });
		await flush();
		expect(h.readyCalls).toHaveLength(0);
	});
});

describe("Use the default command (T3b, T7)", () => {
	it("writes the default command, runs one probe round, and arms no debounce", async () => {
		const h = harness({
			settings: { claude: { ...DEFAULT_SETTINGS.claude, command: "/old/mac/claude-agent-acp" } },
		});
		subscribeSurface(h);
		h.store.startSetup("claude-code-acp", "use-default");
		await flush();
		expect(h.settings.claude.command).toBe("claude-agent-acp");
		expect(h.timers.size).toBe(0);
		expect(h.readyCalls).toHaveLength(1);
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({ phase: "checking", awaitEpoch: 1 });
	});

	it("a write slower than 600 ms still clears once, after the write settles", async () => {
		const h = harness({
			settings: { claude: { ...DEFAULT_SETTINGS.claude, command: "/old/claude-agent-acp" } },
		});
		subscribeSurface(h);
		const gate = h.gateWrites();
		h.store.startSetup("claude-code-acp", "use-default");
		await flush();
		h.fireTimers(); // nothing armed by the store's own write
		expect(h.readyCalls).toHaveLength(0);
		gate.resolve();
		await flush();
		expect(h.readyCalls).toHaveLength(1);
		expect(h.store.getSnapshot().epoch).toBe(1);
	});

	it("cancels a debounce already pending from an earlier edit (one round, not two)", async () => {
		const h = harness({
			settings: { claude: { ...DEFAULT_SETTINGS.claude, command: "/old/claude-agent-acp" } },
		});
		h.edit({ nodePath: "/opt/node" });
		expect(h.timers.size).toBe(1);
		h.store.startSetup("claude-code-acp", "use-default");
		await flush();
		expect(h.timers.size).toBe(0);
		expect(h.store.getSnapshot().epoch).toBe(1);
	});

	it("a rejected write → failed, and the caches are still cleared once", async () => {
		const h = harness({
			settings: { claude: { ...DEFAULT_SETTINGS.claude, command: "/old/claude-agent-acp" } },
		});
		const gate = h.gateWrites();
		h.store.startSetup("claude-code-acp", "use-default");
		await flush();
		gate.reject(new Error("disk full"));
		await flush();
		expect(h.store.getSnapshot().setups.get("claude-code-acp")).toMatchObject({
			phase: "failed",
			message: "disk full",
		});
		expect(h.store.getSnapshot().epoch).toBe(1);
	});
});

describe("setDefaultAgentFromCard (§ 5)", () => {
	it("one write and one notice; a failed write shows no notice", async () => {
		const h = harness({ settings: { defaultAgentId: "claude-code-acp" } });
		await h.store.setDefaultAgentFromCard("kiro-cli");
		expect(h.settings.defaultAgentId).toBe("kiro-cli");
		expect(h.notices).toEqual(["kiro-cli"]);
		await h.store.setDefaultAgentFromCard("kiro-cli"); // already default
		expect(h.notices).toEqual(["kiro-cli"]);

		const g = h.gateWrites();
		const p = h.store.setDefaultAgentFromCard("codex-acp");
		g.reject(new Error("x"));
		await p;
		expect(h.notices).toEqual(["kiro-cli"]);
	});
});

describe("searchInputsFor", () => {
	it("takes the agent's own env PATH (exact key, last row wins) plus the global nodePath and WSL mode", () => {
		const h = harness({
			settings: {
				nodePath: "/opt/node/bin/node",
				claude: {
					...DEFAULT_SETTINGS.claude,
					env: [
						{ key: "PATH", value: "/first" },
						{ key: "Path", value: "/other-case" },
						{ key: "PATH", value: "/last" },
					],
				},
			},
		});
		expect(h.store.searchInputsFor("claude-code-acp")).toEqual({
			envPath: "/last",
			nodePath: "/opt/node/bin/node",
			wslMode: false,
		});
		expect(h.store.searchInputsFor("kiro-cli").envPath).toBeUndefined();
		expect(h.store.globalSearchInputs()).toEqual({
			envPath: undefined,
			nodePath: "/opt/node/bin/node",
			wslMode: false,
		});
	});
});


describe("I407: autoDetectInputs (Settings Auto-detect)", () => {
	it("an agent row searches with its own env PATH and the Node.js path folder", () => {
		const h = harness({
			settings: {
				nodePath: "/opt/node/bin/node",
				codex: {
					...DEFAULT_SETTINGS.codex,
					env: [{ key: "PATH", value: "/opt/agent/bin" }],
				},
			},
		});
		expect(h.store.autoDetectInputs("codex-acp")).toEqual({
			envPath: "/opt/agent/bin",
			nodePath: "/opt/node/bin/node",
			wslMode: false,
		});
	});

	it("the Node.js row searches without its own value", () => {
		const h = harness({ settings: { nodePath: "/old/node/bin/node" } });
		expect(h.store.autoDetectInputs(null)).toEqual({
			envPath: undefined,
			nodePath: "",
			wslMode: false,
		});
	});
});

describe("per-agent answers notify subscribers (§ 6 stored first prompt)", () => {
	it("an agent's answer that lands mid-probe notifies, before the probe settles", () => {
		const h = harness();
		let calls = 0;
		h.store.subscribe(() => {
			calls++;
		});
		void h.store.detectAgents();
		const before = calls;
		h.readyCalls[0].onResult("claude-code-acp", true);
		expect(calls).toBe(before + 1);
		expect(h.store.currentReadyAnswer("claude-code-acp")?.found).toBe(true);
		expect(h.store.getSnapshot().probing).toBe(true);
	});
});
