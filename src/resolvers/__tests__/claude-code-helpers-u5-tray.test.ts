/**
 * [[Claude Code Helpers]] U5: the two new row states, their precedence,
 * `canStop` reading `stoppable`, and the role tooltip line.
 */
import { describe, expect, it } from "vitest";
import type { HelperRowFacts } from "../../types/session";
import { deriveHelperRow, deriveTrayHeader } from "../helper-tray";

const NOW = 1_000_000;

function facts(over: Partial<HelperRowFacts> = {}): HelperRowFacts {
	return {
		sessionId: "child-0123456789",
		parentSessionId: "P",
		title: "Count files",
		reportedStatus: null,
		currentTurnId: null,
		openInteractions: 0,
		oldestInteractionOpenedAt: null,
		turnStartedAt: null,
		lastTurnEnd: null,
		lastActivity: null,
		linkedAt: 100,
		pending: false,
		startedBy: null,
		tabless: true,
		heldByOwner: false,
		...over,
	};
}

describe("U5 deriveHelperRow: unknown and idle", () => {
	it("observedUnknown reads State unknown, and counts as neither working nor approval", () => {
		const row = deriveHelperRow(facts({ observedUnknown: true }), NOW);
		expect(row.state).toBe("unknown");
		expect(row.canStop).toBe(false);
		expect(deriveTrayHeader([row])).toEqual({ working: 0, approval: 0 });
		expect(row.since).toBe(100);
	});

	it("an idle end with no stop reason reads Idle, not Done", () => {
		const row = deriveHelperRow(
			facts({ lastTurnEnd: { stopKind: "unknown", at: 500 }, endedIdle: true }),
			NOW,
		);
		expect(row.state).toBe("idle");
		expect(row.since).toBe(500);
		expect(deriveTrayHeader([row])).toEqual({ working: 0, approval: 0 });
	});

	it("precedence: approval, then working, then unknown, then ended", () => {
		expect(deriveHelperRow(facts({ observedUnknown: true, pending: true }), NOW).state).toBe("approval");
		expect(deriveHelperRow(facts({ observedUnknown: true, currentTurnId: "acp:1" }), NOW).state).toBe("working");
		expect(
			deriveHelperRow(
				facts({ observedUnknown: true, lastTurnEnd: { stopKind: "endTurn", at: 5 } }),
				NOW,
			).state,
		).toBe("unknown");
		expect(deriveHelperRow(facts({ lastTurnEnd: { stopKind: "endTurn", at: 5 } }), NOW).state).toBe("done");
	});

	it("canStop is false while working when the helper isn't stoppable", () => {
		expect(deriveHelperRow(facts({ currentTurnId: "acp:1", stoppable: false }), NOW).canStop).toBe(false);
		expect(deriveHelperRow(facts({ currentTurnId: "acp:1", stoppable: true }), NOW).canStop).toBe(true);
		// A Kiro row leaves it unset: Stop as before.
		expect(deriveHelperRow(facts({ currentTurnId: "t" }), NOW).canStop).toBe(true);
	});

	it("role adds an Agent type tooltip line; openable passes through", () => {
		const row = deriveHelperRow(facts({ role: "general-purpose", openable: false }), NOW);
		expect(row.tooltip).toBe("Agent type: general-purpose");
		expect(row.openable).toBe(false);
		expect(deriveHelperRow(facts(), NOW).openable).toBe(true);
	});
});
