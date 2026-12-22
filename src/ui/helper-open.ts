/**
 * b3 §2 and [[Claude Code sub-agent tabs]] §6: the one live-helper open,
 * shared by Session History's Restore, the Helpers list and the message
 * rows' links. Imports only the resolver and the registry types, so any UI
 * module can run it.
 */
import { decideHelperOpen } from "../resolvers/helper-tab";
import type { HelperParent, SessionHolder } from "../services/view-registry";

/**
 * b3 §2, one tab per helper on every open path (`openRecordInTab`): a live
 * helper's tab is switched to (attached in place first when detached, its
 * failed load retried when attached), or opened in its parent's view.
 * Returns null when the helper isn't live, so the caller opens the record
 * as any chat.
 */
export function runLiveHelperOpen(
	helperId: string,
	ports: {
		findHelperParent: (id: string) => HelperParent | null;
		findSessionHolder: (id: string) => SessionHolder | null;
	},
): "opened" | "switched" | null {
	const parent = ports.findHelperParent(helperId);
	const holder = parent ? ports.findSessionHolder(helperId) : null;
	const decision = decideHelperOpen({
		live: parent !== null,
		holder: holder
			? { attachedToHelper: holder.isAttachedHelper?.(helperId) === true }
			: null,
	});
	if (decision.kind === "not-live" || !parent) return null;
	if (decision.kind === "open-tab" || !holder) {
		parent.openHelper(helperId);
		return "opened";
	}
	if (decision.attachInPlace) {
		// [[Claude Code sub-agent tabs]] §2: a mirror helper's holder loads
		// (replays the kept history); any other attaches in place as today.
		const mirror = parent.client.getHelperTraits(helperId)?.transcript === "mirror";
		holder.attachHelper(
			parent.client,
			helperId,
			{ tabId: parent.tabId, sessionId: parent.sessionId, label: parent.label },
			{ parentGeneration: parent.generation, ...(mirror ? { mode: "load" as const } : {}) },
		);
	} else {
		holder.retryHelperLoad?.();
	}
	holder.reveal();
	return "switched";
}

