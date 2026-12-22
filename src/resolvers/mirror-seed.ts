/**
 * [[Claude Code sub-agent tabs]] §2 A continued sub-agent doesn't overwrite
 * its saved chat: decide, at a mirror tab's load, whether the history the
 * parent kept starts after the tab's saved record (the agent restored the
 * sub-agent under its old ID after a restart). Pure and total.
 */
export type MirrorContinuation = "fresh" | "continued" | "trimmed";

export function decideMirrorContinuation(input: {
	/** The tab's record's `createdAt` (ISO), or null when no record holds it. */
	recordCreatedAt: string | null;
	/**
	 * The record's `updatedAt` (ISO): a value other than `createdAt` stands
	 * in for a landed transcript save (a rename or a title change also moves
	 * it; §2 accepts that). Null when no record holds it.
	 */
	recordUpdatedAt?: string | null;
	/** The parent's history facts, or null when the child isn't linked. */
	history: {
		startedAt: number;
		fromReplay: boolean;
		dropped?: number;
		/** The drop count when a saving tab last took this history (r2 N1); null until one has since the history started. */
		savedTakeDropped?: number | null;
	} | null;
}): MirrorContinuation {
	if (input.history === null || input.recordCreatedAt === null) return "fresh";
	const created = Date.parse(input.recordCreatedAt);
	if (!input.history.fromReplay && (Number.isNaN(created) || created < input.history.startedAt)) {
		return "continued";
	}
	// Code review r1 M2: the parent dropped items a saved transcript may
	// still hold. Replaying the shorter history would save over it.
	// r2 N1: with a baseline from a saving take of this history, only items
	// dropped since then count; without one, any drop does (conservative).
	const dropped = input.history.dropped ?? 0;
	const baseline = input.history.savedTakeDropped;
	if (baseline !== undefined && baseline !== null) {
		return dropped > baseline ? "trimmed" : "fresh";
	}
	const saved =
		input.recordUpdatedAt !== undefined &&
		input.recordUpdatedAt !== null &&
		input.recordUpdatedAt !== input.recordCreatedAt;
	if (dropped > 0 && saved) return "trimmed";
	return "fresh";
}
