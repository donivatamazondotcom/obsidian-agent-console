/**
 * Which referenced notes attach on this send? (pure, total)
 *
 * [[Wikilink Note References in the Composer]] § One budget: references in a
 * message (`@[[Note]]` and bare `[[Note]]`) attach in order of appearance, one
 * per distinct resolved note, within the context strip's cap. Attaching means
 * pinned: a reference that gets no pill is not inlined either, so the inlined
 * set always equals the pinned set.
 *
 * - A referenced note that is already pinned costs no slot and is still in
 *   `attach`, so it is inlined this turn as today.
 * - `reserveAutoDefault` holds one slot for the first-message active note. The
 *   caller passes the exact auto-default condition; the reservation is dropped
 *   here when that note is already pinned or is itself referenced.
 * - `total` counts distinct resolved notes; callers pass only resolved `.md`
 *   paths, so unresolved and non-markdown references are never counted.
 */
export interface MentionAttachmentsInput {
	/** Resolved vault paths of the message's references, in order (may repeat). */
	references: readonly string[];
	/** Paths already in the context strip. */
	pinned: readonly string[];
	/** Path of the auto-default note to reserve a slot for, or null. */
	reserveAutoDefault: string | null;
	/** Context-strip capacity (MAX_CONTEXT_NOTES). */
	cap: number;
}

export interface MentionAttachments {
	/** Paths that attach (pinned or newly pinned), in order of appearance. */
	attach: string[];
	/** Distinct referenced notes. */
	total: number;
}

export function decideMentionAttachments(
	input: MentionAttachmentsInput,
): MentionAttachments {
	const distinct = [...new Set(input.references)];
	const pinned = new Set(input.pinned);
	const reserve =
		input.reserveAutoDefault !== null &&
		!pinned.has(input.reserveAutoDefault) &&
		!distinct.includes(input.reserveAutoDefault)
			? 1
			: 0;
	let free = Math.max(0, input.cap - pinned.size - reserve);
	const attach: string[] = [];
	for (const path of distinct) {
		if (pinned.has(path)) {
			attach.push(path);
		} else if (free > 0) {
			attach.push(path);
			free--;
		}
	}
	return { attach, total: distinct.length };
}
