import { describe, it, expect } from "vitest";
import {
	deriveAiRenameAffordance,
	type AiRenameAffordance,
} from "../ai-rename-affordance";

/**
 * I210 — "Rename with AI" opens a side session. An agent that can't close it
 * (Kiro V2) keeps a full MCP set alive for it until the tab closes, so the
 * action is disabled there. I387 — capabilities may come from the
 * launch-keyed cache (asleep tab), and an unknown launch stays enabled so the
 * click can wake the tab. Full truth table (3 × 2).
 */
describe("deriveAiRenameAffordance", () => {
	const rows: Array<{
		closesSessions: boolean | null;
		inFlight: boolean;
		expected: AiRenameAffordance;
	}> = [
		// A rename already running wins over everything.
		{ closesSessions: true, inFlight: true, expected: { kind: "disabled", reason: "in-flight" } },
		{ closesSessions: false, inFlight: true, expected: { kind: "disabled", reason: "in-flight" } },
		{ closesSessions: null, inFlight: true, expected: { kind: "disabled", reason: "in-flight" } },
		// Known capability decides.
		{ closesSessions: true, inFlight: false, expected: { kind: "enabled" } },
		{ closesSessions: false, inFlight: false, expected: { kind: "disabled", reason: "agent-cannot-close" } },
		// Unknown launch (asleep, never initialized): enabled; the click wakes.
		{ closesSessions: null, inFlight: false, expected: { kind: "enabled" } },
	];

	it.each(rows)(
		"closesSessions=$closesSessions inFlight=$inFlight",
		({ closesSessions, inFlight, expected }) => {
			expect(deriveAiRenameAffordance({ closesSessions, inFlight })).toEqual(
				expected,
			);
		},
	);
});

describe("deriveAiRenameAffordance in an attached tab ([[Agent-Spawned Sessions]] §2)", () => {
	it.each([
		{ closesSessions: true, inFlight: false },
		{ closesSessions: false, inFlight: true },
		{ closesSessions: null, inFlight: false },
	])("is hidden whatever else holds (closesSessions=$closesSessions inFlight=$inFlight)", (input) => {
		expect(deriveAiRenameAffordance({ ...input, attached: true })).toEqual({ kind: "hidden" });
	});

	it("an unattached tab is unchanged", () => {
		expect(deriveAiRenameAffordance({ closesSessions: true, inFlight: false, attached: false })).toEqual({
			kind: "enabled",
		});
	});
});
