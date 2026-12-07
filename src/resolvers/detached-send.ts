/**
 * Button (A2UI) sends through the tab's send path (pure, total).
 *
 * [[Wikilink Note References in the Composer]]: a button label is written by
 * the agent, so nothing in it attaches. A button send that can't go out yet
 * (no session, or ready one render before the session id lands, I103) is held
 * tagged `detachedSurfaceId`, so the flush also attaches nothing and leaves the
 * composer draft alone (D8).
 */
import type { AttachedFile, QueuedMessage } from "../types/chat";

export interface TabSendOptions {
	attachReferences?: boolean;
	detachedSurfaceId?: string;
}

/** What `handleSendWithLazyAcquisition` does with a send. */
export type TabSendDecision =
	| { kind: "send"; sendOptions: { attachReferences?: boolean } }
	| { kind: "hold"; message: QueuedMessage };

/**
 * Send now only when the tab is ready AND its session id is committed;
 * otherwise hold the message for the connect-flush. Ready without a session
 * id is the I103 one-render gap, which the button-dispatch resolver can't see.
 */
export function decideTabSend(input: {
	ready: boolean;
	hasSessionId: boolean;
	content: string;
	attachments: AttachedFile[] | undefined;
	options: TabSendOptions | undefined;
}): TabSendDecision {
	if (input.ready && input.hasSessionId) {
		return {
			kind: "send",
			sendOptions: { attachReferences: input.options?.attachReferences },
		};
	}
	return {
		kind: "hold",
		message: heldSendMessage(input.content, input.attachments, input.options),
	};
}

/** The queued message for a send that must wait for the session. */
export function heldSendMessage(
	content: string,
	attachments: AttachedFile[] | undefined,
	options: TabSendOptions | undefined,
): QueuedMessage {
	return {
		content,
		attachments,
		...(options?.detachedSurfaceId
			? { detachedSurfaceId: options.detachedSurfaceId }
			: {}),
	};
}

/** Send options for a queued message at flush. */
export function flushSendOptions(
	message: QueuedMessage,
): { attachReferences: false } | undefined {
	return message.detachedSurfaceId ? { attachReferences: false } : undefined;
}
