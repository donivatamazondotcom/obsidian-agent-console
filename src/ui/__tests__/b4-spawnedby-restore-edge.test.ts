/**
 * b4 — the restore edges for a saved `spawnedBy`
 * ([[Agent-Spawned Sessions – b4 delta, helper tab mark across restart]] T20).
 *
 * The mounted tab set comes from `readPersistedLeafState` (the corruption
 * notice from `hasCorruptedLeafState`) and is mapped by `persistedToRuntime`;
 * the message load goes through `SessionStorage.loadTabState`. A malformed
 * `spawnedBy` must drop only the field, never the tab set (R2: the real
 * readers; R3: the restored tabs; R5: literals).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import {
	hasCorruptedLeafState,
	persistedToRuntime,
	readPersistedLeafState,
} from "../ChatView";
import { SessionStorage } from "../../services/session-storage";
import { Logger } from "../../utils/logger";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import type { PerLeafTabState, PersistedTabInfo } from "../../types/tab";

afterEach(() => vi.restoreAllMocks());

const PARENT = { tabId: "parent-tab", sessionId: "parent-sid", label: "Plan the trip" };

function persisted(id: string, extra: Record<string, unknown> = {}): PersistedTabInfo {
	return {
		tabId: id,
		agentId: "kiro-cli",
		label: `Chat ${id}`,
		sessionId: `sid-${id}`,
		tabOrder: 0,
		scrollPosition: 0,
		...extra,
	} as PersistedTabInfo;
}

function leaf(tabs: PersistedTabInfo[]): PerLeafTabState {
	return { leafId: "leaf-1", activeTabId: tabs[0].tabId, tabs };
}

function pluginWith(state: PerLeafTabState): AgentClientPlugin {
	return {
		settings: { restoreTabsOnStartup: true, perLeafTabStates: [state] },
	} as unknown as AgentClientPlugin;
}

describe("persistedToRuntime reads spawnedBy", () => {
	it("a valid value restores the mark", () => {
		const [t] = persistedToRuntime([persisted("h", { spawnedBy: PARENT })]);
		expect(t.spawnedBy).toEqual({
			tabId: "parent-tab",
			sessionId: "parent-sid",
			label: "Plan the trip",
		});
	});

	it("absent restores no mark and logs nothing (tabs saved before b4)", () => {
		const warn = vi.spyOn(Logger.prototype, "warn");
		const [t] = persistedToRuntime([persisted("a")]);
		expect("spawnedBy" in t).toBe(false);
		expect(warn).not.toHaveBeenCalled();
	});

	it("a malformed value is logged once and dropped; the tab and its siblings restore", () => {
		const warn = vi.spyOn(Logger.prototype, "warn");
		const tabs = persistedToRuntime([
			persisted("bad", { spawnedBy: { tabId: 4 } }),
			persisted("ok", { spawnedBy: PARENT }),
			persisted("plain"),
		]);
		expect(tabs.map((t) => [t.tabId, t.spawnedBy ?? null])).toEqual([
			["bad", null],
			["ok", PARENT],
			["plain", null],
		]);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("a mark on a tab with a null sessionId is dropped with a log", () => {
		const warn = vi.spyOn(Logger.prototype, "warn");
		const [t] = persistedToRuntime([persisted("n", { sessionId: null, spawnedBy: PARENT })]);
		expect("spawnedBy" in t).toBe(false);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});

describe("a malformed spawnedBy never fails the tab set", () => {
	const state = leaf([persisted("bad", { spawnedBy: "garbage" }), persisted("ok")]);

	it("readPersistedLeafState returns the set and raises no corruption notice", () => {
		const plugin = pluginWith(state);
		expect(readPersistedLeafState(plugin, "leaf-1")?.tabs.map((t) => t.tabId)).toEqual([
			"bad",
			"ok",
		]);
		expect(hasCorruptedLeafState(plugin, "leaf-1")).toBe(false);
	});

	it("SessionStorage.loadTabState returns the set", async () => {
		let snapshot = { perLeafTabStates: [state] } as unknown as AgentClientPluginSettings;
		const storage = new SessionStorage({} as unknown as AgentClientPlugin, {
			getSnapshot: () => snapshot,
			updateSettings: async (u: Partial<AgentClientPluginSettings>) => {
				snapshot = { ...snapshot, ...u };
			},
		} as never);
		const loaded = await storage.loadTabState();
		expect(loaded?.[0].tabs.map((t) => t.tabId)).toEqual(["bad", "ok"]);
	});
});
