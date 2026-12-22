/**
 * [[Claude Code sub-agent tabs]] §4 Composer: the read-only latch of one
 * tab, keyed by its session ID. True from the first render for a tab whose
 * record has `subagentOf` (so the first render's process hold already
 * defers, and a restored sub-agent tab never starts a process), and set by
 * an attach whose traits say `acceptsPrompts: false`. It holds until the
 * session ID changes; a detach never clears it.
 */
import { useEffect, useRef, useState } from "react";
import { findSessionRecord } from "../utils/session-record-key";
import type { SavedSessionInfo } from "../types/session";
import type { AcpClient } from "../acp/acp-client";

type LatchClient = Pick<AcpClient, "isAttached" | "getAttachedTraits" | "onAttachChange">;

function fromRecord(
	sessionId: string | null,
	getSavedSessions: () => readonly SavedSessionInfo[],
): boolean {
	if (!sessionId) return false;
	return !!findSessionRecord(getSavedSessions(), { by: "sessionId", id: sessionId })
		?.subagentOf;
}

export function useReadOnlyLatch(
	client: LatchClient,
	sessionId: string | null,
	getSavedSessions: () => readonly SavedSessionInfo[],
): { latched: boolean; ref: { readonly current: boolean } } {
	const [state, setState] = useState(() => ({
		key: sessionId,
		latched: fromRecord(sessionId, getSavedSessions),
	}));
	// A new session ID re-reads the record in this render (no stale frame).
	let current = state;
	if (state.key !== sessionId) {
		current = { key: sessionId, latched: fromRecord(sessionId, getSavedSessions) };
		setState(current);
	}
	const ref = useRef(current.latched);
	ref.current = current.latched;
	useEffect(() => {
		const sync = () => {
			if (
				!ref.current &&
				client.isAttached() &&
				client.getAttachedTraits()?.acceptsPrompts === false
			) {
				ref.current = true;
				setState({ key: sessionId, latched: true });
			}
		};
		sync();
		return client.onAttachChange(sync);
	}, [client, sessionId]);
	return { latched: current.latched, ref };
}
