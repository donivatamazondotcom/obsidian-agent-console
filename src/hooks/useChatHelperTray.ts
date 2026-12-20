/**
 * The Helpers tray for a chat tab: whether the tab shows one, and the rows
 * source it reads ([[I501 A chat that joined another chat's process loses
 * its Helpers list]]). ChatHelperTray calls this, and ChatPanel renders
 * ChatHelperTray; tests render ChatHelperTray, so they pin the shipped
 * wiring.
 *
 * Cost: the roots are memoized on the chat's IDs and the records snapshot,
 * so a streaming render does no record scan; the source is memoized on the
 * client and the roots, so the tray re-subscribes only when they change.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AcpClient } from "../acp/acp-client";
import type { HelperRowsSource, SavedSessionInfo } from "../types/session";
import { createChatHelperRowsSource } from "../services/helper-tray-source";
import {
	chatRootIds,
	deriveHelperTrayMount,
	type HelperTrayMount,
} from "../resolvers/helper-tray";

/** The client facts the tray wiring reads. */
export type ChatHelperTrayClient = Pick<
	AcpClient,
	| "isAttached"
	| "isAttachedAsHelper"
	| "getAttachedHelperId"
	| "getProcessHelperRows"
	| "onProcessHelperRowsChange"
	| "getJoinedChatSessionIds"
	| "onAttachChange"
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
	/** The tab runs on another chat's process, not as a helper (§8 join). */
	joined: boolean;
}

export function useChatHelperTray(input: ChatHelperTrayInput): ChatHelperTray {
	const { client, trayChatSessionId, recordId, savedSessions } = input;
	// Re-read the attach facts when this client joins or leaves a process,
	// whether or not anything else re-renders the panel.
	const [, setAttachSeq] = useState(0);
	useEffect(() => client.onAttachChange(() => setAttachSeq((n) => n + 1)), [client]);
	const attached = client.isAttached();
	const attachedAsHelper = client.isAttachedAsHelper();
	const mount = deriveHelperTrayMount({ attached, attachedAsHelper });
	const joined = attached && !attachedAsHelper;
	// A joined tab's roots always hold the ID its keeper treats as claimed.
	const attachedId = joined ? client.getAttachedHelperId() : null;
	const rootsKey = useMemo(() => {
		const record = recordId
			? savedSessions.find((r) => r.recordId === recordId)
			: undefined;
		const ids = chatRootIds(trayChatSessionId, record);
		if (attachedId) ids.add(attachedId);
		return [...ids].sort().join("\n");
	}, [trayChatSessionId, recordId, attachedId, savedSessions]);
	// Keyed on the IDs, so a records write that changes none keeps the source.
	const roots = useMemo(
		() => new Set(rootsKey ? rootsKey.split("\n") : []),
		[rootsKey],
	);
	const snapshotRef = useRef(input.getSnapshotSessions);
	snapshotRef.current = input.getSnapshotSessions;
	const source = useMemo(
		() =>
			createChatHelperRowsSource({
				client,
				roots,
				getSnapshotSessions: () => snapshotRef.current(),
			}),
		[client, roots],
	);
	return { mount, source, joined };
}
