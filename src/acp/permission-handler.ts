import * as acp from "@agentclientprotocol/sdk";
import type { PermissionOption, PermissionScopeChoice } from "../types/chat";
import type { SessionUpdate } from "../types/session";
import { AcpTypeConverter } from "./type-converter";
import { kiroAlwaysLastsOneChat, kiroConsentForChoice, kiroScopeOffer, readSpawnTask } from "./kiro-v3";
import { isAgentOwnedAsk, isHeldKiroAsk, readKiroAsk, readTurnApprovalFiles } from "./kiro-session-parsers";
import { getLogger, Logger } from "../utils/logger";

/**
 * Callbacks that PermissionManager uses to communicate with the outside world.
 *
 * Injected by AcpClient. All UI updates (permission requests, responses,
 * cancellations) flow through the single onSessionUpdate channel.
 */
interface PermissionManagerCallbacks {
	/** Emit a session update event (used for all permission UI notifications) */
	onSessionUpdate: (update: SessionUpdate) => void;
}

/**
 * Where a request's row is shown when the asking session isn't the tab's own
 * ([[Agent-Spawned Sessions]] §1: a session no tab follows asks in the
 * parent tab).
 */
export interface PermissionDisplay {
	/** The session ID the row is emitted under (the tab's own session). */
	sessionId: string;
	/** The row's title, when the tab should say who is asking. */
	title?: string;
	/**
	 * [[Claude Code Helpers]] §3: key the row by the raw `toolCallId`, so it
	 * merges into the asker's mirrored tool call row in this transcript.
	 */
	rawToolCallId?: boolean;
	/**
	 * §3: the asker's calls are mirrored in this transcript, so its own
	 * `tool_call_update` sets the row's status: an answer or a settle adds
	 * none. Recorded at enqueue.
	 */
	mirrored?: boolean;
	/**
	 * [[Helper adapter architecture]] § Order (4): settle the request
	 * `cancelled` when the agent withdraws it, without `mirrored`'s status
	 * rules (an unknown session's ask).
	 */
	settlesOnWithdraw?: boolean;
}

interface PendingPermission {
	resolve: (response: acp.RequestPermissionResponse) => void;
	/** The row's key in the transcript it is shown in. */
	toolCallId: string;
	options: PermissionOption[];
	/** The session ID the row was shown under; every row update uses it. */
	sessionId: string;
	/** The session that asked. `cancelForSession` matches on this. */
	askedBy: string;
	/** The agent's own option kinds (normalization folds some). */
	rawKinds: Map<string, string | null | undefined>;
	/** The request's `_meta`, for V3 consent replies (S5). */
	requestMeta: unknown;
	/** The original request, so it can move to another manager (b3 §5). */
	params: acp.RequestPermissionRequest;
	/** When the request first arrived (epoch ms), kept across a move. */
	arrivedAt: number;
	/** §3: the asker's calls are mirrored here; settles add no status. */
	mirrored: boolean;
	/** §6: removes the request's abort listener (answered or settled). */
	detachAbort?: () => void;
}

/**
 * A pending request taken out of one manager to be shown and answered in
 * another ([[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §5:
 * closing a helper tab moves its requests to the parent; §1: a request
 * queued before the link moves to the parent at link). The resolver is the
 * agent's original one, so the move answers nothing.
 */
export interface MovedPermission {
	params: acp.RequestPermissionRequest;
	resolve: (response: acp.RequestPermissionResponse) => void;
	arrivedAt: number;
}

/**
 * The option Auto-allow answers with (I537): the first one-time allow, or
 * null when the agent offers none, in which case the user is asked. Auto-
 * allow never grants a standing permission and never answers no. Names are
 * never read (the ACP schema requires `kind`). Pure and total.
 *
 * Lives in `acp/` because both callers do, and `acp/` may not import
 * `resolvers/`.
 */
export function deriveAutoAllowOption(
	options: readonly { optionId: string; kind: string }[],
): string | null {
	return options.find((option) => option.kind === "allow_once")?.optionId ?? null;
}

/**
 * I544 P5 (D8): what Auto-allow answers a request with, for both the
 * permission manager and the handler's spawn reservation, so a helper start
 * is reserved exactly when it is answered. Null while off, for an
 * agent-owned ask (Kiro V3's Review changes), for a held Kiro ask (the agent
 * config's own `ask`, Kiro's own tools writing its config) and when no
 * one-time allow is offered; else the `allow_once` option. Pure and total.
 */
export function autoAllowAnswer(
	params: acp.RequestPermissionRequest,
	on: boolean,
): string | null {
	if (!on || isAgentOwnedAsk(params) || isHeldKiroAsk(readKiroAsk(params))) return null;
	return deriveAutoAllowOption(params.options);
}

/**
 * Manages permission request lifecycle for ACP agent operations.
 *
 * Handles:
 * - Receiving permission requests from the agent (via ACP protocol)
 * - Auto-approval based on user settings
 * - Holding requests in arrival order, every one answerable in the UI (I546)
 * - Resolving/cancelling pending permission Promises
 * - Notifying UI of permission state changes
 *
 * This class was extracted from AcpClient to separate the permission
 * state machine from the main protocol adapter.
 */
export class PermissionManager {
	private logger: Logger;
	private callbacks: PermissionManagerCallbacks;
	/**
	 * I536: whether Auto-allow is on for this client's agent, read when a
	 * request arrives, so a settings change applies to the next request.
	 */
	private autoAllow: () => boolean;

	/** Map of pending permission requests awaiting user response */
	private pendingRequests = new Map<string, PendingPermission>();

	/**
	 * Held requests in queue order. I546: every one is active in the UI, so
	 * none waits behind another; the order is only what moves and hand-offs
	 * keep.
	 */
	private requestQueue: Array<{
		requestId: string;
		toolCallId: string;
		options: PermissionOption[];
		sessionId: string;
	}> = [];

	/** b3: listeners told which sessions' pending sets changed. */
	private pendingListeners = new Set<(sessionId: string) => void>();

	constructor(callbacks: PermissionManagerCallbacks, autoAllow: () => boolean) {
		this.logger = getLogger();
		this.callbacks = callbacks;
		this.autoAllow = autoAllow;
	}

	getAutoAllow(): boolean {
		return this.autoAllow();
	}

	/**
	 * Handle a permission request from the agent (ACP protocol).
	 *
	 * This is the core method called by AcpClient.requestPermission().
	 * It either auto-approves or creates a pending request with a Promise
	 * that resolves when the user responds via the UI.
	 */
	async request(
		params: acp.RequestPermissionRequest,
		display?: PermissionDisplay,
		/**
		 * [[Claude Code Helpers]] §6: the incoming request's signal. A
		 * `mirrored` request the agent withdraws is settled `cancelled`.
		 */
		signal?: AbortSignal,
	): Promise<acp.RequestPermissionResponse> {
		const withdrawable = display?.mirrored === true || display?.settlesOnWithdraw === true;
		if (withdrawable && signal?.aborted) {
			// Withdrawn before it reached the manager: answer it, show nothing.
			return { outcome: { outcome: "cancelled" } };
		}
		this.logger.log(
			"[PermissionManager] Permission request received:",
			params,
		);

		// I537: a row with no options has no buttons and would hang the
		// agent's turn until Stop, so answer it at once.
		if (params.options.length === 0) {
			this.logger.log(
				"[PermissionManager] Permission request had no options; answered cancelled",
			);
			return { outcome: { outcome: "cancelled" } };
		}

		// I536 D4, I544 P5: an ask the agent's own control owns (Kiro V3's
		// end-of-turn review) and an ask Kiro holds (the agent config's own
		// `ask`, its own config files) are always shown.
		const optionId = autoAllowAnswer(params, this.autoAllow());
		if (optionId !== null) {
			this.logger.log(
				"[PermissionManager] Auto-allowing permission request:",
				params.options.find((o) => o.optionId === optionId),
			);
			return { outcome: { outcome: "selected", optionId } };
		}

		return new Promise((resolve) => {
			const requestId = this.enqueue(params, display, resolve, Date.now());
			if (withdrawable && signal) this.settleOnAbort(requestId, signal);
		});
	}

	/**
	 * §6: when the agent withdraws a `mirrored` request (`$/cancel_request`,
	 * or the connection closing), answer it `cancelled` and settle its row
	 * with no status. Does nothing once another path answered it.
	 */
	private settleOnAbort(requestId: string, signal: AbortSignal): void {
		const onAbort = () => {
			const request = this.pendingRequests.get(requestId);
			if (!request) return;
			this.settleCancelled(requestId, request);
			this.pendingRequests.delete(requestId);
			this.requestQueue = this.requestQueue.filter((e) => e.requestId !== requestId);
			this.notifyPending([request.askedBy]);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		const request = this.pendingRequests.get(requestId);
		if (request) {
			request.detachAbort = () => signal.removeEventListener("abort", onAbort);
		}
	}

	/**
	 * Show requests taken from another manager and wait for the user here,
	 * in their order, under `display` (b3 §1, §5). Never auto-allowed: each
	 * was already waiting for the user, and a move must not answer it.
	 */
	adoptPending(entries: readonly MovedPermission[], display: PermissionDisplay): void {
		for (const entry of entries) {
			this.enqueue(entry.params, display, entry.resolve, entry.arrivedAt);
		}
	}

	/**
	 * Take out every request one session asked, in queue order, without
	 * answering it or changing its row (b3 §5: the requests move with their
	 * resolvers). The others are already answerable (I546).
	 */
	takePendingFor(sessionId: string): MovedPermission[] {
		const taken: MovedPermission[] = [];
		for (const entry of this.requestQueue) {
			const request = this.pendingRequests.get(entry.requestId);
			if (!request || request.askedBy !== sessionId) continue;
			taken.push({
				params: request.params,
				resolve: request.resolve,
				arrivedAt: request.arrivedAt,
			});
			this.pendingRequests.delete(entry.requestId);
		}
		if (taken.length === 0) return taken;
		this.requestQueue = this.requestQueue.filter((entry) =>
			this.pendingRequests.has(entry.requestId),
		);
		this.notifyPending([sessionId]);
		return taken;
	}

	/**
	 * I504: take one session's requests out, as {@link takePendingFor}
	 * does, and settle their rows in this tab: inactive, `completed`, and
	 * titled `movedTitle(params)`, so a tab that stays open after the move
	 * keeps no live-looking row with dead buttons.
	 */
	handOffFor(
		sessionId: string,
		movedTitle: (params: acp.RequestPermissionRequest) => string,
	): MovedPermission[] {
		const rows: Array<{ requestId: string; sessionId: string; toolCallId: string; options: PermissionOption[] }> = [];
		for (const entry of this.requestQueue) {
			const request = this.pendingRequests.get(entry.requestId);
			if (!request || request.askedBy !== sessionId) continue;
			rows.push({
				requestId: entry.requestId,
				sessionId: request.sessionId,
				toolCallId: request.toolCallId,
				options: request.options,
			});
		}
		const taken = this.takePendingFor(sessionId);
		for (let i = 0; i < rows.length; i++) {
			const row = rows[i];
			this.callbacks.onSessionUpdate({
				type: "tool_call_update",
				sessionId: row.sessionId,
				toolCallId: row.toolCallId,
				status: "completed",
				title: movedTitle(taken[i].params),
				permissionRequest: {
					requestId: row.requestId,
					options: row.options,
					isActive: false,
				},
			});
		}
		return taken;
	}

	/**
	 * Listen for changes to a session's pending requests (b3 §12 data path,
	 * and the permission-wait effect). Called once per changed session per
	 * operation, after the change. Returns the unsubscribe.
	 */
	onPendingChange(listener: (sessionId: string) => void): () => void {
		this.pendingListeners.add(listener);
		return () => {
			this.pendingListeners.delete(listener);
		};
	}

	private notifyPending(sessionIds: Iterable<string>): void {
		const seen = new Set<string>();
		for (const id of sessionIds) {
			if (seen.has(id)) continue;
			seen.add(id);
			for (const listener of [...this.pendingListeners]) listener(id);
		}
	}

	/** Add one request to the queue, show its row and keep its resolver. */
	private enqueue(
		params: acp.RequestPermissionRequest,
		display: PermissionDisplay | undefined,
		resolve: (response: acp.RequestPermissionResponse) => void,
		arrivedAt: number,
	): string {
		const requestId = crypto.randomUUID();
		const { sessionId, toolCallId } = rowKey(params, display);
		const normalizedOptions = normalizeOptions(params);
		this.requestQueue.push({
			requestId,
			toolCallId,
			options: normalizedOptions,
			sessionId,
		});

		// Emit tool_call with permission request via session update callback
		const toolCallInfo = params.toolCall;
		this.callbacks.onSessionUpdate({
			...requestRow(params, sessionId, toolCallId, display),
			status: toolCallInfo?.status || "pending",
			permissionRequest: {
				requestId,
				options: normalizedOptions,
				// I546: every waiting request shows its buttons; none waits
				// behind another, so nothing has to activate it later.
				isActive: true,
			},
			// Chat Timestamps: lets the row leave its wait out of its duration.
			requestedAt: Date.now(),
		});

		this.pendingRequests.set(requestId, {
			resolve,
			toolCallId,
			options: normalizedOptions,
			sessionId,
			askedBy: params.sessionId,
			rawKinds: new Map(params.options.map((o) => [o.optionId, o.kind])),
			requestMeta: params._meta,
			params,
			arrivedAt,
			mirrored: display?.mirrored === true,
		});
		this.notifyPending([params.sessionId]);
		return requestId;
	}

	/**
	 * Show a request that was already answered `cancelled` before it could be
	 * asked (its turn ended while it waited in the pending queue,
	 * [[Agent-Spawned Sessions]] §2 Adopt). One row, with the fields
	 * `cancelAll` sets and no buttons, whether auto-allow is on or off.
	 * Nothing waits on it and nothing can answer it.
	 */
	addSettled(
		params: acp.RequestPermissionRequest,
		_outcome: "cancelled",
		display?: PermissionDisplay,
	): void {
		const { sessionId, toolCallId } = rowKey(params, display);
		this.callbacks.onSessionUpdate({
			...requestRow(params, sessionId, toolCallId, display),
			status: "completed",
			permissionRequest: {
				requestId: crypto.randomUUID(),
				options: normalizeOptions(params),
				isCancelled: true,
				isActive: false,
			},
		});
		this.notifyPending([params.sessionId]);
	}

	/**
	 * b3 §12 Review: the row of this session's first waiting request; null
	 * when none waits. I546: every waiting request has its own buttons, so
	 * Review scrolls to this row and nothing is "ahead" of it.
	 */
	locatePendingFor(sessionId: string): { toolCallId: string } | null {
		for (const entry of this.requestQueue) {
			if (this.pendingRequests.get(entry.requestId)?.askedBy !== sessionId) continue;
			return { toolCallId: entry.toolCallId };
		}
		return null;
	}

	/** I546 D2: how many requests wait for an answer here. */
	pendingCount(): number {
		return this.pendingRequests.size;
	}

	/**
	 * I546 D2: the request that has waited longest, by arrival time. Not the
	 * queue's head: a moved request is appended with its original time.
	 */
	oldestPendingRequestId(): string | null {
		let oldest: { id: string; at: number } | null = null;
		for (const [id, request] of this.pendingRequests) {
			if (!oldest || request.arrivedAt < oldest.at) oldest = { id, at: request.arrivedAt };
		}
		return oldest?.id ?? null;
	}

	/** Whether a request from this session is waiting for an answer. */
	hasPendingFor(sessionId: string): boolean {
		for (const request of this.pendingRequests.values()) {
			if (request.askedBy === sessionId) return true;
		}
		return false;
	}

	/**
	 * Handle user's response to a permission request.
	 *
	 * Resolves the pending Promise and updates only this request's row; the
	 * others stay as they were (I546).
	 */
	respond(requestId: string, optionId: string, choice?: PermissionScopeChoice): void {
		const request = this.pendingRequests.get(requestId);
		if (!request) {
			return;
		}

		const { resolve, toolCallId, options, sessionId, rawKinds, requestMeta } = request;
		// I549: nothing else ever updates an agent-owned ask's row (Kiro sends
		// no update for its `turn_approval_…` id), so the answer finishes it;
		// otherwise the turn end would close it as interrupted.
		const finishes =
			(sessionId !== request.askedBy && !request.mirrored) || isAgentOwnedAsk(request.params);

		// Reflect the selection in the UI via session update. A row shown
		// under another session is never one of that tab's own calls, so its
		// final state comes only from here and the settle paths (b3 §1).
		this.callbacks.onSessionUpdate({
			type: "tool_call_update",
			sessionId,
			toolCallId,
			...(finishes && { status: "completed" as const }),
			permissionRequest: {
				requestId,
				options,
				selectedOptionId: optionId,
				isActive: false,
			},
			answeredAt: Date.now(),
		});

		request.detachAbort?.();
		const consent = kiroConsentForChoice(rawKinds.get(optionId), requestMeta, choice);
		resolve({
			outcome: {
				outcome: "selected",
				optionId,
			},
			...(consent && { _meta: { kiro: { consent } } }),
		});
		this.pendingRequests.delete(requestId);
		this.requestQueue = this.requestQueue.filter(
			(entry) => entry.requestId !== requestId,
		);
		this.notifyPending([request.askedBy]);
	}

	/**
	 * Cancel all pending permission requests.
	 *
	 * Called during cancel() and disconnect() to clean up.
	 * Updates UI to show cancelled state and resolves all Promises
	 * with cancelled outcome.
	 */
	cancelAll(): void {
		this.logger.log(
			`[PermissionManager] Cancelling ${this.pendingRequests.size} pending permission requests`,
		);
		const askers = [...this.pendingRequests.values()].map((r) => r.askedBy);
		this.pendingRequests.forEach((request, requestId) =>
			this.settleCancelled(requestId, request),
		);
		this.pendingRequests.clear();
		this.requestQueue = [];
		this.notifyPending(askers);
	}

	/**
	 * Cancel every pending request except those the named sessions asked
	 * (b3 §1: parent Stop cancels the parent's own requests and unknown,
	 * unlinked IDs' requests, never a linked helper's, because a helper is
	 * stopped from its own row).
	 */
	cancelExcept(keepSessionIds: Iterable<string>): void {
		const keep = new Set(keepSessionIds);
		const askers: string[] = [];
		for (const entry of [...this.requestQueue]) {
			const request = this.pendingRequests.get(entry.requestId);
			if (!request || keep.has(request.askedBy)) continue;
			this.settleCancelled(entry.requestId, request);
			this.pendingRequests.delete(entry.requestId);
			askers.push(request.askedBy);
		}
		this.requestQueue = this.requestQueue.filter((entry) =>
			this.pendingRequests.has(entry.requestId),
		);
		this.notifyPending(askers);
	}

	/**
	 * Cancel the pending requests one session asked, and only those
	 * ([[Agent-Spawned Sessions]] §1 Working: an approval can't outlive its
	 * turn). Other sessions' requests in this manager keep waiting, and stay
	 * answerable (I546).
	 */
	cancelForSession(sessionId: string): void {
		let removed = false;
		for (const [requestId, request] of [...this.pendingRequests]) {
			if (request.askedBy !== sessionId) continue;
			this.settleCancelled(requestId, request);
			this.pendingRequests.delete(requestId);
			removed = true;
		}
		this.requestQueue = this.requestQueue.filter((entry) =>
			this.pendingRequests.has(entry.requestId),
		);
		if (removed) this.notifyPending([sessionId]);
	}

	/**
	 * Settle every request whose row is shown under this session (its
	 * display session): the session's own, a linked helper's or an unknown
	 * ID's ([[Pending approvals when a chat clears]] §2, after a successful
	 * `session/close`). Each is answered `cancelled`.
	 */
	cancelShownUnder(sessionId: string): void {
		const askers: string[] = [];
		for (const [requestId, request] of [...this.pendingRequests]) {
			if (request.sessionId !== sessionId) continue;
			this.settleCancelled(requestId, request);
			this.pendingRequests.delete(requestId);
			askers.push(request.askedBy);
		}
		if (askers.length === 0) return;
		this.requestQueue = this.requestQueue.filter((entry) =>
			this.pendingRequests.has(entry.requestId),
		);
		this.notifyPending(askers);
	}

	/** Whether this manager still holds the request (§3 restore). */
	holdsRequest(requestId: string): boolean {
		return this.pendingRequests.has(requestId);
	}

	/** Show one request as cancelled and answer it `cancelled`. */
	private settleCancelled(requestId: string, request: PendingPermission): void {
		request.detachAbort?.();
		this.callbacks.onSessionUpdate({
			type: "tool_call_update",
			sessionId: request.sessionId,
			toolCallId: request.toolCallId,
			// §3: a mirrored asker's own update sets the status.
			...(!request.mirrored && { status: "completed" as const }),
			permissionRequest: {
				requestId,
				options: request.options,
				isCancelled: true,
				isActive: false,
			},
		});
		request.resolve({ outcome: { outcome: "cancelled" } });
	}

}

/**
 * The session a request's row is shown under and its key there. A request
 * shown in another session's tab is keyed by `(askingSession, toolCallId)`,
 * so it can't overwrite that tab's own tool call with the same ID.
 */
function rowKey(
	params: acp.RequestPermissionRequest,
	display: PermissionDisplay | undefined,
): { sessionId: string; toolCallId: string } {
	const rawId = params.toolCall?.toolCallId || crypto.randomUUID();
	const sessionId = display?.sessionId ?? params.sessionId;
	return {
		sessionId,
		toolCallId:
			sessionId === params.sessionId || display?.rawToolCallId
				? rawId
				: `${params.sessionId}:${rawId}`,
	};
}

/** The `tool_call` row for a request, without its status and buttons. */
function requestRow(
	params: acp.RequestPermissionRequest,
	sessionId: string,
	toolCallId: string,
	display: PermissionDisplay | undefined,
) {
	const toolCallInfo = params.toolCall;
	// b3 §6: a spawn request's row shows the helper's task.
	const spawnTask =
		(params._meta as { kiro?: { toolId?: unknown } } | undefined)?.kiro?.toolId ===
		"create_session"
			? readSpawnTask(params._meta)
			: null;
	// I549: a Kiro "Review changes" row names the files it covers; the
	// transcript writer fills their diffs.
	const reviewFiles = readTurnApprovalFiles(params);
	// I544 P3: Kiro's end-of-turn review (Autopilot decides it) gets no
	// "why Kiro asks" line. Set on every Kiro row so a re-ask replaces it.
	const isKiroRow = (params._meta as { kiro?: unknown } | undefined)?.kiro !== undefined;
	const kiroAsk = readKiroAsk(params);
	return {
		type: "tool_call" as const,
		sessionId,
		toolCallId,
		title: display?.title ?? toolCallInfo?.title ?? undefined,
		kind: (toolCallInfo?.kind as acp.ToolKind | undefined) ?? undefined,
		content: AcpTypeConverter.toToolCallContent(toolCallInfo?.content),
		rawInput: toolCallInfo?.rawInput as { [k: string]: unknown } | undefined,
		// b3 §1: a row shown under another session names who asked, so the
		// tab never treats it as one of its own calls.
		...(sessionId !== params.sessionId && { askedBy: params.sessionId }),
		...(spawnTask && { spawnTask }),
		...(reviewFiles && reviewFiles.length > 0 && { reviewFiles }),
		...(isKiroRow && { kiroTurnApproval: isAgentOwnedAsk(params) }),
		// I544 P5: why Kiro asks, for the card line; set on every Kiro row
		// ("none" without a consent record) so a re-ask always replaces it.
		...(isKiroRow && { kiroAsk: kiroAsk ?? "none" }),
	};
}

function normalizeOptions(
	params: acp.RequestPermissionRequest,
): PermissionOption[] {
	return params.options.map((option) => {
		const normalizedKind =
			option.kind === "reject_always" ? "reject_once" : option.kind;
		const kind: PermissionOption["kind"] = normalizedKind
			? normalizedKind
			: option.name.toLowerCase().includes("allow")
				? "allow_once"
				: "reject_once";

		const scopeOffer = kiroScopeOffer(option.kind, params._meta);
		const oneChat = kiroAlwaysLastsOneChat(option.kind, params._meta);
		return {
			optionId: option.optionId,
			name: option.name,
			kind,
			...(scopeOffer && { scopeOffer }),
			...(oneChat && { alwaysLastsOneChat: true as const }),
		};
	});
}
