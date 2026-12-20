/**
 * Normalizes an ACP `StopReason` into the app's `TurnStopKind`.
 *
 * Lives at the `acp/` edge (anti-corruption boundary) so the raw SDK strings
 * never reach hooks or UI. Total: an unrecognized or missing value maps to
 * `unknown` rather than throwing, because ACP may add stop reasons.
 * See [[Tab Attention States]].
 */
import type { EngineStopKind, TurnStopKind, WorkingEndKind } from "../types/session";

export function toTurnStopKind(raw: unknown): TurnStopKind {
	switch (raw) {
		case "end_turn":
			return "endTurn";
		case "max_tokens":
			return "maxTokens";
		case "max_turn_requests":
			return "maxRequests";
		case "refusal":
			return "refusal";
		case "cancelled":
			return "cancelled";
		default:
			return "unknown";
	}
}

/**
 * A Kiro V3 `turn_end` marker's `stopReason` ([[Agent-Spawned Sessions]] §3):
 * the prompted-turn kinds plus `error`. Total.
 */
export function toEngineStopKind(raw: unknown): EngineStopKind {
	return raw === "error" ? "error" : toTurnStopKind(raw);
}

/**
 * I500: how a §8 working row's turn ended, from its closing `turn_end`'s
 * stop reason. Only `end_turn` is a finished turn; a refusal, a limit or an
 * unknown reason is a turn that ended. Total.
 */
export function workingEndFor(raw: unknown): WorkingEndKind {
	switch (toEngineStopKind(raw)) {
		case "cancelled":
			return "stopped";
		case "endTurn":
			return "finished";
		case "error":
			return "error";
		default:
			return "ended";
	}
}
