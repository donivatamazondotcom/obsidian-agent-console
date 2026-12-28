/**
 * I546 D2: what the approve and reject commands do.
 *
 * Every waiting approval has its own buttons (I546 step 2), so with more
 * than one waiting a hotkey could answer a card the user never saw. With
 * one waiting, the commands answer it; with several, they answer nothing
 * and point at the one that has waited longest, so the user chooses.
 *
 * Pure and total.
 */
import type { ActivePermission } from "../types/chat";

export type PermissionCommandDecision =
	| { kind: "answer"; permission: ActivePermission }
	| { kind: "none" }
	| { kind: "choose"; toolCallId: string; count: number };

/** What the command hands back to its caller (ChatPanel shows the notice). */
export type PermissionCommandResult =
	| { kind: "answered" }
	| { kind: "none" }
	| { kind: "choose"; toolCallId: string; count: number };

/**
 * @param waiting the unanswered rows with buttons, in transcript order
 * @param oldestRequestId the manager's longest-waiting request (arrival
 *   order); when it isn't among `waiting` (held elsewhere), the first row
 *   in transcript order is pointed at instead
 */
export function decidePermissionCommand(
	waiting: readonly ActivePermission[],
	oldestRequestId: string | null,
): PermissionCommandDecision {
	if (waiting.length === 0) return { kind: "none" };
	if (waiting.length === 1) return { kind: "answer", permission: waiting[0] };
	const target = waiting.find((p) => p.requestId === oldestRequestId) ?? waiting[0];
	return { kind: "choose", toolCallId: target.toolCallId, count: waiting.length };
}

/**
 * I546 D2: what the chat shows for a command's result. `notice` is an i18n
 * key plus its count; `scrollTo` is the card to bring into view. Pure.
 */
export function permissionCommandFeedback(result: PermissionCommandResult): {
	notice: { key: "notices.noActivePermissionRequest" } | { key: "notices.approvalsWaitingChooseOne_one" | "notices.approvalsWaitingChooseOne_other"; count: number } | null;
	scrollTo: string | null;
} {
	switch (result.kind) {
		case "answered":
			return { notice: null, scrollTo: null };
		case "none":
			return { notice: { key: "notices.noActivePermissionRequest" }, scrollTo: null };
		case "choose":
			return {
				notice: {
					key:
						result.count === 1
							? "notices.approvalsWaitingChooseOne_one"
							: "notices.approvalsWaitingChooseOne_other",
					count: result.count,
				},
				scrollTo: result.toolCallId,
			};
	}
}
