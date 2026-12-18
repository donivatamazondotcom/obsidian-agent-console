/**
 * I430: a chat Agent Console named is named by its saved title before the
 * engine's title, so a closed peer keeps the name its tab showed.
 *
 * Pure resolver (`deriveChatName`); the expected names are written out (R5).
 *
 * Spec: [[I430 I431 message row names fix plan]] T1.
 */
import { describe, expect, it } from "vitest";

import { deriveChatName } from "../helper-tray";

const ENGINE = "Debug Obsidian Agent Console Plugin";

describe("deriveChatName (I430 T1)", () => {
	it("a peer chat's saved title comes before the engine title", () => {
		expect(
			deriveChatName({
				sessionId: "sess_b",
				engineTitle: ENGINE,
				record: { title: "Confirm ready to start" },
			}),
		).toBe("Confirm ready to start");
	});

	it("the saved title is shown the way Session history shows it", () => {
		expect(
			deriveChatName({
				sessionId: "sess_b",
				engineTitle: ENGINE,
				record: { title: "Review @[[Spec]] and\nfix" },
			}),
		).toBe("Review @Spec and fix");
	});

	it("the untitled placeholder falls through to the engine title", () => {
		expect(
			deriveChatName({ sessionId: "sess_b", engineTitle: ENGINE, record: { title: "Session" } }),
		).toBe(ENGINE);
	});

	it("a rename to the placeholder's text still counts", () => {
		expect(
			deriveChatName({
				sessionId: "sess_b",
				engineTitle: ENGINE,
				record: { title: "Session", titleIsCustom: true },
			}),
		).toBe("Session");
	});

	it("a helper keeps the engine title before its link placeholder", () => {
		expect(
			deriveChatName({
				sessionId: "sess_h",
				engineTitle: "Lint",
				record: { title: "Helper of A", helperOf: "sess_a" },
			}),
		).toBe("Lint");
	});

	it("a renamed helper shows its rename", () => {
		expect(
			deriveChatName({
				sessionId: "sess_h",
				engineTitle: "Lint",
				record: { title: "My helper", titleIsCustom: true, helperOf: "sess_a" },
			}),
		).toBe("My helper");
	});

	it("no record: the engine title, then the short ID", () => {
		expect(deriveChatName({ sessionId: "sess_b", engineTitle: ENGINE, record: null })).toBe(ENGINE);
		expect(deriveChatName({ sessionId: "abcdef1234", engineTitle: null, record: null })).toBe("abcdef12");
	});
});
