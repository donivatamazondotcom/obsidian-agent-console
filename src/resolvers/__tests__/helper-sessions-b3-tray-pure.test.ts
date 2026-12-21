/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §12, the
 * Helpers tray's pure decisions: T26 (`deriveHelperRow` truth table and the
 * time's starting point per state), the header counts and the collapsed
 * rule (T30), and Review's target (T30b).
 */
import { describe, expect, it } from "vitest";
import type { HelperRowFacts } from "../../types/session";
import {
	decideHelperReview,
	deriveHelperRow,
	deriveTrayHeader,
	nextHelperRowChangeAt,
	visibleTrayRows,
} from "../helper-tray";

const NOW = 1_000_000;

function facts(over: Partial<HelperRowFacts> = {}): HelperRowFacts {
	return {
		sessionId: "0123456789abcdef",
		parentSessionId: "P",
		title: "Lint the docs",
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

describe("deriveHelperRow (T26)", () => {
	it.each([
		[
			"a held request (either manager)",
			facts({ pending: true, currentTurnId: "t", turnStartedAt: 500 }),
			"approval",
			500,
		],
		[
			"I497: an open interaction with no held request, open 499 ms",
			facts({ openInteractions: 1, oldestInteractionOpenedAt: NOW - 499, currentTurnId: "t", turnStartedAt: 600 }),
			"working",
			600,
		],
		[
			"I497: an open interaction with no held request, open 500 ms",
			facts({ openInteractions: 1, oldestInteractionOpenedAt: NOW - 500, currentTurnId: "t", turnStartedAt: 600 }),
			"approval",
			600,
		],
		[
			"I497: an open interaction with no held request, age unknown",
			facts({ openInteractions: 1, currentTurnId: "t", turnStartedAt: 600 }),
			"approval",
			600,
		],
		[
			"I497: a held request with a fresh open interaction",
			facts({ pending: true, openInteractions: 1, oldestInteractionOpenedAt: NOW, currentTurnId: "t", turnStartedAt: 650 }),
			"approval",
			650,
		],
		[
			"I497: a fresh open interaction and no open turn reads Working (§1)",
			facts({ openInteractions: 1, oldestInteractionOpenedAt: NOW - 10, lastTurnEnd: { stopKind: "endTurn", at: 660 } }),
			"working",
			660,
		],
		["an open turn", facts({ currentTurnId: "t", turnStartedAt: 700 }), "working", 700],
		[
			"last turn_end end_turn",
			facts({ lastTurnEnd: { stopKind: "endTurn", at: 800 } }),
			"done",
			800,
		],
		[
			"last turn_end cancelled",
			facts({ lastTurnEnd: { stopKind: "cancelled", at: 810 } }),
			"stopped",
			810,
		],
		[
			"last turn_end error",
			facts({ lastTurnEnd: { stopKind: "error", at: 820 } }),
			"error",
			820,
		],
		// I434: each other stop kind names its own end state, never "error".
		[
			"last turn_end max_tokens",
			facts({ lastTurnEnd: { stopKind: "maxTokens", at: 830 } }),
			"output_limit",
			830,
		],
		[
			"last turn_end max_turn_requests",
			facts({ lastTurnEnd: { stopKind: "maxRequests", at: 840 } }),
			"step_limit",
			840,
		],
		[
			"last turn_end refusal",
			facts({ lastTurnEnd: { stopKind: "refusal", at: 850 } }),
			"refused",
			850,
		],
		[
			"an unknown stop reason",
			facts({ lastTurnEnd: { stopKind: "unknown", at: 860 } }),
			"ended",
			860,
		],
		["no turn seen since the link", facts(), "no_turn", 100],
	])("%s → %s, time from %d", (_name, input, state, since) => {
		const row = deriveHelperRow(input, NOW);
		expect(row.state).toBe(state);
		expect(row.since).toBe(since);
		expect(row.elapsedMs).toBe(NOW - since);
	});

	it("an open turn wins over the last turn_end; the time counts from the new turn_start", () => {
		const row = deriveHelperRow(
			facts({
				currentTurnId: "t2",
				turnStartedAt: 900,
				lastTurnEnd: { stopKind: "endTurn", at: 850 },
			}),
			NOW,
		);
		expect(row.state).toBe("working");
		expect(row.since).toBe(900);
	});

	it("roster status never sets the state (Decision 9)", () => {
		expect(deriveHelperRow(facts({ reportedStatus: "done!" }), NOW).state).toBe("no_turn");
		expect(
			deriveHelperRow(facts({ reportedStatus: "idle", currentTurnId: "t", turnStartedAt: 1 }), NOW)
				.state,
		).toBe("working");
	});

	it("Stop shows while working or waiting; Review only while a request is held", () => {
		const pick = (f: HelperRowFacts) => {
			const r = deriveHelperRow(f, NOW);
			return [r.canStop, r.canReview];
		};
		expect(pick(facts({ pending: true, currentTurnId: "t" }))).toEqual([true, true]);
		expect(pick(facts({ openInteractions: 1, currentTurnId: "t" }))).toEqual([true, false]);
		expect(pick(facts({ currentTurnId: "t" }))).toEqual([true, false]);
		expect(pick(facts({ lastTurnEnd: { stopKind: "endTurn", at: 1 } }))).toEqual([false, false]);
		for (const stopKind of ["maxTokens", "maxRequests", "refusal", "unknown", "error"] as const) {
			expect(pick(facts({ lastTurnEnd: { stopKind, at: 1 } }))).toEqual([false, false]);
		}
		expect(pick(facts())).toEqual([false, false]);
	});

	it("the title is the engine title, else the short ID", () => {
		expect(deriveHelperRow(facts(), NOW).title).toBe("Lint the docs");
		expect(deriveHelperRow(facts({ title: null }), NOW).title).toBe("01234567");
	});

	it("the tooltip carries the latest activity, the reported status and who started a nested helper", () => {
		const row = deriveHelperRow(
			facts({
				lastActivity: "Run npm test",
				reportedStatus: "running eslint",
				startedBy: { sessionId: "H0", engineTitle: "Plan the release" },
			}),
			NOW,
		);
		expect(row.tooltip).toBe(
			"Run npm test\nStatus the agent reported: running eslint\nStarted by Plan the release",
		);
		expect(deriveHelperRow(facts(), NOW).tooltip).toBeNull();
	});

	it("a time point after now reads as zero", () => {
		expect(deriveHelperRow(facts({ linkedAt: NOW + 5000 }), NOW).elapsedMs).toBe(0);
	});
});

describe("header and collapsed rule (T30)", () => {
	const rows = [
		deriveHelperRow(facts({ sessionId: "a", currentTurnId: "t" }), NOW),
		deriveHelperRow(facts({ sessionId: "b", pending: true, currentTurnId: "t" }), NOW),
		deriveHelperRow(facts({ sessionId: "c", currentTurnId: "t" }), NOW),
		deriveHelperRow(facts({ sessionId: "d", lastTurnEnd: { stopKind: "endTurn", at: 1 } }), NOW),
	];

	it("counts working and needing approval separately", () => {
		expect(deriveTrayHeader(rows)).toEqual({ working: 2, approval: 1 });
		expect(deriveTrayHeader([rows[3]])).toEqual({ working: 0, approval: 0 });
	});

	it("expanded shows every row in order; collapsed shows only the rows that need approval", () => {
		expect(visibleTrayRows(rows, false).map((r) => r.sessionId)).toEqual(["a", "b", "c", "d"]);
		expect(visibleTrayRows(rows, true).map((r) => r.sessionId)).toEqual(["b"]);
	});
});

describe("decideHelperReview (T30, T30b)", () => {
	it("the helper's request is the active one: scroll to it, no notice", () => {
		expect(
			decideHelperReview({ kind: "parent", toolCallId: "h1", activeToolCallId: "h1", ahead: 0 }),
		).toEqual({ kind: "scroll", toolCallId: "h1", ahead: null });
	});

	it("queued behind others: scroll to the active request and say how many are ahead", () => {
		expect(
			decideHelperReview({ kind: "parent", toolCallId: "h1", activeToolCallId: "x1", ahead: 2 }),
		).toEqual({ kind: "scroll", toolCallId: "x1", ahead: 2 });
	});

	it("the request is in the helper's open tab: switch to that tab", () => {
		expect(decideHelperReview({ kind: "tab" })).toEqual({ kind: "open_tab" });
	});

	it("nothing held any more: do nothing", () => {
		expect(decideHelperReview({ kind: "none" })).toEqual({ kind: "none" });
	});
});

describe("I497: nextHelperRowChangeAt", () => {
	it("is the earliest future time an engine-only interaction reaches 500 ms", () => {
		const rows = [
			facts({ sessionId: "a", openInteractions: 1, oldestInteractionOpenedAt: NOW - 100 }),
			facts({ sessionId: "b", openInteractions: 2, oldestInteractionOpenedAt: NOW - 300 }),
		];
		expect(nextHelperRowChangeAt(rows, NOW)).toBe(NOW + 200);
	});

	it("skips held requests, rows with nothing open, unknown ages and ones already due", () => {
		expect(
			nextHelperRowChangeAt(
				[
					facts({ pending: true, openInteractions: 1, oldestInteractionOpenedAt: NOW }),
					facts({ openInteractions: 0, oldestInteractionOpenedAt: null }),
					facts({ openInteractions: 1, oldestInteractionOpenedAt: null }),
					facts({ openInteractions: 1, oldestInteractionOpenedAt: NOW - 500 }),
				],
				NOW,
			),
		).toBeNull();
	});
});
