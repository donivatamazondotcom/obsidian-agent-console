/**
 * Name a modal's text input after the title already on screen (I468).
 *
 * Uses `aria-labelledby`, not `aria-label`, because Obsidian shows an
 * `aria-label` as a hover tooltip (the same reason TabListModal names its
 * search box this way). The heading keeps an id it already has; otherwise it
 * gets a fresh one, unique across every modal opened in the session.
 */
let headingSeq = 0;

export function labelInputByHeading(
	input: HTMLElement,
	heading: HTMLElement,
): void {
	if (!heading.id) heading.id = `agent-client-input-heading-${++headingSeq}`;
	input.setAttribute("aria-labelledby", heading.id);
}
