/**
 * b3 delta-2 ("a user rename names the helper everywhere"): the one title
 * rule, `deriveHelperTitle` (T36), and the tray row reading it through the
 * helper's saved record and its requesting helper's (the "Started by"
 * line). Pure: facts and records in, strings out.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta-2, a user rename names the helper]].
 */
import { describe, expect, it } from "vitest";
import { deriveHelperRow, deriveHelperTitle } from "../helper-tray";
import type { HelperRowFacts } from "../../types/session";

describe("deriveHelperTitle (T36)", () => {
	it.each([
		["a rename wins over the engine title", { engineTitle: "Engine", record: { title: "Renamed", titleIsCustom: true } }, "Renamed"],
		["an empty rename falls through to the engine title", { engineTitle: "Engine", record: { title: "  ", titleIsCustom: true } }, "Engine"],
		["the engine title wins over a record title that isn't a rename", { engineTitle: "Engine", record: { title: "Saved" } }, "Engine"],
		["the record title with no engine title", { engineTitle: null, record: { title: "Saved" } }, "Saved"],
		["the record title with a blank engine title", { engineTitle: "   ", record: { title: "Saved", titleIsCustom: false } }, "Saved"],
		["the fallback over the short ID", { engineTitle: null, record: null, fallback: "Helper of Plan" }, "Helper of Plan"],
		["the short ID with nothing else", { engineTitle: null, record: null }, "abcdef12"],
		["titles are trimmed", { engineTitle: null, record: { title: "  Renamed  ", titleIsCustom: true } }, "Renamed"],
	])("%s", (_name, input, expected) => {
		expect(deriveHelperTitle({ sessionId: "abcdef1234567890", ...input })).toBe(expected);
	});
});

function facts(over: Partial<HelperRowFacts>): HelperRowFacts {
	return {
		sessionId: "H",
		parentSessionId: "P",
		title: "Engine title",
		reportedStatus: null,
		currentTurnId: null,
		openInteractions: 0,
		oldestInteractionOpenedAt: null,
		turnStartedAt: null,
		lastTurnEnd: null,
		lastActivity: null,
		linkedAt: 0,
		pending: false,
		startedBy: null,
		tabless: true,
		heldByOwner: false,
		...over,
	};
}

describe("deriveHelperRow reads the title rule (b3 delta-2)", () => {
	it("a renamed record names the row; no record keeps the engine title", () => {
		const f = facts({});
		expect(deriveHelperRow(f, 0).title).toBe("Engine title");
		expect(
			deriveHelperRow(f, 0, { self: { title: "My helper", titleIsCustom: true }, startedBy: null }).title,
		).toBe("My helper");
		expect(
			deriveHelperRow(f, 0, { self: { title: "Old save" }, startedBy: null }).title,
		).toBe("Engine title");
	});

	it("a nested row's Started by line names the requesting helper by its rename", () => {
		const nested = facts({ startedBy: { sessionId: "H0", engineTitle: "Plan the release" } });
		expect(deriveHelperRow(nested, 0).tooltip).toBe("Started by Plan the release");
		expect(
			deriveHelperRow(nested, 0, { self: null, startedBy: { title: "Release lead", titleIsCustom: true } })
				.tooltip,
		).toBe("Started by Release lead");
		const noTitle = facts({ startedBy: { sessionId: "H0abcdef99", engineTitle: null } });
		expect(deriveHelperRow(noTitle, 0).tooltip).toBe("Started by H0abcdef");
	});
});
