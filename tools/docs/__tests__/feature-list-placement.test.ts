import { describe, expect, it } from "vitest";
import {
	CARD_GAP,
	CARD_WIDTH,
	VIEWPORT_MARGIN,
	headingToCard,
	opensUpward,
	pickCardSide,
} from "../../../docs/.vitepress/theme/feature-list-placement";

const NEED = CARD_GAP + CARD_WIDTH;

describe("pickCardSide", () => {
	it("opens right when the card fits to the right", () => {
		expect(pickCardSide({ left: 64, right: 308 }, 1280)).toBe("right");
	});

	it("opens left for a column-3 row at a 1152 px viewport, where right would overflow", () => {
		// 4 columns: (1152 - 128 - 48) / 4 = 244 px wide, column 3 starts at 64 + 2 * 260
		const left = 64 + 2 * 260;
		expect(pickCardSide({ left, right: left + 244 }, 1152)).toBe("left");
	});

	it("falls back to inline when neither side fits (2 columns at 700 px)", () => {
		// 2 columns: (700 - 96 - 16) / 2 = 294 px wide
		expect(pickCardSide({ left: 48, right: 342 }, 700)).toBe("inline");
		expect(pickCardSide({ left: 358, right: 652 }, 700)).toBe("inline");
	});

	it("uses the exact boundary on the right", () => {
		const vw = 1000;
		const right = vw - VIEWPORT_MARGIN - NEED;
		expect(pickCardSide({ left: 0, right }, vw)).toBe("right");
		expect(pickCardSide({ left: 0, right: right + 1 }, vw)).toBe("inline");
	});

	it("uses the exact boundary on the left", () => {
		const left = VIEWPORT_MARGIN + NEED;
		expect(pickCardSide({ left, right: 990 }, 1000)).toBe("left");
		expect(pickCardSide({ left: left - 1, right: 990 }, 1000)).toBe("inline");
	});
});

describe("opensUpward", () => {
	it("opens downward when the card fits below the row top", () => {
		expect(opensUpward(100, 140, 300, 900)).toBe(false);
	});

	it("opens upward near the viewport bottom, ending at the row's bottom", () => {
		expect(opensUpward(800, 840, 300, 900)).toBe(true);
		// Exactly fits above when the card is as tall as rowBottom.
		expect(opensUpward(800, 300, 300, 900)).toBe(true);
		expect(opensUpward(800, 299, 300, 900)).toBe(false);
	});

	it("stays downward when there is no room above either", () => {
		expect(opensUpward(100, 140, 2000, 900)).toBe(false);
	});
});

describe("headingToCard", () => {
	const card = { left: 400, right: 740, top: 100, bottom: 320 };
	it("is true while moving down-right toward a right-side card", () => {
		expect(headingToCard({ x: 300, y: 110 }, { x: 330, y: 150 }, card, "right")).toBe(true);
	});
	it("is false when moving straight down, away from the card", () => {
		expect(headingToCard({ x: 300, y: 110 }, { x: 300, y: 400 }, card, "right")).toBe(false);
	});
	it("is true once the pointer is over the card", () => {
		expect(headingToCard({ x: 300, y: 110 }, { x: 500, y: 200 }, card, "right")).toBe(true);
	});
	it("mirrors for a left-side card", () => {
		const left = { left: 60, right: 400, top: 100, bottom: 320 };
		expect(headingToCard({ x: 500, y: 110 }, { x: 470, y: 150 }, left, "left")).toBe(true);
		expect(headingToCard({ x: 500, y: 110 }, { x: 560, y: 150 }, left, "left")).toBe(false);
	});
	it("never holds for an inline card", () => {
		expect(headingToCard({ x: 300, y: 110 }, { x: 330, y: 150 }, card, "inline")).toBe(false);
	});
});
