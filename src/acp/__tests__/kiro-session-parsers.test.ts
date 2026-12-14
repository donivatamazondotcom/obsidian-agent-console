import { describe, expect, it } from "vitest";
import {
	isReplayed,
	parseSessionNotify,
	parseSessionsChanged,
	readEngineMarker,
	readSpawnLink,
	readSpawnPermission,
	readToolCallClose,
} from "../kiro-session-parsers";

const info = (kiro: Record<string, unknown>) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro },
});

describe("Kiro session parsers (Agent-Spawned Sessions T4)", () => {
	it("reads turn_start and turn_end (with stopReason) from trace shapes", () => {
		expect(readEngineMarker(info({ turnStart: true, kind: "turn_start", turnId: "t1" }))).toEqual({
			type: "engine_turn", phase: "start", turnId: "t1",
		});
		expect(readEngineMarker(info({ kind: "turn_end", turnId: "t1", turnEnd: { stopReason: "error" } }))).toEqual({
			type: "engine_turn", phase: "end", turnId: "t1", stopReason: "error",
		});
	});

	it("reads pending_interaction and interaction_resolved", () => {
		expect(readEngineMarker(info({ pendingInteraction: { toolCallId: "c1", interactionType: "tool_approval" } }))).toEqual({
			type: "engine_interaction", phase: "open", toolCallId: "c1",
		});
		expect(readEngineMarker(info({ interactionResolved: { toolCallId: "c1", outcome: "cancelled" } }))).toEqual({
			type: "engine_interaction", phase: "resolved", toolCallId: "c1",
		});
	});

	it("ignores session_info_update without a marker (title, turn_completion, focus_update) and other update kinds", () => {
		expect(readEngineMarker({ sessionUpdate: "session_info_update", title: "x" })).toBeNull();
		expect(readEngineMarker(info({ kind: "turn_completion" }))).toBeNull();
		expect(readEngineMarker(info({ kind: "focus_update", status: "idle", activity: { turnActive: false } }))).toBeNull();
		expect(readEngineMarker({ sessionUpdate: "agent_message_chunk", _meta: { kiro: { kind: "turn_start", turnId: "t" } } })).toBeNull();
		expect(readEngineMarker(info({ kind: "turn_start" }))).toBeNull();
	});

	it("drops replayed markers", () => {
		expect(readEngineMarker(info({ kind: "turn_start", turnId: "t", replay: true }))).toBeNull();
		expect(isReplayed(info({ replay: true }))).toBe(true);
	});

	it("reads a spawn link only from a live, completed tool_call_update with an object rawOutput", () => {
		const out = { sessionId: "sess_h", relationshipRecorded: true };
		expect(readSpawnLink({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: out })).toBe("sess_h");
		// trace5-B: replayed rawOutput is a string
		expect(readSpawnLink({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: JSON.stringify(out), _meta: { kiro: { replay: true } } })).toBeNull();
		// object rawOutput but replayed
		expect(readSpawnLink({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: out, _meta: { kiro: { replay: true } } })).toBeNull();
		expect(readSpawnLink({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: { sessionId: "s", relationshipRecorded: false } })).toBeNull();
		expect(readSpawnLink({ sessionUpdate: "tool_call_update", status: "in_progress", rawOutput: out })).toBeNull();
	});

	it("reads a tool call close (completed or failed), not replayed", () => {
		expect(readToolCallClose({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "failed" })).toEqual({ toolCallId: "c", status: "failed" });
		expect(readToolCallClose({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "pending" })).toBeNull();
		expect(readToolCallClose({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "failed", _meta: { kiro: { replay: true } } })).toBeNull();
	});

	it("reads a spawn permission from _meta.kiro.toolId only", () => {
		expect(readSpawnPermission({ sessionId: "p", toolCall: { toolCallId: "c" }, _meta: { kiro: { toolId: "create_session" } } })).toBe("c");
		expect(readSpawnPermission({ sessionId: "p", toolCall: { toolCallId: "c", title: "Create Session" }, _meta: { kiro: { toolId: "run_command" } } })).toBeNull();
		expect(readSpawnPermission({ sessionId: "p", toolCall: { toolCallId: "c" }, _meta: { kiro: { toolId: "create_session", replay: true } } })).toBeNull();
	});

	it("parses notify and rejects payloads without string sessionId and message", () => {
		expect(parseSessionNotify({ sessionId: "s", message: "hi", callerSessionId: "c", notifyId: "n", severity: 1 })).toEqual({
			sessionId: "s", message: "hi", callerSessionId: "c", notifyId: "n", severity: undefined,
		});
		expect(() => parseSessionNotify({ sessionId: "s" })).toThrow();
		expect(() => parseSessionNotify(null)).toThrow();
	});

	it("reads an empty callerSessionId as absent (§4), so no row gets a dead sender button", () => {
		expect(parseSessionNotify({ sessionId: "s", message: "hi", callerSessionId: "" }).callerSessionId).toBeUndefined();
		expect(parseSessionNotify({ sessionId: "s", message: "hi", callerSessionId: 7 }).callerSessionId).toBeUndefined();
	});

	it("parses roster rows tolerantly and reads sessionRelationships.parent", () => {
		expect(parseSessionsChanged({ upserted: [
			{ sessionId: "h", sessionRelationships: { parent: "p" }, status: "completed", title: "T" },
			{ sessionId: "x", sessionRelationships: {} },
			{ status: "idle" },
			"bad",
		] })).toEqual({ upserted: [
			{ sessionId: "h", status: "completed", title: "T", parentSessionId: "p" },
			{ sessionId: "x" },
		] });
		expect(parseSessionsChanged(undefined)).toEqual({ upserted: [] });
	});
});
