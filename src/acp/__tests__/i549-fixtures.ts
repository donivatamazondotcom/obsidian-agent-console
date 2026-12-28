/**
 * I549 fixtures: a reduced copy of a real Kiro V3 turn (raw ACP probe,
 * kiro-cli 3.14.1-nightly.12, 2026-12-28, Autopilot chip set to Supervised).
 * The turn edits notes.txt (Replace in File) and creates hello.txt (Write
 * File), then sends the end-of-turn "Review changes" ask. Session ids are
 * replaced; scratch paths are kept.
 */
import type * as acp from "@agentclientprotocol/sdk";
import type { SessionUpdate } from "../../types/session";

export const SID = "s1";
export const EDIT = "toolu_edit_notes";
export const WRITE = "toolu_write_hello";
export const NOTES = "/tmp/zz-acceptdiff/notes.txt";
export const HELLO = "/tmp/zz-acceptdiff/hello.txt";
export const OLD_NOTES = "title: test\ncolor: red\nsize: 3\n";
export const NEW_NOTES = "title: test\ncolor: blue\nsize: 3\n";

/** The edit rows' updates as they arrive before the ask (probe run 1). */
export function editUpdates(sessionId = SID): SessionUpdate[] {
	return [
		{ type: "tool_call", sessionId, toolCallId: EDIT, title: "Replace in File", status: "in_progress", kind: "edit" },
		// Replace in File: a placeholder diff first, then the real one.
		{
			type: "tool_call_update",
			sessionId,
			toolCallId: EDIT,
			status: "pending",
			content: [{ type: "diff", path: "", newText: "", oldText: "" }],
		},
		{ type: "tool_call", sessionId, toolCallId: WRITE, title: "Write File", status: "in_progress", kind: "edit" },
		{
			type: "tool_call_update",
			sessionId,
			toolCallId: EDIT,
			status: "pending",
			content: [{ type: "diff", path: `file://${NOTES}`, newText: NEW_NOTES, oldText: OLD_NOTES }],
		},
		{ type: "tool_call_update", sessionId, toolCallId: WRITE, status: "pending" },
		{
			type: "tool_call_update",
			sessionId,
			toolCallId: WRITE,
			status: "pending",
			content: [{ type: "diff", path: `file://${HELLO}`, newText: "hello\n", oldText: "" }],
		},
	] as SessionUpdate[];
}

export const REVIEW_ID = "turn_approval_1798490700451_1798490700451_polj1vwv";

/** The probed end-of-turn ask: no content, files only in `_meta.kiro`. */
export function reviewRequest(
	files: unknown = [
		{ path: NOTES, snapshotUri: "kiro-snapshot-v2://x/?originalPath%3Dnotes.txt", toolCallId: EDIT },
		{ path: HELLO, toolCallId: WRITE },
	],
	sessionId = SID,
): acp.RequestPermissionRequest {
	return {
		sessionId,
		toolCall: { toolCallId: REVIEW_ID, status: "pending", title: "Review changes" },
		options: [
			{ optionId: "accept", name: "Accept changes", kind: "allow_once" },
			{ optionId: "reject", name: "Reject changes", kind: "reject_once" },
		],
		_meta: {
			kiro: {
				type: "turn_approval",
				executionId: "e1",
				files,
				askId: "pr-1",
				askKind: "turn_approval",
				requester: { sessionId },
			},
		},
	} as acp.RequestPermissionRequest;
}
