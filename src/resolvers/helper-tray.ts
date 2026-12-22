/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §12, the
 * Helpers tray's decisions. Pure and total: registry facts in, what a row,
 * the header and Review show out. Roster status never sets a state
 * (Decision 9); it only reaches the tooltip.
 */
import type {
	EngineStopKind,
	HelperRequestLocation,
	HelperRowFacts,
	SavedSessionInfo,
} from "../types/session";
import { UNTITLED_SESSION_TITLE } from "../types/session";
import { formatSessionTitle } from "../utils/format-session-title";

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

/**
 * I430, the name a row or link gives another chat: a chat Agent Console
 * named (its record has no `helperOf`, so its title is the tab's AI title
 * or the user's rename) by that saved title, shown as Session history shows
 * it; otherwise the helper title rule. The untitled placeholder is not a
 * name unless the user typed it. Helpers keep the engine-first rule because
 * a helper record can hold the link placeholder "Helper of ‹parent›".
 */
export function deriveChatName(input: {
	sessionId: string;
	engineTitle: string | null | undefined;
	record: Pick<SavedSessionInfo, "title" | "titleIsCustom" | "helperOf"> | null | undefined;
}): string {
	const record = input.record;
	const saved = record?.title?.trim();
	if (
		record &&
		!record.helperOf &&
		saved &&
		(saved !== UNTITLED_SESSION_TITLE || record.titleIsCustom === true)
	) {
		const shown = formatSessionTitle(saved, "");
		if (shown) return shown;
	}
	return deriveHelperTitle(input);
}

export type HelperRowState =
	| "approval"
	| "working"
	| "done"
	| "stopped"
	| "error"
	/** I434: the turn ended on the output limit (`max_tokens`). */
	| "output_limit"
	/** I434: the turn ended on the step limit (`max_turn_requests`). */
	| "step_limit"
	/** I434: the agent refused (`refusal`). */
	| "refused"
	/** I434: a stop reason Agent Console doesn't name. */
	| "ended"
	| "no_turn"
	/** [[Claude Code Helpers]] §5: the agent reported no current state. */
	| "unknown"
	/** §5: the last end was `idle` with no stop reason. */
	| "idle"
	/** b3 delta-3: a saved helper of this chat that no process for it runs. */
	| "not_running";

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
	/** [[Claude Code Helpers]] §5: the title opens a tab (false: plain text). */
	openable?: boolean;
	/** b3 delta-3: Clear shows on a "Not running here" row only. */
	canClear?: boolean;
	/** Latest activity, reported status, nested parent; one per line. */
	tooltip: string | null;
}

/**
 * I497: how long an interaction Kiro reports, with no request held in Agent
 * Console, stays open before its row shows Needs approval. Kiro opens and
 * closes one for checks that resolve at once (a trusted tool, Auto-allow);
 * the delay keeps those from flashing. Until then the row shows Working,
 * which is true (§1 Working: an open interaction counts).
 */
export const APPROVAL_SHOW_DELAY_MS = 500;

/** I497: an engine-only interaction has been open long enough to show. */
function engineApprovalDue(facts: HelperRowFacts, now: number): boolean {
	if (facts.openInteractions <= 0) return false;
	const opened = facts.oldestInteractionOpenedAt;
	return opened == null || now - opened >= APPROVAL_SHOW_DELAY_MS;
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
	const waiting = record.pending || engineApprovalDue(record, now);
	// §1 Working: an open turn or an open interaction (I497: before an
	// engine-only interaction is due, it reads Working).
	const working = record.currentTurnId !== null || record.openInteractions > 0;
	let state: HelperRowState;
	// §5 precedence: approval, working, unknown, then the ended states.
	if (waiting) state = "approval";
	else if (working) state = "working";
	else if (record.observedUnknown) state = "unknown";
	else if (record.lastTurnEnd && record.endedIdle) state = "idle";
	else if (record.lastTurnEnd) state = endState(record.lastTurnEnd.stopKind);
	else state = "no_turn";

	let since: number | null;
	if (state === "approval" || state === "working") {
		since = record.turnStartedAt ?? record.lastTurnEnd?.at ?? record.linkedAt;
	} else if (state === "no_turn" || (state === "unknown" && !record.lastTurnEnd)) {
		since = record.linkedAt;
	} else {
		since = record.lastTurnEnd?.at ?? null;
	}

	const lines: string[] = [];
	if (record.lastActivity?.trim()) lines.push(record.lastActivity.trim());
	if (record.role?.trim()) {
		lines.push(t("chat.helperSessions.role", { role: record.role.trim() }));
	}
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
		canStop: record.stoppable !== false && (state === "approval" || state === "working"),
		canReview: record.pending,
		openable: record.openable !== false,
		tooltip: lines.length > 0 ? lines.join("\n") : null,
	};
}

/**
 * I434: the row state a finished turn shows. Names what Kiro reported, so
 * "Error" means a reported `error` only (Signals tenet). Exhaustive over
 * {@link EngineStopKind}: a new kind fails the build here.
 */
function endState(kind: EngineStopKind): HelperRowState {
	switch (kind) {
		case "endTurn":
			return "done";
		case "cancelled":
			return "stopped";
		case "error":
			return "error";
		case "maxTokens":
			return "output_limit";
		case "maxRequests":
			return "step_limit";
		case "refusal":
			return "refused";
		case "unknown":
			return "ended";
	}
}

/**
 * I497: the next time a row's state changes with no new facts: the earliest
 * moment an engine-only interaction reaches {@link APPROVAL_SHOW_DELAY_MS},
 * later than `now`. Null when none is waiting. Pure.
 */
export function nextHelperRowChangeAt(
	facts: readonly HelperRowFacts[],
	now: number,
): number | null {
	let next: number | null = null;
	for (const f of facts) {
		if (f.pending || f.openInteractions <= 0) continue;
		const opened = f.oldestInteractionOpenedAt;
		if (opened == null) continue;
		const due = opened + APPROVAL_SHOW_DELAY_MS;
		if (due > now && (next === null || due < next)) next = due;
	}
	return next;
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
		case "chat":
		case "none":
			return { kind: "none" };
	}
}

/**
 * [[Agent-Spawned Sessions – b3 delta-3, earlier helpers after a restart]]
 * §12: a saved helper record that belongs to this chat and that the chat's
 * current process doesn't run.
 */
export interface EarlierHelper {
	sessionId: string;
	/** deriveHelperTitle with no engine title. */
	title: string;
	/** Its `helperOf` is one of the chat's roots (this chat started it). */
	direct: boolean;
	/** Clear hid it and no link happened since; the tray skips it, §14 doesn't. */
	hidden: boolean;
	/** For a helper started by a helper: the requesting helper's title. */
	startedByTitle: string | null;
	createdAt: string;
	/** `helperLinks ?? 0`. */
	links: number;
	/** `helperEndNoted`, or null when the agent was never told. */
	endNoted: number | null;
}

function createdMs(record: SavedSessionInfo): number {
	const ms = Date.parse(record.createdAt);
	return Number.isNaN(ms) ? 0 : ms;
}

/**
 * §12 "Which helpers are earlier". Roots: the tab's session ID, and from the
 * chat record (found by record ID, so a fallback whose rebind write hasn't
 * landed still finds it) its own `sessionId` and its `priorSessionIds`.
 * Walks `helperOf` outward over a map built in one pass; a visited set stops
 * cycles; the chat's own record never counts. Live IDs are left out, their
 * children still walked. Ordered by `createdAt`, then session ID. Pure and
 * total.
 */
export function deriveEarlierHelpers(input: {
	chatSessionId: string | null | undefined;
	chatRecordId: string | null | undefined;
	savedSessions: readonly SavedSessionInfo[];
	liveIds: readonly string[];
}): EarlierHelper[] {
	const chatId = input.chatSessionId;
	if (!chatId) return [];
	const chatRecord = input.chatRecordId
		? input.savedSessions.find((r) => r.recordId === input.chatRecordId)
		: undefined;
	const roots = chatRootIds(chatId, chatRecord);
	const children = new Map<string, SavedSessionInfo[]>();
	const bySession = new Map<string, SavedSessionInfo>();
	for (const r of input.savedSessions) {
		bySession.set(r.sessionId, r);
		if (!r.helperOf) continue;
		const list = children.get(r.helperOf);
		if (list) list.push(r);
		else children.set(r.helperOf, [r]);
	}
	const live = new Set(input.liveIds);
	const visited = new Set<string>(roots);
	const found: EarlierHelper[] = [];
	const queue = [...roots];
	while (queue.length > 0) {
		const parentId = queue.shift() as string;
		for (const r of children.get(parentId) ?? []) {
			if (visited.has(r.sessionId)) continue;
			visited.add(r.sessionId);
			queue.push(r.sessionId);
			if (chatRecord && r.recordId === chatRecord.recordId) continue;
			if (live.has(r.sessionId)) continue;
			const direct = roots.has(parentId);
			const requester = direct ? undefined : bySession.get(parentId);
			found.push({
				sessionId: r.sessionId,
				title: deriveHelperTitle({ sessionId: r.sessionId, engineTitle: null, record: r }),
				direct,
				hidden:
					r.helperTrayHiddenAt !== undefined &&
					r.helperTrayHiddenAt === (r.helperLinks ?? 0),
				startedByTitle: direct
					? null
					: deriveHelperTitle({
							sessionId: parentId,
							engineTitle: null,
							record: requester ?? null,
						}),
				createdAt: r.createdAt,
				links: r.helperLinks ?? 0,
				endNoted: r.helperEndNoted ?? null,
			});
		}
	}
	const ms = new Map(found.map((h) => [h.sessionId, createdMs(bySession.get(h.sessionId)!)]));
	return found.sort(
		(a, b) =>
			(ms.get(a.sessionId) ?? 0) - (ms.get(b.sessionId) ?? 0) ||
			(a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0),
	);
}

/**
 * §14 When: the earlier helpers the next prompt's status block names. Only
 * direct ones (a nested helper is told to its requesting helper), none a
 * tab holds (it may be working there), none already noted for its current
 * link count. Hidden ones stay. Newest `createdAt` first. Pure.
 */
export function selectHelperStatusList(
	earlier: readonly EarlierHelper[],
	isHeldByTab: (sessionId: string) => boolean,
): EarlierHelper[] {
	return earlier
		.filter(
			(h) =>
				h.direct &&
				!(h.endNoted !== null && h.endNoted >= h.links) &&
				!isHeldByTab(h.sessionId),
		)
		.sort(
			(a, b) =>
				Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
				(a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0),
		);
}

/** Whether a chat tab shows the Helpers tray (I501). */
export type HelperTrayMount = "tray" | "none";

/**
 * I501: every chat tab shows the tray except a helper's own tab (attached
 * as a linked helper, b3 D6). A tab that joined another chat's process
 * (§8) is attached too, but it is an ordinary chat and keeps its tray.
 * Pure and total.
 */
export function deriveHelperTrayMount(input: {
	attached: boolean;
	attachedAsHelper: boolean;
}): HelperTrayMount {
	return input.attached && input.attachedAsHelper ? "none" : "tray";
}

/**
 * The IDs that mean "this chat" (b3 delta-3 §12 roots): the tab's session
 * ID, plus its chat record's `sessionId` and `priorSessionIds`. Shared by
 * the live rows (I501) and the earlier rows so they agree. Pure.
 */
export function chatRootIds(
	chatSessionId: string | null | undefined,
	chatRecord: Pick<SavedSessionInfo, "sessionId" | "priorSessionIds"> | null | undefined,
): Set<string> {
	const roots = new Set<string>();
	if (chatSessionId) roots.add(chatSessionId);
	if (chatRecord) {
		if (chatRecord.sessionId) roots.add(chatRecord.sessionId);
		for (const id of chatRecord.priorSessionIds ?? []) roots.add(id);
	}
	return roots;
}

/**
 * I501: the live rows a tab's tray lists. Each row's owning chat is found
 * by following `parentSessionId` while the parent is itself a row (nested
 * helpers; a visited set stops cycles): the last parent that isn't a row.
 * Kept: rows this tab's chat owns (`roots`). The process-owning tab also
 * keeps rows whose chat joined no tab on its process (`claimedRoots`), so a
 * helper of a chat that left the process keeps a Stop where it runs, and a
 * claimed row while its request is held in this tab's own approval area
 * (`heldByOwner`: its line renders in this tab's message list; I504 shows a
 * joined chat's helper's later requests in that chat instead). `startedBy` is re-derived for
 * the viewer: none for a direct helper of this chat. Order kept. Pure.
 */
export function selectChatHelperRows(
	rows: readonly HelperRowFacts[],
	input: {
		roots: ReadonlySet<string>;
		claimedRoots: ReadonlySet<string>;
		isProcessOwner: boolean;
	},
): HelperRowFacts[] {
	const byId = new Map(rows.map((r) => [r.sessionId, r]));
	const rootOf = (row: HelperRowFacts): string => {
		const seen = new Set<string>([row.sessionId]);
		let parent = row.parentSessionId;
		while (byId.has(parent) && !seen.has(parent)) {
			seen.add(parent);
			parent = byId.get(parent)?.parentSessionId ?? "";
		}
		return parent;
	};
	const out: HelperRowFacts[] = [];
	for (const row of rows) {
		const root = rootOf(row);
		const own = input.roots.has(root);
		const keep =
			own ||
			(input.isProcessOwner &&
				(!input.claimedRoots.has(root) || row.heldByOwner));
		if (!keep) continue;
		const direct = input.roots.has(row.parentSessionId);
		const startedBy = direct
			? null
			: (row.startedBy ??
				(row.parentSessionId
					? { sessionId: row.parentSessionId, engineTitle: null }
					: null));
		out.push(startedBy === row.startedBy ? row : { ...row, startedBy });
	}
	return out;
}

/** I504: Review of a request held in a joined chat's approval area. */
export type ChatHelperReview =
	| { kind: "here"; action: HelperReviewAction }
	| { kind: "in_chat_tab"; chatSessionId: string };

/**
 * I504: a request held in a joined chat's area renders in that chat's
 * message list: scroll there when it is this tab's chat (with the ahead
 * notice, as `parent` does), else reveal that chat's tab. Pure.
 */
export function decideChatHelperReview(
	location: Extract<HelperRequestLocation, { kind: "chat" }>,
	isOwnChat: boolean,
): ChatHelperReview {
	if (!isOwnChat) return { kind: "in_chat_tab", chatSessionId: location.chatSessionId };
	return {
		kind: "here",
		action: decideHelperReview({
			kind: "parent",
			toolCallId: location.toolCallId,
			activeToolCallId: location.activeToolCallId,
			ahead: location.ahead,
		}),
	};
}

/** I501: what Review does in a tab that joined another chat's process. */
export type JoinedHelperReview =
	| { kind: "here"; action: HelperReviewAction }
	| { kind: "in_owner_tab" };

/**
 * I501: a request held in the process owner's approval area renders in the
 * owner's message list, so a joined tab's Review goes there (no scroll
 * target, no ahead notice in the joined tab). Everything else is as the
 * owning tab does it. Pure.
 */
export function decideJoinedHelperReview(
	action: HelperReviewAction,
	joined: boolean,
): JoinedHelperReview {
	if (joined && action.kind === "scroll") return { kind: "in_owner_tab" };
	return { kind: "here", action };
}

/**
 * b3 delta-3 §12: the session ID this tab's tray and status block start
 * from: the bound session, else the kept one (which a restored tab starts
 * with, and a reset clears). Never the mount-time restored ID, which a New
 * chat or hard reload doesn't clear (I318).
 */
export function resolveHelperChatSessionId(
	boundSessionId: string | null | undefined,
	keptSessionId: string | null | undefined,
): string | null {
	return boundSessionId || keptSessionId || null;
}

/**
 * b3 delta-3 §12: an earlier helper as a tray row: the live row's view with
 * the `not_running` state, no time, no Stop or Review, and Clear.
 */
export function earlierHelperRowView(
	helper: EarlierHelper,
	notRunningText: string,
	startedByText: (parent: string) => string,
): HelperRowView {
	return {
		sessionId: helper.sessionId,
		title: helper.title,
		state: "not_running",
		since: null,
		elapsedMs: 0,
		canStop: false,
		canReview: false,
		canClear: true,
		tooltip: [
			notRunningText,
			...(helper.startedByTitle ? [startedByText(helper.startedByTitle)] : []),
		].join("\n"),
	};
}
