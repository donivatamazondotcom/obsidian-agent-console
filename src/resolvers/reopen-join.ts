/**
 * I420 part 1 ([[I420 closed-chat woken turn – spec]] §1–§2): a reopened
 * closed chat joins the Kiro process that keeps its woken turn, the way an
 * asleep tab joins under [[Agent-Spawned Sessions]] §8. Pure decisions:
 * which keeper, and whether this reopen joins it.
 */

/** What a process reports about the closed chat it keeps. */
export interface KeptFacts {
	/** The chat's woken turn is still open on that process. */
	openTurn: boolean;
	/** Newest queued item's arrival (epoch ms), else the turn's start, else 0. */
	lastArrivedAt: number;
}

/**
 * The keeper to join when more than one process keeps the chat: one with an
 * open turn first, then the latest arrival. Null when none keeps it.
 */
export function pickSessionKeeper<K>(
	candidates: ReadonlyArray<{ keeper: K; kept: KeptFacts }>,
): { keeper: K; kept: KeptFacts } | null {
	let best: { keeper: K; kept: KeptFacts } | null = null;
	for (const c of candidates) {
		if (
			best === null ||
			(c.kept.openTurn && !best.kept.openTurn) ||
			(c.kept.openTurn === best.kept.openTurn &&
				c.kept.lastArrivedAt > best.kept.lastArrivedAt)
		) {
			best = c;
		}
	}
	return best;
}

export type ReopenJoinDecision<K> = { kind: "join"; keeper: K } | { kind: "none" };

/**
 * Whether a reopened tab joins the keeper. Only a restore joins, only when
 * no tab anywhere holds the chat already, and never for a stale helper
 * record (its restore payload holds its history as `helperLoad`, which the
 * attached path wouldn't show; spec D4).
 */
export function decideReopenJoin<K>(input: {
	mode: "restore" | "fork";
	holderTabId: string | null;
	keeper: K | null;
	payloadHasHelperLoad: boolean;
}): ReopenJoinDecision<K> {
	if (input.mode !== "restore") return { kind: "none" };
	if (input.keeper === null) return { kind: "none" };
	if (input.holderTabId !== null) return { kind: "none" };
	if (input.payloadHasHelperLoad) return { kind: "none" };
	return { kind: "join", keeper: input.keeper };
}
