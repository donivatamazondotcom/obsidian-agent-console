/**
 * I536 D4 delta: the 2.5.x global Auto-allow is carried over once per
 * device to Kiro, OpenCode and custom agents. The marker lives in the
 * vault's localStorage (per device, never synced); 2.6.0 keeps writing the
 * legacy key as `false`; a carry-over shows one Notice naming the agents.
 *
 * Seam (R2): the plugin's own loadSettings / saveSettings with Obsidian's
 * loadData / saveData and the localStorage port stubbed. Two devices share
 * one data.json and keep separate localStorage, as Obsidian Sync does.
 *
 * Spec: [[I536 fix plan – D4 carry-over delta]] (D4-T4, T7, T8, T9).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const real = (await importOriginal()) as Record<string | symbol, unknown>;
	return new Proxy(real, {
		get(target, key) {
			if (key in target) return target[key];
			if (typeof key !== "string" || key === "then" || key.startsWith("__"))
				return undefined;
			return class {};
		},
		has: () => true,
	});
});

import { Notice } from "obsidian";
import AgentClientPlugin from "../../plugin";

type Raw = Record<string, unknown>;

/** One shared data.json, as Sync delivers it to every device. */
class SyncedFile {
	data: Raw | null;
	constructor(initial: Raw | null) {
		this.data = initial === null ? null : structuredClone(initial);
	}
}

/** A device: its own localStorage, reading and writing the shared file. */
function device(file: SyncedFile) {
	const storage = new Map<string, unknown>();
	const saveLocalStorage = vi.fn((key: string, value: unknown) => {
		storage.set(key, value);
	});
	async function load() {
		const plugin = Object.create(AgentClientPlugin.prototype) as AgentClientPlugin & {
			loadData: () => Promise<unknown>;
			saveData: (d: unknown) => Promise<void>;
		};
		(plugin as unknown as { manifest: { version: string } }).manifest = { version: "2.6.0" };
		plugin.loadData = async () => (file.data === null ? null : structuredClone(file.data));
		plugin.saveData = async (d: unknown) => {
			file.data = structuredClone(d) as Raw;
		};
		(plugin as unknown as { app: unknown }).app = {
			loadLocalStorage: (key: string) => storage.get(key) ?? null,
			saveLocalStorage,
		};
		await plugin.loadSettings();
		return plugin;
	}
	return { load, saveLocalStorage };
}

/** What a 2.5.x device's save leaves: legacy key, no per-agent fields. */
function twoFiveSave(file: SyncedFile, legacy: boolean) {
	const d = structuredClone(file.data ?? {});
	d.autoAllowPermissions = legacy;
	for (const key of ["kiro", "opencode"]) {
		const agent = d[key] as Raw | undefined;
		if (agent) delete agent.autoAllowPermissions;
	}
	for (const agent of (d.customAgents as Raw[] | undefined) ?? []) delete agent.autoAllowPermissions;
	file.data = d;
}

const noticeTexts = () =>
	(Notice as unknown as { instances: { message: unknown }[] }).instances.map((n) => String(n.message));

const twoFiveFile = (customAgents: Raw[] = []): Raw => ({
	autoAllowPermissions: true,
	kiro: { engine: "default" },
	opencode: {},
	customAgents,
	kiroEngineDefaultMigrated: true,
});

beforeEach(() => {
	(Notice as unknown as { instances: unknown[] }).instances = [];
});

describe("D4-T4: one carry-over per device", () => {
	it("the first load carries over and writes the marker once; a later 2.5.x write-back changes nothing here", async () => {
		const file = new SyncedFile(twoFiveFile([{ id: "team", displayName: "Team" }]));
		const a = device(file);
		const first = await a.load();
		expect(first.settings.kiro.autoAllowPermissions).toBe(true);
		expect(first.settings.opencode.autoAllowPermissions).toBe(true);
		expect(first.settings.customAgents[0].autoAllowPermissions).toBe(true);
		expect(a.saveLocalStorage).toHaveBeenCalledTimes(1);
		// Persisted, so the next start of this device reads the same values.
		expect((file.data?.kiro as Raw).autoAllowPermissions).toBe(true);

		// A 2.5.x device with the global toggle on saves.
		twoFiveSave(file, true);
		const second = await a.load();
		expect(a.saveLocalStorage).toHaveBeenCalledTimes(1);
		expect(second.settings.kiro.autoAllowPermissions).toBe(false);
		expect(second.settings.opencode.autoAllowPermissions).toBe(false);
		expect(second.settings.customAgents[0].autoAllowPermissions).toBe(false);
		// And a Kiro request now asks: the plugin's predicate is off.
		expect(second.isAutoAllowOn({ id: "kiro-cli", kiroEngine: "v3" })).toBe(false);
	});

	it("a fresh install sets the marker and carries nothing", async () => {
		const file = new SyncedFile(null);
		const a = device(file);
		const p = await a.load();
		expect(a.saveLocalStorage).toHaveBeenCalledWith("agent-console-auto-allow-carried-over", true);
		expect(p.settings.kiro.autoAllowPermissions).toBe(false);
		expect(noticeTexts().some((t) => t.includes("Auto-allow"))).toBe(false);
	});
});

describe("D4-T7: the user is told which agents were turned on", () => {
	it("no custom agents: names Kiro CLI and OpenCode", async () => {
		await device(new SyncedFile(twoFiveFile())).load();
		const texts = noticeTexts().filter((t) => t.includes("Auto-allow"));
		expect(texts).toHaveLength(1);
		expect(texts[0]).toContain("stays on for Kiro CLI and OpenCode.");
	});

	it("five custom agents: three named, the rest counted", async () => {
		const custom = [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, displayName: `Agent ${n}` }));
		await device(new SyncedFile(twoFiveFile(custom))).load();
		const texts = noticeTexts().filter((t) => t.includes("Auto-allow"));
		expect(texts).toHaveLength(1);
		expect(texts[0]).toContain("Kiro CLI, OpenCode, Agent 1, Agent 2, Agent 3 and 2 more.");
	});

	it("a load with no carry-over shows none", async () => {
		await device(new SyncedFile({ ...twoFiveFile(), autoAllowPermissions: false })).load();
		expect(noticeTexts().some((t) => t.includes("Auto-allow"))).toBe(false);
	});
});

describe("D4-T8: 2.6.0 writes the legacy key as false", () => {
	it("every save carries autoAllowPermissions: false while the settings object has none", async () => {
		const file = new SyncedFile(twoFiveFile());
		const p = await device(file).load();
		expect("autoAllowPermissions" in p.settings).toBe(false);
		await p.saveSettings();
		expect(file.data?.autoAllowPermissions).toBe(false);
	});
});

describe("D4-T9: a device that upgrades later re-carries for everyone (documented limitation)", () => {
	it("A carries over and turns Kiro off; B (2.5.x, toggle on) saves; B upgrades: Kiro is on again", async () => {
		const file = new SyncedFile(twoFiveFile());
		const a = device(file);
		const pa = await a.load();
		pa.settings.kiro = { ...pa.settings.kiro, autoAllowPermissions: false };
		await pa.saveSettings();
		twoFiveSave(file, true);
		const b = device(file);
		const pb = await b.load();
		expect(pb.settings.kiro.autoAllowPermissions).toBe(true);
		// A's next start reads B's file: on, with no Notice on A.
		(Notice as unknown as { instances: unknown[] }).instances = [];
		const pa2 = await a.load();
		expect(pa2.settings.kiro.autoAllowPermissions).toBe(true);
		expect(noticeTexts().some((t) => t.includes("Auto-allow"))).toBe(false);
	});
});
