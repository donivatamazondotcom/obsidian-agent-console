/**
 * Placement for the homepage "More features" details card.
 *
 * The card opens beside its row on whichever side fits, and falls back to
 * opening inline (pushing the rows below down) when neither side fits.
 * Kept pure so it can be unit-tested without a DOM.
 */

export type CardSide = "right" | "left" | "inline";

export const CARD_WIDTH = 340;
export const CARD_GAP = 8;
export const VIEWPORT_MARGIN = 16;

/** Below this viewport width, or without hover, every row opens inline. */
export const INLINE_MODE_QUERY = "(max-width: 719px), (hover: none)";
/** Crossing this width moves groups between rows, so an open card closes. */
export const FOUR_COLUMN_QUERY = "(min-width: 960px)";

export interface RowBox {
	left: number;
	right: number;
}

/**
 * Pick the side for a row's card.
 *
 * @param row the row's left and right edges, in viewport pixels
 * @param viewportWidth the usable viewport width (`documentElement.clientWidth`,
 *   which excludes a classic scrollbar)
 */
export function pickCardSide(row: RowBox, viewportWidth: number): CardSide {
	const need = CARD_GAP + CARD_WIDTH;
	if (row.right + need <= viewportWidth - VIEWPORT_MARGIN) return "right";
	if (row.left - need >= VIEWPORT_MARGIN) return "left";
	return "inline";
}

/**
 * Whether the card should open upward (ending level with the row's bottom)
 * because opening downward would pass the viewport bottom.
 */
export function opensUpward(
	rowTop: number,
	rowBottom: number,
	cardHeight: number,
	viewportHeight: number,
): boolean {
	const downBottom = rowTop - 6 + cardHeight;
	if (downBottom <= viewportHeight) return false;
	// Only flip when the upward position fits better.
	return rowBottom + 6 - cardHeight >= 0;
}

export interface Point {
	x: number;
	y: number;
}
export interface Rect {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

function sign(p: Point, a: Point, b: Point): number {
	return (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
}

function inTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
	const d1 = sign(p, a, b);
	const d2 = sign(p, b, c);
	const d3 = sign(p, c, a);
	const neg = d1 < 0 || d2 < 0 || d3 < 0;
	const pos = d1 > 0 || d2 > 0 || d3 > 0;
	return !(neg && pos);
}

/**
 * "Safe triangle" for an open side card: true while the pointer, coming from
 * `from`, is heading toward the card (inside the triangle formed by `from` and
 * the card's near edge), so crossing other rows on the way doesn't switch rows.
 */
export function headingToCard(from: Point, to: Point, card: Rect, side: CardSide): boolean {
	if (side === "inline") return false;
	if (to.x >= card.left && to.x <= card.right && to.y >= card.top && to.y <= card.bottom) return true;
	const edgeX = side === "right" ? card.left : card.right;
	return inTriangle(to, from, { x: edgeX, y: card.top - 8 }, { x: edgeX, y: card.bottom + 8 });
}
