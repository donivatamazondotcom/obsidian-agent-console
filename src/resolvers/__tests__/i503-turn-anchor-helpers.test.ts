/**
 * I503 pure helpers: which anchor a rejoin continues (`lastTurnAnchor`,
 * `decideTurnAnchor`), what continuing it changes (`reopenTurnAnchor`), the
 * anchor's stored shape (`createTurnAnchor`) and the load check for the new
 * `reopened` flag. Expected values are written out (R5).
 */
import { describe, expect, it } from "vitest";

import { decideTurnAnchor, lastTurnAnchor } from "../turn-prompt";
import { createTurnAnchor, reopenTurnAnchor } from "../../services/message-state";
import { validateMessageTimeFields } from "../../utils/time-fields";
import type { ChatMessage, MessageContent } from "../../types/chat";

const anchor = (id: string, turnId?: string): ChatMessage => ({
	id,
	role: "system",
	content: [
		{
			type: "system_note",
			noteKind: "engine_turn",
			text: "Kiro started a turn",
			...(turnId !== undefined ? { turnId } : {}),
		},
	],
	timestamp: new Date(1_000),
	sentAt: 1_000,
});
const user = (id: string): ChatMessage => ({
	id,
	role: "user",
	content: [{ type: "text", text: "hi" }],
	timestamp: new Date(2_000),
	sentAt: 2_000,
});
const row = (id: string): ChatMessage => ({
	id,
	role: "system",
	content: [{ type: "system_note", noteKind: "now_runs_in", text: "This chat now runs in A's Kiro process." }],
	timestamp: new Date(3_000),
});
const withCall = (id: string, fields: Record<string, unknown>): ChatMessage => ({
	id,
	role: "assistant",
	content: [{ type: "tool_call", toolCallId: id, status: "in_progress", ...fields } as MessageContent],
	timestamp: new Date(4_000),
});

describe("lastTurnAnchor", () => {
	it("finds the last anchor past later non-prompt rows", () => {
		expect(lastTurnAnchor([user("u"), anchor("a1", "T1"), row("r"), withCall("c", {})])).toEqual({
			turnId: "T1",
			id: "a1",
		});
	});
	it("is null when a user prompt is last", () => {
		expect(lastTurnAnchor([anchor("a1", "T1"), user("u")])).toBeNull();
	});
	it("is null for an anchor written before I503 (no turnId)", () => {
		expect(lastTurnAnchor([anchor("a1")])).toBeNull();
	});
	it("is null for a non-string turnId from a corrupt file", () => {
		const bad = anchor("a1");
		(bad.content[0] as unknown as unknown as Record<string, unknown>).turnId = 7;
		expect(lastTurnAnchor([bad])).toBeNull();
	});
	it("is null for an empty chat", () => {
		expect(lastTurnAnchor([])).toBeNull();
	});
});

describe("decideTurnAnchor", () => {
	it("reuses for the same turn", () => {
		expect(decideTurnAnchor({ turnId: "T1", id: "a1" }, "T1")).toEqual({ kind: "reuse", id: "a1" });
	});
	it("writes for another turn or no anchor", () => {
		expect(decideTurnAnchor({ turnId: "T1", id: "a1" }, "T2")).toEqual({ kind: "write" });
		expect(decideTurnAnchor(null, "T1")).toEqual({ kind: "write" });
	});
});

describe("createTurnAnchor", () => {
	it("stores the turnId on the engine_turn row", () => {
		expect(createTurnAnchor("a1", "T1", "Kiro started a turn", 5_000)).toEqual({
			id: "a1",
			role: "system",
			content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn", turnId: "T1" }],
			timestamp: new Date(5_000),
			sentAt: 5_000,
		});
	});
});

describe("reopenTurnAnchor", () => {
	const ended = (): ChatMessage => ({
		...anchor("a1", "T1"),
		turnEndedAt: 9_000,
		turnEndKind: "stopped",
		turnWaitMs: 0,
		turnMs: 8_000,
	});

	it("drops only the anchor's four end fields", () => {
		const out = reopenTurnAnchor([ended()], anchor("a1", "T1"));
		expect(out).toEqual([anchor("a1", "T1")]);
	});

	it("reopens an interrupted running call and leaves its start", () => {
		const out = reopenTurnAnchor(
			[ended(), withCall("c1", { interrupted: true, startedAt: 2_000, endedAt: 9_000 })],
			anchor("a1", "T1"),
		);
		const c = out[1].content[0] as unknown as Record<string, unknown>;
		expect(c).toMatchObject({ interrupted: true, reopened: true, startedAt: 2_000 });
		expect("endedAt" in c).toBe(false);
	});

	it("takes the close's wait stretch back out of waitMs", () => {
		const out = reopenTurnAnchor(
			[
				ended(),
				withCall("c1", {
					interrupted: true,
					startedAt: 2_000,
					endedAt: 9_000,
					requestedAt: 6_000,
					waitMs: 4_000,
				}),
			],
			anchor("a1", "T1"),
		);
		expect((out[1].content[0] as unknown as Record<string, unknown>).waitMs).toBe(1_000);
	});

	it("leaves a call closed by a cancelled permission alone", () => {
		const cancelled = withCall("c1", {
			status: "completed",
			interrupted: true,
			endedAt: 9_000,
			permissionRequest: { requestId: "r", options: [], isCancelled: true },
		});
		const out = reopenTurnAnchor([ended(), cancelled], anchor("a1", "T1"));
		expect(out[1]).toBe(cancelled);
	});

	it("leaves another session's request alone", () => {
		const asked = withCall("c1", { interrupted: true, endedAt: 9_000, askedBy: "H" });
		const out = reopenTurnAnchor([ended(), asked], anchor("a1", "T1"));
		expect(out[1]).toBe(asked);
	});

	it("leaves calls before the anchor alone", () => {
		const before = withCall("c0", { interrupted: true, endedAt: 500 });
		const out = reopenTurnAnchor([before, ended()], anchor("a1", "T1"));
		expect(out[0]).toBe(before);
	});

	it("appends the anchor when it is gone", () => {
		expect(reopenTurnAnchor([user("u")], anchor("a1", "T1"))).toEqual([user("u"), anchor("a1", "T1")]);
	});
});

describe("load check for reopened", () => {
	it("removes a non-boolean reopened", () => {
		const m = withCall("c1", { reopened: "yes" });
		const out = validateMessageTimeFields(m);
		expect("reopened" in (out.message.content[0] as unknown as Record<string, unknown>)).toBe(false);
	});
	it("keeps a boolean reopened", () => {
		const m = withCall("c1", { reopened: true });
		const out = validateMessageTimeFields(m);
		expect((out.message.content[0] as unknown as Record<string, unknown>).reopened).toBe(true);
	});
});
