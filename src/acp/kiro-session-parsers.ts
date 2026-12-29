/**
 * Kiro CLI V3 session-tool wire shapes, read at the `acp/` edge
 * ([[Agent-Spawned Sessions]] slice (b), §1, §3, §4, §8).
 *
 * Everything here is total and side-effect free: raw ACP / extension payloads
 * in, domain values out. Nothing outside `acp/` sees the raw shapes.
 *
 * Measured facts this relies on (Kiro Session Messaging T09–T18):
 * - Turn markers ride the session's own `session/update` stream as
 *   `session_info_update` with `_meta.kiro.kind` `turn_start` (`turnId`) and
 *   `turn_end` (same `turnId`, `turnEnd.stopReason`).
 * - Approvals are bracketed by `pending_interaction` / `interaction_resolved`
 *   (keys `pendingInteraction` / `interactionResolved`, with `toolCallId`).
 * - A `session/load` replays saved markers with `_meta.kiro.replay: true`;
 *   replayed items never count as live facts.
 * - A spawn's `session/request_permission` carries
 *   `_meta.kiro.toolId: "create_session"`; its `tool_call` does not.
 */
import type {
	EngineInteractionEvent,
	EngineTurnEvent,
} from "../types/session";
import type { KiroAsk, ReviewFile } from "../types/chat";

/** `_kiro/session/notify`: a message from another session arrived. */
export const KIRO_SESSION_NOTIFY_METHOD = "_kiro/session/notify";

/** `_kiro/sessions/changed`: roster rows (status, title, relationships). */
export const KIRO_SESSIONS_CHANGED_METHOD = "_kiro/sessions/changed";

export interface KiroSessionNotifyParams {
	/** The target session. */
	sessionId: string;
	callerSessionId?: string;
	severity?: string;
	message: string;
	notifyId?: string;
}

export interface KiroRosterRow {
	sessionId: string;
	/** The agent's own words; display only (T17: model-writable). */
	status?: string;
	title?: string;
	/** `sessionRelationships.parent`, when the row carries one. */
	parentSessionId?: string;
}

export interface KiroSessionsChangedParams {
	upserted: KiroRosterRow[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}
function optString(v: unknown): string | undefined {
	return typeof v === "string" ? v : undefined;
}

function kiroMeta(v: unknown): Record<string, unknown> | null {
	if (!isRecord(v)) return null;
	const meta = v._meta;
	if (!isRecord(meta)) return null;
	const kiro = meta.kiro;
	return isRecord(kiro) ? kiro : null;
}

/** True when the item carries `_meta.kiro.replay: true` (history, not live). */
export function isReplayed(item: unknown): boolean {
	return kiroMeta(item)?.replay === true;
}

/**
 * Parser for `_kiro/session/notify`. Throws on a payload without string
 * `sessionId` and `message`, like the other extension parsers, so the SDK
 * rejects it instead of handing the handler a half-formed value.
 */
export function parseSessionNotify(params: unknown): KiroSessionNotifyParams {
	if (!isRecord(params)) {
		throw new Error(`${KIRO_SESSION_NOTIFY_METHOD}: params must be an object`);
	}
	const sessionId = params.sessionId;
	const message = params.message;
	if (typeof sessionId !== "string" || typeof message !== "string") {
		throw new Error(
			`${KIRO_SESSION_NOTIFY_METHOD}: sessionId and message must be strings`,
		);
	}
	return {
		sessionId,
		message,
		// §4: an empty caller names no session, so it is read as absent.
		callerSessionId: optString(params.callerSessionId) || undefined,
		severity: optString(params.severity),
		notifyId: optString(params.notifyId),
	};
}

/**
 * Parser for `_kiro/sessions/changed`. Tolerant per row: a row without a
 * string `sessionId` is dropped, a non-string field is left out.
 */
export function parseSessionsChanged(
	params: unknown,
): KiroSessionsChangedParams {
	const raw = isRecord(params) ? params.upserted : undefined;
	const upserted: KiroRosterRow[] = [];
	if (Array.isArray(raw)) {
		for (const r of raw) {
			if (!isRecord(r) || typeof r.sessionId !== "string") continue;
			const rel = r.sessionRelationships;
			const parent = isRecord(rel) ? optString(rel.parent) : undefined;
			upserted.push({
				sessionId: r.sessionId,
				...(typeof r.status === "string" ? { status: r.status } : {}),
				...(typeof r.title === "string" ? { title: r.title } : {}),
				...(parent ? { parentSessionId: parent } : {}),
			});
		}
	}
	return { upserted };
}

/**
 * Read a turn or interaction marker from a raw ACP `session/update` `update`
 * object. Returns null for anything else, and for replayed markers (the
 * resolver and registry never see history).
 */
export function readEngineMarker(
	update: unknown,
): EngineTurnEvent | EngineInteractionEvent | null {
	if (!isRecord(update) || update.sessionUpdate !== "session_info_update") {
		return null;
	}
	const kiro = kiroMeta(update);
	if (!kiro || kiro.replay === true) return null;
	if (kiro.kind === "turn_start" && typeof kiro.turnId === "string") {
		return { type: "engine_turn", phase: "start", turnId: kiro.turnId };
	}
	if (kiro.kind === "turn_end" && typeof kiro.turnId === "string") {
		const end = kiro.turnEnd;
		const stopReason = isRecord(end) ? optString(end.stopReason) : undefined;
		return {
			type: "engine_turn",
			phase: "end",
			turnId: kiro.turnId,
			...(stopReason ? { stopReason } : {}),
		};
	}
	const pending = kiro.pendingInteraction;
	if (isRecord(pending) && typeof pending.toolCallId === "string") {
		return {
			type: "engine_interaction",
			phase: "open",
			toolCallId: pending.toolCallId,
		};
	}
	const resolved = kiro.interactionResolved;
	if (isRecord(resolved) && typeof resolved.toolCallId === "string") {
		return {
			type: "engine_interaction",
			phase: "resolved",
			toolCallId: resolved.toolCallId,
		};
	}
	return null;
}

/**
 * The helper a `create_session` call created: a completed, non-replayed
 * `tool_call_update` whose `rawOutput` object carries a string `sessionId`
 * and `relationshipRecorded: true` (T09). Null otherwise; a replayed update's
 * `rawOutput` is a string (trace5-B), and the replay flag is checked too.
 */
export function readSpawnLink(update: unknown): string | null {
	if (!isRecord(update) || update.sessionUpdate !== "tool_call_update") {
		return null;
	}
	if (isReplayed(update) || update.status !== "completed") return null;
	const out = update.rawOutput;
	if (!isRecord(out)) return null;
	return typeof out.sessionId === "string" && out.relationshipRecorded === true
		? out.sessionId
		: null;
}

/**
 * I429: Kiro V3's ID for the model output a text or thought chunk belongs
 * to (`_meta.kiro.replayId`; one value per output on 3.12.1-nightly.2).
 * Null when absent, empty or not a string.
 */
export function readKiroOutputId(meta: unknown): string | null {
	if (!isRecord(meta) || !isRecord(meta.kiro)) return null;
	const id = meta.kiro.replayId;
	return typeof id === "string" && id.length > 0 ? id : null;
}

/** A non-replayed tool call that finished: `completed` or `failed`. */
export function readToolCallClose(
	update: unknown,
): { toolCallId: string; status: "completed" | "failed" } | null {
	if (!isRecord(update) || update.sessionUpdate !== "tool_call_update") {
		return null;
	}
	if (isReplayed(update) || typeof update.toolCallId !== "string") return null;
	return update.status === "completed" || update.status === "failed"
		? { toolCallId: update.toolCallId, status: update.status }
		: null;
}

/**
 * Whether a permission request is one the agent's own control decides, so
 * Auto-allow never answers it (I536 D4 delta). Kiro V3 sends its end-of-turn
 * "Review changes" ask with `_meta.kiro.type` and `askKind` set to
 * `"turn_approval"`, only while its Autopilot option is off (probe
 * 2026-12-23, kiro-cli 3.14.1-nightly.3). Pure and total.
 */
export function isAgentOwnedAsk(params: unknown): boolean {
	const kiro = kiroMeta(params);
	return kiro?.type === "turn_approval" || kiro?.askKind === "turn_approval";
}

/**
 * I544 P5 (D8): Kiro V3's reason for an ask, from `_meta.kiro.consent`
 * (probed 12/28, kiro-cli 3.14.1-nightly.12). No command-text matching.
 * - `askRule`: the agent config's own `ask` (`alwaysAllowUnavailableReason`
 *   `ask_rule`, whatever `askType` says). Held.
 * - `protectedPath`: Kiro's own tools writing its config files (`source`
 *   `kiro-scope:protected-path`, D9 (a)). Held.
 * - `spawn`: a `create_session` ask (Kiro's own per-spawn rule).
 * - `notSaveable`: a command Kiro can't save a rule for
 *   (`command_not_saveable`).
 * - `noRule`: no rule covers it (not `explicit`, no reason, a source that
 *   isn't `kiro-scope`).
 * - `kiroOwn`: another of Kiro's own rules (`kiro-scope*` or `kiro_rule`).
 * - `other`: any other consent record.
 * Undefined when the request has no consent record (Kiro V2, other agents).
 * Pure and total.
 */
export function readKiroAsk(params: unknown): KiroAsk | undefined {
	const kiro = kiroMeta(params);
	const consent = kiro?.consent;
	if (!isRecord(consent)) return undefined;
	const reason = consent.alwaysAllowUnavailableReason;
	const source = typeof consent.source === "string" ? consent.source : undefined;
	if (reason === "ask_rule") return "askRule";
	if (source === "kiro-scope:protected-path") return "protectedPath";
	if (kiro?.toolId === "create_session") return "spawn";
	if (reason === "command_not_saveable") return "notSaveable";
	const kiroScope = source !== undefined && source.startsWith("kiro-scope");
	if (kiroScope || reason === "kiro_rule") return "kiroOwn";
	if (consent.askType !== "explicit" && reason === undefined) return "noRule";
	return "other";
}

/** I544 P5: whether Auto-allow must leave this ask for the user. */
export function isHeldKiroAsk(ask: KiroAsk | undefined): boolean {
	return ask === "askRule" || ask === "protectedPath";
}

/**
 * I549: the files a Kiro V3 "Review changes" ask covers. The request's
 * `toolCall` carries no content; the files come only in `_meta.kiro.files`
 * as `{ path, toolCallId, snapshotUri? }` (probe 2026-12-28, kiro-cli
 * 3.14.1-nightly.12). Null for any other request; malformed entries are
 * dropped; `snapshotUri` is ignored. Pure and total.
 */
export function readTurnApprovalFiles(params: unknown): ReviewFile[] | null {
	if (!isAgentOwnedAsk(params)) return null;
	const files = kiroMeta(params)?.files;
	if (!Array.isArray(files)) return [];
	const out: ReviewFile[] = [];
	for (const f of files) {
		if (!isRecord(f) || typeof f.path !== "string") continue;
		out.push(typeof f.toolCallId === "string" ? { path: f.path, toolCallId: f.toolCallId } : { path: f.path });
	}
	return out;
}

/**
 * The spawn request's `toolCallId` when a raw `session/request_permission`
 * is a non-replayed `create_session` ask (T18: only the permission request
 * names the tool). Null otherwise.
 */
export function readSpawnPermission(params: unknown): string | null {
	if (!isRecord(params) || isReplayed(params)) return null;
	if (kiroMeta(params)?.toolId !== "create_session") return null;
	const tc = params.toolCall;
	return isRecord(tc) && typeof tc.toolCallId === "string"
		? tc.toolCallId
		: null;
}
