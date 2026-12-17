/**
 * [[Agent-Spawned Sessions – b3 delta-3, earlier helpers after a restart]]
 * §14: the two ports `useAgentMessages.sendMessage` uses for the helper
 * status block. `list` reads, at the moment it is called (after any
 * engine-turn wait), the chat's direct earlier helpers that no tab holds and
 * that the agent wasn't told about for their current link count. `markNoted`
 * records that a block naming them was sent and its turn succeeded.
 * ChatPanel builds it over the live stores; tests build it over fakes.
 */
import { deriveEarlierHelpers, selectHelperStatusList } from "../resolvers/helper-tray";
import type { SavedSessionInfo } from "../types/session";
import type { NoReplyEntry } from "../acp/helper-sessions";

export type { NoReplyEntry };

export interface HelperStatusEntry {
	sessionId: string;
	title: string;
	links: number;
}

export interface HelperStatusPort {
	list(): HelperStatusEntry[];
	markNoted(entries: readonly HelperStatusEntry[]): void;
	/**
	 * I415 fix (a) §3: the chat's helpers that ended a turn it started
	 * without messaging it, not yet told to its agent.
	 */
	noReplies(): NoReplyEntry[];
	/** I415 fix (a) §3: a prompt naming these reached the agent. */
	markNoRepliesNoted(entries: readonly NoReplyEntry[]): void;
}

export function createHelperStatusPort(deps: {
	getSavedSessions: () => readonly SavedSessionInfo[];
	getChatSessionId: () => string | null;
	getChatRecordId: () => string | null;
	/** Session IDs the process that runs this tab holds (parent's for an attached tab). */
	getLiveIds: () => readonly string[];
	/** An action-time view-registry lookup: some tab holds this session. */
	isHeldByTab: (sessionId: string) => boolean;
	markHelperEndsNoted: (entries: { sessionId: string; links: number }[]) => Promise<void>;
	/** §3: the process's count for the chat's direct helpers (`acp/` port). */
	getNoReplies: (chatSessionId: string) => NoReplyEntry[];
	markNoRepliesNoted: (entries: readonly NoReplyEntry[]) => void;
	onError?: (err: unknown) => void;
}): HelperStatusPort {
	return {
		list() {
			const earlier = deriveEarlierHelpers({
				chatSessionId: deps.getChatSessionId(),
				chatRecordId: deps.getChatRecordId(),
				savedSessions: deps.getSavedSessions(),
				liveIds: deps.getLiveIds(),
			});
			return selectHelperStatusList(earlier, deps.isHeldByTab).map((h) => ({
				sessionId: h.sessionId,
				title: h.title,
				links: h.links,
			}));
		},
		markNoted(entries) {
			if (entries.length === 0) return;
			void deps
				.markHelperEndsNoted(entries.map((e) => ({ sessionId: e.sessionId, links: e.links })))
				.catch((err: unknown) => deps.onError?.(err));
		},
		noReplies() {
			const chat = deps.getChatSessionId();
			return chat ? deps.getNoReplies(chat) : [];
		},
		markNoRepliesNoted(entries) {
			if (entries.length === 0) return;
			deps.markNoRepliesNoted(entries);
		},
	};
}
