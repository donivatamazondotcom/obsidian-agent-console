import * as acp from "@agentclientprotocol/sdk";
import type { PermissionOption, PermissionScopeChoice } from "../types/chat";
import type { SessionUpdate } from "../types/session";
import { AcpTypeConverter } from "./type-converter";
import { kiroConsentForChoice, kiroScopeOffer } from "./kiro-v3";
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
}

/**
 * Manages permission request lifecycle for ACP agent operations.
 *
 * Handles:
 * - Receiving permission requests from the agent (via ACP protocol)
 * - Auto-approval based on user settings
 * - Queuing requests (only one active at a time in UI)
 * - Resolving/cancelling pending permission Promises
 * - Notifying UI of permission state changes
 *
 * This class was extracted from AcpClient to separate the permission
 * state machine from the main protocol adapter.
 */
export class PermissionManager {
	private logger: Logger;
	private callbacks: PermissionManagerCallbacks;
	private autoAllow: boolean;

	/** Map of pending permission requests awaiting user response */
	private pendingRequests = new Map<string, PendingPermission>();

	/** Queue of permission requests (first entry is the active one in UI) */
	private requestQueue: Array<{
		requestId: string;
		toolCallId: string;
		options: PermissionOption[];
		sessionId: string;
	}> = [];

	constructor(callbacks: PermissionManagerCallbacks, autoAllow: boolean) {
		this.logger = getLogger();
		this.callbacks = callbacks;
		this.autoAllow = autoAllow;
	}

	/**
	 * Update the auto-allow setting.
	 * Called by AcpClient during initialize() when settings are read.
	 */
	setAutoAllow(autoAllow: boolean): void {
		this.autoAllow = autoAllow;
	}

	getAutoAllow(): boolean {
		return this.autoAllow;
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
	): Promise<acp.RequestPermissionResponse> {
		this.logger.log(
			"[PermissionManager] Permission request received:",
			params,
		);

		// If auto-allow is enabled, automatically approve the first allow option
		if (this.autoAllow) {
			const allowOption =
				params.options.find(
					(option) =>
						option.kind === "allow_once" ||
						option.kind === "allow_always" ||
						(!option.kind &&
							option.name.toLowerCase().includes("allow")),
				) || params.options[0]; // fallback to first option

			this.logger.log(
				"[PermissionManager] Auto-allowing permission request:",
				allowOption,
			);

			return Promise.resolve({
				outcome: {
					outcome: "selected",
					optionId: allowOption.optionId,
				},
			});
		}

		// Generate unique ID for this permission request
		const requestId = crypto.randomUUID();
		const { sessionId, toolCallId } = rowKey(params, display);
		const normalizedOptions = normalizeOptions(params);

		const isFirstRequest = this.requestQueue.length === 0;

		// Prepare permission request data
		const permissionRequestData = {
			requestId: requestId,
			options: normalizedOptions,
			isActive: isFirstRequest,
		};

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
			permissionRequest: permissionRequestData,
			// Chat Timestamps: lets the row leave its wait out of its duration.
			requestedAt: Date.now(),
		});

		// Return a Promise that will be resolved when user clicks a button
		return new Promise((resolve) => {
			this.pendingRequests.set(requestId, {
				resolve,
				toolCallId,
				options: normalizedOptions,
				sessionId,
				askedBy: params.sessionId,
				rawKinds: new Map(params.options.map((o) => [o.optionId, o.kind])),
				requestMeta: params._meta,
			});
		});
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
	 * Resolves the pending Promise, updates UI, and activates the next
	 * queued request if any.
	 */
	respond(requestId: string, optionId: string, choice?: PermissionScopeChoice): void {
		const request = this.pendingRequests.get(requestId);
		if (!request) {
			return;
		}

		const { resolve, toolCallId, options, sessionId, rawKinds, requestMeta } = request;

		// Reflect the selection in the UI via session update
		this.callbacks.onSessionUpdate({
			type: "tool_call_update",
			sessionId,
			toolCallId,
			permissionRequest: {
				requestId,
				options,
				selectedOptionId: optionId,
				isActive: false,
			},
			answeredAt: Date.now(),
		});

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
		this.activateNext();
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
		this.pendingRequests.forEach((request, requestId) =>
			this.settleCancelled(requestId, request),
		);
		this.pendingRequests.clear();
		this.requestQueue = [];
	}

	/**
	 * Cancel the pending requests one session asked, and only those
	 * ([[Agent-Spawned Sessions]] §1 Working: an approval can't outlive its
	 * turn). Other sessions' requests in this manager keep waiting. When the
	 * active request is among the removed, the next one becomes active,
	 * because only `respond()` moves the one-at-a-time queue on otherwise.
	 */
	cancelForSession(sessionId: string): void {
		const activeId = this.requestQueue[0]?.requestId;
		let removedActive = false;
		for (const [requestId, request] of [...this.pendingRequests]) {
			if (request.askedBy !== sessionId) continue;
			this.settleCancelled(requestId, request);
			this.pendingRequests.delete(requestId);
			if (requestId === activeId) removedActive = true;
		}
		this.requestQueue = this.requestQueue.filter((entry) =>
			this.pendingRequests.has(entry.requestId),
		);
		if (removedActive) this.activateNext();
	}

	/** Show one request as cancelled and answer it `cancelled`. */
	private settleCancelled(requestId: string, request: PendingPermission): void {
		this.callbacks.onSessionUpdate({
			type: "tool_call_update",
			sessionId: request.sessionId,
			toolCallId: request.toolCallId,
			status: "completed",
			permissionRequest: {
				requestId,
				options: request.options,
				isCancelled: true,
				isActive: false,
			},
		});
		request.resolve({ outcome: { outcome: "cancelled" } });
	}

	/**
	 * Activate the next queued permission request in UI.
	 */
	private activateNext(): void {
		if (this.requestQueue.length === 0) {
			return;
		}

		const next = this.requestQueue[0];
		const pending = this.pendingRequests.get(next.requestId);
		if (!pending) {
			return;
		}

		this.callbacks.onSessionUpdate({
			type: "tool_call_update",
			sessionId: next.sessionId,
			toolCallId: next.toolCallId,
			permissionRequest: {
				requestId: next.requestId,
				options: pending.options,
				isActive: true,
			},
		});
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
			sessionId === params.sessionId ? rawId : `${params.sessionId}:${rawId}`,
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
	return {
		type: "tool_call" as const,
		sessionId,
		toolCallId,
		title: display?.title ?? toolCallInfo?.title ?? undefined,
		kind: (toolCallInfo?.kind as acp.ToolKind | undefined) ?? undefined,
		content: AcpTypeConverter.toToolCallContent(toolCallInfo?.content),
		rawInput: toolCallInfo?.rawInput as { [k: string]: unknown } | undefined,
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
		return {
			optionId: option.optionId,
			name: option.name,
			kind,
			...(scopeOffer && { scopeOffer }),
		};
	});
}
