/**
 * Pure helper-session registry and pending queue
 * ([[Agent-Spawned Sessions]] slice (b) §1, §8).
 *
 * The registry records, per session ID seen on one Kiro V3 connection, the
 * engine's own facts: its current turn, open interactions, the spawns it
 * opened, its link to a parent, and its roster title and status. Roster
 * status is display only (T17: the model can set it); every "working" test
 * reads {@link isWorking}.
 *
 * The pending queue holds items for session IDs that no tab follows yet, per
 * ID in arrival order, bounded (8 IDs, 200 items each). It never drops a
 * waiting approval: an approval past the cap is marked settled so the caller
 * answers it `cancelled` and can still show its row.
 *
 * Total and side-effect free. No React, no Obsidian, no SDK types.
 */
import type {
	EngineInteractionEvent,
	EngineTurnEvent,
} from "../types/session";

export const PENDING_QUEUE_MAX_IDS = 8;
export const PENDING_QUEUE_MAX_ITEMS = 200;

export interface OpenSpawn {
	/** The `create_session` request's `toolCallId` (T18: its key). */
	toolCallId: string;
	/** The owning session's current turn when the spawn opened. */
	turnId: string | null;
}

/**
 * [[Helper adapter architecture]] § Traits: how a linked helper is run,
 * written by the agent's adapter in the same registry write as its link.
 * Shared code reads these, never the agent.
 */
export interface HelperTraits {
	/** `load`: `session/load` on the parent's process; `mirror`: the updates the parent kept. */
	transcript: "load" | "mirror";
	/** The tab can send to the helper. */
	acceptsPrompts: boolean;
	/** `tab-when-open`: routed to an open tab, else the parent; `parent`: always the parent. */
	approvals: "tab-when-open" | "parent";
	/** Its tool calls show in the parent chat, so a settle adds no status. */
	callsInParent: boolean;
	/** Stop sends `session/cancel` with its ID. */
	canCancel: boolean;
	/** The agent can load it later by ID: a `helperOf` record, else `subagentOf`. */
	revivable: boolean;
}

/** The Kiro V3 adapter's trait set (both of its link sites). */
export const KIRO_V3_TRAITS: Readonly<HelperTraits> = Object.freeze({
	transcript: "load",
	acceptsPrompts: true,
	approvals: "tab-when-open",
	callsInParent: false,
	canCancel: true,
	revivable: true,
});

/**
 * § Valid combinations: a helper that isn't revivable is a `mirror` that
 * takes no prompts; one whose calls show in the parent is a `mirror`.
 */
export function isValidTraitSet(t: HelperTraits): boolean {
	if (!t.revivable && (t.transcript !== "mirror" || t.acceptsPrompts)) return false;
	if (t.callsInParent && t.transcript !== "mirror") return false;
	return true;
}

export interface TrackedSession {
	/** The most recent `turn_start` with no matching `turn_end` yet. */
	currentTurnId: string | null;
	openInteractions: readonly string[];
	/**
	 * I497: when each open interaction's `open` marker arrived (ms), keyed by
	 * `toolCallId`. Runtime only; changes only with `openInteractions`. The
	 * Helpers tray shows an engine-only approval once it has been open
	 * `APPROVAL_SHOW_DELAY_MS`.
	 */
	interactionOpenedAt?: Readonly<Record<string, number>>;
	openSpawns: readonly OpenSpawn[];
	/** Linked helper: its parent session (§1). */
	parentSessionId?: string;
	/** Roster `title`. */
	title?: string;
	/** Roster `status`, the agent's own words; never decides anything. */
	reportedStatus?: string;
	/** b2: the tab that holds this helper, or null (closed, detached). */
	tabId?: string | null;
	/** b2: when the helper was linked (ms). */
	linkedAt?: number;
	/**
	 * b2: the parent named by this ID's first roster row, `null` when that
	 * row named none; unset until a row arrives. A link whose first row
	 * already named the parent is an existing helper loaded again (T12).
	 */
	firstRowParent?: string | null;
	/**
	 * b3: when the current turn's `turn_start` arrived (ms); unset while no
	 * turn is open. The Helpers tray's time counts from it while working.
	 */
	turnStartedAt?: number;
	/**
	 * b3: the last `turn_end` (its stop reason, `end_turn` when the marker
	 * carried none) and when it arrived (ms). Sets the tray row's state.
	 */
	lastTurnEnd?: { reason: string; at: number };
	/**
	 * b3: the latest `tool_call` or approval title of a helper no tab shows,
	 * the tray row's tooltip. Display only; never decides anything.
	 */
	lastActivity?: string;
	/**
	 * I415 fix (a): the sessions that messaged this one since it last
	 * messaged them (`_kiro/session/notify` callers). A closing turn end
	 * while its parent is here is "ended a turn the parent started without
	 * messaging it".
	 */
	owedTo?: readonly string[];
	/**
	 * I415 fix (a) §3: owing turn ends the parent's agent hasn't been told
	 * about. Raised by each owing end, zeroed by a message to the parent.
	 * Runtime only.
	 */
	unnotedNoReply?: number;
	/**
	 * I415 fix (a) §3: raised by each message to the parent, so a mark built
	 * before one doesn't subtract an end that came after it.
	 */
	noReplyEpoch?: number;
	/**
	 * [[Helper adapter architecture]] § Traits, set with the link (never
	 * on an unlinked session). Read through {@link helperTraitsOf}.
	 */
	transcript?: HelperTraits["transcript"];
	acceptsPrompts?: boolean;
	approvals?: HelperTraits["approvals"];
	callsInParent?: boolean;
	canCancel?: boolean;
	revivable?: boolean;
	/**
	 * [[Claude Code Helpers]] §2: which adapter linked it (`acp` for an ACP
	 * child). Logs and diagnostics only; behavior reads the traits.
	 */
	source?: "kiro" | "acp";
	/** §2: the child's agent type (`subagent_update.description`), a tooltip line. */
	role?: string;
	/** §2: the agent reported no current state (`unknown`, a cleared state, a replay). */
	observed?: "unknown";
	/** Sub-agent tabs §4: the child's reported `cwd`, when the adapter sent one. */
	cwd?: string;
	/** Sub-agent tabs §4: the child works in the parent's folder (default true). */
	sameFolder?: boolean;
	/** §2: the last `acp:‹n›` turn number issued for this child. */
	acpTurnSeq?: number;
}

export type { HelperRequestLocation, HelperRowFacts } from "../types/session";

export interface HelperRegistry {
	sessions: Readonly<Record<string, TrackedSession>>;
}

export const EMPTY_HELPER_REGISTRY: HelperRegistry = { sessions: {} };

const BLANK: TrackedSession = {
	currentTurnId: null,
	openInteractions: [],
	openSpawns: [],
};

function get(reg: HelperRegistry, id: string): TrackedSession {
	return reg.sessions[id] ?? BLANK;
}

function put(
	reg: HelperRegistry,
	id: string,
	s: TrackedSession,
): HelperRegistry {
	return { sessions: { ...reg.sessions, [id]: s } };
}

export interface MarkerResult {
	registry: HelperRegistry;
	/**
	 * The session's turn closed: its pending approvals must be settled as
	 * `cancelled` (an approval can't outlive its turn).
	 */
	settleApprovals: boolean;
	/**
	 * I415 fix (a): the turn end closed a linked helper's current turn while
	 * it owed its parent a reply (the parent's message, no message back).
	 */
	endedOwing: { parentSessionId: string; reason: string } | null;
}

/** Close everything the session's turn held. */
function closeTurn(s: TrackedSession, turnId: string | null): TrackedSession {
	const closed: TrackedSession = {
		...s,
		currentTurnId: null,
		openInteractions: [],
		openSpawns: s.openSpawns.filter((sp) => sp.turnId !== turnId),
	};
	delete closed.interactionOpenedAt;
	return closed;
}

/** I497: the open times after one interaction marker. */
function nextOpenedAt(
	s: TrackedSession,
	ev: EngineInteractionEvent,
	has: boolean,
	now: number | undefined,
): Readonly<Record<string, number>> | undefined {
	const times = s.interactionOpenedAt;
	if (ev.phase === "open") {
		if (has || now === undefined) return times;
		return { ...times, [ev.toolCallId]: now };
	}
	if (!times || !(ev.toolCallId in times)) return times;
	const rest = { ...times };
	delete rest[ev.toolCallId];
	return Object.keys(rest).length > 0 ? rest : undefined;
}

/**
 * I497: when the session's oldest open interaction opened (ms). Null when
 * none is open, or when any open one has no recorded time (its age is
 * unknown, so the tray shows it at once rather than hide it).
 */
export function oldestOpenedAt(s: TrackedSession): number | null {
	let oldest: number | null = null;
	for (const id of s.openInteractions) {
		const at = s.interactionOpenedAt?.[id];
		if (at === undefined) return null;
		if (oldest === null || at < oldest) oldest = at;
	}
	return oldest;
}

/**
 * Record a turn or interaction marker (§1 Working).
 * - `turn_start` with a new `turnId` closes everything open first (the turn
 *   before, its interactions and spawns), recorded or not.
 * - `turn_end` for the current turn, or for a session with no recorded
 *   current turn, closes the turn; a `turn_end` for any other `turnId`
 *   (a late one for a replaced turn) closes nothing.
 */
export function recordMarker(
	reg: HelperRegistry,
	sessionId: string,
	ev: EngineTurnEvent | EngineInteractionEvent,
	/** b3: arrival time (ms), recorded on the turn facts when given. */
	now?: number,
): MarkerResult {
	const s = get(reg, sessionId);
	if (ev.type === "engine_interaction") {
		const has = s.openInteractions.includes(ev.toolCallId);
		const openInteractions =
			ev.phase === "open"
				? has
					? s.openInteractions
					: [...s.openInteractions, ev.toolCallId]
				: s.openInteractions.filter((x) => x !== ev.toolCallId);
		const next: TrackedSession = { ...s, openInteractions };
		const interactionOpenedAt = nextOpenedAt(s, ev, has, now);
		if (interactionOpenedAt) next.interactionOpenedAt = interactionOpenedAt;
		else delete next.interactionOpenedAt;
		return {
			registry: put(reg, sessionId, next),
			settleApprovals: false,
			endedOwing: null,
		};
	}
	if (ev.phase === "start") {
		if (s.currentTurnId === ev.turnId) {
			return { registry: reg, settleApprovals: false, endedOwing: null };
		}
		// Everything open at this moment belonged to the turn before, even
		// when no current turn was recorded (a spawn opened with turnId null).
		const replaced =
			s.currentTurnId !== null ||
			s.openInteractions.length > 0 ||
			s.openSpawns.length > 0;
		const base: TrackedSession = {
			...s,
			openInteractions: [],
			openSpawns: [],
		};
		delete base.interactionOpenedAt;
		return {
			registry: put(reg, sessionId, {
				...base,
				currentTurnId: ev.turnId,
				...(now !== undefined ? { turnStartedAt: now } : {}),
			}),
			settleApprovals: replaced,
			endedOwing: null,
		};
	}
	if (s.currentTurnId !== null && s.currentTurnId !== ev.turnId) {
		return { registry: reg, settleApprovals: false, endedOwing: null };
	}
	const closed: TrackedSession = { ...closeTurn(s, s.currentTurnId) };
	delete closed.turnStartedAt;
	const reason = ev.stopReason ?? "end_turn";
	if (now !== undefined) {
		closed.lastTurnEnd = { reason, at: now };
	}
	const parent = s.parentSessionId;
	const owing = parent !== undefined && (s.owedTo ?? []).includes(parent);
	if (owing) {
		closed.owedTo = (s.owedTo ?? []).filter((x) => x !== parent);
		closed.unnotedNoReply = (s.unnotedNoReply ?? 0) + 1;
	}
	return {
		registry: put(reg, sessionId, closed),
		settleApprovals: true,
		endedOwing: owing ? { parentSessionId: parent, reason } : null,
	};
}

/**
 * I415 fix (a): one `_kiro/session/notify` from `callerId` to `targetId`.
 * The target now owes the caller a reply; the caller no longer owes the
 * target one. Recorded whether or not either is linked yet, so a notify
 * before the link still counts at the turn end.
 */
export function recordHelperNotify(
	reg: HelperRegistry,
	callerId: string,
	targetId: string,
): HelperRegistry {
	if (callerId === targetId) return reg;
	let next = reg;
	const target = get(next, targetId);
	const owed = target.owedTo ?? [];
	if (!owed.includes(callerId)) {
		next = put(next, targetId, { ...target, owedTo: [...owed, callerId] });
	}
	const caller = get(next, callerId);
	if ((caller.owedTo ?? []).includes(targetId)) {
		next = put(next, callerId, {
			...caller,
			owedTo: (caller.owedTo ?? []).filter((x) => x !== targetId),
		});
	}
	// §3: a message to the parent replaces the fact for its agent.
	const sender = get(next, callerId);
	if (sender.parentSessionId !== undefined && sender.parentSessionId === targetId) {
		next = put(next, callerId, {
			...sender,
			unnotedNoReply: 0,
			noReplyEpoch: (sender.noReplyEpoch ?? 0) + 1,
		});
	}
	return next;
}

/** I415 fix (a) §3: one helper the next prompt names as ending without messaging. */
export interface NoReplyEntry {
	sessionId: string;
	title: string;
	/** Owing ends not yet told, as read when the prompt was built. */
	count: number;
	/** `noReplyEpoch` when read; a mark applies only while it is unchanged. */
	epoch: number;
}

/**
 * I415 fix (a) §3: the direct helpers of `chatSessionId` with owing turn
 * ends its agent hasn't been told about, newest link first. Pure.
 */
export function listNoReplies(
	reg: HelperRegistry,
	chatSessionId: string,
	title: (sessionId: string) => string,
): NoReplyEntry[] {
	return Object.entries(reg.sessions)
		.filter(([, s]) => s.parentSessionId === chatSessionId && (s.unnotedNoReply ?? 0) > 0)
		.sort(
			([a, sa], [b, sb]) =>
				(sb.linkedAt ?? 0) - (sa.linkedAt ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
		)
		.map(([id, s]) => ({
			sessionId: id,
			title: title(id),
			count: s.unnotedNoReply ?? 0,
			epoch: s.noReplyEpoch ?? 0,
		}));
}

/**
 * I415 fix (a) §3: the agent was told about these entries. Subtracts each
 * entry's count while the helper's epoch is unchanged; otherwise leaves the
 * helper as it is. Pure.
 */
export function markNoRepliesNoted(
	reg: HelperRegistry,
	entries: readonly Pick<NoReplyEntry, "sessionId" | "count" | "epoch">[],
): HelperRegistry {
	let next = reg;
	for (const e of entries) {
		const s = next.sessions[e.sessionId];
		if (!s || (s.noReplyEpoch ?? 0) !== e.epoch) continue;
		const left = Math.max(0, (s.unnotedNoReply ?? 0) - e.count);
		if (left === (s.unnotedNoReply ?? 0)) continue;
		next = put(next, e.sessionId, { ...s, unnotedNoReply: left });
	}
	return next;
}

/**
 * Record the latest tool or approval title of a helper no tab shows
 * (b3 §1, the tray row's tooltip).
 */
export function setLastActivity(
	reg: HelperRegistry,
	sessionId: string,
	text: string,
): HelperRegistry {
	const s = reg.sessions[sessionId];
	if (!s || s.lastActivity === text) return reg;
	return put(reg, sessionId, { ...s, lastActivity: text });
}

/**
 * How many linked helpers are working (b3 §1 Counting working helpers): an
 * open turn, an open interaction, or a pending request. `pendingFor` is the
 * OR of every `PermissionManager` that can hold the helper's requests (the
 * parent's and, while its tab is open, the helper client's). Walks the
 * registry, not the attached clients, so a helper with no tab counts. The
 * §6 limit, the §7 `helpers` signal, its confirms and "Stopped ‹N›" all
 * read this.
 */
export function countWorkingHelpers(
	reg: HelperRegistry,
	pendingFor: (sessionId: string) => boolean,
): number {
	let n = 0;
	for (const id of linkedHelperIds(reg)) {
		if (isWorking(reg, id, pendingFor(id))) n += 1;
	}
	return n;
}

/**
 * The §1 Working predicate: an open turn, an open interaction, or a pending
 * approval in the session's client (passed in; the registry doesn't hold
 * approvals).
 */
export function isWorking(
	reg: HelperRegistry,
	sessionId: string,
	hasPendingApproval: boolean,
): boolean {
	const s = reg.sessions[sessionId];
	if (hasPendingApproval) return true;
	if (!s) return false;
	return s.currentTurnId !== null || s.openInteractions.length > 0;
}

/**
 * b3 §1: a titled `session_info_update` for a tab-less helper names it, as
 * a roster `title` does. Only the title changes; no roster facts.
 */
export function setHelperTitle(
	reg: HelperRegistry,
	sessionId: string,
	title: string,
): HelperRegistry {
	const s = reg.sessions[sessionId];
	if (!s || s.title === title) return reg;
	return put(reg, sessionId, { ...s, title });
}

/** Record a roster row: title, display status, parent relationship. */
export function recordRosterRow(
	reg: HelperRegistry,
	row: {
		sessionId: string;
		status?: string;
		title?: string;
		parentSessionId?: string;
	},
): HelperRegistry {
	const s = get(reg, row.sessionId);
	return put(reg, row.sessionId, {
		...s,
		...(s.firstRowParent === undefined
			? { firstRowParent: row.parentSessionId ?? null }
			: {}),
		...(row.title !== undefined ? { title: row.title } : {}),
		...(row.status !== undefined ? { reportedStatus: row.status } : {}),
	});
}

/**
 * Mark a session as a linked helper of `parentSessionId` (§1), with the
 * adapter's trait set in the same write ([[Helper adapter architecture]]).
 */
export function linkHelper(
	reg: HelperRegistry,
	helperId: string,
	parentSessionId: string,
	linkedAt: number | undefined,
	traits: Readonly<HelperTraits>,
): HelperRegistry {
	const s = get(reg, helperId);
	if (s.parentSessionId === parentSessionId) return reg;
	return put(reg, helperId, {
		...s,
		parentSessionId,
		tabId: s.tabId ?? null,
		...(linkedAt !== undefined ? { linkedAt } : {}),
		transcript: traits.transcript,
		acceptsPrompts: traits.acceptsPrompts,
		approvals: traits.approvals,
		callsInParent: traits.callsInParent,
		canCancel: traits.canCancel,
		revivable: traits.revivable,
	});
}

/** A linked helper's traits, or null for an ID that isn't linked. */
export function helperTraitsOf(reg: HelperRegistry, id: string): HelperTraits | null {
	const s = reg.sessions[id];
	if (
		!s ||
		s.parentSessionId === undefined ||
		s.transcript === undefined ||
		s.acceptsPrompts === undefined ||
		s.approvals === undefined ||
		s.callsInParent === undefined ||
		s.canCancel === undefined ||
		s.revivable === undefined
	) {
		return null;
	}
	return {
		transcript: s.transcript,
		acceptsPrompts: s.acceptsPrompts,
		approvals: s.approvals,
		callsInParent: s.callsInParent,
		canCancel: s.canCancel,
		revivable: s.revivable,
	};
}

/** Whether the helper's first roster row named this parent (§1, T12). */
export function firstRowNamedParent(
	reg: HelperRegistry,
	helperId: string,
	parentSessionId: string,
): boolean {
	return reg.sessions[helperId]?.firstRowParent === parentSessionId;
}

/** Record the tab that holds a linked helper, or null when none does. */
export function setHelperTab(
	reg: HelperRegistry,
	helperId: string,
	tabId: string | null,
): HelperRegistry {
	const s = reg.sessions[helperId];
	if (!s || s.tabId === tabId) return reg;
	return put(reg, helperId, { ...s, tabId });
}

export function isLinked(reg: HelperRegistry, id: string): boolean {
	return reg.sessions[id]?.parentSessionId !== undefined;
}

/** Linked helpers of a connection (all parents). */
export function linkedHelperIds(reg: HelperRegistry): string[] {
	return Object.entries(reg.sessions)
		.filter(([, s]) => s.parentSessionId !== undefined)
		.map(([id]) => id);
}

/**
 * A spawn opens when Agent Console answers its `create_session` request with
 * an allow option (§8), keyed by `toolCallId`, recording the owning session's
 * current turn so that turn's `turn_end` closes it.
 */
export function openSpawn(
	reg: HelperRegistry,
	ownerSessionId: string,
	toolCallId: string,
): HelperRegistry {
	const s = get(reg, ownerSessionId);
	if (s.openSpawns.some((sp) => sp.toolCallId === toolCallId)) return reg;
	return put(reg, ownerSessionId, {
		...s,
		openSpawns: [...s.openSpawns, { toolCallId, turnId: s.currentTurnId }],
	});
}

/** The spawn's tool call `completed` or `failed`. */
export function closeSpawn(
	reg: HelperRegistry,
	toolCallId: string,
): HelperRegistry {
	let next = reg;
	for (const [id, s] of Object.entries(reg.sessions)) {
		if (s.openSpawns.some((sp) => sp.toolCallId === toolCallId)) {
			next = put(next, id, {
				...s,
				openSpawns: s.openSpawns.filter((sp) => sp.toolCallId !== toolCallId),
			});
		}
	}
	return next;
}

export function hasOpenSpawn(reg: HelperRegistry): boolean {
	return Object.values(reg.sessions).some((s) => s.openSpawns.length > 0);
}

/**
 * b3 §6: the reserved spawns. A reservation is an open spawn: made when a
 * `create_session` request is answered allow or auto-allowed, released when
 * that tool call ends (completed with the link, or failed) and on the
 * asking turn's `turn_end`. Counted over every session of the connection,
 * so nested spawns count too.
 */
export function openSpawnCount(reg: HelperRegistry): number {
	let n = 0;
	for (const s of Object.values(reg.sessions)) n += s.openSpawns.length;
	return n;
}

/** Whether the spawn with this `toolCallId` is open (reserved). */
export function isSpawnOpen(reg: HelperRegistry, toolCallId: string): boolean {
	return Object.values(reg.sessions).some((s) =>
		s.openSpawns.some((sp) => sp.toolCallId === toolCallId),
	);
}

/** Whether `ownerSessionId` has any open (reserved) spawn. */
export function hasOpenSpawnIn(reg: HelperRegistry, ownerSessionId: string): boolean {
	return (reg.sessions[ownerSessionId]?.openSpawns.length ?? 0) > 0;
}

export type SpawnRequestDecision =
	| { kind: "follow" }
	| { kind: "reject"; count: number };

/**
 * b3 §6: a `create_session` request at the limit is rejected before
 * Auto-allow is considered; below it, the normal rules apply. `limit` null
 * is Unlimited. The count is the working helpers plus the reserved spawns.
 */
export function decideSpawnRequest(input: {
	limit: number | null;
	working: number;
	reserved: number;
}): SpawnRequestDecision {
	const count = input.working + input.reserved;
	if (input.limit === null || count < input.limit) return { kind: "follow" };
	return { kind: "reject", count };
}

export type UnownedTurnStartDecision =
	/** The session is followed by a tab or is a linked helper: not §8. */
	| { kind: "owned" }
	/** A side session (AI rename) or a replayed marker: nothing to show. */
	| { kind: "ignore" }
	/** A spawn is open: wait in the pending queue until it closes. */
	| { kind: "hold" }
	/** §8: attach a holder tab, else show the working row with Stop. */
	| { kind: "show" };

/**
 * §8 trigger for a `turn_start`. Checked at the `acp/` edge after the
 * side-session tap and before the I108 drop; the §1 link check runs first,
 * so a linked ID is `owned`.
 */
export function decideUnownedTurnStart(input: {
	owned: boolean;
	sideSession: boolean;
	linked: boolean;
	spawnOpen: boolean;
}): UnownedTurnStartDecision {
	if (input.sideSession) return { kind: "ignore" };
	if (input.owned || input.linked) return { kind: "owned" };
	if (input.spawnOpen) return { kind: "hold" };
	return { kind: "show" };
}

/**
 * When the last open spawn closes: the held IDs that are still unlinked and
 * whose turn is still open get the §8 treatment.
 */
export function releaseHeldTurnStarts(
	reg: HelperRegistry,
	heldIds: readonly string[],
): string[] {
	if (hasOpenSpawn(reg)) return [];
	return heldIds.filter(
		(id) => !isLinked(reg, id) && reg.sessions[id]?.currentTurnId != null,
	);
}

// ---------------------------------------------------------------------------
// Pending queue
// ---------------------------------------------------------------------------

export interface PendingItem<T = unknown> {
	kind: "update" | "notify" | "approval";
	payload: T;
	/** An approval answered `cancelled` while it waited (cap or turn end). */
	settled?: boolean;
	/**
	 * I420 part 1 §1: an update carrying Kiro's `turn_start` or `turn_end`
	 * marker, tagged by the handler so the cap can keep the open turn's start.
	 */
	turnMarker?: "start" | "end";
	/** The marker's `turnId`, so a stale end for an older turn can't unpin. */
	turnId?: string;
}

/**
 * I420 part 1 §1 pinning: the items the cap never drops for an ID, besides
 * approvals: the newest notify and the `turn_start` of the turn still open
 * (the newest start with no later end). Returns their indexes.
 */
function pinnedIndexes<T>(list: readonly PendingItem<T>[]): Set<number> {
	const pinned = new Set<number>();
	for (let i = list.length - 1; i >= 0; i--) {
		if (list[i].kind === "notify") {
			pinned.add(i);
			break;
		}
	}
	// Newest start first; it's open unless an end for the same turn (or an
	// end with no turn ID) comes after it.
	for (let i = list.length - 1; i >= 0; i--) {
		if (list[i].turnMarker !== "start") continue;
		const id = list[i].turnId;
		const closed = list
			.slice(i + 1)
			.some((it) => it.turnMarker === "end" && (it.turnId === undefined || id === undefined || it.turnId === id));
		if (!closed) pinned.add(i);
		break;
	}
	return pinned;
}

export interface PendingQueue<T = unknown> {
	/** IDs in first-seen order (oldest first). */
	order: readonly string[];
	items: Readonly<Record<string, readonly PendingItem<T>[]>>;
	/** Items dropped per ID by the cap (for the "weren't kept" row). */
	dropped: Readonly<Record<string, number>>;
}

export const EMPTY_PENDING_QUEUE: PendingQueue = {
	order: [],
	items: {},
	dropped: {},
};

export interface EnqueueResult<T> {
	queue: PendingQueue<T>;
	/** Approvals the caller must now answer `cancelled`. */
	cancelApprovals: PendingItem<T>[];
}

function omit<V>(rec: Readonly<Record<string, V>>, key: string): Record<string, V> {
	const out: Record<string, V> = { ...rec };
	delete out[key];
	return out;
}

export function enqueuePending<T>(
	q: PendingQueue<T>,
	id: string,
	item: PendingItem<T>,
): EnqueueResult<T> {
	const cancelApprovals: PendingItem<T>[] = [];
	let order = q.order;
	let items = q.items;
	let dropped = q.dropped;
	if (!order.includes(id)) {
		if (order.length >= PENDING_QUEUE_MAX_IDS) {
			const oldest = order[0];
			for (const it of items[oldest] ?? []) {
				if (it.kind === "approval" && !it.settled) cancelApprovals.push(it);
			}
			order = order.slice(1);
			items = omit(items, oldest);
			dropped = omit(dropped, oldest);
		}
		order = [...order, id];
	}
	let list = [...(items[id] ?? []), item];
	if (list.length > PENDING_QUEUE_MAX_ITEMS) {
		const pinned = pinnedIndexes(list);
		const dropAt = list.findIndex((it, i) => it.kind !== "approval" && !pinned.has(i));
		if (dropAt >= 0) {
			list = list.filter((_, i) => i !== dropAt);
			dropped = { ...dropped, [id]: (dropped[id] ?? 0) + 1 };
		} else {
			// Only approvals left: never drop one. Settle the oldest unsettled
			// one so the caller answers it; its row stays for delivery.
			const at = list.findIndex((it) => !it.settled);
			if (at >= 0) {
				const settledItem = { ...list[at], settled: true };
				list = list.map((it, i) => (i === at ? settledItem : it));
				cancelApprovals.push(settledItem);
			}
		}
	}
	return {
		queue: { order, items: { ...items, [id]: list }, dropped },
		cancelApprovals,
	};
}

/**
 * The session's turn ended while items waited: every unsettled approval for
 * it is settled now (answered `cancelled` by the caller, row kept).
 */
export function settlePendingApprovals<T>(
	q: PendingQueue<T>,
	id: string,
): EnqueueResult<T> {
	const list = q.items[id];
	if (!list) return { queue: q, cancelApprovals: [] };
	const cancelApprovals: PendingItem<T>[] = [];
	const next = list.map((it) => {
		if (it.kind !== "approval" || it.settled) return it;
		const s = { ...it, settled: true };
		cancelApprovals.push(s);
		return s;
	});
	return {
		queue: { ...q, items: { ...q.items, [id]: next } },
		cancelApprovals,
	};
}

/** Remove and return one ID's items (on link, or to clear an unlinked ID). */
export function takePending<T>(
	q: PendingQueue<T>,
	id: string,
): { queue: PendingQueue<T>; items: PendingItem<T>[]; dropped: number } {
	return {
		queue: {
			order: q.order.filter((x) => x !== id),
			items: omit(q.items, id),
			dropped: omit(q.dropped, id),
		},
		items: [...(q.items[id] ?? [])],
		dropped: q.dropped[id] ?? 0,
	};
}
