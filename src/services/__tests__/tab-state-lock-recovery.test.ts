/**
 * Tab-state lock recovery.
 *
 * Every tab-state write (`saveTabState`, `saveTabStateForLeaf`,
 * `discardTabState`, `removeTabStateForLeaf`) is serialized on one lock.
 * If one write fails, the failing caller must see the error, but later
 * writes must still run. Before the fix the lock was a bare
 * `.then()` chain, so one rejected link skipped every later write for the
 * rest of the session and tabs opened afterwards were not restored.
 *
 * Enters through the public SessionStorage methods and fakes only the
 * settings port (`getSnapshot` / `updateSettings`), except one case that
 * runs the real SettingsService over a plugin.saveSettings that rejects
 * once (the production failure order). Asserts the persisted
 * `perLeafTabStates` after the follow-up write.
 */

import { describe, it, expect } from "vitest";
import { SessionStorage } from "../session-storage";
import { SettingsService } from "../settings-service";
import type { AgentClientPluginSettings } from "../../plugin";
import type AgentClientPlugin from "../../plugin";
import type { PerLeafTabState } from "../../types/tab";

function leaf(leafId: string, tabId = `${leafId}-tab`): PerLeafTabState {
	return {
		leafId,
		tabs: [
			{
				tabId,
				agentId: "claude-code-acp",
				label: tabId,
				sessionId: `${tabId}-sess`,
				tabOrder: 0,
				scrollPosition: 0,
			},
		],
		activeTabId: tabId,
	};
}

/** In-memory settings port whose next `updateSettings` can be made to fail. */
function makeSettings(initial: PerLeafTabState[]) {
	let state = {
		savedSessions: [],
		defaultAgentId: "claude-code-acp",
		perLeafTabStates: initial,
	} as unknown as AgentClientPluginSettings;
	let failNext = false;
	return {
		getSnapshot: () => state,
		async updateSettings(updates: Partial<AgentClientPluginSettings>) {
			if (failNext) {
				failNext = false;
				throw new Error("EIO write data.json");
			}
			state = { ...state, ...updates };
		},
		failNextWrite() {
			failNext = true;
		},
		persisted: () => state.perLeafTabStates,
	};
}

type Op = {
	name: string;
	run: (s: SessionStorage) => Promise<void>;
};

// Each op writes when run against the seeded state [leaf-a, leaf-b].
const failingOps: Op[] = [
	{ name: "saveTabState", run: (s) => s.saveTabState([leaf("leaf-x")]) },
	{
		name: "saveTabStateForLeaf",
		run: (s) => s.saveTabStateForLeaf("leaf-x", leaf("leaf-x")),
	},
	{ name: "discardTabState", run: (s) => s.discardTabState() },
	{
		name: "removeTabStateForLeaf",
		run: (s) => s.removeTabStateForLeaf("leaf-a"),
	},
];

const followUps: {
	name: string;
	run: (s: SessionStorage) => Promise<void>;
	expected: string[] | undefined;
}[] = [
	{
		name: "saveTabState",
		run: (s) => s.saveTabState([leaf("leaf-new")]),
		expected: ["leaf-new"],
	},
	{
		name: "saveTabStateForLeaf",
		run: (s) => s.saveTabStateForLeaf("leaf-new", leaf("leaf-new")),
		expected: ["leaf-a", "leaf-b", "leaf-new"],
	},
	{
		name: "discardTabState",
		run: (s) => s.discardTabState(),
		expected: undefined,
	},
	{
		name: "removeTabStateForLeaf",
		run: (s) => s.removeTabStateForLeaf("leaf-b"),
		expected: ["leaf-a"],
	},
];

const fakePlugin = {} as unknown as AgentClientPlugin;

describe("SessionStorage tab-state lock recovers after a failed write", () => {
	for (const failing of failingOps) {
		for (const next of followUps) {
			it(`${next.name} still persists after ${failing.name} fails`, async () => {
				const settings = makeSettings([leaf("leaf-a"), leaf("leaf-b")]);
				const storage = new SessionStorage(fakePlugin, settings);

				settings.failNextWrite();
				await expect(failing.run(storage)).rejects.toThrow(
					"EIO write data.json",
				);

				await next.run(storage);

				expect(settings.persisted()?.map((s) => s.leafId)).toEqual(
					next.expected,
				);
			});
		}
	}

	it("with the real SettingsService, a failed data.json write doesn't stop later saves", async () => {
		// Production order: updateSettings merges into memory first, then the
		// disk write (plugin.saveSettings) rejects. Drive that path for real.
		let disk: PerLeafTabState[] | undefined;
		let failNextSave = true;
		const plugin = {
			settings: {} as AgentClientPluginSettings,
			async saveSettings() {
				if (failNextSave) {
					failNextSave = false;
					throw new Error("EIO write data.json");
				}
				disk = plugin.settings.perLeafTabStates;
			},
		};
		const initial = {
			savedSessions: [],
			defaultAgentId: "claude-code-acp",
			perLeafTabStates: [leaf("leaf-a")],
		} as unknown as AgentClientPluginSettings;
		plugin.settings = initial;
		const settings = new SettingsService(
			initial,
			plugin as unknown as AgentClientPlugin,
		);
		const storage = new SessionStorage(
			plugin as unknown as AgentClientPlugin,
			settings,
		);

		await expect(
			storage.saveTabStateForLeaf("leaf-x", leaf("leaf-x")),
		).rejects.toThrow("EIO write data.json");

		await storage.saveTabStateForLeaf("leaf-new", leaf("leaf-new"));

		// The next good write also saves the slice whose write failed.
		expect(disk?.map((s) => s.leafId)).toEqual([
			"leaf-a",
			"leaf-x",
			"leaf-new",
		]);
	});

	it("a write queued behind a failing write still runs, and only the failing caller sees the error", async () => {
		const settings = makeSettings([leaf("leaf-a")]);
		const storage = new SessionStorage(fakePlugin, settings);

		settings.failNextWrite();
		const first = storage.saveTabStateForLeaf("leaf-x", leaf("leaf-x"));
		const second = storage.saveTabStateForLeaf("leaf-y", leaf("leaf-y"));

		const [r1, r2] = await Promise.allSettled([first, second]);
		expect(r1.status).toBe("rejected");
		expect(r2.status).toBe("fulfilled");
		expect(settings.persisted()?.map((s) => s.leafId)).toEqual([
			"leaf-a",
			"leaf-y",
		]);
	});
});
