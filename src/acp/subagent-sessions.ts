/**
 * The ACP adapter's recorder ([[Claude Code Helpers]] §2,
 * [[Helper adapter architecture]]): turns each ACP `subagent_update` into
 * facts in the shared {@link HelperRegistry}, so the Helpers list, the
 * helper tabs and the approvals read one registry for every agent.
 *
 * Pure and total: registry and update in, registry and what changed out.
 * The input is a structural copy of the SDK's `SubagentUpdate`, so this
 * module imports no SDK types and its tests need no frames.
 */
import {
	type HelperRegistry,
	type HelperTraits,
	type TrackedSession,
	isLinked,
	linkHelper,
} from "./helper-sessions";

/** The ACP adapter's trait set ([[Helper adapter architecture]] § Traits). */
export const ACP_CHILD_TRAITS: Readonly<HelperTraits> = Object.freeze({
	transcript: "mirror",
	acceptsPrompts: false,
	approvals: "parent",
	callsInParent: true,
	canCancel: false,
	revivable: false,
});

/** The fields of a `subagent_update` this recorder reads. */
export interface SubagentUpdateFacts {
	/** The child (`update.sessionId`). */
	sessionId: string;
	title?: string | null;
	description?: string | null;
	capabilities?: { cancel?: unknown } | null;
	state?: { state: string; stopReason?: unknown; [key: string]: unknown } | null;
	cwd?: string | null;
}

/** What a state snapshot did to the child's turn. */
export type SubagentStateChange =
	| { kind: "none" }
	| { kind: "running"; turnId: string; startedNew: boolean; requiresAction: boolean }
	| { kind: "idle"; prevTurnId: string | null; stopReason: string | null }
	| { kind: "unknown"; prevTurnId: string | null };

export interface SubagentResult {
	registry: HelperRegistry;
	/** The child wasn't linked before this update. */
	linkedNow: boolean;
	/** The child's turn ID before this update (the tab's `turn_end` key). */
	prevTurnId: string | null;
	state: SubagentStateChange;
	/** The `cwd` fact changed to this string (resolve same-folder); else undefined. */
	resolveCwd?: string;
}

function str(v: string | null | undefined, keep: string | undefined): string | undefined {
	if (v === undefined) return keep;
	if (v === null) return undefined;
	return v;
}

/**
 * §2: apply one `subagent_update`, sent on `parentId`. While `replaying`
 * (a parent load's replay window) state and capabilities are history:
 * the child links with its title and role, `observed: "unknown"` and no
 * Stop.
 */
export function applySubagentUpdate(
	reg: HelperRegistry,
	parentId: string,
	update: SubagentUpdateFacts,
	now: number,
	opts: { replaying: boolean },
): SubagentResult {
	const id = update.sessionId;
	const linkedBefore = isLinked(reg, id);
	let next = reg;
	if (!linkedBefore) {
		next = linkHelper(next, id, parentId, now, ACP_CHILD_TRAITS);
	}
	const before = next.sessions[id] as TrackedSession;
	const s: TrackedSession = { ...before, source: "acp" };
	const prevTurnId = before.currentTurnId;

	const title = str(update.title, s.title);
	if (title === undefined) delete s.title;
	else s.title = title;
	const role = str(update.description, s.role);
	if (role === undefined) delete s.role;
	else s.role = role;

	let resolveCwd: string | undefined;
	if (update.cwd !== undefined) {
		const cwd = update.cwd === null ? undefined : update.cwd;
		if (cwd !== before.cwd || (!linkedBefore && typeof cwd === "string")) {
			// Sub-agent tabs §4 Banner: same folder until a result says otherwise.
			s.sameFolder = true;
			if (typeof cwd === "string") resolveCwd = cwd;
		}
		if (cwd === undefined) delete s.cwd;
		else s.cwd = cwd;
	}

	let state: SubagentStateChange = { kind: "none" };
	if (opts.replaying) {
		// The protocol calls replayed state and capabilities historical.
		s.canCancel = false;
		if (update.state !== undefined || !linkedBefore) s.observed = "unknown";
	} else {
		if (update.capabilities !== undefined) {
			const cancel = update.capabilities?.cancel;
			s.canCancel = cancel !== undefined && cancel !== null;
		}
		if (update.state !== undefined) {
			state = applyState(s, update.state, now);
		} else if (!linkedBefore) {
			// A first sight with no state: the adapter's restored ancestor, or
			// Codex's announcement before its `running`.
			s.observed = "unknown";
		}
	}

	next = { sessions: { ...next.sessions, [id]: s } };
	return {
		registry: next,
		linkedNow: !linkedBefore,
		prevTurnId,
		state,
		...(resolveCwd !== undefined ? { resolveCwd } : {}),
	};
}

/** §2's state table; mutates the copy `s`. */
function applyState(
	s: TrackedSession,
	st: SubagentUpdateFacts["state"],
	now: number,
): SubagentStateChange {
	const prevTurnId = s.currentTurnId;
	delete s.observed;
	delete s.interactionOpenedAt;
	const kind = st?.state;
	if (kind === "running" || kind === "requires_action") {
		let turnId = s.currentTurnId;
		let startedNew = false;
		if (turnId === null) {
			const n = (s.acpTurnSeq ?? 0) + 1;
			s.acpTurnSeq = n;
			turnId = `acp:${n}`;
			s.currentTurnId = turnId;
			s.turnStartedAt = now;
			startedNew = true;
		}
		const requiresAction = kind === "requires_action";
		s.openInteractions = requiresAction ? ["acp:requires_action"] : [];
		if (requiresAction) s.interactionOpenedAt = { "acp:requires_action": now };
		return { kind: "running", turnId, startedNew, requiresAction };
	}
	s.currentTurnId = null;
	s.openInteractions = [];
	delete s.turnStartedAt;
	if (kind === "idle") {
		const raw = st?.stopReason;
		const stopReason = typeof raw === "string" && raw ? raw : null;
		s.lastTurnEnd = { reason: stopReason ?? "idle", at: now };
		return { kind: "idle", prevTurnId, stopReason };
	}
	// `unknown`, `null` or an unrecognized value: observability lost.
	s.observed = "unknown";
	return { kind: "unknown", prevTurnId };
}

/** The `acp` children linked under `parentId` (direct and nested). */
export function acpChildrenOf(reg: HelperRegistry, parentId: string): string[] {
	const out: string[] = [];
	const parents = new Set([parentId]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const [id, s] of Object.entries(reg.sessions)) {
			if (s.source !== "acp" || s.parentSessionId === undefined) continue;
			if (parents.has(s.parentSessionId) && !parents.has(id)) {
				parents.add(id);
				out.push(id);
				grew = true;
			}
		}
	}
	return out;
}

/**
 * §2 Load and resume, Close: forget every `acp` child of `parentId`
 * (nested children with them). Kiro helpers are untouched.
 */
export function unlinkAcpChildren(
	reg: HelperRegistry,
	parentId: string,
): { registry: HelperRegistry; removed: string[] } {
	const removed = acpChildrenOf(reg, parentId);
	if (removed.length === 0) return { registry: reg, removed };
	const sessions: Record<string, TrackedSession> = { ...reg.sessions };
	for (const id of removed) delete sessions[id];
	return { registry: { sessions }, removed };
}

/**
 * Sub-agent tabs §4 Banner: store a same-folder result for `forCwd`. A
 * result for a `cwd` the child no longer has, or for a child that isn't
 * linked, is dropped.
 */
export function setSameFolder(
	reg: HelperRegistry,
	childId: string,
	forCwd: string,
	value: boolean,
): HelperRegistry {
	const s = reg.sessions[childId];
	if (!s || !isLinked(reg, childId) || s.cwd !== forCwd) return reg;
	if (s.sameFolder === value) return reg;
	return { sessions: { ...reg.sessions, [childId]: { ...s, sameFolder: value } } };
}
