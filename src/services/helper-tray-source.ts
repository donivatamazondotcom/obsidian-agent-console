/**
 * I501: the rows source a chat tab's Helpers tray reads. It lists the
 * helpers of the tab's own chat from the process that runs the tab (the
 * keeper's, for a tab that joined another chat's process), through
 * `selectChatHelperRows`.
 *
 * Cost: a row event reads no saved records while no chat has joined the
 * process; with joined chats the claimed roots are rebuilt only when the
 * joined set or the records snapshot changes.
 */
import type { AcpClient } from "../acp/acp-client";
import type { HelperRowFacts, HelperRowsSource, SavedSessionInfo } from "../types/session";
import { chatRootIds, selectChatHelperRows } from "../resolvers/helper-tray";
import { findChatRecordForSessionId } from "../utils/session-record-key";

export type ChatHelperRowsClient = Pick<
	AcpClient,
	| "isAttached"
	| "getProcessHelperRows"
	| "onProcessHelperRowsChange"
	| "getJoinedChatSessionIds"
>;

const NONE: ReadonlySet<string> = new Set();

export function createChatHelperRowsSource(input: {
	client: ChatHelperRowsClient;
	/** This tab's chat IDs (`chatRootIds`). */
	roots: ReadonlySet<string>;
	/** The settings snapshot's records; identity changes only on a write. */
	getSnapshotSessions: () => readonly SavedSessionInfo[];
}): HelperRowsSource {
	const { client, roots, getSnapshotSessions } = input;
	let cacheKey: string | null = null;
	let cacheRecords: readonly SavedSessionInfo[] | null = null;
	let cacheClaims: ReadonlySet<string> = NONE;
	const claimedRoots = (): ReadonlySet<string> => {
		const joined = client.getJoinedChatSessionIds();
		if (joined.length === 0) return NONE;
		const key = [...joined].sort().join("\n");
		const records = getSnapshotSessions();
		if (key === cacheKey && records === cacheRecords) return cacheClaims;
		const claims = new Set<string>();
		for (const id of joined) {
			for (const root of chatRootIds(id, findChatRecordForSessionId(records, id))) {
				claims.add(root);
			}
		}
		cacheKey = key;
		cacheRecords = records;
		cacheClaims = claims;
		return claims;
	};
	return {
		getHelperRows: (): HelperRowFacts[] => {
			const isProcessOwner = !client.isAttached();
			return selectChatHelperRows(client.getProcessHelperRows(), {
				roots,
				claimedRoots: isProcessOwner ? claimedRoots() : NONE,
				isProcessOwner,
			});
		},
		onHelperRowsChange: (cb) => client.onProcessHelperRowsChange(cb),
	};
}
