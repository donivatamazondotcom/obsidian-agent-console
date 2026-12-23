/**
 * Agent-Spawned Sessions slice (b), PR b2: per-session permission settling.
 *
 * A turn's end settles that session's pending approvals as `cancelled`
 * (§1 Working), without touching another session's requests in the same
 * manager. An approval for a session no tab follows is shown in the parent
 * tab under the parent's session ID, keyed so it can't overwrite a parent
 * tool call. An approval answered while it waited in the pending queue is
 * shown once, cancelled, with no buttons (`addSettled`).
 *
 * Spec: [[Agent-Spawned Sessions]] §1 Working, Approvals and terminals
 * before adopt; §2 Adopt.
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

function makeManager(autoAllow = false) {
	const updates: SessionUpdate[] = [];
	const manager = new PermissionManager(
		{ onSessionUpdate: (u) => updates.push(u) },
		() => autoAllow,
	);
	return { manager, updates };
}

type Row = ToolCall | ToolCallUpdate;
const rows = (updates: SessionUpdate[]): Row[] =>
	updates.filter(
		(u): u is Row => u.type === "tool_call" || u.type === "tool_call_update",
	);
const requestIdOf = (updates: SessionUpdate[], toolCallId: string): string => {
	const row = rows(updates).find((u) => u.toolCallId === toolCallId);
	if (!row?.permissionRequest) throw new Error(`no row for ${toolCallId}`);
	return row.permissionRequest.requestId;
};

async function settled<T>(p: Promise<T>): Promise<T | "pending"> {
	return Promise.race([
		p,
		new Promise<"pending">((r) => setTimeout(() => r("pending"), 0)),
	]);
}

describe("PermissionManager.cancelForSession", () => {
	it("answers only the asking session's requests and leaves the others pending", async () => {
		const { manager, updates } = makeManager();
		const parent = manager.request(req("parent", "p1"));
		const helper = manager.request(req("helper", "h1"));

		manager.cancelForSession("helper");

		expect(await settled(helper)).toEqual({ outcome: { outcome: "cancelled" } });
		expect(await settled(parent)).toBe("pending");
		const cancelled = rows(updates).filter((u) => u.permissionRequest?.isCancelled);
		expect(cancelled.map((u) => u.toolCallId)).toEqual(["h1"]);
		expect(cancelled[0]).toMatchObject({
			type: "tool_call_update",
			sessionId: "helper",
			status: "completed",
			permissionRequest: { isCancelled: true, isActive: false },
		});
		expect(manager.hasPendingFor("helper")).toBe(false);
		expect(manager.hasPendingFor("parent")).toBe(true);
	});

	it("activates the next request when it removes the active one", async () => {
		const { manager, updates } = makeManager();
		void manager.request(req("helper", "h1")); // active
		const parent = manager.request(req("parent", "p1")); // queued behind it
		updates.length = 0;

		manager.cancelForSession("helper");

		const activated = rows(updates).filter(
			(u) => u.permissionRequest?.isActive === true,
		);
		expect(activated).toHaveLength(1);
		expect(activated[0]).toMatchObject({
			type: "tool_call_update",
			sessionId: "parent",
			toolCallId: "p1",
		});
		// The activated request is answerable.
		manager.respond(activated[0].permissionRequest!.requestId, "accept");
		expect(await settled(parent)).toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});

	it("leaves the active request alone when it removes a queued one", async () => {
		const { manager, updates } = makeManager();
		const parent = manager.request(req("parent", "p1")); // active
		const helper = manager.request(req("helper", "h1")); // queued
		updates.length = 0;

		manager.cancelForSession("helper");

		expect(await settled(helper)).toEqual({ outcome: { outcome: "cancelled" } });
		expect(await settled(parent)).toBe("pending");
		expect(
			rows(updates).filter((u) => u.permissionRequest?.isActive === true),
		).toHaveLength(0);
	});

	it("does nothing for a session with no request", () => {
		const { manager, updates } = makeManager();
		void manager.request(req("parent", "p1"));
		updates.length = 0;
		manager.cancelForSession("nobody");
		expect(updates).toHaveLength(0);
		expect(manager.hasPendingFor("parent")).toBe(true);
	});
});

describe("PermissionManager: a request shown under another session", () => {
	it("emits its row under the shown session, keyed apart from that session's tool calls", async () => {
		const { manager, updates } = makeManager();
		void manager.request(req("parent", "call-1"));
		const foreign = manager.request(req("unknown-9f3a", "call-1"), {
			sessionId: "parent",
			title: "Session unknown- wants to run call-1",
		});

		const [parentRow, foreignRow] = rows(updates);
		expect(parentRow).toMatchObject({ sessionId: "parent", toolCallId: "call-1" });
		expect(foreignRow).toMatchObject({
			type: "tool_call",
			sessionId: "parent",
			title: "Session unknown- wants to run call-1",
		});
		// Same toolCallId from two sessions must not collide in one transcript.
		expect(foreignRow.toolCallId).not.toBe("call-1");

		// Every later row update uses the same session and key.
		manager.cancelForSession("unknown-9f3a");
		const last = rows(updates).at(-1)!;
		expect(last).toMatchObject({
			type: "tool_call_update",
			sessionId: "parent",
			toolCallId: foreignRow.toolCallId,
			permissionRequest: { isCancelled: true, isActive: false },
		});
		expect(await settled(foreign)).toEqual({ outcome: { outcome: "cancelled" } });
		expect(manager.hasPendingFor("parent")).toBe(true);
	});

	it("answers through the same row", async () => {
		const { manager, updates } = makeManager();
		const foreign = manager.request(req("unknown-9f3a", "call-1"), {
			sessionId: "parent",
		});
		const row = rows(updates)[0];
		manager.respond(row.permissionRequest!.requestId, "accept");
		expect(rows(updates).at(-1)).toMatchObject({
			sessionId: "parent",
			toolCallId: row.toolCallId,
			permissionRequest: { selectedOptionId: "accept", isActive: false },
		});
		expect(await settled(foreign)).toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});

	it("cancelAll cancels it under the shown session", () => {
		const { manager, updates } = makeManager();
		void manager.request(req("unknown-9f3a", "call-1"), { sessionId: "parent" });
		const row = rows(updates)[0];
		manager.cancelAll();
		expect(rows(updates).at(-1)).toMatchObject({
			sessionId: "parent",
			toolCallId: row.toolCallId,
			permissionRequest: { isCancelled: true },
		});
	});
});

describe("PermissionManager.addSettled", () => {
	for (const autoAllow of [false, true]) {
		it(`shows one cancelled row with no buttons (auto-allow ${autoAllow})`, () => {
			const { manager, updates } = makeManager(autoAllow);

			manager.addSettled(req("helper", "h1"), "cancelled");

			expect(rows(updates)).toHaveLength(1);
			expect(rows(updates)[0]).toMatchObject({
				type: "tool_call",
				sessionId: "helper",
				toolCallId: "h1",
				title: "run h1",
				status: "completed",
				permissionRequest: { isCancelled: true, isActive: false },
			});
			// Nothing waits on it and nothing can answer it.
			expect(manager.hasPendingFor("helper")).toBe(false);
			manager.respond(requestIdOf(updates, "h1"), "accept");
			expect(rows(updates)).toHaveLength(1);
		});
	}

	it("does not take the active slot from a later request", () => {
		const { manager, updates } = makeManager();
		manager.addSettled(req("helper", "h1"), "cancelled");
		void manager.request(req("helper", "h2"));
		expect(rows(updates).at(-1)).toMatchObject({
			toolCallId: "h2",
			permissionRequest: { isActive: true },
		});
	});
});
