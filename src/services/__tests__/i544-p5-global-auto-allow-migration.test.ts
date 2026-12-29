/**
 * I544 P5 option (a) item 7: the global switch's migration and its sync with
 * 2.6.0 and 2.5.x devices, through the plugin's own loadSettings /
 * saveSettings (R2) with loadData / saveData and the vault localStorage port
 * stubbed. Two devices share one data.json and keep separate localStorage,
 * as Obsidian Sync does. 2.6.0's normalizer drops unknown keys on save, so a
 * 2.6.0 save is modelled as deleting `globalAutoAllow`.
 *
 * Spec: [[I544 fix plan]] § P5 item 7.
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
import { autoAllowPatch } from "../../resolvers/auto-allow";

type Raw = Record<string, unknown>;

class SyncedFile {
	data: Raw | null;
	constructor(initial: Raw | null) {
		this.data = initial === null ? null : structuredClone(initial);
	}
}

const SEEN = "agent-console-global-auto-allow-seen";
const CARRIED = "agent-console-auto-allow-carried-over";

function device(file: SyncedFile, storage = new Map<string, unknown>([[CARRIED, true]])) {
	async function load() {
		const plugin = Object.create(AgentClientPlugin.prototype) as AgentClientPlugin & {
			loadData: () => Promise<unknown>;
			saveData: (d: unknown) => Promise<void>;
		};
		(plugin as unknown as { manifest: { version: string } }).manifest = { version: "2.6.1" };
		plugin.loadData = async () => (file.data === null ? null : structuredClone(file.data));
		plugin.saveData = async (d: unknown) => {
			file.data = structuredClone(d) as Raw;
		};
		(plugin as unknown as { app: unknown }).app = {
			loadLocalStorage: (key: string) => storage.get(key) ?? null,
			saveLocalStorage: (key: string, value: unknown) => storage.set(key, value),
		};
		await plugin.loadSettings();
		return plugin;
	}
	return { load, storage };
}

/** A 2.6.0 save: drops the key it doesn't know. */
function twoSixSave(file: SyncedFile, edit?: (d: Raw) => void) {
	const d = structuredClone(file.data ?? {});
	delete d.globalAutoAllow;
	edit?.(d);
	file.data = d;
}

const MIGRATION_NOTICE =
	"[Agent Console] Auto-allow is now one setting for Kiro CLI, OpenCode and your custom agents. It was on before, so it's on for all of them, Kiro CLI included. Turn it off in Settings › Permissions, or from the Auto-allow chip.";

const autoAllowNotices = () =>
	(Notice as unknown as { instances: { message: unknown }[] }).instances
		.map((n) => String(n.message))
		.filter((m) => m.includes("Auto-allow"));

const twoSixFile = (over: Raw = {}): Raw => ({
	kiro: { engine: "default", autoAllowPermissions: false },
	opencode: { autoAllowPermissions: false },
	customAgents: [],
	kiroEngineDefaultMigrated: true,
	autoAllowPermissions: false,
	...over,
});

beforeEach(() => {
	(Notice as unknown as { instances: unknown[] }).instances = [];
});

describe("upgrade from 2.6.0 (no key in the file)", () => {
	it("OpenCode on → on, saved, and one Notice", async () => {
		const file = new SyncedFile(twoSixFile({ opencode: { autoAllowPermissions: true } }));
		const p = await device(file).load();
		expect(p.settings.globalAutoAllow).toBe(true);
		expect(file.data?.globalAutoAllow).toBe(true);
		expect(autoAllowNotices()).toEqual([MIGRATION_NOTICE]);
		expect(p.isAutoAllowOn({ id: p.settings.kiro.id, kiroEngine: "v3" })).toBe(true);
	});

	it("a non-Kiro custom agent on → on", async () => {
		const file = new SyncedFile(
			twoSixFile({ customAgents: [{ id: "team", displayName: "Team", command: "claude-agent-acp", autoAllowPermissions: true }] }),
		);
		expect((await device(file).load()).settings.globalAutoAllow).toBe(true);
	});

	it("only Kiro's flag, or only a Kiro-launch custom agent's flag → off, no Notice", async () => {
		for (const over of [
			{ kiro: { engine: "default", autoAllowPermissions: true } },
			{ customAgents: [{ id: "tk", displayName: "Team Kiro", command: "/opt/bin/kiro-cli", autoAllowPermissions: true }] },
		]) {
			(Notice as unknown as { instances: unknown[] }).instances = [];
			const p = await device(new SyncedFile(twoSixFile(over))).load();
			expect(p.settings.globalAutoAllow).toBe(false);
			expect(autoAllowNotices()).toEqual([]);
		}
	});

	it("none on → off, no Notice", async () => {
		const p = await device(new SyncedFile(twoSixFile())).load();
		expect(p.settings.globalAutoAllow).toBe(false);
		expect(autoAllowNotices()).toEqual([]);
	});
});

describe("a boolean key in the file wins", () => {
	it("key false with OpenCode on → off; key true → on; no Notice", async () => {
		const off = await device(new SyncedFile(twoSixFile({ globalAutoAllow: false, opencode: { autoAllowPermissions: true } }))).load();
		expect(off.settings.globalAutoAllow).toBe(false);
		const on = await device(new SyncedFile(twoSixFile({ globalAutoAllow: true }))).load();
		expect(on.settings.globalAutoAllow).toBe(true);
		expect(autoAllowNotices()).toEqual([]);
	});
});

describe("a 2.6.0 device on the same synced file", () => {
	it("turned off here, a 2.6.0 save drops the key, reload → still off, no Notice", async () => {
		const file = new SyncedFile(twoSixFile({ opencode: { autoAllowPermissions: true } }));
		const a = device(file);
		const p = await a.load();
		Object.assign(p.settings, autoAllowPatch(p.settings, false)); await p.saveSettings();
		twoSixSave(file);
		(Notice as unknown as { instances: unknown[] }).instances = [];
		const again = await a.load();
		expect(again.settings.globalAutoAllow).toBe(false);
		expect(autoAllowNotices()).toEqual([]);
	});

	it("turned on here, a 2.6.0 save drops the key, reload → on, no second Notice (seen true)", async () => {
		const file = new SyncedFile(twoSixFile());
		const a = device(file);
		const p = await a.load();
		Object.assign(p.settings, autoAllowPatch(p.settings, true)); await p.saveSettings();
		expect(a.storage.get(SEEN)).toBe(true);
		twoSixSave(file);
		const again = await a.load();
		expect(again.settings.globalAutoAllow).toBe(true);
		expect(autoAllowNotices()).toEqual([]);
	});

	it("off here, then OpenCode turned on from a 2.6.0 device → on and the Notice", async () => {
		const file = new SyncedFile(twoSixFile({ globalAutoAllow: false }));
		const a = device(file);
		await a.load();
		expect(a.storage.get(SEEN)).toBe(false);
		twoSixSave(file, (d) => {
			(d.opencode as Raw).autoAllowPermissions = true;
		});
		const again = await a.load();
		expect(again.settings.globalAutoAllow).toBe(true);
		expect(autoAllowNotices()).toEqual([MIGRATION_NOTICE]);
	});

	it("on here, turned off through the chip patch, then OpenCode on from 2.6.0 → on and the Notice", async () => {
		const file = new SyncedFile(twoSixFile({ globalAutoAllow: true }));
		const a = device(file);
		const p = await a.load();
		expect(a.storage.get(SEEN)).toBe(true);
		Object.assign(p.settings, autoAllowPatch(p.settings, false)); await p.saveSettings();
		expect(a.storage.get(SEEN)).toBe(false);
		twoSixSave(file, (d) => {
			(d.opencode as Raw).autoAllowPermissions = true;
		});
		const again = await a.load();
		expect(again.settings.globalAutoAllow).toBe(true);
		expect(autoAllowNotices()).toEqual([MIGRATION_NOTICE]);
	});
});

describe("2.5.x", () => {
	it("a direct upgrade with the legacy toggle on → on, carry-over Notice only", async () => {
		const file = new SyncedFile({ autoAllowPermissions: true, kiro: { engine: "default" }, opencode: {}, customAgents: [], kiroEngineDefaultMigrated: true });
		const p = await device(file, new Map()).load();
		expect(p.settings.globalAutoAllow).toBe(true);
		const texts = autoAllowNotices();
		expect(texts).toHaveLength(1);
		expect(texts[0]).not.toBe(MIGRATION_NOTICE);
	});

	it("saveSettings writes the legacy top-level key false next to globalAutoAllow, never true", async () => {
		const file = new SyncedFile(twoSixFile({ globalAutoAllow: true }));
		const p = await device(file).load();
		await p.saveSettings();
		expect(file.data?.autoAllowPermissions).toBe(false);
		expect(file.data?.globalAutoAllow).toBe(true);
	});
});

describe("first run", () => {
	it("an empty file → off, no Notice", async () => {
		const p = await device(new SyncedFile(null), new Map()).load();
		expect(p.settings.globalAutoAllow).toBe(false);
		expect(autoAllowNotices()).toEqual([]);
	});
});
