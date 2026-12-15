/**
 * I387 — `decideAiRenameStart`, full truth table over every input
 * combination (2 × 3 × 2 = 12 rows). Expected values are literals.
 */
import { describe, it, expect } from "vitest";
import { decideAiRenameStart, type AiRenameStart } from "../ai-rename-start";

const rows: Array<{
	hasContent: boolean;
	closesSessions: boolean | null;
	connected: boolean;
	expected: AiRenameStart["kind"];
}> = [
	// Nothing to name: never wake, whatever else holds.
	{ hasContent: false, closesSessions: true, connected: true, expected: "no-content" },
	{ hasContent: false, closesSessions: true, connected: false, expected: "no-content" },
	{ hasContent: false, closesSessions: false, connected: true, expected: "no-content" },
	{ hasContent: false, closesSessions: false, connected: false, expected: "no-content" },
	{ hasContent: false, closesSessions: null, connected: true, expected: "no-content" },
	{ hasContent: false, closesSessions: null, connected: false, expected: "no-content" },
	// Known unable to close the side session (Kiro V2): refuse, never wake.
	{ hasContent: true, closesSessions: false, connected: true, expected: "unsupported" },
	{ hasContent: true, closesSessions: false, connected: false, expected: "unsupported" },
	// Connected and able: ask now.
	{ hasContent: true, closesSessions: true, connected: true, expected: "request" },
	// Connected with unknown capabilities: never guess.
	{ hasContent: true, closesSessions: null, connected: true, expected: "unsupported" },
	// Not connected (asleep, restored, error, connecting): wake first.
	{ hasContent: true, closesSessions: true, connected: false, expected: "wake" },
	{ hasContent: true, closesSessions: null, connected: false, expected: "wake" },
];

describe("decideAiRenameStart", () => {
	it.each(rows)(
		"content=$hasContent closes=$closesSessions connected=$connected → $expected",
		({ hasContent, closesSessions, connected, expected }) => {
			expect(
				decideAiRenameStart({ hasContent, closesSessions, connected }).kind,
			).toBe(expected);
		},
	);
});
