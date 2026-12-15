/**
 * Agent-Spawned Sessions b3, commit 7, D6: menu actions in a helper tab
 * open a new tab.
 *
 * - `decideHelperTabAction`: the T11b truth table. A helper tab is one
 *   attached as a helper, or one that carries `spawnedBy` (marked, attached
 *   or not). A tab attached by §8 is a helper tab only when `spawnedBy` is
 *   set (round-6 L1); otherwise it keeps the in-place branch.
 * - `deriveAgentMenuSection`: "New chat with" and no check in a helper tab,
 *   with the "Opens a new tab" note on New chat in directory; "Switch agent"
 *   with the check elsewhere.
 *
 * Seam: the pure resolvers ChatPanel's dispatchers and menu read (R2).
 * Expected values are literals (R5).
 *
 * Spec: [[Agent-Spawned Sessions b3 – build plan]] D6.
 */
import { describe, expect, it } from "vitest";
import {
	decideHelperTabAction,
	deriveAgentMenuSection,
	type HelperActionName,
} from "../helper-tab";

const ACTIONS: HelperActionName[] = [
	"newChat",
	"newChatInDirectory",
	"agentSwitch",
	"reload",
	"hardReload",
];

describe("decideHelperTabAction (T11b truth table)", () => {
	const rows: Array<{
		tab: string;
		attachedAsHelper: boolean;
		spawnedBy: boolean;
		kind: "open_new_tab" | "in_place";
	}> = [
		{ tab: "attached helper", attachedAsHelper: true, spawnedBy: true, kind: "open_new_tab" },
		// Between the attach and the marking render: no spawnedBy yet.
		{ tab: "attached helper, not marked yet", attachedAsHelper: true, spawnedBy: false, kind: "open_new_tab" },
		{ tab: "detached marked helper", attachedAsHelper: false, spawnedBy: true, kind: "open_new_tab" },
		{ tab: "§8-attached, no spawnedBy", attachedAsHelper: false, spawnedBy: false, kind: "in_place" },
		{ tab: "§8-attached, spawnedBy set", attachedAsHelper: false, spawnedBy: true, kind: "open_new_tab" },
		{ tab: "ordinary tab", attachedAsHelper: false, spawnedBy: false, kind: "in_place" },
	];
	for (const row of rows) {
		for (const action of ACTIONS) {
			it(`${row.tab}, ${action} → ${row.kind}`, () => {
				expect(
					decideHelperTabAction({
						attachedAsHelper: row.attachedAsHelper,
						spawnedBy: row.spawnedBy,
						action,
					}),
				).toEqual({ kind: row.kind, action });
			});
		}
	}
});

describe("deriveAgentMenuSection (D6 menu wording)", () => {
	it("in a helper tab: heading New chat with, no agent checked, the directory note shown", () => {
		expect(deriveAgentMenuSection({ helperTab: true, currentAgentIndex: 2 })).toEqual({
			headingKey: "chat.menu.newChatWith",
			checkedIndex: null,
			directoryNoteKey: "chat.menu.opensNewTab",
		});
	});

	it("elsewhere: heading Switch agent, the current agent checked, no note", () => {
		expect(deriveAgentMenuSection({ helperTab: false, currentAgentIndex: 2 })).toEqual({
			headingKey: "chat.menu.switchAgent",
			checkedIndex: 2,
			directoryNoteKey: null,
		});
	});

	it("elsewhere with no matching agent: nothing checked", () => {
		expect(deriveAgentMenuSection({ helperTab: false, currentAgentIndex: -1 })).toEqual({
			headingKey: "chat.menu.switchAgent",
			checkedIndex: null,
			directoryNoteKey: null,
		});
	});
});
