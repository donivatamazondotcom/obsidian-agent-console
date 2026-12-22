/**
 * Pure resolver: turns the engine starts ([[Agent-Spawned Sessions]] §3).
 *
 * One state per tab session. Inputs are the engine's own turn markers
 * (`turn_start` / `turn_end`, keyed by `turnId`) plus the tab's outstanding
 * `session/prompt` and `session/load` requests. Roster status is never read:
 * the model can set it (Kiro Session Messaging T17).
 *
 * Rules, in order:
 * 1. While a load is outstanding markers change nothing (a load replays
 *    balanced history); when it settles the open set is cleared.
 * 2. While a prompt is outstanding every marker belongs to it: `turnId`s are
 *    added and removed, nothing starts. Exception: the `turn_end` of a live
 *    synthetic turn still ends it.
 * 3. When the prompt settles (response or failure), a `turnId` still open is
 *    an engine-started turn and a synthetic turn keyed by it starts.
 * 4. Otherwise a `turn_start` starts a synthetic turn. A repeat for an open
 *    `turnId` changes nothing; a new `turnId` while one is live ends and
 *    settles the live one first.
 *
 * A synthetic turn has two ends: its UI end (`end` effect: Stop, the matching
 * `turn_end`, or teardown) and its settle (`settle` effect: the matching
 * `turn_end`, a new `turnId`, or teardown). Stop ends the UI but does not
 * settle, so the I203 gate waits for the engine's `cancelled` `turn_end`.
 *
 * Total and side-effect free. No React, no Obsidian, no SDK types.
 */

import type {
	EngineStopKind,
	EngineTurnEndCause,
	TeardownCause,
} from "../types/session";

export type { EngineTurnEndCause };

export interface EngineTurnState {
	/** Outstanding `session/prompt` requests for this session. */
	promptsOutstanding: number;
	/** A `session/load` for this session is outstanding. */
	loadOutstanding: boolean;
	/** `turnId`s seen started and not yet ended, in start order. */
	open: readonly string[];
	/** The live synthetic turn, if any. */
	live: { turnId: string; uiEnded: boolean } | null;
}

export const INITIAL_ENGINE_TURN_STATE: EngineTurnState = {
	promptsOutstanding: 0,
	loadOutstanding: false,
	open: [],
	live: null,
};

export type EngineTurnInput =
	| { kind: "prompt_start" }
	| { kind: "prompt_settle" }
	| { kind: "load_start" }
	| { kind: "load_settle" }
	| { kind: "turn_start"; turnId: string }
	| {
			kind: "turn_end";
			turnId: string;
			stopKind?: EngineStopKind;
			/**
			 * [[Claude Code sub-agent tabs]] §4: the end wasn't observed (idle
			 * with no stop reason, unknown): the UI ends with no stamp.
			 */
			unobserved?: boolean;
	  }
	/**
	 * b3 §2 step 5: a helper tab's load ended while the engine's turn is
	 * open. Starts the synthetic turn for it, clocked from its `turn_start`
	 * and, when the replay ended inside it, with its prompt's message ID.
	 */
	| {
			kind: "adopt_open";
			turnId: string;
			startedAt: number;
			promptId?: string;
			/** Sub-agent tabs §4: start with no anchor row yet (a mirror tab). */
			noAnchor?: boolean;
	  }
	/**
	 * Sub-agent tabs §4: the live turn's prompt arrived late. `promptId`
	 * names a row already written; `noteSentAt` asks the tab to write the
	 * "Sub-agent started a turn" note first.
	 */
	| { kind: "anchor"; turnId: string; promptId?: string; noteSentAt?: number }
	| { kind: "stop" }
	/** Process exit, connection close, detach, retire or restore. */
	| { kind: "teardown"; cause: TeardownCause };

export type EngineTurnEffect =
	| {
			kind: "start";
			turnId: string;
			/** On a start from `adopt_open`: no anchor when `promptId` is set. */
			adopt?: { startedAt: number; promptId?: string; noAnchor?: boolean };
	  }
	| { kind: "anchor"; turnId: string; promptId?: string; noteSentAt?: number }
	| {
			kind: "end";
			turnId: string;
			cause: EngineTurnEndCause;
			/** On `cause: "turn_end"`, when the marker carried one. */
			stopKind?: EngineStopKind;
			/** On `cause: "teardown"`. */
			teardownCause?: TeardownCause;
			/** Sub-agent tabs §4: an unobserved end (no stamp). */
			unobserved?: boolean;
	  }
	| { kind: "settle"; turnId: string };

export interface EngineTurnResult {
	state: EngineTurnState;
	effects: EngineTurnEffect[];
}

function without(list: readonly string[], id: string): string[] {
	return list.filter((x) => x !== id);
}

/** End (if not already) and settle the live turn. */
function closeLive(
	live: NonNullable<EngineTurnState["live"]>,
	cause: EngineTurnEndCause,
	detail: { stopKind?: EngineStopKind; teardownCause?: TeardownCause; unobserved?: boolean } = {},
): EngineTurnEffect[] {
	const out: EngineTurnEffect[] = [];
	if (!live.uiEnded) {
		out.push({ kind: "end", turnId: live.turnId, cause, ...detail });
	}
	out.push({ kind: "settle", turnId: live.turnId });
	return out;
}

function startLive(
	state: EngineTurnState,
	turnId: string,
	effects: EngineTurnEffect[],
): EngineTurnResult {
	let open = state.open;
	if (state.live) {
		effects.push(...closeLive(state.live, "superseded"));
		open = without(open, state.live.turnId);
	}
	effects.push({ kind: "start", turnId });
	return {
		state: { ...state, open, live: { turnId, uiEnded: false } },
		effects,
	};
}

export function reduceEngineTurn(
	state: EngineTurnState,
	input: EngineTurnInput,
): EngineTurnResult {
	switch (input.kind) {
		case "load_start":
			return { state: { ...state, loadOutstanding: true }, effects: [] };
		case "load_settle":
			return {
				state: { ...state, loadOutstanding: false, open: [] },
				effects: [],
			};
		case "prompt_start":
			return {
				state: { ...state, promptsOutstanding: state.promptsOutstanding + 1 },
				effects: [],
			};
		case "prompt_settle": {
			const promptsOutstanding = Math.max(0, state.promptsOutstanding - 1);
			const next = { ...state, promptsOutstanding };
			if (promptsOutstanding > 0 || state.loadOutstanding) {
				return { state: next, effects: [] };
			}
			// Rule 3: the latest still-open turnId began after the prompt's
			// own turn_end (which arrives first, T17).
			const pending = next.open.filter((id) => id !== next.live?.turnId);
			const last = pending[pending.length - 1];
			if (last === undefined) return { state: next, effects: [] };
			return startLive(next, last, []);
		}
		case "turn_start": {
			if (state.loadOutstanding) return { state, effects: [] };
			if (state.open.includes(input.turnId)) return { state, effects: [] };
			const open = [...state.open, input.turnId];
			if (state.promptsOutstanding > 0) {
				return { state: { ...state, open }, effects: [] };
			}
			return startLive({ ...state, open }, input.turnId, []);
		}
		case "turn_end": {
			if (state.loadOutstanding) return { state, effects: [] };
			const open = without(state.open, input.turnId);
			if (state.live?.turnId === input.turnId) {
				return {
					state: { ...state, open, live: null },
					effects: closeLive(state.live, "turn_end", {
						...(input.stopKind ? { stopKind: input.stopKind } : {}),
						...(input.unobserved ? { unobserved: true } : {}),
					}),
				};
			}
			return { state: { ...state, open }, effects: [] };
		}
		case "adopt_open": {
			if (state.loadOutstanding || state.live?.turnId === input.turnId) {
				return { state, effects: [] };
			}
			const open = state.open.includes(input.turnId)
				? state.open
				: [...state.open, input.turnId];
			const r = startLive({ ...state, open }, input.turnId, []);
			const adopt = {
				startedAt: input.startedAt,
				...(input.promptId ? { promptId: input.promptId } : {}),
				...(input.noAnchor && !input.promptId ? { noAnchor: true } : {}),
			};
			return {
				state: r.state,
				effects: r.effects.map((e) =>
					e.kind === "start" && e.turnId === input.turnId ? { ...e, adopt } : e,
				),
			};
		}
		case "anchor": {
			if (!state.live || state.live.uiEnded || state.live.turnId !== input.turnId) {
				return { state, effects: [] };
			}
			return {
				state,
				effects: [
					{
						kind: "anchor",
						turnId: input.turnId,
						...(input.promptId ? { promptId: input.promptId } : {}),
						...(input.noteSentAt !== undefined ? { noteSentAt: input.noteSentAt } : {}),
					},
				],
			};
		}
		case "stop": {
			if (!state.live || state.live.uiEnded) return { state, effects: [] };
			return {
				state: { ...state, live: { ...state.live, uiEnded: true } },
				effects: [{ kind: "end", turnId: state.live.turnId, cause: "stop" }],
			};
		}
		case "teardown": {
			const effects = state.live
				? closeLive(state.live, "teardown", { teardownCause: input.cause })
				: [];
			return { state: INITIAL_ENGINE_TURN_STATE, effects };
		}
	}
}

/** Whether a synthetic turn is live for the tab (Stop shown, busy). */
export function isEngineTurnLive(state: EngineTurnState): boolean {
	return state.live !== null && !state.live.uiEnded;
}
