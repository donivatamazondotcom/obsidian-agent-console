/**
 * I406 — saved tab state carrying the unread mark loads through the public
 * tab-state loader ([[Persist Unread Tab Mark Across Reload]] test 7).
 *
 * The leaf validators check named fields only, so a tab carrying `unseen`
 * (including a bad value, or one an older build doesn't know) keeps the whole
 * tab set. This pins that, so a stricter validator can't drop a leaf written
 * by this build.
 */
import { describe, expect, it } from "vitest";
import { SessionStorage } from "../session-storage";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import type { PerLeafTabState } from "../../types/tab";

function settingsWith(perLeafTabStates: unknown) {
	let state = {
		savedSessions: [],
		defaultAgentId: "claude-code-acp",
		perLeafTabStates,
	} as unknown as AgentClientPluginSettings;
	return {
		getSnapshot: () => state,
		async updateSettings(u: Partial<AgentClientPluginSettings>) {
			state = { ...state, ...u };
		},
	};
}

const leaf = (unseen: unknown): unknown => [
	{
		leafId: "leaf-1",
		activeTabId: "t1",
		tabs: [
			{ tabId: "t1", agentId: "claude-code-acp", label: "One", sessionId: "s1", tabOrder: 0, scrollPosition: 0, unseen },
			{ tabId: "t2", agentId: "claude-code-acp", label: "Two", sessionId: "s2", tabOrder: 1, scrollPosition: 0 },
		],
	},
];

describe("I406: loading tab state with an unread mark", () => {
	it.each([["done"], ["stopped"], [42], ["later"]])(
		"a tab carrying unseen=%j keeps the leaf's tab set",
		async (unseen) => {
			const storage = new SessionStorage(
				{} as unknown as AgentClientPlugin,
				settingsWith(leaf(unseen)),
			);
			const loaded = (await storage.loadTabStateForLeaf("leaf-1")) as PerLeafTabState;
			expect(loaded).not.toBeNull();
			expect(loaded.tabs.map((t) => t.tabId)).toEqual(["t1", "t2"]);
			expect((loaded.tabs[0] as unknown as Record<string, unknown>).unseen).toBe(unseen);
		},
	);
});
