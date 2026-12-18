/**
 * I420 part 1 §2 review M1: the step both reopen paths (Session history's
 * `openRecordInTab` and Reopen closed tab's group reopener) run for each new
 * tab: plan its restore payload once, seed it, join the process that keeps
 * the chat, then persist its IDs (so the join's holder check can't see the
 * new tab), in that order, with the same plan's helper
 * load deciding the join.
 *
 * Seam (R2): `seedReopenedTabs`, which ChatView calls at both sites; its
 * ports are ChatView's state setters and `joinKeeperOnReopen`. R3: the
 * payload seeded, the IDs persisted and the join made, in order.
 * Spec: [[I420 closed-chat woken turn – spec]] §2.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { seedReopenedTabs } from "../ChatView";
import type { ChatMessage } from "../../types/chat";

const msg = (id: string): ChatMessage => ({ id, role: "user", content: [{ type: "text", text: id }], timestamp: new Date(0) });

function ports() {
	const calls: string[] = [];
	return {
		calls,
		setPayload: vi.fn((tabId: string) => calls.push(`payload:${tabId}`)),
		persistIds: vi.fn((tabId: string) => calls.push(`ids:${tabId}`)),
		join: vi.fn((tabId: string, _sid: string, helperLoad: boolean) => calls.push(`join:${tabId}:${helperLoad}`)),
	};
}

describe("seedReopenedTabs (both reopen paths)", () => {
	it("seeds each tab's payload and IDs, then joins with helper load false for a plain record", () => {
		const p = ports();
		seedReopenedTabs(
			[
				{ tabId: "t1", sessionId: "B", recordId: "r1", messages: [msg("m1")], contextNotes: [], record: {} },
				{ tabId: "t2", sessionId: "C", recordId: null, messages: [], contextNotes: [], record: {} },
			],
			p,
		);
		expect(p.setPayload).toHaveBeenCalledWith("t1", expect.objectContaining({ sessionId: "B", messages: [msg("m1")] }));
		expect(p.persistIds).toHaveBeenCalledWith("t1", "B", "r1");
		expect(p.join).toHaveBeenCalledWith("t1", "B", false);
		expect(p.join).toHaveBeenCalledWith("t2", "C", false);
		expect(p.calls).toEqual(["payload:t1", "payload:t2", "join:t1:false", "join:t2:false", "ids:t1", "ids:t2"]);
	});

	it("a stale helper record is seeded with its history held and joins with helper load true (D4)", () => {
		const p = ports();
		seedReopenedTabs(
			[{ tabId: "t1", sessionId: "H", recordId: "r1", messages: [msg("old")], contextNotes: [], record: { helperOf: "P", helperStale: 2, helperSynced: 1 } }],
			p,
		);
		expect(p.setPayload).toHaveBeenCalledWith("t1", expect.objectContaining({ messages: [], helperLoad: { held: [msg("old")] } }));
		expect(p.join).toHaveBeenCalledWith("t1", "H", true);
	});
});
