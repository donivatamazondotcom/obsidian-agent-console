/**
 * The Helpers tray for a chat tab: whether the tab shows one, and the rows
 * source it reads ([[I501 A chat that joined another chat's process loses
 * its Helpers list]]). ChatPanel calls this; tests render it through the
 * ChatPanel stand-in, so they pin the shipped wiring.
 */
import { useMemo } from "react";
import type { AcpClient } from "../acp/acp-client";
import type { SavedSessionInfo } from "../types/session";
import type { HelperRowsSource } from "../ui/HelperTray";
import { deriveHelperTrayMount, type HelperTrayMount } from "../resolvers/helper-tray";

/** The client facts the tray wiring reads. */
export type ChatHelperTrayClient = Pick<
	AcpClient,
	"isAttached" | "isAttachedAsHelper" | "getHelperRows" | "onHelperRowsChange"
>;

export interface ChatHelperTrayInput {
	client: ChatHelperTrayClient;
	/** The tab's bound or kept session ID (`resolveHelperChatSessionId`). */
	trayChatSessionId: string | null;
	/** The tab's chat record ID. */
	recordId: string | null;
	/** ChatPanel's settings snapshot records (identity changes on a write). */
	savedSessions: readonly SavedSessionInfo[];
	/** The settings service's current snapshot records, read on demand. */
	getSnapshotSessions: () => readonly SavedSessionInfo[];
}

export interface ChatHelperTray {
	mount: HelperTrayMount;
	source: HelperRowsSource;
}

export function useChatHelperTray(input: ChatHelperTrayInput): ChatHelperTray {
	const { client } = input;
	const mount = deriveHelperTrayMount({
		attached: client.isAttached(),
		attachedAsHelper: client.isAttachedAsHelper(),
	});
	const source = useMemo<HelperRowsSource>(
		() => ({
			getHelperRows: () => client.getHelperRows(),
			onHelperRowsChange: (cb) => client.onHelperRowsChange(cb),
		}),
		[client],
	);
	return { mount, source };
}
