import * as acp from "@agentclientprotocol/sdk";

import type {
	EngineTurnEffectUpdate,
	SessionConfigOption,
	SessionUpdate,
	TeardownCause,
	WorkingEndKind,
} from "../types/session";
import { t } from "../i18n";
import { toEngineStopKind, workingEndFor } from "./stop-kind";
import type { McpAuthEvent } from "../types/mcp-auth";
import type {
	KiroMcpStatusParams,
	McpOauthRequestParams,
	McpServerInitializedParams,
	OpenExternalUrlParams,
} from "./mcp-auth-parsers";
import { AcpTypeConverter } from "./type-converter";
import {
	deriveAutoAllowOption,
	type MovedPermission,
	type PermissionManager,
} from "./permission-handler";
import type { TerminalManager } from "./terminal-handler";
import type { Logger } from "../utils/logger";
import {
	readEngineMarker,
	readSpawnLink,
	readSpawnPermission,
	readToolCallClose,
	readKiroOutputId,
	type KiroSessionNotifyParams,
	type KiroSessionsChangedParams,
} from "./kiro-session-parsers";
import {
	closeSpawn,
	countWorkingHelpers,
	decideSpawnRequest,
	decideUnownedTurnStart,
	EMPTY_HELPER_REGISTRY,
	EMPTY_PENDING_QUEUE,
	enqueuePending,
	firstRowNamedParent,
	hasOpenSpawn,
	hasOpenSpawnIn,
	helperTraitsOf,
	isLinked,
	isSpawnOpen,
	isWorking,
	KIRO_V3_TRAITS,
	linkHelper,
	linkedHelperIds,
	type HelperTraits,
	openSpawn,
	openSpawnCount,
	recordHelperNotify,
	listNoReplies,
	markNoRepliesNoted,
	type NoReplyEntry,
	recordMarker,
	recordRosterRow,
	setHelperTitle,
	releaseHeldTurnStarts,
	setHelperTab,
	setLastActivity,
	settlePendingApprovals,
	takePending,
	type HelperRegistry,
	type TrackedSession,
	type PendingItem,
	type PendingQueue,
} from "./helper-sessions";
import {
	INITIAL_ENGINE_TURN_STATE,
	reduceEngineTurn,
	type EngineTurnInput,
	type EngineTurnState,
} from "./engine-turn";
import {
	applySubagentUpdate,
	setSameFolder,
	unlinkAcpChildren,
	type SubagentStateChange,
} from "./subagent-sessions";
import { ChildHistories, isKeptKind, type ChildHistoryFacts, type TakenHistory } from "./child-history";

/**
 * A connection-scoped helper-session event ([[Agent-Spawned Sessions]] §1
 * Telling the view). Separate from the session-update channel, as MCP auth
 * events are, because it is about a session no tab follows yet.
 */
export type HelperEvent = {
	kind: "linked";
	helperId: string;
	parentSessionId: string;
	/** The roster title when one arrived before the link. */
	title: string | null;
	/** The ID's first roster row already named the parent (loaded again, T12). */
	firstRowNamedParent: boolean;
};

/**
 * §8: a session outside the owned set started a turn on this connection.
 * The view attaches the tab that holds `sessionId`, if any, in the same
 * call; otherwise the handler writes the working row into this tab.
 */
export interface UnownedWorkingEvent {
	sessionId: string;
	/** The roster title when one arrived. */
	title: string | null;
}

/** §8: the session a working row's Stop cancels, and its name. */
export interface WorkingHereStop {
	sessionId: string;
	label: string;
}

type PermissionAnswer = acp.RequestPermissionResponse;
const CANCELLED: PermissionAnswer = { outcome: { outcome: "cancelled" } };

/** A helper's roster facts: display only (§2 Label and Marking). */
export interface HelperInfo {
	title: string | null;
	reportedStatus: string | null;
}

/** What the pending queue and an adopt queue keep: the full payload and its arrival time. */
type QueuedPayload =
	| { params: acp.SessionNotification; arrivedAt: number }
	| { params: KiroSessionNotifyParams; arrivedAt: number }
	| {
			params: acp.RequestPermissionRequest;
			arrivedAt: number;
			resolve: (answer: PermissionAnswer) => void;
	  };

type QueuedApproval = Extract<QueuedPayload, { resolve: unknown }>;

/** One item a helper's handler holds until its tab adopts (§2 Adopt). */
type AdoptItem =
	| { kind: "update"; params: acp.SessionNotification; arrivedAt: number }
	| { kind: "notify"; params: KiroSessionNotifyParams; arrivedAt: number }
	| {
			kind: "approval";
			params: acp.RequestPermissionRequest;
			arrivedAt: number;
			resolve: (answer: PermissionAnswer) => void;
			settled: boolean;
	  }
	/** A row this handler's own managers emitted before adopt. */
	| { kind: "row"; update: SessionUpdate };

/** The short form of a session ID shown in a row. */
function shortSessionId(id: string): string {
	return id.slice(0, 8);
}

/**
 * Handles incoming ACP protocol events from the agent.
 *
 * Implements the acp.Client interface to receive session updates,
 * permission requests, and terminal operations from the SDK's
 * ClientSideConnection dispatch.
 *
 * This class does not initiate communication — that is AcpClient's role.
 * It only reacts to events from the agent side.
 */
export class AcpHandler {
	private sessionUpdateListeners = new Set<(update: SessionUpdate) => void>();
	/**
	 * [[Pending approvals when a chat clears]] §1: sessions the tab has left
	 * whose updates must reach no transcript. Empty except between a clear
	 * and the next session.
	 */
	private readonly retiringSessionIds = new Set<string>();

	/**
	 * Listeners for MCP auth events (`_kiro.dev/mcp/*` extension
	 * notifications). A dedicated channel, NOT emitSessionUpdate: auth is
	 * connection-scoped, and the session-id filter there (I108) would drop an
	 * oauth_request arriving before `session/new` resolves.
	 */
	private mcpAuthListeners = new Set<(event: McpAuthEvent) => void>();

	/** Tracks session updates during a prompt. */
	private promptSessionUpdateCount = 0;

	/**
	 * Conversation-update count per session while a `session/load` is in
	 * flight (I264). Only sessions with an open count are tracked.
	 */
	private replayCounts = new Map<string, number>();

	/**
	 * F15 — side sessions (e.g. the AI tab-title request) opened on this
	 * connection. Their traffic is intercepted BEFORE the current-session
	 * filter: only agent text reaches the tap; nothing reaches tab listeners,
	 * nothing counts toward the main prompt, permissions are auto-denied.
	 */
	private sideSessions = new Map<string, (text: string) => void>();

	/**
	 * Agent-Spawned Sessions slice (b), PR b1 (Kiro V3 only). The connection's
	 * helper registry (§1), the pending queue for sessions no tab follows, the
	 * engine-turn state of this client's own sessions (§3), and `turn_start`s
	 * held while a spawn is open (§8). b1 records facts only: nothing reaches
	 * a tab, a linked helper's queue is cleared, and the I108 drop below is
	 * unchanged. b2 routes the queue to helper tabs.
	 */
	private helperRegistry: HelperRegistry = EMPTY_HELPER_REGISTRY;
	/** [[Claude Code sub-agent tabs]] §1: each mirror helper's kept history. */
	private childHistories = new ChildHistories();
	/** Sub-agent tabs §4 Banner: the parent client's same-folder check. */
	private sameFolderResolver: ((childId: string, cwd: string) => Promise<boolean>) | null = null;
	/**
	 * Sub-agent tabs §2–§4, on a mirror tab's own handler: the parent's
	 * session and the child's turn as this tab follows it.
	 */
	private mirror: {
		parentId: string;
		turnId: string | null;
		startedAt: number | null;
		/** The turn started live in this tab (not adopted mid-way). */
		startedHere: boolean;
		anchored: boolean;
		/** An incoming row written while no turn was open; the next running adopts it. */
		pendingIncoming: string | null;
		/** Incoming message IDs already shown (the first view decides). */
		seen: Set<string>;
		/** The child's outgoing message IDs. */
		outgoing: Set<string>;
	} | null = null;
	private pendingQueue: PendingQueue<QueuedPayload> =
		EMPTY_PENDING_QUEUE as PendingQueue<QueuedPayload>;
	/**
	 * b2: a helper's handler per session ID (the helper's attached client).
	 * Items for a routed ID go to that handler's routed entries.
	 */
	private routes = new Map<string, AcpHandler>();
	/**
	 * b3: helper IDs whose tab is attaching in place (the attach awaits
	 * before it adds the route). Their items keep waiting in the pending
	 * queue; when the attach ends without a route the helper is tab-less.
	 */
	private expectedRoutes = new Set<string>();
	/**
	 * b3 §1 Terminals: the own terminal manager of every non-current session
	 * on this process (linked helpers and §8 sessions, I492), created at
	 * link, at the session's first `terminal/create` or at its first §8
	 * attach, and killed on its Stop and when the process ends.
	 */
	private helperTerminals = new Map<string, TerminalManager>();
	private helperRowsListeners = new Set<() => void>();
	private helperListeners = new Set<(event: HelperEvent) => void>();
	private unownedListeners = new Set<(event: UnownedWorkingEvent) => void>();
	private workingHereListeners = new Set<() => void>();
	/**
	 * §8: every session this process shown or attached by §8. A later
	 * `turn_start` for a session attached by §8 adds nothing; a session
	 * shown with a row is forgotten at its turn's `turn_end`, so its next
	 * turn is checked again (I420). `rowId` is the working row's ID and
	 * `stoppable` is true until that turn's `turn_end` (null row: a holder
	 * tab took it). `hostSessionId` is the tab session the row was written
	 * into, where I500's `session_working_ended` goes.
	 */
	private workingHere = new Map<
		string,
		{ rowId: string | null; stoppable: boolean; label: string; hostSessionId?: string }
	>();
	private helperInfoListeners = new Map<string, Set<(info: HelperInfo) => void>>();
	/**
	 * b2, on a helper's own handler: the items held from attach until its
	 * tab adopts. `attaching` is true while the attach is still in progress
	 * (approvals wait here instead of reaching the manager).
	 */
	private adopt: {
		helperId: string;
		attaching: boolean;
		items: AdoptItem[];
		dropped: number;
	} | null = null;
	private engineTurns = new Map<string, EngineTurnState>();
	private heldTurnStarts = new Set<string>();
	/**
	 * Bumped on every process reset, so late results from a killed process
	 * (a prompt settling, a spawn answered) can't write into the new state.
	 */
	private trackingGeneration = 0;
	/** Outstanding `session/load` per session (overlapping loads, b1 L5). */
	private loadsOutstanding = new Map<string, number>();
	/**
	 * b3 §2 step 5, per session with a load open: the replayed user message
	 * being built (its ID) and the last one after the last replayed
	 * `turn_end`.
	 */
	private replayPrompts = new Map<
		string,
		{ current: string | null; inUser: boolean }
	>();
	/** The prompt the last load gave an open turn, per session. */
	private openTurnPrompts = new Map<string, string>();
	/**
	 * b3 and I491, on an attached client's handler: the parent registry's
	 * open turn for the attached session, read when a load-mode load
	 * settles or when an adopt-mode queue is delivered.
	 */
	private openTurnSource:
		| (() => { turnId: string; startedAt: number } | null)
		| null = null;

	constructor(
		private permissionManager: PermissionManager,
		private terminalManager: TerminalManager,
		private getWorkingDirectory: () => string,
		private getCurrentSessionId: () => string | null,
		private logger: Logger,
		/** Kiro V3: the shell this client's terminals use (S5). */
		private getShellType: () => string = () => "unknown",
		/** Agent-Spawned Sessions: track Kiro V3 session facts (b1). */
		private isKiroV3: () => boolean = () => false,
		/**
		 * [[Helper adapter architecture]] § Connection fact: the running
		 * launch's adapter links a helper only after its first updates and
		 * requests arrive (Kiro V3), so traffic for an ID that isn't linked
		 * yet is held. Read per item, so a respawn or agent switch follows it.
		 */
		private holdsUnlinkedTraffic: () => boolean = () => false,
		/**
		 * b3 §1 Terminals: makes a linked helper's own terminal manager.
		 * Without one, a helper's terminals use this client's manager.
		 */
		private createHelperTerminals: (() => TerminalManager) | null = null,
		/**
		 * b3 §6: the helper limit (`null` is Unlimited) and the pending-request
		 * fact for the working count, from the client that owns the process
		 * (its manager OR an open helper tab's). Without one there is no
		 * limit and only this handler's manager counts.
		 */
		private helperLimit:
			| (() => { limit: number | null; pendingFor: (sessionId: string) => boolean })
			| null = null,
	) {
		// b3 §12: a held request opening or settling in this manager is a
		// fact a helper's tray row reads.
		this.permissionManager.onPendingChange?.((sessionId) => {
			if (isLinked(this.helperRegistry, sessionId)) this.emitHelperRows();
		});
	}

	// ====================================================================
	// Agent-Spawned Sessions (slice (b), PR b1): facts only
	// ====================================================================

	/**
	 * b3 delta-2: names a helper in its tab-less approval line ("Helper
	 * ‹title› wants to: …"). Set by the panel that owns this process, from
	 * the title rule over saved records, so `acp/` reads no records. With
	 * none set, the registry title, else the short ID.
	 */
	private helperTitleResolver:
		| ((sessionId: string, engineTitle: string | null) => string)
		| null = null;

	setHelperTitleResolver(
		resolver: ((sessionId: string, engineTitle: string | null) => string) | null,
	): void {
		this.helperTitleResolver = resolver;
	}

	/** Read-only view for tests and b2 consumers. */
	getHelperRegistry(): HelperRegistry {
		return this.helperRegistry;
	}

	/**
	 * [[Helper adapter architecture]] § Reading traits: a linked helper's
	 * traits, written by its adapter at link; null for an ID that isn't linked.
	 */
	getHelperTraits(sessionId: string): HelperTraits | null {
		return helperTraitsOf(this.helperRegistry, sessionId);
	}

	/** I504: a helper's name by the title rule, for a joined chat's moved row. */
	helperTitleFor(id: string): string {
		return this.helperTitle(id);
	}

	/** A helper's name: the panel's title rule, else the engine title, else the short ID. */
	private helperTitle(id: string): string {
		const engineTitle = this.helperRegistry.sessions[id]?.title?.trim() || null;
		return (
			this.helperTitleResolver?.(id, engineTitle)?.trim() ||
			engineTitle ||
			shortSessionId(id)
		);
	}

	/**
	 * I415 fix (a) §3: `chatSessionId`'s helpers that ended a turn it started
	 * without messaging it, not yet told to its agent.
	 */
	helperNoReplies(chatSessionId: string): NoReplyEntry[] {
		return listNoReplies(this.helperRegistry, chatSessionId, (id) => this.helperTitle(id));
	}

	/** I415 fix (a) §3: a prompt naming these entries reached the agent. */
	markNoRepliesNoted(entries: readonly NoReplyEntry[]): void {
		this.setRegistry(markNoRepliesNoted(this.helperRegistry, entries));
	}

	getPendingQueue(): PendingQueue<QueuedPayload> {
		return this.pendingQueue;
	}

	/**
	 * I420 part 1 §1: this process keeps session `sessionId` for a closed
	 * chat: a §8 working entry or queued items for it, and it isn't a linked
	 * helper. `lastArrivedAt` is the newest queued item's arrival, else the
	 * open turn's start, else 0.
	 */
	keepsSession(sessionId: string): { openTurn: boolean; lastArrivedAt: number } | null {
		if (isLinked(this.helperRegistry, sessionId)) return null;
		const queued = this.pendingQueue.items[sessionId] ?? [];
		if (!this.workingHere.has(sessionId) && queued.length === 0) return null;
		const tracked = this.helperRegistry.sessions[sessionId];
		let lastArrivedAt = 0;
		for (const it of queued) {
			const at = (it.payload as { arrivedAt?: number }).arrivedAt ?? 0;
			if (at > lastArrivedAt) lastArrivedAt = at;
		}
		if (lastArrivedAt === 0) lastArrivedAt = tracked?.turnStartedAt ?? 0;
		return { openTurn: tracked?.currentTurnId != null, lastArrivedAt };
	}

	/** Register a listener for helper-session events. Returns an unsubscribe fn. */
	onHelperEvent(callback: (event: HelperEvent) => void): () => void {
		this.helperListeners.add(callback);
		return () => this.helperListeners.delete(callback);
	}

	/** §8: listen for unowned sessions that start a turn. Returns an unsubscribe fn. */
	onUnownedWorking(callback: (event: UnownedWorkingEvent) => void): () => void {
		this.unownedListeners.add(callback);
		return () => this.unownedListeners.delete(callback);
	}

	/** §8: fires when a working row gains or loses its Stop. */
	onWorkingHereChange(callback: () => void): () => void {
		this.workingHereListeners.add(callback);
		return () => this.workingHereListeners.delete(callback);
	}

	/** §8: the Stop a working row offers, or null once it is gone. */
	getWorkingHereStop(rowId: string): WorkingHereStop | null {
		for (const [sessionId, e] of this.workingHere) {
			if (e.rowId === rowId && e.stoppable) return { sessionId, label: e.label };
		}
		return null;
	}

	/**
	 * I500: working row `rowId` belongs to a turn still open on this process
	 * (with its Stop, or while a joined tab holds it).
	 */
	isWorkingRowLive(rowId: string): boolean {
		for (const e of this.workingHere.values()) {
			if (e.rowId === rowId) return true;
		}
		return false;
	}

	/**
	 * I500: tell the row's tab how the row's turn ended (once: the caller
	 * clears or forgets the row next).
	 */
	private emitWorkingEnded(sessionId: string, ended: WorkingEndKind): void {
		const entry = this.workingHere.get(sessionId);
		if (!entry || entry.rowId === null || !entry.hostSessionId) return;
		this.emitSessionUpdate({
			type: "session_working_ended",
			sessionId: entry.hostSessionId,
			workingSessionId: sessionId,
			rowId: entry.rowId,
			ended,
		});
	}

	/** §8: the session's working row still offers its Stop. */
	isWorkingHereStoppable(sessionId: string): boolean {
		return this.workingHere.get(sessionId)?.stoppable === true;
	}

	private emitWorkingHere(): void {
		for (const listener of this.workingHereListeners) listener();
	}

	/**
	 * §8, at once or when the last open spawn closes: attach a tab that
	 * holds the session (the view's listener starts that attach in the same
	 * call, so the route is expected when it returns), else write the
	 * working row with its Stop. A later `turn_start` for a session attached
	 * by §8 adds nothing; a session shown with a row is forgotten at its
	 * turn's `turn_end`, so its next turn is checked again (I420).
	 */
	private showUnowned(sessionId: string): void {
		if (this.workingHere.has(sessionId) || this.routes.has(sessionId)) return;
		const title = this.helperRegistry.sessions[sessionId]?.title?.trim() || null;
		const entry = {
			rowId: null as string | null,
			stoppable: false,
			label: title ?? shortSessionId(sessionId),
		};
		this.workingHere.set(sessionId, entry);
		this.logger.log("unownedSessionWorking:", { id: sessionId });
		for (const listener of this.unownedListeners) listener({ sessionId, title });
		if (this.routes.has(sessionId) || this.expectedRoutes.has(sessionId)) return;
		this.settleUnshown(sessionId);
	}

	/**
	 * §8: a shown session no tab holds now and that has no row yet: write
	 * its row while its turn is open; otherwise forget it, so its next
	 * `turn_start` shows it again (code review r2 M1).
	 */
	private settleUnshown(sessionId: string): void {
		const entry = this.workingHere.get(sessionId);
		if (!entry || entry.rowId !== null) return;
		if (!this.writeWorkingRow(sessionId)) this.workingHere.delete(sessionId);
	}

	/**
	 * §8: a tab attached by §8 let its route go (its tab closed, or New
	 * chat there dropped it). The session may still work on this process,
	 * so it gets the working row here, or is forgotten between turns.
	 */
	routeReleased(sessionId: string): void {
		if (isLinked(this.helperRegistry, sessionId) || this.routes.has(sessionId)) return;
		// I420 part 1 §3: a row the joined tab took the Stop from gets it back
		// while the turn still runs here.
		const entry = this.workingHere.get(sessionId);
		if (
			entry &&
			entry.rowId !== null &&
			!entry.stoppable &&
			this.helperRegistry.sessions[sessionId]?.currentTurnId != null
		) {
			entry.stoppable = true;
			this.emitWorkingHere();
			return;
		}
		this.settleUnshown(sessionId);
	}

	/**
	 * §8: a tab attached by §8 dropped the session and stopped its turn
	 * (New chat or agent switch there, "This stops it."): write no row,
	 * forget it, so a later turn on this process shows it again.
	 */
	routeDropped(sessionId: string): void {
		if (isLinked(this.helperRegistry, sessionId) || this.routes.has(sessionId)) return;
		if (this.workingHere.get(sessionId)?.rowId === null) {
			this.workingHere.delete(sessionId);
		}
	}

	/**
	 * §8: write the working row for a shown session that has none yet, while
	 * its turn is still open (no row for a turn that already ended).
	 */
	private writeWorkingRow(sessionId: string): boolean {
		const entry = this.workingHere.get(sessionId);
		if (!entry || entry.rowId !== null) return false;
		if (this.helperRegistry.sessions[sessionId]?.currentTurnId == null) return false;
		const current = this.getCurrentSessionId();
		if (current === null) return false;
		const title = this.helperRegistry.sessions[sessionId]?.title?.trim() || null;
		entry.label = title ?? shortSessionId(sessionId);
		entry.rowId = `working-here-${crypto.randomUUID()}`;
		entry.stoppable = true;
		entry.hostSessionId = current;
		this.emitSessionUpdate({
			type: "session_working_here",
			sessionId: current,
			workingSessionId: sessionId,
			title,
			rowId: entry.rowId,
		});
		this.emitWorkingHere();
		return true;
	}

	/**
	 * Listen for a helper's roster facts (§2 Label and Marking): fires when
	 * a `_kiro/sessions/changed` row changes its title or reported status.
	 * The facts never join a transcript. Returns an unsubscribe fn.
	 */
	onHelperInfo(helperId: string, callback: (info: HelperInfo) => void): () => void {
		let set = this.helperInfoListeners.get(helperId);
		if (!set) {
			set = new Set();
			this.helperInfoListeners.set(helperId, set);
		}
		set.add(callback);
		return () => {
			const current = this.helperInfoListeners.get(helperId);
			current?.delete(callback);
			if (current?.size === 0) this.helperInfoListeners.delete(helperId);
		};
	}

	/** A session's roster title and reported status, or null when untracked. */
	getHelperInfo(sessionId: string): HelperInfo | null {
		const s = this.helperRegistry.sessions[sessionId];
		if (!s) return null;
		return { title: s.title ?? null, reportedStatus: s.reportedStatus ?? null };
	}

	/** Record the tab that holds a linked helper (§1, §5: null when none). */
	setHelperTab(helperId: string, tabId: string | null): void {
		this.helperRegistry = setHelperTab(this.helperRegistry, helperId, tabId);
	}

	/**
	 * b3 §12: fires when a fact a Helpers tray row reads changes (a link, a
	 * marker, a held request, a title, `lastActivity`), at most once per
	 * update. Returns an unsubscribe fn.
	 */
	onHelperRowsChange(callback: () => void): () => void {
		this.helperRowsListeners.add(callback);
		return () => this.helperRowsListeners.delete(callback);
	}

	private emitHelperRows(): void {
		for (const listener of [...this.helperRowsListeners]) listener();
	}

	/**
	 * Replace the registry, telling the tray when a linked helper's row
	 * facts changed. A streaming chunk never changes the registry, so it
	 * costs one identity check.
	 */
	private setRegistry(next: HelperRegistry): void {
		const prev = this.helperRegistry;
		if (next === prev) return;
		this.helperRegistry = next;
		for (const [id, s] of Object.entries(next.sessions)) {
			if (s.parentSessionId === undefined) continue;
			const before = prev.sessions[id];
			if (before === s) continue;
			if (!before || rowFactsChanged(before, s)) {
				this.emitHelperRows();
				return;
			}
		}
	}

	/**
	 * b3 §1: a linked helper no tab holds or is attaching. Its items reach
	 * no tab; its approvals go to this client's manager.
	 */
	isTabless(helperId: string): boolean {
		return (
			isLinked(this.helperRegistry, helperId) &&
			!this.routes.has(helperId) &&
			!this.expectedRoutes.has(helperId)
		);
	}

	/**
	 * A tab is attaching in place for `helperId` (b2 §1): keep its items in
	 * the pending queue until the route is added.
	 */
	expectRoute(helperId: string): void {
		this.expectedRoutes.add(helperId);
	}

	/**
	 * The attach ended. With no route, the helper is tab-less and its queue
	 * is drained (§1 step 2).
	 */
	cancelExpectedRoute(helperId: string): void {
		if (!this.expectedRoutes.delete(helperId)) return;
		if (this.isTabless(helperId)) this.drainToTabless(helperId);
		// §8: a holder attach that ended with no route leaves the session
		// working here unseen; write its working row now.
		else if (!this.routes.has(helperId)) this.settleUnshown(helperId);
	}

	/**
	 * §1 step 2: discard the pending queue for a tab-less helper, apart from
	 * approvals, which go to this client's manager in arrival order; one
	 * already answered `cancelled` is shown with `addSettled`.
	 */
	private drainToTabless(helperId: string): void {
		const taken = takePending(this.pendingQueue, helperId);
		this.pendingQueue = taken.queue;
		for (const item of taken.items) {
			if (item.kind !== "approval") continue;
			const a = item.payload as QueuedApproval;
			const joined = this.joinedChatFor(helperId);
			const manager = joined ? joined.route : this;
			const display = this.tablessDisplay(a.params, joined?.chatId);
			if (item.settled) {
				manager.permissionManager.addSettled(a.params, "cancelled", display);
			} else {
				void manager.permissionManager.request(a.params, display).then(a.resolve);
			}
		}
	}

	/**
	 * Where a tab-less helper's request shows (§1): this tab, labelled, or
	 * with `chatId` the joined chat that started it (I504).
	 */
	private tablessDisplay(
		params: acp.RequestPermissionRequest,
		chatId?: string,
	): { sessionId: string; title: string } | undefined {
		const sessionId = chatId ?? this.getCurrentSessionId();
		if (sessionId === null) return undefined;
		const title = this.helperTitle(params.sessionId);
		return {
			sessionId,
			title: t("helperSessions.helperAsks", {
				title,
				tool: params.toolCall?.title ?? "",
			}),
		};
	}

	/**
	 * I504: the chat that started a tab-less helper, when that chat joined
	 * this process (§8) and can take its requests. Follows
	 * `parentSessionId` while the ID is a linked helper (as the Helpers
	 * list's owner walk does); the last ID is the chat. A route for an
	 * unlinked ID is a §8 join. Null for this tab's own chat, a chat with
	 * no route, or one whose attach in place is still in progress.
	 */
	private joinedChatFor(helperId: string): { chatId: string; route: AcpHandler } | null {
		const seen = new Set<string>();
		let id = helperId;
		while (isLinked(this.helperRegistry, id) && !seen.has(id)) {
			seen.add(id);
			id = this.helperRegistry.sessions[id]?.parentSessionId ?? "";
		}
		if (!id || id === this.getCurrentSessionId() || isLinked(this.helperRegistry, id)) {
			return null;
		}
		const route = this.routes.get(id);
		if (!route || !route.acceptsHelperRequests()) return null;
		return { chatId: id, route };
	}

	/** I504: not mid attach in place, so a moved or routed request can show here. */
	acceptsHelperRequests(): boolean {
		return this.adopt?.attaching !== true;
	}

	/**
	 * I492: give a non-current session (a §8 session) its own manager here,
	 * so its commands belong to this process, not to a tab that joins it.
	 * Does nothing without a factory or when it already has one.
	 */
	ensureSessionTerminals(sessionId: string): void {
		if (!this.createHelperTerminals || this.helperTerminals.has(sessionId)) return;
		this.helperTerminals.set(sessionId, this.createHelperTerminals());
	}

	/** b3 §1 Terminals: the session's own terminal manager, if it has one. */
	getHelperTerminals(helperId: string): TerminalManager | undefined {
		return this.helperTerminals.get(helperId);
	}

	/** True when any non-current session's manager has a live terminal (I209). */
	hasLiveHelperTerminals(): boolean {
		for (const m of this.helperTerminals.values()) {
			if (m.hasLiveTerminals()) return true;
		}
		return false;
	}

	/** The helper or §8 session was stopped: kill its terminals (§1 Terminals). */
	killHelperTerminals(helperId: string): void {
		this.helperTerminals.get(helperId)?.killAllTerminals();
	}

	/**
	 * b3 §1 Terminals, on an attached helper's handler: use the helper's
	 * lent manager (or this client's own again when handed back).
	 */
	setTerminalManager(manager: TerminalManager): void {
		this.terminalManager = manager;
	}

	/** b3 §2 step 5 and I491: where an attached load, or an adopt delivery, reads its open turn. */
	setOpenTurnSource(
		source: (() => { turnId: string; startedAt: number } | null) | null,
	): void {
		this.openTurnSource = source;
	}

	/** The open turn's prompt the last load of `sessionId` found, then forget it. */
	takeOpenTurnPromptId(sessionId: string): string | undefined {
		const id = this.openTurnPrompts.get(sessionId);
		this.openTurnPrompts.delete(sessionId);
		return id;
	}

	/**
	 * b3 §5: requests a closing helper tab held move here, shown as a
	 * tab-less helper's are, in their order and with their resolvers.
	 */
	adoptHelperRequests(entries: readonly MovedPermission[]): void {
		for (const entry of entries) {
			// I504: a joined chat's helper's request goes to that chat.
			const joined = this.joinedChatFor(entry.params.sessionId);
			const manager = joined ? joined.route : this;
			const display = this.tablessDisplay(entry.params, joined?.chatId) ?? {
				sessionId: entry.params.sessionId,
			};
			manager.permissionManager.adoptPending([entry], display);
		}
	}

	/**
	 * b3 §5, on a helper's handler: take the approvals its adopt queue still
	 * holds unanswered, so a release moves them instead of answering them.
	 */
	takeAdoptApprovals(): MovedPermission[] {
		const q = this.adopt;
		if (!q) return [];
		const out: MovedPermission[] = [];
		q.items = q.items.filter((item) => {
			if (item.kind !== "approval" || item.settled) return true;
			out.push({ params: item.params, resolve: item.resolve, arrivedAt: item.arrivedAt });
			return false;
		});
		return out;
	}

	/** b3 §12 Stop: the helper's coming `turn_end` is a user stop in its open tab. */
	reportHelperStop(helperId: string): void {
		this.routes.get(helperId)?.reportStop(helperId);
	}

	// ---------------------------------------------------------------- routes

	/**
	 * Route a session's items to a helper's handler. Items the pending queue
	 * holds for it move there in arrival order.
	 */
	addRoute(sessionId: string, route: AcpHandler): void {
		this.routes.set(sessionId, route);
		const taken = takePending(this.pendingQueue, sessionId);
		this.pendingQueue = taken.queue;
		route.acceptQueued(taken.items, taken.dropped);
		this.workingRowRouted(sessionId);
	}

	/**
	 * I420 part 1 §3: an unlinked session gained a route (a reopened chat
	 * joined). Its working row loses its Stop, which the joined tab now
	 * shows; a session with no entry gets an empty one, as a §8 holder
	 * attach has, so a release mid-turn later writes a row.
	 */
	private workingRowRouted(sessionId: string): void {
		if (isLinked(this.helperRegistry, sessionId)) return;
		const entry = this.workingHere.get(sessionId);
		if (!entry) {
			const title = this.helperRegistry.sessions[sessionId]?.title?.trim() || null;
			this.workingHere.set(sessionId, {
				rowId: null,
				stoppable: false,
				label: title ?? shortSessionId(sessionId),
			});
			return;
		}
		if (entry.stoppable) {
			entry.stoppable = false;
			this.emitWorkingHere();
		}
	}

	/** Remove a route, only when it belongs to the given handler. */
	removeRoute(sessionId: string, route: AcpHandler): void {
		if (this.routes.get(sessionId) === route) this.routes.delete(sessionId);
	}

	hasRoute(sessionId: string): boolean {
		return this.routes.has(sessionId);
	}

	// ------------------------------------------- a helper's own handler (b2)

	/**
	 * Hold every item for `helperId` until {@link deliverAdoptQueue}. With
	 * `attaching`, approvals wait here too (a holder's process is being torn
	 * down, §1); otherwise they reach this handler's manager at once and only
	 * their rows wait.
	 */
	beginAdoptQueue(helperId: string, opts: { attaching: boolean }): void {
		this.adopt = {
			helperId,
			attaching: opts.attaching,
			items: [],
			dropped: 0,
		};
	}

	/** The attach completed: later approvals go to the manager at once. */
	finishAttach(): void {
		if (this.adopt) this.adopt.attaching = false;
	}

	isAdoptQueueing(): boolean {
		return this.adopt !== null;
	}

	/**
	 * §2 Adopt: the helper's config options from its latest queued
	 * `config_option_update`, or undefined when none is queued.
	 */
	adoptConfigOptions(): SessionConfigOption[] | undefined {
		const items = this.adopt?.items ?? [];
		for (let i = items.length - 1; i >= 0; i--) {
			const item = items[i];
			if (
				item?.kind === "update" &&
				item.params.update.sessionUpdate === "config_option_update"
			) {
				return AcpTypeConverter.toSessionConfigOptions(
					item.params.update.configOptions,
				);
			}
		}
		return undefined;
	}

	/**
	 * Deliver the held items in order (§2 Adopt) and go live. A waiting
	 * approval is handed to the manager just before its row; one already
	 * answered `cancelled` is shown once with `addSettled` and never asked.
	 * Returns how many items the pending queue's cap dropped.
	 */
	deliverAdoptQueue(): { dropped: number } {
		const q = this.adopt;
		if (!q) return { dropped: 0 };
		this.adopt = null;
		for (const item of q.items) {
			switch (item.kind) {
				case "update":
					this.deliverUpdate(item.params, item.arrivedAt);
					break;
				case "notify":
					this.deliverNotify(item.params, item.arrivedAt);
					break;
				case "approval":
					if (item.settled) {
						this.permissionManager.addSettled(item.params, "cancelled");
					} else {
						void this.permissionManager
							.request(item.params)
							.then(item.resolve);
					}
					break;
				case "row":
					this.emitSessionUpdate(item.update);
					break;
			}
		}
		// I491: after the queue (an adopt fed before an older turn's queued
		// turn_start would be superseded by it), adopt the turn the parent's
		// registry still shows open. A no-op when the queue started it.
		if (q.helperId === this.getCurrentSessionId()) {
			const open = this.openTurnSource?.() ?? null;
			if (open) {
				this.feedEngineTurn(q.helperId, {
					kind: "adopt_open",
					turnId: open.turnId,
					startedAt: open.startedAt,
				});
			}
		}
		return { dropped: q.dropped };
	}

	/**
	 * Detach: answer the waiting approvals `cancelled` and drop the held
	 * items without showing them.
	 */
	dropAdoptQueue(): void {
		const q = this.adopt;
		this.adopt = null;
		if (!q) return;
		for (const item of q.items) {
			if (item.kind === "approval" && !item.settled) item.resolve(CANCELLED);
		}
	}

	/** The parent's live forwarding of one routed `session/update`. */
	routedSessionUpdate(params: acp.SessionNotification, arrivedAt: number): void {
		if (this.adopt) {
			this.adopt.items.push({ kind: "update", params, arrivedAt });
			return;
		}
		this.deliverUpdate(params);
	}

	/** The parent's live forwarding of one routed notify. */
	routedNotify(params: KiroSessionNotifyParams, arrivedAt: number): void {
		if (this.adopt) {
			this.adopt.items.push({ kind: "notify", params, arrivedAt });
			return;
		}
		this.deliverNotify(params);
	}

	/** The parent's forwarding of a routed approval request. */
	routedRequestPermission(
		params: acp.RequestPermissionRequest,
		arrivedAt: number,
	): Promise<PermissionAnswer> {
		const q = this.adopt;
		if (q?.attaching) {
			return new Promise((resolve) => {
				q.items.push({ kind: "approval", params, arrivedAt, resolve, settled: false });
			});
		}
		return this.permissionManager.request(params);
	}

	/** Items moved from the parent's pending queue when the route is added. */
	private acceptQueued(
		items: readonly PendingItem<QueuedPayload>[],
		dropped: number,
	): void {
		if (this.adopt) this.adopt.dropped += dropped;
		for (const item of items) {
			const p = item.payload;
			if (item.kind === "approval") {
				const a = p as QueuedApproval;
				if (this.adopt) {
					this.adopt.items.push({
						kind: "approval",
						params: a.params,
						arrivedAt: a.arrivedAt,
						resolve: a.resolve,
						settled: item.settled === true,
					});
				} else if (item.settled) {
					this.permissionManager.addSettled(a.params, "cancelled");
				} else {
					void this.permissionManager.request(a.params).then(a.resolve);
				}
			} else if (item.kind === "notify") {
				const n = p as { params: KiroSessionNotifyParams; arrivedAt: number };
				if (this.adopt) {
					this.adopt.items.push({ kind: "notify", ...n });
				} else {
					this.deliverNotify(n.params, n.arrivedAt);
				}
			} else {
				const u = p as { params: acp.SessionNotification; arrivedAt: number };
				if (this.adopt) {
					this.adopt.items.push({ kind: "update", ...u });
				} else {
					this.deliverUpdate(u.params, u.arrivedAt);
				}
			}
		}
	}

	/**
	 * An approval can't outlive its turn (§1 Working): settle this session's
	 * requests in this handler's manager and in its adopt queue.
	 */
	settleApprovalsFor(sessionId: string): void {
		this.permissionManager.cancelForSession(sessionId);
		for (const item of this.adopt?.items ?? []) {
			if (
				item.kind === "approval" &&
				!item.settled &&
				item.params.sessionId === sessionId
			) {
				item.settled = true;
				item.resolve(CANCELLED);
			}
		}
	}

	getEngineTurnState(sessionId: string): EngineTurnState {
		return this.engineTurns.get(sessionId) ?? INITIAL_ENGINE_TURN_STATE;
	}

	/**
	 * Called by AcpClient around each `session/prompt` (§3 rule 2–3). Returns
	 * the settle callback, bound to this process generation: a prompt from a
	 * killed process settling late changes nothing.
	 */
	reportPromptStart(sessionId: string): () => void {
		this.feedEngineTurn(sessionId, { kind: "prompt_start" });
		const generation = this.trackingGeneration;
		let settled = false;
		return () => {
			if (settled || generation !== this.trackingGeneration) return;
			settled = true;
			this.feedEngineTurn(sessionId, { kind: "prompt_settle" });
		};
	}

	/**
	 * The process ended (every agent): every open turn ends and no per-process
	 * state carries over — replay counts, load windows, the helper registry,
	 * the pending queue and held turn_starts. Bumps the process generation.
	 */
	resetProcessTracking(cause: TeardownCause = "ended-by-plugin"): boolean {
		this.replayCounts.clear();
		this.replayPrompts.clear();
		this.openTurnPrompts.clear();
		// I478: this tab gets a `process_ended` row from `endSyntheticTurn`
		// only when its own session's live engine turn ends with `exited`.
		const own = this.getCurrentSessionId();
		let ownProcessEndedRowWritten = false;
		for (const id of [...this.engineTurns.keys()]) {
			const ended = this.feedEngineTurn(id, { kind: "teardown", cause });
			if (ended && cause === "exited" && id === own) {
				ownProcessEndedRowWritten = true;
			}
		}
		this.engineTurns.clear();
		this.loadsOutstanding.clear();
		this.trackingGeneration++;
		const hadHelpers = Object.keys(this.helperRegistry.sessions).length > 0;
		// I500: a row whose turn was still open says the process ended under it
		// (an entry with a row always has an open turn).
		for (const sessionId of this.workingHere.keys()) {
			this.emitWorkingEnded(sessionId, "process_ended");
		}
		// [[Claude Code Helpers]] §3: the mirrored children's open calls end.
		this.emitCallsEnded(
			this.mirroredChildren(),
			cause === "ended-by-plugin" ? "stopped" : "open",
		);
		this.helperRegistry = EMPTY_HELPER_REGISTRY;
		this.childHistories.clearAll();
		this.expectedRoutes.clear();
		for (const m of this.helperTerminals.values()) m.killAllTerminals();
		this.helperTerminals.clear();
		if (hadHelpers) this.emitHelperRows();
		// Nobody can answer a dead process's queued approvals.
		for (const id of this.pendingQueue.order) {
			for (const item of this.pendingQueue.items[id] ?? []) {
				if (item.kind === "approval" && !item.settled) {
					(item.payload as QueuedApproval).resolve(CANCELLED);
				}
			}
		}
		this.pendingQueue = EMPTY_PENDING_QUEUE as PendingQueue<QueuedPayload>;
		this.heldTurnStarts.clear();
		// §8: no row's Stop outlives the process it would cancel on.
		if (this.workingHere.size > 0) {
			this.workingHere.clear();
			this.emitWorkingHere();
		}
		// [[Pending approvals when a chat clears]] §1: after this reset's own
		// emits, which a retiring session's tab must not receive.
		this.clearRetiring();
		return ownProcessEndedRowWritten;
	}

	/** `session/cancel` for a session this client follows (§3: `stop`). */
	reportStop(sessionId: string): void {
		this.feedEngineTurn(sessionId, { kind: "stop" });
	}

	/**
	 * A session ended on a live process (`session/close`, §3: `teardown`):
	 * its synthetic turn ends with the cause and its turn state is dropped.
	 */
	reportTeardown(sessionId: string, cause: TeardownCause): void {
		this.feedEngineTurn(sessionId, { kind: "teardown", cause });
		this.engineTurns.delete(sessionId);
	}

	/**
	 * Run the turn resolver for one session and emit its effects to the
	 * tab as `engine_turn_effect` updates (§3 Reaching the tab).
	 */
	/** Returns whether an `end` effect was emitted (I478). */
	private feedEngineTurn(sessionId: string, input: EngineTurnInput): boolean {
		// [[Helper adapter architecture]]: no agent gate. Turn inputs come only
		// from `feedKiroMarker` (and, with slice 2, the mirror feed); without
		// them no turn goes live, so the reducer emits nothing.
		const prev = this.engineTurns.get(sessionId) ?? INITIAL_ENGINE_TURN_STATE;
		const { state, effects } = reduceEngineTurn(prev, input);
		this.engineTurns.set(sessionId, state);
		for (const e of effects) {
			const update: EngineTurnEffectUpdate = {
				type: "engine_turn_effect",
				sessionId,
				effect: e.kind,
				turnId: e.turnId,
				...(e.kind === "start" && e.adopt
					? {
							startedAt: e.adopt.startedAt,
							...(e.adopt.promptId ? { promptId: e.adopt.promptId } : {}),
							...(e.adopt.noAnchor ? { noAnchor: true } : {}),
						}
					: {}),
				...(e.kind === "end"
					? {
							cause: e.cause,
							...(e.stopKind ? { stopKind: e.stopKind } : {}),
							...(e.teardownCause ? { teardownCause: e.teardownCause } : {}),
							...(e.unobserved ? { unobserved: true } : {}),
						}
					: {}),
				...(e.kind === "anchor"
					? {
							...(e.promptId ? { promptId: e.promptId } : {}),
							...(e.noteSentAt !== undefined ? { noteSentAt: e.noteSentAt } : {}),
						}
					: {}),
			};
			this.emitSessionUpdate(update);
		}
		return effects.some((e) => e.kind === "end");
	}

	/**
	 * The connection's owned set (§1): this client's session, its linked
	 * helpers, and sessions of tabs attached to it by §8 (a route that isn't
	 * a linked helper's).
	 */
	private isOwned(sessionId: string): boolean {
		return (
			sessionId === this.getCurrentSessionId() ||
			isLinked(this.helperRegistry, sessionId) ||
			this.routes.has(sessionId)
		);
	}

	/**
	 * Link a helper and tell the view (§1). A listener that attaches the
	 * helper's client adds its route in the same call, and the ID's queued
	 * items move there; with no route they keep waiting in the pending queue.
	 */
	private link(
		helperId: string,
		parentSessionId: string,
		reserved: boolean,
		traits: Readonly<HelperTraits>,
	): void {
		if (isLinked(this.helperRegistry, helperId)) return;
		this.setRegistry(
			linkHelper(this.helperRegistry, helperId, parentSessionId, Date.now(), traits),
		);
		this.heldTurnStarts.delete(helperId);
		// § Rule: only a `load` helper runs its own commands; a `mirror`
		// helper's requests use this tab's manager.
		if (
			traits.transcript === "load" &&
			this.createHelperTerminals &&
			!this.helperTerminals.has(helperId)
		) {
			this.helperTerminals.set(helperId, this.createHelperTerminals());
		}
		const event: HelperEvent = {
			kind: "linked",
			helperId,
			parentSessionId,
			title: this.helperRegistry.sessions[helperId]?.title ?? null,
			firstRowNamedParent: firstRowNamedParent(
				this.helperRegistry,
				helperId,
				parentSessionId,
			),
		};
		this.logger.log("helperLinked:", {
			helperId,
			parentSessionId,
			queued: this.pendingQueue.items[helperId]?.length ?? 0,
		});
		for (const listener of this.helperListeners) listener(event);
		// b3 §1: no tab took the helper (no route, no attach in progress).
		if (this.isTabless(helperId)) this.drainToTabless(helperId);
		// b3 §6 Assumption: a new helper that linked with no reservation
		// (Kiro skipped the ask) still links and gets its tray row; the parent
		// is told when that puts the count over the limit.
		if (!reserved && !event.firstRowNamedParent) {
			this.noteUnaskedSpawn(helperId, parentSessionId);
		}
	}

	/**
	 * The §6 count facts: working helpers and reserved spawns, or null when
	 * there is no limit (Unlimited, or no limit port), so nothing is counted.
	 */
	private spawnCount(): {
		limit: number;
		working: number;
		reserved: number;
		pendingFor: (id: string) => boolean;
	} | null {
		const facts = this.helperLimit?.();
		if (!facts || facts.limit === null) return null;
		return {
			limit: facts.limit,
			working: countWorkingHelpers(this.helperRegistry, facts.pendingFor),
			reserved: openSpawnCount(this.helperRegistry),
			pendingFor: facts.pendingFor,
		};
	}

	private noteUnaskedSpawn(helperId: string, parentSessionId: string): void {
		const c = this.spawnCount();
		if (!c) return;
		const counted = isWorking(this.helperRegistry, helperId, c.pendingFor(helperId));
		const count = c.working + c.reserved + (counted ? 0 : 1);
		if (count <= c.limit) return;
		this.logger.log("helperLinkedUnasked:", { helperId, parentSessionId, count });
		this.emitSpawnNote(parentSessionId, "unasked", count);
	}

	/**
	 * A §6 row for the tab that shows `sessionId`'s approvals: a routed
	 * helper's own tab, else this tab (its own session, or a tab-less
	 * helper's parent).
	 */
	private emitSpawnNote(
		sessionId: string,
		note: "limit_rejected" | "unasked",
		count: number,
	): void {
		const current = this.getCurrentSessionId();
		const route = sessionId !== current ? this.routes.get(sessionId) : undefined;
		if (route) {
			route.routedRow({ type: "helper_spawn_note", sessionId, note, count });
			return;
		}
		// I504: a tab-less helper's note goes to the joined chat that started it.
		const joined = this.isTabless(sessionId) ? this.joinedChatFor(sessionId) : null;
		if (joined) {
			joined.route.routedRow({ type: "helper_spawn_note", sessionId: joined.chatId, note, count });
			return;
		}
		if (current === null) return;
		this.emitSessionUpdate({ type: "helper_spawn_note", sessionId: current, note, count });
	}

	/**
	 * I415 fix (a): a helper ended a turn its parent started without
	 * messaging it. The row goes only to a tab that shows the parent (this
	 * tab, or the parent's route), never to the current tab as a fall-back.
	 */
	private emitNoReply(
		helperId: string,
		ended: { parentSessionId: string; reason: string },
		arrivedAt: number,
	): void {
		// Delta 1: a reason outside the known set is shown as a plain end.
		// Logged in debug mode only (Logger.log), so a maintainer tracing a
		// new value can give it a case of its own; users see nothing.
		if (toEngineStopKind(ended.reason) === "unknown") {
			this.logger.log("helperNoReplyUnknownReason:", { helperId, reason: ended.reason });
		}
		const parent = ended.parentSessionId;
		const update: SessionUpdate = {
			type: "helper_no_reply",
			sessionId: parent,
			helperSessionId: helperId,
			stopReason: ended.reason,
			arrivedAt,
		};
		if (parent === this.getCurrentSessionId()) {
			this.emitSessionUpdate(update);
			return;
		}
		const route = this.routes.get(parent);
		if (route) {
			route.routedRow(update);
			return;
		}
		this.logger.log("helperNoReplyUnshown:", { helperId, parent });
	}

	/** A row the parent writes into this routed helper's tab, in order. */
	routedRow(update: SessionUpdate): void {
		if (this.adopt) {
			this.adopt.items.push({ kind: "row", update });
			return;
		}
		this.emitSessionUpdate(update);
	}

	/** Whether a request routed here is answered at once by Auto-allow. */
	answersAutomatically(): boolean {
		return this.permissionManager.getAutoAllow?.() === true;
	}

	/** Add an item to the pending queue, answering any approval the cap evicts. */
	private enqueue(id: string, item: PendingItem<QueuedPayload>): void {
		const r = enqueuePending(this.pendingQueue, id, item);
		this.pendingQueue = r.queue;
		for (const it of r.cancelApprovals) {
			(it.payload as QueuedApproval).resolve(CANCELLED);
		}
	}

	/**
	 * Settle a session's approvals wherever they wait (§1 Working): this
	 * client's manager, every routed helper's manager and adopt queue, and
	 * the pending queue.
	 */
	private settleApprovalsEverywhere(sessionId: string): void {
		this.settleApprovalsFor(sessionId);
		for (const route of new Set(this.routes.values())) {
			route.settleApprovalsFor(sessionId);
		}
		const s = settlePendingApprovals(this.pendingQueue, sessionId);
		this.pendingQueue = s.queue;
		for (const it of s.cancelApprovals) {
			(it.payload as QueuedApproval).resolve(CANCELLED);
		}
	}

	private releaseHeld(): void {
		if (this.heldTurnStarts.size === 0 || hasOpenSpawn(this.helperRegistry)) {
			return;
		}
		const show = releaseHeldTurnStarts(this.helperRegistry, [
			...this.heldTurnStarts,
		]);
		this.heldTurnStarts.clear();
		for (const id of show) this.showUnowned(id);
	}

	/**
	 * Record Kiro V3 facts from one `session/update`; emits only the §8 row
	 * updates and the no-reply row. Returns the arrival time it recorded, or
	 * null on a connection that isn't Kiro V3 (which reads no clock).
	 */
	private trackKiroUpdate(sessionId: string, update: unknown): number | null {
		if (!this.isKiroV3()) return null;
		const arrivedAt = Date.now();
		const marker = readEngineMarker(update);
		if (marker) {
			const owned = this.isOwned(sessionId);
			let show = false;
			if (
				marker.type === "engine_turn" &&
				marker.phase === "start" &&
				!owned
			) {
				const d = decideUnownedTurnStart({
					owned,
					sideSession: false,
					linked: false,
					spawnOpen: hasOpenSpawn(this.helperRegistry),
				});
				if (d.kind === "hold") this.heldTurnStarts.add(sessionId);
				else if (d.kind === "show") show = true;
			}
			const r = recordMarker(this.helperRegistry, sessionId, marker, arrivedAt);
			this.setRegistry(r.registry);
			if (r.settleApprovals) this.settleApprovalsEverywhere(sessionId);
			if (r.endedOwing) this.emitNoReply(sessionId, r.endedOwing, arrivedAt);
			// §8: after the registry records the turn (its title, its open turn).
			if (show) this.showUnowned(sessionId);
			// §8: the turn_end that closes the turn removes the row's Stop and
			// forgets a shown session, so its next turn_start is checked again
			// (a holder tab may hold it by then; I420). A stale turn_end for a
			// turn already replaced closes nothing and changes nothing.
			const shown = this.workingHere.get(sessionId);
			if (
				marker.type === "engine_turn" &&
				marker.phase === "end" &&
				shown &&
				this.helperRegistry.sessions[sessionId]?.currentTurnId == null
			) {
				// I500: the row says how the turn ended, from the engine's stop reason.
				this.emitWorkingEnded(sessionId, workingEndFor(marker.stopReason));
				if (shown.stoppable) {
					shown.stoppable = false;
					this.emitWorkingHere();
				}
				// I420 part 1 §3: while a joined tab routes it, keep the entry
				// (its row done) so a later release mid-turn writes a new row.
				if (shown.rowId !== null) {
					if (this.routes.has(sessionId)) shown.rowId = null;
					else this.workingHere.delete(sessionId);
				}
			}
			// A turn_end or a new turn_start can close spawns (§1 Working).
			if (marker.type === "engine_turn") this.releaseHeld();
		}
		if (this.isOwned(sessionId)) {
			const helperId = readSpawnLink(update);
			const closed = readToolCallClose(update);
			if (helperId) {
				// b3 §6: the spawn's reservation is released in this same step.
				const reserved =
					closed !== null && isSpawnOpen(this.helperRegistry, closed.toolCallId);
				this.link(helperId, sessionId, reserved, KIRO_V3_TRAITS);
			}
			if (closed) {
				this.setRegistry(closeSpawn(this.helperRegistry, closed.toolCallId));
				this.releaseHeld();
			}
		}
		return arrivedAt;
	}

	/** `_kiro/sessions/changed` (V3): registry facts and roster links. */
	sessionsChanged(params: KiroSessionsChangedParams): Promise<void> {
		if (!this.isKiroV3()) return Promise.resolve();
		for (const row of params.upserted) {
			const before = this.getHelperInfo(row.sessionId);
			this.setRegistry(recordRosterRow(this.helperRegistry, row));
			const after = this.getHelperInfo(row.sessionId);
			const listeners = this.helperInfoListeners.get(row.sessionId);
			if (
				after &&
				listeners &&
				((before?.title ?? null) !== after.title ||
					(before?.reportedStatus ?? null) !== after.reportedStatus)
			) {
				for (const listener of [...listeners]) listener(after);
			}
			if (row.parentSessionId && this.isOwned(row.parentSessionId)) {
				// b3 §6: a roster row carries no tool call; a parent with an open
				// spawn is taken to hold this helper's reservation.
				this.link(
					row.sessionId,
					row.parentSessionId,
					hasOpenSpawnIn(this.helperRegistry, row.parentSessionId),
					KIRO_V3_TRAITS,
				);
			}
		}
		return Promise.resolve();
	}

	/**
	 * `_kiro/session/notify` (V3, §4): a row for the tab's own session, the
	 * routed helper's handler for a helper, the pending queue otherwise.
	 */
	sessionNotify(params: KiroSessionNotifyParams): Promise<void> {
		if (!this.isKiroV3() || this.sideSessions.has(params.sessionId)) {
			return Promise.resolve();
		}
		const id = params.sessionId;
		const arrivedAt = Date.now();
		// I415 fix (a): who owes whom a reply, before any routing.
		if (params.callerSessionId) {
			this.setRegistry(recordHelperNotify(this.helperRegistry, params.callerSessionId, id));
		}
		if (id === this.getCurrentSessionId()) {
			this.deliverNotify(params);
			return Promise.resolve();
		}
		const route = this.routes.get(id);
		if (route) {
			route.routedNotify(params, arrivedAt);
			return Promise.resolve();
		}
		// §4: a tab-less helper's notify reaches no tab.
		if (this.isTabless(id)) return Promise.resolve();
		this.enqueue(id, { kind: "notify", payload: { params, arrivedAt } });
		return Promise.resolve();
	}

	/** Emit a notify as a `session_notification` update for its session. */
	private deliverNotify(params: KiroSessionNotifyParams, arrivedAt?: number): void {
		this.emitSessionUpdate({
			type: "session_notification",
			sessionId: params.sessionId,
			callerSessionId: params.callerSessionId ?? null,
			severity: params.severity ?? null,
			message: params.message,
			notifyId: params.notifyId ?? null,
			...(arrivedAt !== undefined ? { arrivedAt } : {}),
		});
	}

	// ====================================================================
	// Callback Registration
	// ====================================================================

	/** Reset the update counter. Called by AcpClient before each sendPrompt. */
	/** F15 — tap a side session's agent text. Returns an unregister fn. */
	registerSideSession(
		sessionId: string,
		onText: (text: string) => void,
	): () => void {
		this.sideSessions.set(sessionId, onText);
		return () => {
			if (this.sideSessions.get(sessionId) === onText) {
				this.sideSessions.delete(sessionId);
			}
		};
	}

	/** Start counting replayed conversation updates for a load (I264). */
	beginReplayCount(sessionId: string): number {
		this.replayCounts.set(sessionId, 0);
		this.replayPrompts.set(sessionId, { current: null, inUser: false });
		this.openTurnPrompts.delete(sessionId);
		const n = this.loadsOutstanding.get(sessionId) ?? 0;
		this.loadsOutstanding.set(sessionId, n + 1);
		if (n === 0) this.feedEngineTurn(sessionId, { kind: "load_start" });
		return this.trackingGeneration;
	}

	/**
	 * Stop counting and return how many conversation updates arrived.
	 * `generation` is what `beginReplayCount` returned: a load from a killed
	 * process ending late changes nothing (the reset already cleared it).
	 */
	endReplayCount(sessionId: string, generation?: number): number {
		// A load from a killed process ending late touches neither the new
		// load's replay count (I264) nor its load window.
		if (generation !== undefined && generation !== this.trackingGeneration) {
			return 0;
		}
		const n = this.replayCounts.get(sessionId) ?? 0;
		this.replayCounts.delete(sessionId);
		const prompt = this.replayPrompts.get(sessionId)?.current ?? null;
		this.replayPrompts.delete(sessionId);
		const loads = (this.loadsOutstanding.get(sessionId) ?? 1) - 1;
		if (loads > 0) {
			this.loadsOutstanding.set(sessionId, loads);
		} else {
			this.loadsOutstanding.delete(sessionId);
			this.feedEngineTurn(sessionId, { kind: "load_settle" });
			// b3 §2 step 5: in the same step, a turn the parent's registry
			// still shows open becomes the tab's live engine turn.
			const open = this.openTurnSource?.() ?? null;
			if (open) {
				if (prompt) this.openTurnPrompts.set(sessionId, prompt);
				// Sub-agent tabs §4: a mirror tab's adopted turn is anchored by
				// the last replayed incoming row, else by nothing (never a
				// Kiro row, and nothing anchors it later).
				if (this.mirror) {
					this.mirror.turnId = open.turnId;
					this.mirror.startedAt = open.startedAt;
					this.mirror.startedHere = false;
					this.mirror.anchored = true;
					this.mirror.pendingIncoming = null;
				}
				this.feedEngineTurn(sessionId, {
					kind: "adopt_open",
					turnId: open.turnId,
					startedAt: open.startedAt,
					...(prompt ? { promptId: prompt } : this.mirror ? { noAnchor: true } : {}),
				});
			}
		}
		return n;
	}

	resetUpdateCount(): void {
		this.promptSessionUpdateCount = 0;
	}

	/** Whether any session update was received since the last reset. */
	hasReceivedUpdates(): boolean {
		return this.promptSessionUpdateCount > 0;
	}

	onSessionUpdate(callback: (update: SessionUpdate) => void): () => void {
		this.sessionUpdateListeners.add(callback);
		return () => this.sessionUpdateListeners.delete(callback);
	}

	/**
	 * [[Pending approvals when a chat clears]] §1: the tab cleared its chat
	 * and is leaving this session; its updates reach no transcript until
	 * another session is set or the process tracking resets.
	 */
	beginRetire(sessionId: string): void {
		this.retiringSessionIds.add(sessionId);
	}

	/** §1: a session was set, or the process ended; nothing retires. */
	clearRetiring(): void {
		if (this.retiringSessionIds.size > 0) this.retiringSessionIds.clear();
	}

	/** Emit a session update to all listeners. Filters by current sessionId. */
	emitSessionUpdate(update: SessionUpdate): void {
		// b2: before its tab adopts, a helper's own rows (approval rows from
		// its manager) wait in the adopt queue in order (§2 Adopt).
		if (this.adopt && update.sessionId === this.adopt.helperId) {
			this.adopt.items.push({ kind: "row", update });
			return;
		}
		// [[Pending approvals when a chat clears]] §1: a session the tab has
		// left is treated as not current, even while its close is in flight.
		// A helper's rows carry the parent's ID, so they drop with it.
		if (update.sessionId && this.retiringSessionIds.has(update.sessionId)) {
			return;
		}
		const currentId = this.getCurrentSessionId();
		// Drop updates that carry a non-empty sessionId not matching the current
		// session — even when currentId is null (the hard-reload teardown window
		// after disconnect, before the new session commits). This prevents a
		// late stream chunk from the cancelled turn painting the just-cleared
		// transcript (I108). process_error is emitted with an empty sessionId, so
		// it is falsy here and still surfaces.
		if (update.sessionId && update.sessionId !== currentId) {
			return;
		}
		for (const listener of this.sessionUpdateListeners) {
			listener(update);
		}
	}

	// ====================================================================
	// ACP Client Protocol Handlers (called by ClientSideConnection)
	// ====================================================================

	sessionUpdate(params: acp.SessionNotification): Promise<void> {
		const update = params.update;
		const sessionId = params.sessionId;
		const sideTap = this.sideSessions.get(sessionId);
		if (sideTap) {
			if (
				update.sessionUpdate === "agent_message_chunk" &&
				update.content.type === "text"
			) {
				sideTap(update.content.text);
			}
			return Promise.resolve();
		}
		// [[Claude Code Helpers]] §2: the ACP adapter's entry.
		if (update.sessionUpdate === "subagent_update") {
			this.onSubagentUpdate(sessionId, update);
			return Promise.resolve();
		}
		const tracked = this.trackKiroUpdate(sessionId, update);
		// Helper traffic, linked or not, doesn't count toward this tab's
		// empty-response check (Agent-Spawned Sessions § Hot-path cost).
		if (sessionId !== this.getCurrentSessionId() && this.takesHelperPath(sessionId)) {
			const arrivedAt = tracked ?? Date.now();
			// (1) A mirror helper takes the mirror step (slice 2 fills it).
			const mirrored = this.routeMirrorHelper("update", params, arrivedAt);
			if (mirrored !== null) return mirrored;
			// (2) A route takes its route.
			const route = this.routes.get(sessionId);
			if (route) route.routedSessionUpdate(params, arrivedAt);
			// (3) A linked helper with no route, tab-less: as today.
			else if (this.isTabless(sessionId)) {
				// §1: a tab-less helper's conversation reaches no tab; the
				// engine replays it when a tab opens. A tool call's title
				// is the tray row's tooltip.
				if (update.sessionUpdate === "tool_call" && update.title) {
					this.setRegistry(
						setLastActivity(this.helperRegistry, sessionId, update.title),
					);
				}
				// A titled session_info_update names the helper, as a roster
				// title does; the parent's view writes it to the record.
				if (
					update.sessionUpdate === "session_info_update" &&
					typeof update.title === "string" &&
					update.title.trim()
				) {
					this.setRegistry(
						setHelperTitle(this.helperRegistry, sessionId, update.title),
					);
				}
			} else {
				// (3) A linked helper whose tab is attaching, or (4) an
				// unlinked ID on a connection that holds unlinked traffic:
				// the pending queue. I420 part 1 §1: tag turn markers for
				// the cap's pinning.
				const m = readEngineMarker(update);
				const turnMarker =
					m?.type === "engine_turn" ? (m.phase === "start" ? "start" : "end") : undefined;
				this.enqueue(sessionId, {
					kind: "update",
					payload: { params, arrivedAt },
					...(turnMarker && m?.type === "engine_turn"
						? { turnMarker, ...(m.turnId ? { turnId: m.turnId } : {}) }
						: {}),
				});
			}
			return Promise.resolve();
		}
		this.deliverUpdate(params);
		return Promise.resolve();
	}

	/**
	 * b3 §2 step 5, inside a load's replay window: give each replayed user
	 * message one ID (Kiro's `messageId` when it sends one), and remember the
	 * last one after the last replayed `turn_end`. Returns the ID for a user
	 * chunk, undefined otherwise.
	 */
	private trackReplayPrompt(sessionId: string, update: unknown): string | undefined {
		const t2 = this.replayPrompts.get(sessionId);
		if (!t2) return undefined;
		const u = update as {
			sessionUpdate?: string;
			_meta?: { kiro?: { kind?: unknown; messageId?: unknown } };
		};
		if (u.sessionUpdate === "user_message_chunk") {
			if (!t2.inUser || t2.current === null) {
				const kiroId = u._meta?.kiro?.messageId;
				t2.current = typeof kiroId === "string" && kiroId ? kiroId : crypto.randomUUID();
				t2.inUser = true;
			}
			return t2.current;
		}
		if (u.sessionUpdate === "session_info_update") {
			if (u._meta?.kiro?.kind === "turn_end") {
				t2.current = null;
				t2.inUser = false;
			}
			return undefined;
		}
		if (isConversationUpdate(u.sessionUpdate ?? "") || u.sessionUpdate === "tool_call_update") {
			t2.inUser = false;
		}
		return undefined;
	}

	/**
	 * Kiro adapter: the tab's own session's engine turn markers feed its
	 * turn resolver (§3). Other agents send none.
	 */
	private feedKiroMarker(sessionId: string, update: unknown): void {
		if (!this.isKiroV3() || sessionId !== this.getCurrentSessionId()) return;
		const marker = readEngineMarker(update);
		if (marker?.type !== "engine_turn") return;
		this.feedEngineTurn(
			sessionId,
			marker.phase === "start"
				? { kind: "turn_start", turnId: marker.turnId }
				: {
						kind: "turn_end",
						turnId: marker.turnId,
						stopKind: toEngineStopKind(marker.stopReason),
					},
		);
	}

	/** Kiro adapter, I429: the per-output marker, read on V3 only (probed there). */
	private kiroOutputIdOf(meta: unknown): string | null {
		return this.isKiroV3() ? readKiroOutputId(meta) : null;
	}

	/**
	 * [[Helper adapter architecture]] § Order: a session other than the tab's
	 * own takes the helper path when it is a linked helper, has a route, or
	 * the connection holds unlinked traffic. Otherwise it takes the tab's
	 * own path, as every agent that isn't Kiro V3 did before.
	 */
	private takesHelperPath(sessionId: string): boolean {
		return (
			isLinked(this.helperRegistry, sessionId) ||
			this.routes.has(sessionId) ||
			this.holdsUnlinkedTraffic()
		);
	}

	/**
	 * § Order step (1), the mirror seam: a helper whose traits say
	 * `callsInParent` or `transcript: mirror` (updates), or `approvals:
	 * "parent"` (requests). Empty in this PR, so it returns null (not
	 * handled) and the order goes on to step (2); [[Claude Code Helpers]] §3
	 * fills it with slice 2.
	 */
	private routeMirrorHelper(
		kind: "update",
		params: acp.SessionNotification,
		arrivedAt: number,
	): Promise<void> | null;
	private routeMirrorHelper(
		kind: "request",
		params: acp.RequestPermissionRequest,
		arrivedAt: number,
		signal?: AbortSignal,
	): Promise<PermissionAnswer> | null;
	private routeMirrorHelper(
		kind: "update" | "request",
		params: acp.SessionNotification | acp.RequestPermissionRequest,
		arrivedAt: number,
		signal?: AbortSignal,
	): Promise<void> | Promise<PermissionAnswer> | null {
		const traits = this.getHelperTraits(params.sessionId);
		if (!traits) return null;
		if (kind === "request") {
			if (traits.approvals !== "parent") return null;
			return this.mirrorRequest(
				params as acp.RequestPermissionRequest,
				traits.callsInParent,
				signal,
			);
		}
		if (!traits.callsInParent && traits.transcript !== "mirror") return null;
		this.mirrorUpdate(params as acp.SessionNotification, traits, arrivedAt);
		return Promise.resolve();
	}

	/**
	 * [[Claude Code Helpers]] §3: a mirror helper's update. Its tool calls
	 * are delivered into the root parent's transcript, marked `askedBy`;
	 * nothing else reaches the parent. (Sub-agent tabs §1, §3 keep the kept
	 * kinds in the child's history and deliver them to an open tab.)
	 */
	private mirrorUpdate(
		params: acp.SessionNotification,
		traits: HelperTraits,
		arrivedAt: number,
	): void {
		const update = params.update;
		const childId = params.sessionId;
		this.mirrorToChild(params, arrivedAt);
		if (!traits.callsInParent) return;
		if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") {
			return;
		}
		if (update.sessionUpdate === "tool_call" && update.title) {
			this.setRegistry(setLastActivity(this.helperRegistry, childId, update.title));
		}
		const root = this.mirrorRootOf(childId);
		const replaying = this.replayCounts.has(root);
		this.emitSessionUpdate({
			...toToolCallUpdate(update, root),
			askedBy: childId,
			...(replaying ? { replayed: true } : { arrivedAt }),
		});
	}

	/**
	 * Sub-agent tabs §1, §3: keep a mirror helper's item in its history and
	 * deliver it to its open tab, in arrival order. Kinds it doesn't keep
	 * reach neither.
	 */
	private mirrorToChild(params: acp.SessionNotification, arrivedAt: number): void {
		const traits = this.getHelperTraits(params.sessionId);
		if (traits?.transcript !== "mirror" || !isKeptKind(params.update.sessionUpdate)) return;
		this.childHistories.append(
			params.sessionId,
			params.update,
		);
		this.routes.get(params.sessionId)?.routedMirrorItem(params, arrivedAt);
	}

	/** Sub-agent tabs §2: what a mirror tab replays, or null when the child isn't linked. */
	takeChildHistory(childId: string): TakenHistory | null {
		if (this.getHelperTraits(childId)?.transcript !== "mirror") return null;
		return this.childHistories.take(childId);
	}

	/** Code review r2 N1: a tab that saves took the child's history at `dropped`. */
	noteMirrorSavedTake(childId: string, dropped: number): void {
		this.childHistories.noteSavedTake(childId, dropped);
	}

	/** Sub-agent tabs §2: the facts the continuation guard reads. */
	getMirrorHistoryFacts(childId: string): ChildHistoryFacts | null {
		if (this.getHelperTraits(childId)?.transcript !== "mirror") return null;
		return this.childHistories.facts(childId);
	}

	/** Sub-agent tabs §4 Banner: the parent client's realpath comparison. */
	setSameFolderResolver(fn: ((childId: string, cwd: string) => Promise<boolean>) | null): void {
		this.sameFolderResolver = fn;
	}

	/** Sub-agent tabs §4 Banner: a same-folder result for `cwd` (dropped when stale). */
	setChildSameFolder(childId: string, cwd: string, value: boolean): void {
		this.setRegistry(setSameFolder(this.helperRegistry, childId, cwd, value));
	}

	/**
	 * §3: a mirror helper's request, shown in the root parent's approval
	 * area, labelled with the helper, keyed by the raw `toolCallId` so it
	 * merges into the mirrored call.
	 */
	private mirrorRequest(
		params: acp.RequestPermissionRequest,
		callsInParent: boolean,
		signal: AbortSignal | undefined,
	): Promise<PermissionAnswer> {
		const childId = params.sessionId;
		const title = params.toolCall?.title;
		if (title) this.setRegistry(setLastActivity(this.helperRegistry, childId, title));
		return this.permissionManager.request(
			params,
			{
				sessionId: this.mirrorRootOf(childId),
				title: t("helperSessions.helperAsks", {
					title: this.helperTitle(childId),
					tool: title ?? "",
				}),
				rawToolCallId: true,
				mirrored: callsInParent,
			},
			signal,
		);
	}

	/**
	 * The transcript a mirror helper's calls show in: its parent's, walking
	 * up while the parent is itself a mirror helper (a child of a child).
	 */
	private mirrorRootOf(childId: string): string {
		let id = childId;
		for (let i = 0; i < 32; i++) {
			const parent = this.helperRegistry.sessions[id]?.parentSessionId;
			if (parent === undefined) return id;
			if (this.getHelperTraits(parent)?.transcript !== "mirror") return parent;
			id = parent;
		}
		return id;
	}

	/**
	 * [[Helper adapter architecture]] § Connection fact: the ACP adapter's
	 * entry. Kiro V3 keeps its own adapter, so two adapters never link one ID.
	 */
	private onSubagentUpdate(
		parentId: string,
		update: acp.SessionUpdate & { sessionUpdate: "subagent_update" },
	): void {
		if (this.isKiroV3()) {
			this.logger.log("subagent_update ignored on Kiro V3:", { parentId });
			return;
		}
		const replaying =
			this.replayCounts.has(parentId) || this.replayCounts.has(this.mirrorRootOf(parentId));
		const r = applySubagentUpdate(
			this.helperRegistry,
			parentId,
			update,
			Date.now(),
			{ replaying },
		);
		this.setRegistry(r.registry);
		const childId = update.sessionId;
		// Sub-agent tabs §1 Starts: at the child's first link.
		if (r.linkedNow) this.childHistories.start(childId, Date.now(), replaying);
		if (r.state.kind === "idle") this.childHistories.markEnded(childId, Date.now());
		else if (r.state.kind === "running") this.childHistories.markEnded(childId, null);
		this.onMirrorChildState(childId, r.prevTurnId, r.state, r.resolveCwd);
		// §6: work ended. Its open requests settle and its open calls close.
		if (r.state.kind === "idle") {
			this.permissionManager.cancelForSession(childId);
			const endedBy = r.state.stopReason === "cancelled" ? "stopped" : "open";
			this.emitCallsEnded([childId], endedBy);
		}
	}

	/** Sub-agent tabs §4: feed an open tab's turn, and check the banner's folder. */
	private onMirrorChildState(
		childId: string,
		prevTurnId: string | null,
		state: SubagentStateChange,
		resolveCwd: string | undefined,
	): void {
		if (state.kind !== "none") {
			const startedAt = this.helperRegistry.sessions[childId]?.turnStartedAt ?? Date.now();
			this.routes.get(childId)?.mirrorChildState(prevTurnId, state, startedAt);
		}
		if (resolveCwd !== undefined && this.sameFolderResolver) {
			const resolver = this.sameFolderResolver;
			const generation = this.trackingGeneration;
			void resolver(childId, resolveCwd).then(
				(same) => {
					if (generation === this.trackingGeneration) {
						this.setChildSameFolder(childId, resolveCwd, same);
					}
				},
				(error: unknown) => this.logger.warn("same-folder check failed:", error),
			);
		}
	}

	// ----------------------------------------- a mirror tab's own handler

	/**
	 * Sub-agent tabs §2: this handler shows a mirror helper whose parent is
	 * `parentId` (null: not a mirror tab). Starts the child's turn state.
	 */
	setMirror(parentId: string | null): void {
		this.mirror =
			parentId === null
				? null
				: {
						parentId,
						turnId: null,
						startedAt: null,
						startedHere: false,
						anchored: false,
						pendingIncoming: null,
						seen: new Set(),
						outgoing: new Set(),
					};
	}

	isMirror(): boolean {
		return this.mirror !== null;
	}

	/** Sub-agent tabs §2: the "weren't kept" row, above the replay (not counted). */
	emitHistoryDropped(sessionId: string, count: number): void {
		this.emitSessionUpdate({ type: "history_dropped", sessionId, count });
	}

	/**
	 * Sub-agent tabs §3, §4: the parent's live forwarding of one kept child
	 * item. A live turn with no anchor yet gets one first: the incoming row
	 * itself, or the "Sub-agent started a turn" note before any other item.
	 */
	routedMirrorItem(params: acp.SessionNotification, arrivedAt: number): void {
		const m = this.mirror;
		const childId = params.sessionId;
		if (!m || childId !== this.getCurrentSessionId()) return;
		const incoming = this.isIncomingView(params.update, childId);
		const replaying = this.replayCounts.has(childId);
		if (!replaying && m.turnId !== null && !m.anchored && m.startedHere) {
			if (incoming) {
				this.deliverUpdate(params, arrivedAt);
				m.anchored = true;
				this.feedEngineTurn(childId, {
					kind: "anchor",
					turnId: m.turnId,
					promptId: rowIdFor(incoming),
				});
				return;
			}
			// The note anchors only before the child's own output (a tool call,
			// text, a thought, a plan or an outgoing message), never before an
			// incoming view that isn't the anchor.
			if (this.isChildOutput(params.update, childId)) {
				m.anchored = true;
				this.feedEngineTurn(childId, {
					kind: "anchor",
					turnId: m.turnId,
					noteSentAt: m.startedAt ?? arrivedAt,
				});
			}
		}
		this.deliverUpdate(params, replaying ? undefined : arrivedAt);
	}

	/** Sub-agent tabs §4: the item is the child's own output in its tab. */
	private isChildOutput(update: acp.SessionUpdate, childId: string): boolean {
		const m = this.mirror;
		switch (update.sessionUpdate) {
			case "session_message":
				if (update.senderSessionId === childId) {
					m?.outgoing.add(update.messageId);
					return true;
				}
				return m?.outgoing.has(update.messageId) === true;
			case "session_message_chunk":
				return m?.outgoing.has(update.messageId) === true;
			default:
				return true;
		}
	}

	/** The messageId of a child's incoming view seen for the first time, else null. */
	private isIncomingView(update: acp.SessionUpdate, childId: string): string | null {
		if (update.sessionUpdate !== "session_message") return null;
		const sender = update.senderSessionId;
		if (sender === childId) return null;
		// An empty first frame (no sender, recipient or content) writes no row.
		if (
			update.senderSessionId === undefined &&
			update.recipientSessionId === undefined &&
			update.content === undefined
		) {
			return null;
		}
		if (this.mirror?.seen.has(update.messageId)) return null;
		return update.messageId;
	}

	/**
	 * Sub-agent tabs §4 Working: the parent's feed of the child's state
	 * into this tab's engine-turn tracker.
	 */
	mirrorChildState(prevTurnId: string | null, state: SubagentStateChange, startedAt: number): void {
		const m = this.mirror;
		const childId = this.getCurrentSessionId();
		if (!m || !childId) return;
		if (state.kind === "running") {
			if (m.turnId === state.turnId) return;
			const promptId = m.pendingIncoming;
			m.turnId = state.turnId;
			m.startedAt = startedAt;
			m.startedHere = true;
			m.anchored = promptId !== null;
			m.pendingIncoming = null;
			this.feedEngineTurn(childId, {
				kind: "adopt_open",
				turnId: state.turnId,
				startedAt,
				...(promptId ? { promptId } : { noAnchor: true }),
			});
			return;
		}
		if (state.kind === "none") return;
		const turnId = prevTurnId ?? m.turnId;
		m.turnId = null;
		m.startedAt = null;
		m.anchored = false;
		m.startedHere = false;
		if (!turnId) return;
		if (state.kind === "idle" && state.stopReason !== null) {
			this.feedEngineTurn(childId, {
				kind: "turn_end",
				turnId,
				stopKind: toEngineStopKind(state.stopReason),
			});
		} else {
			this.feedEngineTurn(childId, { kind: "turn_end", turnId, unobserved: true });
		}
	}

	/** §3: the linked helpers whose calls show in this tab's transcript. */
	private mirroredChildren(): string[] {
		return linkedHelperIds(this.helperRegistry).filter(
			(id) => this.getHelperTraits(id)?.callsInParent === true,
		);
	}

	/**
	 * §4: a `session_message` or chunk on this tab's session, as one
	 * message-row update. The direction and the peer are decided here, at
	 * the edge; fields the frame didn't carry stay absent.
	 */
	private toSessionMessageUpdate(
		sessionId: string,
		update: acp.SessionUpdate & { sessionUpdate: "session_message" | "session_message_chunk" },
	): SessionUpdate {
		if (update.sessionUpdate === "session_message_chunk") {
			const text = contentBlockText(update.content);
			return {
				type: "session_message",
				sessionId,
				messageId: update.messageId,
				...(text !== null ? { appendText: text } : {}),
			};
		}
		const sender = update.senderSessionId;
		const recipient = update.recipientSessionId;
		// Sub-agent tabs §6: in a mirror tab, the child's own views. The
		// incoming one (sender the parent, or none) is from the parent; the
		// outgoing one (sender the child) is to the parent.
		if (this.mirror && sessionId === this.getCurrentSessionId()) {
			return this.toMirrorMessageUpdate(sessionId, update);
		}
		let direction: "from" | "to" | "other" | undefined;
		let peer: string | null | undefined;
		const known = (id: string | null | undefined) =>
			typeof id === "string" && isLinked(this.helperRegistry, id);
		if (sender !== undefined || recipient !== undefined) {
			if (known(sender) && sender !== sessionId) {
				direction = "from";
				peer = sender;
			} else if (known(recipient) && (sender === sessionId || !sender)) {
				direction = "to";
				peer = recipient;
			} else if (sender || recipient) {
				direction = "other";
				peer = sender && sender !== sessionId ? sender : (recipient ?? null);
			}
		}
		const text = update.content !== undefined ? sessionMessageText(update.content) : undefined;
		return {
			type: "session_message",
			sessionId,
			messageId: update.messageId,
			...(direction ? { direction, peerSessionId: peer ?? null } : {}),
			...(text !== undefined ? { text } : {}),
		};
	}

	/**
	 * Sub-agent tabs §4, §6: a child's own message view in its mirror tab.
	 * An incoming view anchors the turn when no turn is open (the next
	 * `running` adopts it) or while the open turn started here has none;
	 * every replayed incoming view is marked.
	 */
	private toMirrorMessageUpdate(
		sessionId: string,
		update: acp.SessionUpdate & { sessionUpdate: "session_message" },
	): SessionUpdate {
		const m = this.mirror!;
		const first = !m.seen.has(update.messageId);
		const named = update.senderSessionId !== undefined || update.recipientSessionId !== undefined;
		const outgoing = update.senderSessionId === sessionId;
		let promptsTurn = false;
		let sentAt: number | undefined;
		if (first && !outgoing && (named || update.content !== undefined)) {
			m.seen.add(update.messageId);
			const replaying = this.replayCounts.has(sessionId);
			if (replaying) {
				promptsTurn = true;
				const t2 = this.replayPrompts.get(sessionId);
				if (t2) t2.current = rowIdFor(update.messageId);
			} else if (m.turnId === null) {
				promptsTurn = true;
				m.pendingIncoming = rowIdFor(update.messageId);
				sentAt = Date.now();
			} else if (!m.anchored && m.startedHere) {
				promptsTurn = true;
				sentAt = m.startedAt ?? Date.now();
			}
		}
		const text = update.content !== undefined ? sessionMessageText(update.content) : undefined;
		const direction: "from" | "to" | undefined =
			named || (first && update.content !== undefined) ? (outgoing ? "to" : "from") : undefined;
		// The named other end is the peer (a middle child's own child), else
		// the tab's parent.
		const peerSessionId =
			(outgoing ? update.recipientSessionId : update.senderSessionId) || m.parentId;
		return {
			type: "session_message",
			sessionId,
			messageId: update.messageId,
			...(direction ? { direction, peerSessionId } : {}),
			...(text !== undefined ? { text } : {}),
			...(promptsTurn ? { promptsTurn: true } : {}),
			...(sentAt !== undefined ? { sentAt } : {}),
		};
	}

	/** §3: `helper_calls_ended` for the tab's own transcript. */
	private emitCallsEnded(childIds: string[], endedBy: "stopped" | "open"): void {
		const own = this.getCurrentSessionId();
		if (!own || childIds.length === 0) return;
		this.emitSessionUpdate({ type: "helper_calls_ended", sessionId: own, childIds, endedBy });
	}

	/**
	 * §2 Load and resume, Close: forget `parentId`'s ACP children (load or
	 * resume start, a failed load or resume, a successful close).
	 */
	discardMirrorChildren(parentId: string, opts: { endCalls?: boolean } = {}): void {
		const { registry, removed } = unlinkAcpChildren(this.helperRegistry, parentId);
		if (removed.length === 0) return;
		// §3: a successful close ends the children's open calls too.
		if (opts.endCalls) this.emitCallsEnded(removed, "open");
		this.childHistories.clear(removed);
		this.setRegistry(registry);
		this.emitHelperRows();
	}

	/**
	 * Everything `sessionUpdate` does after its routing step: the update
	 * count, replay tagging, the turn resolver, conversion and emit. A
	 * helper's handler runs this for routed items and skips the registry
	 * records, which its parent's handler already made (§3 A helper's own
	 * handler). `arrivedAt` is set for an item delivered from a queue.
	 */
	private deliverUpdate(
		params: acp.SessionNotification,
		arrivedAt?: number,
	): void {
		const update = params.update;
		const sessionId = params.sessionId;
		this.feedKiroMarker(sessionId, update);
		this.promptSessionUpdateCount++;
		const replayed = this.replayCounts.get(sessionId);
		if (replayed !== undefined && isConversationUpdate(update.sessionUpdate)) {
			this.replayCounts.set(sessionId, replayed + 1);
		}
		const replayedMessageId =
			replayed !== undefined ? this.trackReplayPrompt(sessionId, update) : undefined;
		this.logger.log("sessionUpdate:", {
			sessionId,
			type: update.sessionUpdate,
		});
		// Chat Timestamps: an update inside a load's replay window is history,
		// so it is tagged here, where it enters, and message state gives it
		// no times (Decision 8).
		const tags = {
			...(replayed !== undefined ? { replayed: true } : {}),
			...(arrivedAt !== undefined ? { arrivedAt } : {}),
		};
		const emit = (u: SessionUpdate) =>
			this.emitSessionUpdate({ ...u, ...tags });

		switch (update.sessionUpdate) {
			case "agent_message_chunk":
			case "agent_thought_chunk":
				if (update.content.type === "text") {
					// I429: the per-output marker, read on V3 only (probed there).
					const outputId = this.kiroOutputIdOf(update._meta);
					emit({
						type: update.sessionUpdate,
						sessionId,
						text: update.content.text,
						...(outputId !== null ? { outputId } : {}),
					});
				}
				break;
			case "user_message_chunk":
				if (update.content.type === "text") {
					emit({
						type: "user_message_chunk",
						sessionId,
						text: update.content.text,
						...(replayedMessageId ? { messageId: replayedMessageId } : {}),
					});
				}
				break;

			case "tool_call":
			case "tool_call_update":
				emit(toToolCallUpdate(update, sessionId));
				break;

			// [[Claude Code Helpers]] §4: a message between this session and
			// another (a child's launch prompt or its answer).
			case "session_message":
			case "session_message_chunk":
				emit(this.toSessionMessageUpdate(sessionId, update));
				break;

			case "plan":
				emit({
					type: "plan",
					sessionId,
					entries: update.entries,
				});
				break;

			case "available_commands_update":
				emit({
					type: "available_commands_update",
					sessionId,
					commands: AcpTypeConverter.toSlashCommands(
						update.availableCommands,
					),
				});
				break;

			case "current_mode_update":
				emit({
					type: "current_mode_update",
					sessionId,
					currentModeId: update.currentModeId,
				});
				break;

			case "session_info_update":
				emit({
					type: "session_info_update",
					sessionId,
					title: update.title,
					updatedAt: update.updatedAt,
				});
				break;

			case "usage_update":
				emit({
					type: "usage_update",
					sessionId,
					size: update.size,
					used: update.used,
					cost: update.cost ?? undefined,
				});
				break;

			case "config_option_update":
				emit({
					type: "config_option_update",
					sessionId,
					configOptions: AcpTypeConverter.toSessionConfigOptions(
						update.configOptions,
					),
				});
				break;

			default:
				// Unhandled session updates (e.g. plan_update/plan_removed) are
				// intentionally ignored by this router. break keeps prior behavior.
				break;
		}
	}

	requestPermission(
		params: acp.RequestPermissionRequest,
		signal?: AbortSignal,
	): Promise<acp.RequestPermissionResponse> {
		if (this.sideSessions.has(params.sessionId)) {
			return Promise.resolve({ outcome: { outcome: "cancelled" } });
		}
		const spawnToolCallId = this.isKiroV3()
			? readSpawnPermission(params)
			: null;
		if (!spawnToolCallId) return this.routePermission(params, signal);
		const owner = params.sessionId;
		// b3 §6: at the limit, reject before Auto-allow is considered.
		const c = this.spawnCount();
		const decision = c ? decideSpawnRequest(c) : { kind: "follow" as const };
		if (decision.kind === "reject") {
			this.logger.log("helperSpawnRejected:", { owner, count: decision.count, limit: c?.limit });
			this.emitSpawnNote(owner, "limit_rejected", decision.count);
			return Promise.resolve(rejectAnswer(params));
		}
		// §8 and §6: a spawn is open (reserved) from an allow answer. One that
		// Auto-allow answers is reserved now, so a second request in the same
		// step sees it; it is released if the answer turns out not to allow.
		const generation = this.trackingGeneration;
		// I537: Auto-allow answers only a one-time allow; without one the user
		// is asked, so nothing is reserved yet.
		const reserveNow =
			this.answersAutomaticallyFor(owner) &&
			deriveAutoAllowOption(params.options) !== null &&
			this.isOwned(owner);
		if (reserveNow) {
			this.setRegistry(openSpawn(this.helperRegistry, owner, spawnToolCallId));
		}
		return this.routePermission(params, signal).then((res) => {
			if (generation !== this.trackingGeneration) return res;
			const allowed = isAllowAnswer(params, res);
			if (reserveNow && !allowed) {
				this.setRegistry(closeSpawn(this.helperRegistry, spawnToolCallId));
			} else if (!reserveNow && allowed && this.isOwned(owner)) {
				this.setRegistry(openSpawn(this.helperRegistry, owner, spawnToolCallId));
			}
			return res;
		});
	}

	/**
	 * Whether `sessionId`'s request is answered at once by Auto-allow: a
	 * routed helper's own manager, else this one. A linked helper whose
	 * request waits in the pending queue is answered later.
	 */
	private answersAutomaticallyFor(sessionId: string): boolean {
		if (!this.isKiroV3() || sessionId === this.getCurrentSessionId()) {
			return this.permissionManager.getAutoAllow?.() === true;
		}
		const route = this.routes.get(sessionId);
		if (route) return route.answersAutomatically();
		if (this.isTabless(sessionId)) {
			const joined = this.joinedChatFor(sessionId);
			if (joined) return joined.route.answersAutomatically();
			return this.permissionManager.getAutoAllow?.() === true;
		}
		if (isLinked(this.helperRegistry, sessionId)) return false;
		return this.permissionManager.getAutoAllow?.() === true;
	}

	/**
	 * Who answers a request (§1 Approvals and terminals before adopt): the
	 * tab's own session here; a routed helper on its handler; a linked
	 * helper with no route waits in the pending queue; an unknown ID is
	 * shown in this tab, labelled and keyed by the asking session.
	 */
	private routePermission(
		params: acp.RequestPermissionRequest,
		signal?: AbortSignal,
	): Promise<PermissionAnswer> {
		const id = params.sessionId;
		const current = this.getCurrentSessionId();
		if (id === current) return this.permissionManager.request(params);
		// [[Claude Code Helpers]] Known issues: a session this connection
		// doesn't know (an older adapter's child-session form, which no
		// `subagent_update` links) asks in this tab, labelled, so its turn
		// can't hang on a request nobody sees.
		if (!this.takesHelperPath(id)) {
			return current === null
				? this.permissionManager.request(params)
				: this.requestForUnknownSession(params, current, signal);
		}
		const arrivedAt = Date.now();
		// § Order (1): a helper whose approvals go to the parent (slice 2).
		const mirrored = this.routeMirrorHelper("request", params, arrivedAt, signal);
		if (mirrored !== null) return mirrored;
		// (2) A route takes its route.
		const route = this.routes.get(id);
		if (route) return route.routedRequestPermission(params, arrivedAt);
		// (3) A linked helper with no route: tab-less as today; else its tab
		// is attaching, so the request waits for the route.
		if (this.isTabless(id)) {
			const title = params.toolCall?.title;
			if (title) {
				this.setRegistry(setLastActivity(this.helperRegistry, id, title));
			}
			// I504: in the joined chat that started it, when it's on this process.
			const joined = this.joinedChatFor(id);
			if (joined) {
				return joined.route.permissionManager.request(
					params,
					this.tablessDisplay(params, joined.chatId),
				);
			}
			const display = this.tablessDisplay(params);
			return this.permissionManager.request(params, display);
		}
		if (isLinked(this.helperRegistry, id)) {
			return new Promise((resolve) => {
				this.enqueue(id, {
					kind: "approval",
					payload: { params, arrivedAt, resolve },
				});
			});
		}
		// (4) An unlinked ID on a connection that holds unlinked traffic:
		// labelled in this tab, or unlabelled while the tab has no session.
		if (current === null) return this.permissionManager.request(params);
		return this.requestForUnknownSession(params, current, signal);
	}

	/** Step (4) and an unknown session: ask in this tab with the session's short ID. */
	private requestForUnknownSession(
		params: acp.RequestPermissionRequest,
		current: string,
		signal?: AbortSignal,
	): Promise<PermissionAnswer> {
		const id = shortSessionId(params.sessionId);
		const title = params.toolCall?.title;
		return this.permissionManager.request(
			params,
			{
				sessionId: current,
				title: title
					? t("helperSessions.unknownSessionAsks", { id, title })
					: t("helperSessions.unknownSessionAsksNoTitle", { id }),
				settlesOnWithdraw: true,
			},
			signal,
		);
	}

	/** A routed helper's handler for a terminal request, if any (§1). */
	private terminalRoute(sessionId: string): AcpHandler | undefined {
		if (sessionId === this.getCurrentSessionId()) return undefined;
		// b3 §1 Terminals: a non-current session's own manager, tab or not
		// (I492). Without a manager factory, a route still takes it.
		if (this.helperTerminals.has(sessionId)) return undefined;
		// [[Helper adapter architecture]] § Rule: a mirror helper's requests
		// use this tab's manager even while a mirror tab holds its route.
		if (this.getHelperTraits(sessionId)?.transcript === "mirror") return undefined;
		return this.routes.get(sessionId);
	}

	/**
	 * The manager a non-routed terminal request uses: a non-current
	 * session's own (b3 §1 Terminals, I492), else this client's.
	 */
	private terminalsFor(sessionId: string): TerminalManager {
		if (sessionId !== this.getCurrentSessionId()) {
			const own = this.helperTerminals.get(sessionId);
			if (own) return own;
		}
		return this.terminalManager;
	}

	// ====================================================================
	// ACP Extension Handlers
	// ====================================================================

	/** Register a callback for MCP auth events. Returns an unsubscribe fn. */
	onMcpAuthEvent(callback: (event: McpAuthEvent) => void): () => void {
		this.mcpAuthListeners.add(callback);
		return () => this.mcpAuthListeners.delete(callback);
	}

	/** Emit an MCP auth event to all listeners. No session-id filtering. */
	private emitMcpAuthEvent(event: McpAuthEvent): void {
		for (const listener of this.mcpAuthListeners) {
			listener(event);
		}
	}

	/** `_kiro.dev/mcp/oauth_request` — an MCP server needs user sign-in. */
	mcpOauthRequest(params: McpOauthRequestParams): void {
		this.logger.log(
			`MCP server "${params.serverName}" requested OAuth sign-in`,
		);
		this.emitMcpAuthEvent({
			kind: "oauth_request",
			sessionId: params.sessionId,
			serverName: params.serverName,
			oauthUrl: params.oauthUrl,
		});
	}

	/** `_kiro.dev/mcp/server_initialized` — an MCP server finished init. */
	mcpServerInitialized(params: McpServerInitializedParams): void {
		this.logger.log(`MCP server "${params.serverName}" initialized`);
		this.emitMcpAuthEvent({
			kind: "server_initialized",
			sessionId: params.sessionId,
			serverName: params.serverName,
		});
	}

	/**
	 * `_kiro/mcp/status` (V3): a full snapshot of every MCP server for one
	 * session. Dropped for side sessions and for a session other than the
	 * current one; accepted before `session/new` resolves (the first
	 * snapshots arrive during it). Logs counts only: entries can carry
	 * server-written error text with URLs in it.
	 */
	mcpStatus(params: KiroMcpStatusParams): void {
		if (this.sideSessions.has(params.sessionId)) return;
		const current = this.getCurrentSessionId();
		if (current !== null && params.sessionId !== current) return;
		const counts: Record<string, number> = {};
		for (const s of params.servers) {
			const key = s.failedAuthorization ? "needs-sign-in" : s.status;
			counts[key] = (counts[key] ?? 0) + 1;
		}
		this.logger.log("MCP status:", counts);
		this.emitMcpAuthEvent({
			kind: "status_snapshot",
			sessionId: params.sessionId,
			servers: params.servers,
		});
	}

	/**
	 * `_kiro/openExternalUrl` (V3): the server wants a sign-in page opened.
	 * It awaits this reply inside its OAuth flow, so answer at once (as Kiro's
	 * own CLI does); McpAuthManager decides whether the page opens now (right
	 * after the user clicked Sign in) or waits for a click. Never logs the URL.
	 */
	openExternalUrl(params: OpenExternalUrlParams): { success: true } {
		this.logger.log("Agent sent an MCP sign-in page to open");
		this.emitMcpAuthEvent({
			kind: "open_external_url",
			url: params.url,
			...(params.serverName !== undefined && { serverName: params.serverName }),
		});
		return { success: true };
	}

	/**
	 * `_kiro/terminal/shell_type` (V3): Kiro asks which shell runs commands in
	 * this client's terminals, so it can check that a saved permission rule
	 * would match. Unanswered, it offers only one-time permission choices.
	 */
	terminalShellType(): { shellType: string } {
		return { shellType: this.getShellType() };
	}

	// ====================================================================
	// File System Stubs
	// ====================================================================

	readTextFile(_params: acp.ReadTextFileRequest) {
		return Promise.resolve({ content: "" });
	}

	writeTextFile(_params: acp.WriteTextFileRequest) {
		return Promise.resolve({});
	}

	// ====================================================================
	// Terminal Operations (called by ClientSideConnection)
	// ====================================================================

	createTerminal(
		params: acp.CreateTerminalRequest,
	): Promise<acp.CreateTerminalResponse> {
		// I492: a non-current session's command belongs to this process.
		if (
			params.sessionId !== this.getCurrentSessionId() &&
			!this.sideSessions.has(params.sessionId) &&
			this.takesHelperPath(params.sessionId) &&
			this.getHelperTraits(params.sessionId)?.transcript !== "mirror"
		) {
			this.ensureSessionTerminals(params.sessionId);
		}
		const route = this.terminalRoute(params.sessionId);
		if (route) return route.createTerminal(params);
		this.logger.log(
			"createTerminal called with params:",
			params,
		);

		const terminalId = this.terminalsFor(params.sessionId).createTerminal({
			command: params.command,
			args: params.args,
			cwd: params.cwd || this.getWorkingDirectory(),
			env: params.env ?? undefined,
			outputByteLimit: params.outputByteLimit ?? undefined,
		});
		return Promise.resolve({ terminalId });
	}

	terminalOutput(
		params: acp.TerminalOutputRequest,
	): Promise<acp.TerminalOutputResponse> {
		const route = this.terminalRoute(params.sessionId);
		if (route) return route.terminalOutput(params);
		const result = this.terminalsFor(params.sessionId).getOutput(params.terminalId);
		if (!result) {
			throw new Error(`Terminal ${params.terminalId} not found`);
		}
		return Promise.resolve(result);
	}

	async waitForTerminalExit(
		params: acp.WaitForTerminalExitRequest,
	): Promise<acp.WaitForTerminalExitResponse> {
		const route = this.terminalRoute(params.sessionId);
		if (route) return await route.waitForTerminalExit(params);
		return await this.terminalsFor(params.sessionId).waitForExit(params.terminalId);
	}

	killTerminal(
		params: acp.KillTerminalRequest,
	): Promise<acp.KillTerminalResponse> {
		const route = this.terminalRoute(params.sessionId);
		if (route) return route.killTerminal(params);
		const success = this.terminalsFor(params.sessionId).killTerminal(params.terminalId);
		if (!success) {
			throw new Error(`Terminal ${params.terminalId} not found`);
		}
		return Promise.resolve({});
	}

	releaseTerminal(
		params: acp.ReleaseTerminalRequest,
	): Promise<acp.ReleaseTerminalResponse> {
		const route = this.terminalRoute(params.sessionId);
		if (route) return route.releaseTerminal(params);
		const success = this.terminalsFor(params.sessionId).releaseTerminal(params.terminalId);
		if (!success) {
			this.logger.log(
				`releaseTerminal: Terminal ${params.terminalId} not found (may have been already cleaned up)`,
			);
		}
		return Promise.resolve({});
	}
}

/**
 * Output keys an agent puts in a `tool_call_update`'s `_meta` (codex-acp:
 * command output, the opt-in full-output form, MCP progress). Chat
 * Timestamps counts only these as a tool's output.
 */
const TOOL_OUTPUT_META_KEYS = [
	"terminal_output_delta",
	"terminal_output",
	"mcp_output_delta",
] as const;

/** True when `_meta` is a plain object with an own tool-output key. Never throws. */
/** Sub-agent tabs §4: a session message row's ID. */
function rowIdFor(messageId: string): string {
	return `msg:${messageId}`;
}

/**
 * I528: a line holding only Claude Code's model-directed tools-used tag,
 * indented or not. `claude-agent-acp` leaves it in front of a sub-agent's
 * report when it renders the reply from the raw tool result (a load replay,
 * or an empty report).
 */
const TOOLS_USED_LINE = /^[ \t]*<tools-used-before-summary>[^<\n]*<\/tools-used-before-summary>[ \t]*$/;

/** §4: a `session_message`'s joined text, without I528's tools-used tag lines. */
function sessionMessageText(content: acp.ContentBlock[] | null): string {
	const text = (content ?? [])
		.map(contentBlockText)
		.filter((x): x is string => x !== null && x !== "")
		.join("\n\n");
	if (!text.includes("<tools-used-before-summary>")) return text;
	const lines = text.split("\n");
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (!TOOLS_USED_LINE.test(lines[i])) {
			out.push(lines[i]);
			continue;
		}
		// The tag was its own paragraph: drop the blank line after it too.
		const prevBlank = out.length === 0 || out[out.length - 1].trim() === "";
		if (prevBlank && i + 1 < lines.length && lines[i + 1].trim() === "") i++;
		else if (prevBlank && i + 1 === lines.length && out.length > 0) out.pop();
	}
	return out.join("\n");
}

/**
 * [[Claude Code Helpers]] §4: a message block's text. Text joins as is, a
 * `resource_link` shows as its name, other blocks are skipped (null).
 */
function contentBlockText(block: acp.ContentBlock): string | null {
	if (block.type === "text") return block.text;
	if (block.type === "resource_link") return block.name;
	return null;
}

/** An ACP tool call or tool call update, as the app's update for `sessionId`. */
function toToolCallUpdate(
	update: acp.SessionUpdate & { sessionUpdate: "tool_call" | "tool_call_update" },
	sessionId: string,
): Extract<SessionUpdate, { type: "tool_call" | "tool_call_update" }> {
	return {
		type: update.sessionUpdate,
		sessionId,
		toolCallId: update.toolCallId,
		// Chat Timestamps (C3): only an update carrying the tool's
		// output counts as output for its row.
		...(update.sessionUpdate === "tool_call_update" && carriesToolOutput(update._meta)
			? { carriesOutput: true }
			: {}),
		title: update.title ?? undefined,
		// I356: a missing status stays missing; message state
		// keeps the row's status and defaults only a new row.
		status: update.status ?? undefined,
		kind: update.kind ?? undefined,
		content: AcpTypeConverter.toToolCallContent(update.content),
		locations: update.locations ?? undefined,
		rawInput: update.rawInput as { [k: string]: unknown } | undefined,
		rawOutput: update.rawOutput as { [k: string]: unknown } | undefined,
	};
}

export function carriesToolOutput(meta: unknown): boolean {
	if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
		return false;
	}
	return TOOL_OUTPUT_META_KEYS.some((key) =>
		Object.prototype.hasOwnProperty.call(meta, key),
	);
}

/** b3 §6: the request's reject option, or `cancelled` when it has none. */
function rejectAnswer(
	params: acp.RequestPermissionRequest,
): acp.RequestPermissionResponse {
	const option =
		params.options.find((o) => o.kind === "reject_once") ??
		params.options.find((o) => o.kind === "reject_always");
	return option
		? { outcome: { outcome: "selected", optionId: option.optionId } }
		: { outcome: { outcome: "cancelled" } };
}

/** Whether a permission answer picked one of the request's allow options. */
function isAllowAnswer(
	params: acp.RequestPermissionRequest,
	res: acp.RequestPermissionResponse,
): boolean {
	if (res.outcome.outcome !== "selected") return false;
	const id = res.outcome.optionId;
	const option = params.options.find((o) => o.optionId === id);
	return option?.kind === "allow_once" || option?.kind === "allow_always";
}

/**
 * Updates that carry the conversation itself, as opposed to session metadata
 * (info, commands, config, modes). A load that replays none of these opened
 * an empty session (I264).
 */
function isConversationUpdate(kind: string): boolean {
	return (
		kind === "user_message_chunk" ||
		kind === "agent_message_chunk" ||
		kind === "agent_thought_chunk" ||
		kind === "tool_call"
	);
}

/** Whether a tracked session's Helpers tray row facts differ (b3 §12). */
function rowFactsChanged(a: TrackedSession, b: TrackedSession): boolean {
	return (
		a.currentTurnId !== b.currentTurnId ||
		a.openInteractions.join("\n") !== b.openInteractions.join("\n") ||
		a.turnStartedAt !== b.turnStartedAt ||
		a.lastTurnEnd !== b.lastTurnEnd ||
		a.title !== b.title ||
		a.reportedStatus !== b.reportedStatus ||
		a.lastActivity !== b.lastActivity ||
		a.parentSessionId !== b.parentSessionId ||
		// [[Claude Code Helpers]] §5, sub-agent tabs §4: the ACP child facts.
		a.canCancel !== b.canCancel ||
		a.observed !== b.observed ||
		a.role !== b.role ||
		a.sameFolder !== b.sameFolder
	);
}
