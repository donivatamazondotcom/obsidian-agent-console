/**
 * [[Claude Code sub-agent tabs]] §4 Composer: whether a tab can take
 * messages, and what its composer says and offers when it can't. Pure and
 * total: facts the panel read in, a tagged decision out. Never branches on
 * an agent; it reads the read-only fact (an attach with `readOnly`, or a
 * record with `subagentOf`) and the parent's tray row.
 */
import type { HelperRowState } from "./helper-tray";

export type ReadOnlyHintKey =
	| "chat.readOnlyTab.working"
	| "chat.readOnlyTab.cantTake"
	| "chat.readOnlyTab.workingNoStop"
	| "chat.readOnlyTab.done"
	| "chat.readOnlyTab.stopped"
	| "chat.readOnlyTab.failed"
	| "chat.readOnlyTab.ended";

export type ReadOnlyTab =
	| { kind: "writable" }
	| {
			kind: "read-only";
			hint: ReadOnlyHintKey;
			/** The composer's square Stop: active, shown disabled, or absent. */
			stop: "active" | "disabled" | "none";
	  };

export interface ReadOnlyTabInput {
	/** The latch: attached with `readOnly`, or a `subagentOf` record. */
	readOnly: boolean;
	/** The tab is attached to the parent that runs the sub-agent. */
	attached: boolean;
	/** The child's tray state on the parent (`deriveHelperRow`); null when no row. */
	state: HelperRowState | null;
	/** The row's `stoppable` fact. */
	stoppable: boolean;
}

export function deriveReadOnlyTab(input: ReadOnlyTabInput): ReadOnlyTab {
	if (!input.readOnly) return { kind: "writable" };
	if (!input.attached || input.state === null) {
		return { kind: "read-only", hint: "chat.readOnlyTab.ended", stop: "none" };
	}
	switch (input.state) {
		case "working":
		case "approval":
			return input.stoppable
				? { kind: "read-only", hint: "chat.readOnlyTab.working", stop: "active" }
				: // I527: claims no state, so it holds for Working and Needs approval.
				  { kind: "read-only", hint: "chat.readOnlyTab.workingNoStop", stop: "disabled" };
		case "done":
			return { kind: "read-only", hint: "chat.readOnlyTab.done", stop: "none" };
		case "stopped":
			return { kind: "read-only", hint: "chat.readOnlyTab.stopped", stop: "none" };
		case "error":
			return { kind: "read-only", hint: "chat.readOnlyTab.failed", stop: "none" };
		case "not_running":
			return { kind: "read-only", hint: "chat.readOnlyTab.ended", stop: "none" };
		// Idle, State unknown, No turn yet and the other ended states.
		case "idle":
		case "unknown":
		case "no_turn":
		case "ended":
		case "output_limit":
		case "step_limit":
		case "refused":
			return { kind: "read-only", hint: "chat.readOnlyTab.cantTake", stop: "none" };
	}
}
