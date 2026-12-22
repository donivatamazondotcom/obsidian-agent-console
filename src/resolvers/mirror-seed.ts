/**
 * [[Claude Code sub-agent tabs]] §2 A continued sub-agent doesn't overwrite
 * its saved chat: decide, at a mirror tab's load, whether the history the
 * parent kept starts after the tab's saved record (the agent restored the
 * sub-agent under its old ID after a restart). Pure and total.
 */
export type MirrorContinuation = "fresh" | "continued";

export function decideMirrorContinuation(input: {
	/** The tab's record's `createdAt` (ISO), or null when no record holds it. */
	recordCreatedAt: string | null;
	/** The parent's history facts, or null when the child isn't linked. */
	history: { startedAt: number; fromReplay: boolean } | null;
}): MirrorContinuation {
	if (input.history === null || input.recordCreatedAt === null) return "fresh";
	if (input.history.fromReplay) return "fresh";
	const created = Date.parse(input.recordCreatedAt);
	if (Number.isNaN(created)) return "continued";
	return created < input.history.startedAt ? "continued" : "fresh";
}
