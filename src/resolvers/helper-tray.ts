/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §12, the
 * Helpers tray's decisions. Pure and total: registry facts in, what a row,
 * the header and Review show out. Roster status never sets a state
 * (Decision 9); it only reaches the tooltip.
 */
import type { HelperRequestLocation, HelperRowFacts } from "../types/session";

export type { HelperRequestLocation };
import { t } from "../i18n";

export type HelperRowState =
	| "approval"
	| "working"
	| "done"
	| "stopped"
	| "error"
	| "no_turn";

export interface HelperRowView {
	sessionId: string;
	/** The engine title, else the short ID. */
	title: string;
	state: HelperRowState;
	/**
	 * When the shown time counts from (ms): the current turn's `turn_start`
	 * while working or waiting, the last `turn_end` after a turn, the link
	 * before any turn. Null when the registry has no such time.
	 */
	since: number | null;
	/** `now - since`, never below zero; 0 when `since` is null. */
	elapsedMs: number;
	/** Stop shows while the helper works or waits. */
	canStop: boolean;
	/** Review shows while a request from the helper is held in a manager. */
	canReview: boolean;
	/** Latest activity, reported status, nested parent; one per line. */
	tooltip: string | null;
}

/** b3 §12 "What sets the state". */
export function deriveHelperRow(record: HelperRowFacts, now: number): HelperRowView {
	const waiting = record.pending || record.openInteractions > 0;
	const turnOpen = record.currentTurnId !== null;
	let state: HelperRowState;
	if (waiting) state = "approval";
	else if (turnOpen) state = "working";
	else if (record.lastTurnEnd) {
		const reason = record.lastTurnEnd.reason;
		state = reason === "end_turn" ? "done" : reason === "cancelled" ? "stopped" : "error";
	} else state = "no_turn";

	let since: number | null;
	if (state === "approval" || state === "working") {
		since = record.turnStartedAt ?? record.lastTurnEnd?.at ?? record.linkedAt;
	} else if (state === "no_turn") {
		since = record.linkedAt;
	} else {
		since = record.lastTurnEnd?.at ?? null;
	}

	const lines: string[] = [];
	if (record.lastActivity?.trim()) lines.push(record.lastActivity.trim());
	if (record.reportedStatus?.trim()) {
		lines.push(t("chat.helperSessions.reportedStatus", { status: record.reportedStatus.trim() }));
	}
	if (record.startedBy?.trim()) {
		lines.push(t("chat.helperSessions.startedBy", { parent: record.startedBy.trim() }));
	}

	return {
		sessionId: record.sessionId,
		title: record.title?.trim() ? record.title.trim() : record.sessionId.slice(0, 8),
		state,
		since,
		elapsedMs: since === null ? 0 : Math.max(0, now - since),
		canStop: state === "approval" || state === "working",
		canReview: record.pending,
		tooltip: lines.length > 0 ? lines.join("\n") : null,
	};
}

export interface TrayHeader {
	working: number;
	approval: number;
}

/** b3 §12 Header: "‹n› working · ‹n› need approval", each when non-zero. */
export function deriveTrayHeader(rows: readonly HelperRowView[]): TrayHeader {
	let working = 0;
	let approval = 0;
	for (const row of rows) {
		if (row.state === "working") working++;
		else if (row.state === "approval") approval++;
	}
	return { working, approval };
}

/** b3 §12: collapsed, the tray keeps every row that needs approval. */
export function visibleTrayRows(
	rows: readonly HelperRowView[],
	collapsed: boolean,
): HelperRowView[] {
	return collapsed ? rows.filter((r) => r.state === "approval") : [...rows];
}

export type HelperReviewAction =
	| {
			kind: "scroll";
			toolCallId: string;
			/** Show "‹n› approvals are ahead of this one." when non-null. */
			ahead: number | null;
	  }
	| { kind: "open_tab" }
	| { kind: "none" };

/** b3 §12 Review (T30b): scroll to the request, or to the one ahead of it. */
export function decideHelperReview(location: HelperRequestLocation): HelperReviewAction {
	switch (location.kind) {
		case "parent":
			return location.ahead > 0
				? { kind: "scroll", toolCallId: location.activeToolCallId, ahead: location.ahead }
				: { kind: "scroll", toolCallId: location.toolCallId, ahead: null };
		case "tab":
			return { kind: "open_tab" };
		case "none":
			return { kind: "none" };
	}
}
