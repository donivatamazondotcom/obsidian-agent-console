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
