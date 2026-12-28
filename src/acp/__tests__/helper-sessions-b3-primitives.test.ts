/**
 * Agent-Spawned Sessions b3, commit 1: registry facts and PermissionManager
 * primitives.
 *
 * - `countWorkingHelpers` walks the registry's linked helpers (T33).
 * - The registry records the facts a Helpers tray row reads: the current
 *   turn's start, the last `turn_end` and its time, `lastActivity`.
 * - A request shown under another session's tab carries `askedBy`, and its
 *   final state is written by `respond()` and the settle paths.
 * - `cancelExcept` (parent Stop keeps linked helpers' requests),
 *   `onPendingChange`, and `takePendingFor` / `adoptPending` (a request moves
 *   between managers keeping its resolver; T27 and T35, manager halves).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1, §5,
 * §12.
 */
import { describe, expect, it } from "vitest";
import * as acp from "@agentclientprotocol/sdk";

import {
	EMPTY_HELPER_REGISTRY,
	countWorkingHelpers,
	linkHelper,
	recordMarker,
	setLastActivity,
	type HelperRegistry,
	KIRO_V3_TRAITS,
} from "../helper-sessions";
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

function manager(autoAllow = false) {
	const updates: SessionUpdate[] = [];
	const pm = new PermissionManager(
		{ onSessionUpdate: (u) => updates.push(u) },
		() => autoAllow,
	);
	return { pm, updates };
}

type Row = ToolCall | ToolCallUpdate;
const rows = (updates: SessionUpdate[]) =>
	updates.filter(
		(u): u is Row => u.type === "tool_call" || u.type === "tool_call_update",
	);
const requestIdOf = (updates: SessionUpdate[], toolCallId: string): string => {
	const row = rows(updates).find(
		(u) => u.toolCallId === toolCallId && u.permissionRequest,
	);
	if (!row?.permissionRequest) throw new Error(`no row for ${toolCallId}`);
	return row.permissionRequest.requestId;
};

describe("registry facts for the Helpers tray", () => {
	it("records the current turn's start, and the last turn_end with its reason and time", () => {
		let reg: HelperRegistry = linkHelper(EMPTY_HELPER_REGISTRY, "h1", "p", 1, KIRO_V3_TRAITS);
		reg = recordMarker(
			reg,
			"h1",
			{ type: "engine_turn", phase: "start", turnId: "t1" },
			100,
		).registry;
		expect(reg.sessions.h1.turnStartedAt).toBe(100);
		reg = recordMarker(
			reg,
			"h1",
			{ type: "engine_turn", phase: "end", turnId: "t1", stopReason: "cancelled" },
			250,
		).registry;
		expect(reg.sessions.h1.turnStartedAt).toBeUndefined();
		expect(reg.sessions.h1.lastTurnEnd).toEqual({ reason: "cancelled", at: 250 });
	});

	it("records a turn_end with no stop reason as end_turn", () => {
		let reg = recordMarker(
			EMPTY_HELPER_REGISTRY,
			"h1",
			{ type: "engine_turn", phase: "start", turnId: "t1" },
			1,
		).registry;
		reg = recordMarker(
			reg,
			"h1",
			{ type: "engine_turn", phase: "end", turnId: "t1" },
			2,
		).registry;
		expect(reg.sessions.h1.lastTurnEnd).toEqual({ reason: "end_turn", at: 2 });
	});

	it("keeps the last tool or approval title as lastActivity", () => {
		let reg = linkHelper(EMPTY_HELPER_REGISTRY, "h1", "p", undefined, KIRO_V3_TRAITS);
		reg = setLastActivity(reg, "h1", "Read src/a.ts");
		expect(reg.sessions.h1.lastActivity).toBe("Read src/a.ts");
		expect(setLastActivity(reg, "h1", "Read src/a.ts")).toBe(reg);
	});
});

describe("countWorkingHelpers (T33)", () => {
	const turn = (reg: HelperRegistry, id: string) =>
		recordMarker(reg, id, { type: "engine_turn", phase: "start", turnId: `${id}-t` }, 1)
			.registry;

	it("counts linked helpers with an open turn, an open interaction or a pending request", () => {
		let reg = EMPTY_HELPER_REGISTRY;
		for (const id of ["working", "asking", "waiting", "idle"]) {
			reg = linkHelper(reg, id, "p", undefined, KIRO_V3_TRAITS);
		}
		reg = turn(reg, "working");
		reg = recordMarker(reg, "waiting", {
			type: "engine_interaction",
			phase: "open",
			toolCallId: "tc",
		}).registry;
		const pending = new Set(["asking"]);
		expect(countWorkingHelpers(reg, (id) => pending.has(id))).toBe(3);
	});

	it("ignores sessions that aren't linked helpers, even when they work", () => {
		let reg = turn(EMPTY_HELPER_REGISTRY, "p");
		reg = turn(reg, "unknown");
		expect(countWorkingHelpers(reg, () => false)).toBe(0);
		expect(countWorkingHelpers(reg, (id) => id === "unknown")).toBe(0);
	});
});

describe("requests shown under another session (askedBy)", () => {
	it("carries askedBy on the row only when shown under another session", async () => {
		const { pm, updates } = manager();
		void pm.request(req("p", "own"));
		void pm.request(req("h1", "tc"), { sessionId: "p", title: "Helper x wants to: run tc" });
		const own = rows(updates).find((u) => u.toolCallId === "own") as ToolCall;
		const helper = rows(updates).find((u) => u.toolCallId === "h1:tc") as ToolCall;
		expect(own.askedBy).toBeUndefined();
		expect(helper.askedBy).toBe("h1");
	});

	it("writes a final status when such a row is answered", () => {
		const { pm, updates } = manager();
		void pm.request(req("h1", "tc"), { sessionId: "p" });
		void pm.request(req("p", "own"));
		pm.respond(requestIdOf(updates, "h1:tc"), "accept");
		const answer = rows(updates).find(
			(u) => u.toolCallId === "h1:tc" && u.permissionRequest?.selectedOptionId,
		);
		expect(answer?.status).toBe("completed");
		pm.respond(requestIdOf(updates, "own"), "accept");
		const ownAnswer = rows(updates).find(
			(u) => u.toolCallId === "own" && u.permissionRequest?.selectedOptionId,
		);
		expect(ownAnswer?.status).toBeUndefined();
	});
});

describe("cancelExcept (parent Stop keeps linked helpers' requests)", () => {
	it("cancels the parent's and unknown IDs' requests and keeps the named helpers'", async () => {
		const { pm, updates } = manager();
		const own = pm.request(req("p", "own"));
		const unknown = pm.request(req("u", "x"), { sessionId: "p" });
		const helper = pm.request(req("h1", "tc"), { sessionId: "p" });
		pm.cancelExcept(["h1"]);
		await expect(own).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		await expect(unknown).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(pm.hasPendingFor("h1")).toBe(true);
		expect(pm.hasPendingFor("p")).toBe(false);
		// The helper's request became the active one and is still answerable.
		const activated = rows(updates).filter(
			(u) => u.toolCallId === "h1:tc" && u.permissionRequest?.isActive === true,
		);
		expect(activated.length).toBeGreaterThan(0);
		pm.respond(requestIdOf(updates, "h1:tc"), "accept");
		await expect(helper).resolves.toMatchObject({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});
});

describe("onPendingChange", () => {
	it("reports each session whose pending set changed, and stops after unsubscribe", () => {
		const { pm, updates } = manager();
		const seen: string[] = [];
		const off = pm.onPendingChange((id) => seen.push(id));
		void pm.request(req("p", "a"));
		void pm.request(req("h1", "b"), { sessionId: "p" });
		void pm.request(req("h2", "c"), { sessionId: "p" });
		pm.respond(requestIdOf(updates, "a"), "accept");
		pm.cancelForSession("h1");
		pm.cancelExcept([]);
		pm.addSettled(req("h3", "d"), "cancelled", { sessionId: "p" });
		void pm.request(req("h4", "e"), { sessionId: "p" });
		pm.cancelAll();
		expect(seen).toEqual(["p", "h1", "h2", "p", "h1", "h2", "h3", "h4", "h4"]);
		off();
		void pm.request(req("p", "f"));
		expect(seen).toHaveLength(9);
	});

	it("does not report an auto-allowed request, which never waits", async () => {
		const { pm } = manager(true);
		const seen: string[] = [];
		pm.onPendingChange((id) => seen.push(id));
		await pm.request(req("p", "a"));
		expect(seen).toEqual([]);
	});
});

describe("takePendingFor / adoptPending (T27, T35 manager halves)", () => {
	it("moves a session's requests in queue order, keeping their resolvers", async () => {
		const helperTab = manager();
		const parent = manager();
		const first = helperTab.pm.request(req("h1", "one"));
		void helperTab.pm.request(req("other", "x"));
		const second = helperTab.pm.request(req("h1", "two"));

		const taken = helperTab.pm.takePendingFor("h1");
		expect(taken.map((e) => e.params.toolCall?.toolCallId)).toEqual(["one", "two"]);
		expect(taken.every((e) => typeof e.arrivedAt === "number")).toBe(true);
		expect(helperTab.pm.hasPendingFor("h1")).toBe(false);
		expect(helperTab.pm.hasPendingFor("other")).toBe(true);
		// Taking answers nothing and shows no cancelled row in the old tab.
		expect(
			rows(helperTab.updates).some((u) => u.permissionRequest?.isCancelled),
		).toBe(false);
		// I546: the old tab's other request was answerable from arrival.
		expect(
			rows(helperTab.updates).find((u) => u.toolCallId === "x")?.permissionRequest?.isActive,
		).toBe(true);

		parent.pm.adoptPending(taken, { sessionId: "p", title: "Helper h wants to: go" });
		expect(parent.pm.hasPendingFor("h1")).toBe(true);
		const shown = rows(parent.updates).filter((u) => u.type === "tool_call");
		expect(shown.map((u) => u.toolCallId)).toEqual(["h1:one", "h1:two"]);
		expect(shown.map((u) => (u as ToolCall).askedBy)).toEqual(["h1", "h1"]);
		expect(shown.map((u) => u.sessionId)).toEqual(["p", "p"]);
		// I546: every adopted request is answerable.
		expect(shown.map((u) => u.permissionRequest?.isActive)).toEqual([true, true]);

		parent.pm.respond(requestIdOf(parent.updates, "h1:one"), "accept");
		parent.pm.respond(requestIdOf(parent.updates, "h1:two"), "reject");
		await expect(first).resolves.toMatchObject({
			outcome: { outcome: "selected", optionId: "accept" },
		});
		await expect(second).resolves.toMatchObject({
			outcome: { outcome: "selected", optionId: "reject" },
		});
	});

	it("asks the user for an adopted request even when auto-allow is on", () => {
		const helperTab = manager();
		const parent = manager(true);
		void helperTab.pm.request(req("h1", "one"));
		parent.pm.adoptPending(helperTab.pm.takePendingFor("h1"), { sessionId: "p" });
		expect(parent.pm.hasPendingFor("h1")).toBe(true);
	});

	it("a turn_end settle still reaches a moved request", async () => {
		const helperTab = manager();
		const parent = manager();
		const pending = helperTab.pm.request(req("h1", "one"));
		parent.pm.adoptPending(helperTab.pm.takePendingFor("h1"), { sessionId: "p" });
		parent.pm.cancelForSession("h1");
		await expect(pending).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});
});
