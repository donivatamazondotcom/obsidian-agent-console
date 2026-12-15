/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §12, the
 * Helpers tray's decisions. Pure and total: registry facts in, what a row,
 * the header and Review show out. Roster status never sets a state
 * (Decision 9); it only reaches the tooltip.
 */
import type { HelperRequestLocation, HelperRowFacts, SavedSessionInfo } from "../types/session";

export type { HelperRequestLocation };
import { t } from "../i18n";

/** The saved-record facts the title rule reads (b3 delta-2). */
export type TitleRecord = Pick<SavedSessionInfo, "title" | "titleIsCustom">;

/**
 * b3 delta-2, the one title rule for a helper: the saved record's title when
 * the user renamed it (`titleIsCustom`), else the engine title, else the
 * record's title, else `fallback`, else the short ID. Total; trims.
 */
export function deriveHelperTitle(input: {
	sessionId: string;
	engineTitle: string | null | undefined;
	record: TitleRecord | null | undefined;
	fallback?: string;
}): string {
	const saved = input.record?.title?.trim();
	if (input.record?.titleIsCustom === true && saved) return saved;
	const engine = input.engineTitle?.trim();
	if (engine) return engine;
	if (saved) return saved;
	if (input.fallback?.trim()) return input.fallback;
	return input.sessionId.slice(0, 8);
}

export type HelperRowState =
	| "approval"
	| "working"
	| "done"
	| "stopped"
	| "error"
	| "no_turn";

export interface HelperRowView {
	sessionId: string;
	/** deriveHelperTitle: a user rename, else the engine title, else the record title, else the short ID. */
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

/**
 * b3 §12 "What sets the state". `saved` holds the helper's and its
 * requesting helper's saved records for the title rule (b3 delta-2); the
 * one-second time path omits it, because it reads only `elapsedMs`.
 */
export function deriveHelperRow(
	facts: HelperRowFacts,
	now: number,
	saved?: { self: TitleRecord | null; startedBy: TitleRecord | null },
): HelperRowView {
	const record = facts;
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
	if (record.startedBy) {
		const parent = deriveHelperTitle({
			sessionId: record.startedBy.sessionId,
			engineTitle: record.startedBy.engineTitle,
			record: saved?.startedBy ?? null,
		});
		lines.push(t("chat.helperSessions.startedBy", { parent }));
	}

	return {
		sessionId: record.sessionId,
		title: deriveHelperTitle({
			sessionId: record.sessionId,
			engineTitle: record.title,
			record: saved?.self ?? null,
		}),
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
