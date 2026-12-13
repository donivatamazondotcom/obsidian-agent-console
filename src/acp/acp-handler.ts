import * as acp from "@agentclientprotocol/sdk";

import type { SessionUpdate } from "../types/session";
import type { McpAuthEvent } from "../types/mcp-auth";
import type {
	KiroMcpStatusParams,
	McpOauthRequestParams,
	McpServerInitializedParams,
	OpenExternalUrlParams,
} from "./mcp-auth-parsers";
import { AcpTypeConverter } from "./type-converter";
import type { PermissionManager } from "./permission-handler";
import type { TerminalManager } from "./terminal-handler";
import type { Logger } from "../utils/logger";
import {
	readEngineMarker,
	readSpawnLink,
	readSpawnPermission,
	readToolCallClose,
	type KiroSessionNotifyParams,
	type KiroSessionsChangedParams,
} from "./kiro-session-parsers";
import {
	closeSpawn,
	decideUnownedTurnStart,
	EMPTY_HELPER_REGISTRY,
	EMPTY_PENDING_QUEUE,
	enqueuePending,
	hasOpenSpawn,
	isLinked,
	linkHelper,
	openSpawn,
	recordMarker,
	recordRosterRow,
	releaseHeldTurnStarts,
	settlePendingApprovals,
	takePending,
	type HelperRegistry,
	type PendingQueue,
} from "./helper-sessions";
import {
	INITIAL_ENGINE_TURN_STATE,
	reduceEngineTurn,
	type EngineTurnInput,
	type EngineTurnState,
} from "./engine-turn";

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
	private pendingQueue: PendingQueue<unknown> = EMPTY_PENDING_QUEUE;
	private engineTurns = new Map<string, EngineTurnState>();
	private heldTurnStarts = new Set<string>();
	/**
	 * Bumped on every process reset, so late results from a killed process
	 * (a prompt settling, a spawn answered) can't write into the new state.
	 */
	private trackingGeneration = 0;
	/** Outstanding `session/load` per session (overlapping loads, b1 L5). */
	private loadsOutstanding = new Map<string, number>();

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
	) {}

	// ====================================================================
	// Agent-Spawned Sessions (slice (b), PR b1): facts only
	// ====================================================================

	/** Read-only view for tests and b2 consumers. */
	getHelperRegistry(): HelperRegistry {
		return this.helperRegistry;
	}

	getPendingQueue(): PendingQueue<unknown> {
		return this.pendingQueue;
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
	resetProcessTracking(): void {
		this.replayCounts.clear();
		for (const id of [...this.engineTurns.keys()]) {
			this.feedEngineTurn(id, { kind: "teardown" });
		}
		this.engineTurns.clear();
		this.loadsOutstanding.clear();
		this.trackingGeneration++;
		this.helperRegistry = EMPTY_HELPER_REGISTRY;
		this.pendingQueue = EMPTY_PENDING_QUEUE;
		this.heldTurnStarts.clear();
	}

	private feedEngineTurn(sessionId: string, input: EngineTurnInput): void {
		if (!this.isKiroV3()) return;
		const prev = this.engineTurns.get(sessionId) ?? INITIAL_ENGINE_TURN_STATE;
		const { state, effects } = reduceEngineTurn(prev, input);
		this.engineTurns.set(sessionId, state);
		// b1: effects are recorded, not delivered (b2 drives the tab's anchor).
		if (effects.length > 0) {
			this.logger.log("engineTurn:", { sessionId, effects });
		}
	}

	/** The connection's owned set (§1): this client's session and linked helpers. */
	private isOwned(sessionId: string): boolean {
		return (
			sessionId === this.getCurrentSessionId() ||
			isLinked(this.helperRegistry, sessionId)
		);
	}

	private link(helperId: string, parentSessionId: string): void {
		if (isLinked(this.helperRegistry, helperId)) return;
		this.helperRegistry = linkHelper(
			this.helperRegistry,
			helperId,
			parentSessionId,
		);
		this.heldTurnStarts.delete(helperId);
		// b1: no helper tab yet — the queued items are cleared, as for an
		// unlinked ID. Waiting approvals were never queued in b1.
		const taken = takePending(this.pendingQueue, helperId);
		this.pendingQueue = taken.queue;
		this.logger.log("helperLinked:", {
			helperId,
			parentSessionId,
			queued: taken.items.length,
			dropped: taken.dropped,
		});
	}

	private releaseHeld(): void {
		if (this.heldTurnStarts.size === 0 || hasOpenSpawn(this.helperRegistry)) {
			return;
		}
		const show = releaseHeldTurnStarts(this.helperRegistry, [
			...this.heldTurnStarts,
		]);
		this.heldTurnStarts.clear();
		for (const id of show) this.logger.log("unownedSessionWorking:", { id });
	}

	/** Record Kiro V3 facts from one `session/update` (never emits). */
	private trackKiroUpdate(sessionId: string, update: unknown): void {
		const marker = readEngineMarker(update);
		if (marker) {
			const owned = this.isOwned(sessionId);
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
				else if (d.kind === "show") {
					this.logger.log("unownedSessionWorking:", { id: sessionId });
				}
			}
			const r = recordMarker(this.helperRegistry, sessionId, marker);
			this.helperRegistry = r.registry;
			if (r.settleApprovals) {
				const s = settlePendingApprovals(this.pendingQueue, sessionId);
				this.pendingQueue = s.queue;
			}
			if (
				marker.type === "engine_turn" &&
				sessionId === this.getCurrentSessionId()
			) {
				this.feedEngineTurn(sessionId, {
					kind: marker.phase === "start" ? "turn_start" : "turn_end",
					turnId: marker.turnId,
				});
			}
			// A turn_end or a new turn_start can close spawns (§1 Working).
			if (marker.type === "engine_turn") this.releaseHeld();
		}
		if (this.isOwned(sessionId)) {
			const helperId = readSpawnLink(update);
			if (helperId) this.link(helperId, sessionId);
			const closed = readToolCallClose(update);
			if (closed) {
				this.helperRegistry = closeSpawn(
					this.helperRegistry,
					closed.toolCallId,
				);
				this.releaseHeld();
			}
		} else {
			this.pendingQueue = enqueuePending(this.pendingQueue, sessionId, {
				kind: "update",
				payload: update,
			}).queue;
		}
	}

	/** `_kiro/sessions/changed` (V3): registry facts and roster links. */
	sessionsChanged(params: KiroSessionsChangedParams): Promise<void> {
		if (!this.isKiroV3()) return Promise.resolve();
		for (const row of params.upserted) {
			this.helperRegistry = recordRosterRow(this.helperRegistry, row);
			if (row.parentSessionId && this.isOwned(row.parentSessionId)) {
				this.link(row.sessionId, row.parentSessionId);
			}
		}
		return Promise.resolve();
	}

	/** `_kiro/session/notify` (V3): queued for sessions no tab follows (b1). */
	sessionNotify(params: KiroSessionNotifyParams): Promise<void> {
		if (!this.isKiroV3() || this.sideSessions.has(params.sessionId)) {
			return Promise.resolve();
		}
		if (!this.isOwned(params.sessionId)) {
			this.pendingQueue = enqueuePending(this.pendingQueue, params.sessionId, {
				kind: "notify",
				payload: params,
			}).queue;
		}
		return Promise.resolve();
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
		const loads = (this.loadsOutstanding.get(sessionId) ?? 1) - 1;
		if (loads > 0) {
			this.loadsOutstanding.set(sessionId, loads);
		} else {
			this.loadsOutstanding.delete(sessionId);
			this.feedEngineTurn(sessionId, { kind: "load_settle" });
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

	/** Emit a session update to all listeners. Filters by current sessionId. */
	emitSessionUpdate(update: SessionUpdate): void {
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
		if (this.isKiroV3()) {
			this.trackKiroUpdate(sessionId, update);
			// Helper traffic, linked or not, doesn't count toward this tab's
			// empty-response check (Agent-Spawned Sessions § Hot-path cost).
			if (sessionId !== this.getCurrentSessionId()) {
				return Promise.resolve();
			}
		}
		this.promptSessionUpdateCount++;
		const replayed = this.replayCounts.get(sessionId);
		if (replayed !== undefined && isConversationUpdate(update.sessionUpdate)) {
			this.replayCounts.set(sessionId, replayed + 1);
		}
		this.logger.log("sessionUpdate:", {
			sessionId,
			type: update.sessionUpdate,
		});
		// Chat Timestamps: an update inside a load's replay window is history,
		// so it is tagged here, where it enters, and message state gives it
		// no times (Decision 8).
		const emit =
			replayed !== undefined
				? (u: SessionUpdate) =>
						this.emitSessionUpdate({ ...u, replayed: true })
				: (u: SessionUpdate) => this.emitSessionUpdate(u);

		switch (update.sessionUpdate) {
			case "agent_message_chunk":
			case "agent_thought_chunk":
			case "user_message_chunk":
				if (update.content.type === "text") {
					emit({
						type: update.sessionUpdate,
						sessionId,
						text: update.content.text,
					});
				}
				break;

			case "tool_call":
			case "tool_call_update":
				emit({
					type: update.sessionUpdate,
					sessionId,
					toolCallId: update.toolCallId,
					// Chat Timestamps (C3): only an update carrying the tool's
					// output counts as output for its row.
					...(update.sessionUpdate === "tool_call_update" &&
					carriesToolOutput(update._meta)
						? { carriesOutput: true }
						: {}),
					title: update.title ?? undefined,
					// I356: a missing status stays missing; message state
					// keeps the row's status and defaults only a new row.
					status: update.status ?? undefined,
					kind: update.kind ?? undefined,
					content: AcpTypeConverter.toToolCallContent(update.content),
					locations: update.locations ?? undefined,
					rawInput: update.rawInput as
						| { [k: string]: unknown }
						| undefined,
					rawOutput: update.rawOutput as
						| { [k: string]: unknown }
						| undefined,
				});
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
		return Promise.resolve();
	}

	requestPermission(
		params: acp.RequestPermissionRequest,
	): Promise<acp.RequestPermissionResponse> {
		if (this.sideSessions.has(params.sessionId)) {
			return Promise.resolve({ outcome: { outcome: "cancelled" } });
		}
		const spawnToolCallId = this.isKiroV3()
			? readSpawnPermission(params)
			: null;
		const answer = this.permissionManager.request(params);
		if (!spawnToolCallId) return answer;
		// §8: a spawn is open from an allow answer (user or Auto-allow).
		const owner = params.sessionId;
		const generation = this.trackingGeneration;
		return answer.then((res) => {
			if (
				generation === this.trackingGeneration &&
				isAllowAnswer(params, res) &&
				this.isOwned(owner)
			) {
				this.helperRegistry = openSpawn(
					this.helperRegistry,
					owner,
					spawnToolCallId,
				);
			}
			return res;
		});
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
		this.logger.log(
			"createTerminal called with params:",
			params,
		);

		const terminalId = this.terminalManager.createTerminal({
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
		const result = this.terminalManager.getOutput(params.terminalId);
		if (!result) {
			throw new Error(`Terminal ${params.terminalId} not found`);
		}
		return Promise.resolve(result);
	}

	async waitForTerminalExit(
		params: acp.WaitForTerminalExitRequest,
	): Promise<acp.WaitForTerminalExitResponse> {
		return await this.terminalManager.waitForExit(params.terminalId);
	}

	killTerminal(
		params: acp.KillTerminalRequest,
	): Promise<acp.KillTerminalResponse> {
		const success = this.terminalManager.killTerminal(params.terminalId);
		if (!success) {
			throw new Error(`Terminal ${params.terminalId} not found`);
		}
		return Promise.resolve({});
	}

	releaseTerminal(
		params: acp.ReleaseTerminalRequest,
	): Promise<acp.ReleaseTerminalResponse> {
		const success = this.terminalManager.releaseTerminal(params.terminalId);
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
export function carriesToolOutput(meta: unknown): boolean {
	if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
		return false;
	}
	return TOOL_OUTPUT_META_KEYS.some((key) =>
		Object.prototype.hasOwnProperty.call(meta, key),
	);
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
