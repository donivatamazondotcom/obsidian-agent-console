/**
 * [[Agent-Spawned Sessions]] §7 confirms: which dialog a parent tab's
 * session or process change shows. Pure and total.
 */

/**
 * The dialog kinds. Same values as the modal's `SessionIntentKind`
 * (ui/session-intent-confirm.ts), restated here because resolvers sit below
 * ui; the result is assignable to the modal's request type.
 */
export type IntentConfirmKind =
	| "switch-agent"
	| "new-chat"
	| "reload"
	| "stop-helpers";

export interface IntentConfirmRequest {
	kind: IntentConfirmKind;
	canCarryOver: boolean;
	workingHelpers: number;
}

/**
 * §7: which confirm a parent's session or process change shows. A dialog
 * that already appears (`hasMessages`) gets the helper line; otherwise
 * working helpers get their own dialog; otherwise nothing asks. `kind`
 * "stop-helpers" names an action with no confirm of its own.
 */
export function decideIntentConfirm(args: {
	kind: IntentConfirmKind;
	hasMessages: boolean;
	workingHelpers: number;
	canCarryOver: boolean;
}): IntentConfirmRequest | null {
	const { kind, hasMessages, workingHelpers, canCarryOver } = args;
	if (kind !== "stop-helpers" && hasMessages) {
		return { kind, canCarryOver, workingHelpers };
	}
	if (workingHelpers > 0) {
		return { kind: "stop-helpers", canCarryOver: false, workingHelpers };
	}
	return null;
}
