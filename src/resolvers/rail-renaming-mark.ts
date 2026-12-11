/**
 * I387 — where a tab rail key shows that Rename with AI is running.
 *
 * The key's state icon always renders (busy, permission, error, unread and
 * the moon must stay visible during a rename). Names mode adds the sparkles
 * beside the name; icons mode (names hidden) adds a small corner badge on
 * the state icon, since the key has no room for a second inline icon.
 *
 * Pure and total.
 */

export type RailRenamingMark =
	| { kind: "none" }
	| { kind: "beside-name" }
	| { kind: "corner-badge" };

export function deriveRailRenamingMark(input: {
	renaming: boolean;
	named: boolean;
}): RailRenamingMark {
	if (!input.renaming) return { kind: "none" };
	return input.named ? { kind: "beside-name" } : { kind: "corner-badge" };
}
