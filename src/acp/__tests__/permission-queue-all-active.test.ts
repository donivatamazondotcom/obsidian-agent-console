/**
 * I546 step 2: every waiting request is answerable.
 *
 * Before the fix, one `PermissionManager` showed buttons only on the head of
 * its queue (`isActive: isFirstRequest`), so in a burst of helper asks every
 * newer card was open with no buttons, and a Stop that removed the head
 * could strand the next one with no buttons at all (step 1 state (e)).
 *
 * Asserts the emitted rows (what the transcript renders), the agent's
 * answers, and the reads Review and the commands use. RED on main
 * `cdeba8be`: rows 2 and 3 arrive `isActive: false`, and `locatePendingFor`
 * still returns `ahead`.
 *
 * Spec: [[I546 A waiting approval shows no Review in the Helpers tray and no
 * waiting icon on the tab]] § Fix plan 2.
 */
import { describe, expect, it } from "vitest";
import * as acp from "@agentclientprotocol/sdk";

import { PermissionManager } from "../permission-handler";
import type { SessionUpdate, ToolCall, ToolCallUpdate } from "../../types/session";

const OPTIONS: acp.PermissionOption[] = [
	{ optionId: "accept", name: "Allow", kind: "allow_once" },
	{ optionId: "reject", name: "Deny", kind: "reject_once" },
];

function req(sessionId: string, toolCallId: string): acp.RequestPermissionRequest {
	return {
		sessionId,
		toolCall: { toolCallId, title: `run ${toolCallId}`, status: "pending" },
		options: OPTIONS,
	} as acp.RequestPermissionRequest;
}

type Row = ToolCall | ToolCallUpdate;
const rows = (updates: SessionUpdate[]): Row[] =>
	updates.filter((u): u is Row => u.type === "tool_call" || u.type === "tool_call_update");

function makeManager() {
	const updates: SessionUpdate[] = [];
	const manager = new PermissionManager({ onSessionUpdate: (u) => updates.push(u) }, () => false);
	return { manager, updates };
}

const requestIdOf = (updates: SessionUpdate[], toolCallId: string): string => {
	const row = rows(updates).find((u) => u.toolCallId === toolCallId);
	if (!row?.permissionRequest) throw new Error(`no row for ${toolCallId}`);
	return row.permissionRequest.requestId;
};

async function settled<T>(p: Promise<T>): Promise<T | "pending"> {
	return Promise.race([p, new Promise<"pending">((r) => setTimeout(() => r("pending"), 0))]);
}

const display = (title: string) => ({ sessionId: "P", title });

describe("I546: every waiting request is answerable", () => {
	it("shows buttons on every request as it arrives", () => {
		const { manager, updates } = makeManager();
		void manager.request(req("P", "p1"));
		void manager.request(req("H1", "h1"), display("Helper one wants to"));
		void manager.request(req("H2", "h2"), display("Helper two wants to"));

		const shown = rows(updates).filter((u) => u.type === "tool_call");
		expect(shown).toHaveLength(3);
		expect(shown.map((u) => u.permissionRequest?.isActive)).toEqual([true, true, true]);
	});

	it("answers a newer request first and leaves the others as they were", async () => {
		const { manager, updates } = makeManager();
		const first = manager.request(req("H1", "h1"), display("Helper one wants to"));
		const second = manager.request(req("H2", "h2"), display("Helper two wants to"));
		const third = manager.request(req("H3", "h3"), display("Helper three wants to"));
		const before = updates.length;

		manager.respond(requestIdOf(updates, "H2:h2"), "accept");

		expect(await settled(second)).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(await settled(first)).toBe("pending");
		expect(await settled(third)).toBe("pending");
		// Only the answered row changes: no activation update for the others.
		const after = rows(updates.slice(before));
		expect(after.map((u) => u.toolCallId)).toEqual(["H2:h2"]);
		expect(after[0].permissionRequest).toMatchObject({ selectedOptionId: "accept", isActive: false });
	});

	it("keeps a queued helper's request answerable when the parent's own request is cancelled", async () => {
		const { manager, updates } = makeManager();
		const own = manager.request(req("P", "p1"));
		const helper = manager.request(req("H1", "h1"), display("Helper one wants to"));
		const before = updates.length;

		// Parent Stop: cancel everything but the linked helper's requests.
		manager.cancelExcept(["H1"]);

		expect(await settled(own)).toEqual({ outcome: { outcome: "cancelled" } });
		expect(await settled(helper)).toBe("pending");
		// Nothing has to re-activate the helper's row, so no update can be lost.
		expect(rows(updates.slice(before)).map((u) => u.toolCallId)).toEqual(["p1"]);
		const helperRow = rows(updates).find((u) => u.toolCallId === "H1:h1" && u.type === "tool_call");
		expect(helperRow?.permissionRequest?.isActive).toBe(true);
	});

	it("locates a helper's own request with no 'ahead' count", () => {
		const { manager } = makeManager();
		void manager.request(req("P", "p1"));
		void manager.request(req("H1", "h1"), display("Helper one wants to"));

		expect(manager.locatePendingFor("H1")).toEqual({ toolCallId: "H1:h1" });
	});

	it("reports the oldest waiting request by arrival, not queue order", () => {
		const { manager, updates } = makeManager();
		void manager.request(req("P", "p1"));
		// A request moved from another manager keeps its original, older time
		// and is appended to the queue.
		manager.adoptPending(
			[{ params: req("H1", "h1"), resolve: () => {}, arrivedAt: 1 }],
			display("Helper one wants to"),
		);

		expect(manager.pendingCount()).toBe(2);
		expect(manager.oldestPendingRequestId()).toBe(requestIdOf(updates, "H1:h1"));
	});
});
