/**
 * Searchable tab list — pure core ([[Agent Console Type to Filter Tab List]]
 * T1–T8, T10). A fake scorer and a fixed `now` are injected.
 */
import { describe, it, expect } from "vitest";
import {
	buildTabSearchCandidates,
	clipMatchValue,
	decideAnchorWait,
	deriveTabListAnchor,
	deriveTabListRows,
	findTabRecord,
	folderSegment,
	formatShortAgo,
	indexSessionRecords,
	lastActivityOf,
	rankTabSearch,
	rowSideField,
	sortTabList,
	tabStatusGroup,
} from "../tab-search";
import type { SavedSessionInfo } from "../../types/session";
import type { TabInfo, TabState } from "../../types/tab";
import type {
	FieldScorer,
	TabListSort,
	TabSearchCandidate,
	TabSnapshot,
} from "../../types/tab-search";

const tab = (tabId: string, label: string, state: TabState = "ready"): TabInfo => ({
	tabId,
	agentId: "kiro-cli",
	origin: "fresh",
	label,
	state,
	createdAt: new Date(0),
});

const snap = (over: Partial<TabSnapshot> = {}): TabSnapshot => ({
	savedTitle: null,
	lastActivityMs: null,
	cwd: "",
	isDefaultCwd: false,
	agentName: "Kiro CLI",
	...over,
});

/**
 * Fake scorer: substring match; score is a per-text lookup when given, else
 * -text.length. Matches cover the substring.
 */
function scorer(query: string, scores: Record<string, number> = {}): FieldScorer {
	const q = query.toLowerCase();
	return (text) => {
		const at = text.toLowerCase().indexOf(q);
		if (at < 0) return null;
		return { score: scores[text] ?? -text.length, matches: [[at, at + q.length]] };
	};
}

function candidates(
	rows: Array<[TabInfo, Partial<TabSnapshot>]>,
	activeTabId = "",
): TabSearchCandidate[] {
	const map = new Map(rows.map(([t, s]) => [t.tabId, snap(s)]));
	return buildTabSearchCandidates(
		rows.map(([t]) => t),
		activeTabId,
		(t) => map.get(t.tabId) ?? snap(),
	);
}

describe("T1 ranking: tier first, then score, then tab order", () => {
	it("a label match ranks above a higher-scoring folder match", () => {
		const cands = candidates([
			[tab("a", "notes"), { cwd: "/x/deploy", isDefaultCwd: false }],
			[tab("b", "deploy fix"), {}],
		]);
		const ranked = rankTabSearch(
			cands,
			scorer("deploy", { deploy: 100, "deploy fix": 1 }),
		);
		expect(ranked.map((r) => [r.candidate.tabId, r.best])).toEqual([
			["b", "label"],
			["a", "folder"],
		]);
	});

	it("equal tier and score keep tab order", () => {
		const cands = candidates([
			[tab("a", "fix one"), {}],
			[tab("b", "fix two"), {}],
			[tab("c", "fix 3"), {}],
		]);
		const ranked = rankTabSearch(
			cands,
			scorer("fix", { "fix one": 5, "fix two": 5, "fix 3": 5 }),
		);
		expect(ranked.map((r) => r.candidate.tabId)).toEqual(["a", "b", "c"]);
	});
});

describe("T2 / T3 saved title field", () => {
	it("a query matching only the saved title returns the tab with best field title", () => {
		const cands = candidates([
			[tab("a", "I388 leak"), { savedTitle: "Fix close-during-reconnect leak" }],
			[tab("b", "Other"), {}],
		]);
		const ranked = rankTabSearch(cands, scorer("reconnect"));
		expect(ranked).toHaveLength(1);
		expect(ranked[0].candidate.tabId).toBe("a");
		expect(ranked[0].best).toBe("title");
		expect(rowSideField(ranked[0])).toBe("title");
	});

	it("a saved title equal to the label (case, whitespace) adds no title field", () => {
		const [c] = candidates([[tab("a", "Deploy Fix"), { savedTitle: "  deploy fix " }]]);
		expect(c.fields.title).toBeUndefined();
	});
});

describe("T4 tab with no record", () => {
	it("matches on label, folder and agent, and has no time", () => {
		const [c] = candidates([
			[tab("a", "Chat"), { cwd: "/Users/me/slack-bridge", agentName: "Claude Code" }],
		]);
		expect(c.lastActivityMs).toBeNull();
		expect(c.fields).toEqual({
			label: "Chat",
			folder: "slack-bridge",
			agent: "Claude Code",
		});
		expect(rankTabSearch([c], scorer("chat"))[0].best).toBe("label");
		expect(rankTabSearch([c], scorer("bridge"))[0].best).toBe("folder");
		const agentOnly = rankTabSearch([c], scorer("claude"))[0];
		expect(agentOnly.best).toBe("agent");
		// An agent match lists the tab and shows the time, not a match value.
		expect(rowSideField(agentOnly)).toBeNull();
	});
});

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: "r",
	sessionId: "s",
	agentId: "kiro-cli",
	cwd: "",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
	...over,
});

describe("T5 record lookup: record id, then session id", () => {
	it("prefers the record id, falls back to the session id", () => {
		const a = rec({ recordId: "rec-a", sessionId: "sess-a", title: "A" });
		const b = rec({ recordId: "rec-b", sessionId: "sess-b", title: "B" });
		const index = indexSessionRecords([a, b]);
		expect(findTabRecord(index, { recordId: "rec-b", sessionId: "sess-a" })).toBe(b);
		expect(findTabRecord(index, { recordId: null, sessionId: "sess-a" })).toBe(a);
		expect(findTabRecord(index, { recordId: "gone", sessionId: "sess-b" })).toBe(b);
		expect(findTabRecord(index, {})).toBeUndefined();
	});

	it("a migrated record whose recordId equals another tab's session id doesn't bind to it", () => {
		// Migrated record: recordId is its first agent session id.
		const migrated = rec({ recordId: "sess-x", sessionId: "sess-new", title: "Migrated" });
		const index = indexSessionRecords([migrated]);
		// Another tab runs as session "sess-x" and has no record of its own.
		expect(findTabRecord(index, { recordId: null, sessionId: "sess-x" })).toBeUndefined();
	});
});

describe("T6 folder field", () => {
	it("takes the last segment of POSIX, Windows and trailing-slash paths", () => {
		expect(folderSegment("/Users/me/obsidian-agent-console")).toBe("obsidian-agent-console");
		expect(folderSegment("C:\\Users\\me\\work\\sir-access\\")).toBe("sir-access");
		expect(folderSegment("/Users/me/MyProject/")).toBe("MyProject");
		expect(folderSegment("")).toBe("");
		expect(folderSegment("/")).toBe("");
	});

	it("isDefaultCwd gives no folder field", () => {
		const [c] = candidates([[tab("a", "x"), { cwd: "/vault", isDefaultCwd: true }]]);
		expect(c.fields.folder).toBeUndefined();
	});
});

describe("T7 sorts", () => {
	const H = 3_600_000;
	const fixture = candidates([
		[tab("a", "beta 10", "ready"), { lastActivityMs: 5 * H }],
		[tab("b", "Alpha", "busy"), { lastActivityMs: 9 * H }],
		[tab("c", "beta 9", "permission"), { lastActivityMs: null }],
		[tab("d", "gamma", "released"), { lastActivityMs: 1 * H }],
		[tab("e", "delta", "doneUnseen"), { lastActivityMs: 2 * H }],
	]);
	const order = (sort: TabListSort) => sortTabList(fixture, sort).map((c) => c.tabId);

	it("orders the fixture under each of the six sorts", () => {
		expect(order("activity-desc")).toEqual(["b", "a", "e", "d", "c"]);
		expect(order("activity-asc")).toEqual(["d", "e", "a", "b", "c"]);
		expect(order("tab-order")).toEqual(["a", "b", "c", "d", "e"]);
		expect(order("status")).toEqual(["c", "e", "b", "a", "d"]);
		// Numeric, case-insensitive: "beta 9" before "beta 10", "Alpha" first.
		expect(order("title-asc")).toEqual(["b", "c", "a", "e", "d"]);
		expect(order("title-desc")).toEqual(["d", "e", "a", "c", "b"]);
	});

	it("no-time tabs sort last under both last-activity sorts", () => {
		expect(order("activity-desc").at(-1)).toBe("c");
		expect(order("activity-asc").at(-1)).toBe("c");
	});

	it("maps every TabState to its status group", () => {
		const groups: Record<TabState, number> = {
			permission: 1,
			failed: 1,
			error: 1,
			stoppedUnseen: 1,
			doneUnseen: 2,
			busy: 3,
			connecting: 3,
			// I496
			helpersWorking: 3,
			ready: 4,
			disconnected: 4,
			released: 5,
		};
		for (const [state, group] of Object.entries(groups) as Array<[TabState, number]>) {
			expect(tabStatusGroup(state), state).toBe(group);
		}
	});

	it("an empty query uses the chosen sort; a query ranks by match", () => {
		const rows = deriveTabListRows({
			candidates: fixture,
			query: "  ",
			sort: "tab-order",
			makeScorer: scorer,
		});
		expect(rows.map((r) => r.candidate.tabId)).toEqual(["a", "b", "c", "d", "e"]);
		expect(rows.every((r) => r.best === null)).toBe(true);
		const typed = deriveTabListRows({
			candidates: fixture,
			query: "beta",
			sort: "tab-order",
			makeScorer: (q) => scorer(q, { "beta 9": 9, "beta 10": 1 }),
		});
		expect(typed.map((r) => r.candidate.tabId)).toEqual(["c", "a"]);
	});
});

describe("T8 formatShortAgo", () => {
	const now = Date.UTC(2026, 11, 12, 12, 0, 0);
	const s = 1000;
	const m = 60 * s;
	const h = 60 * m;
	const d = 24 * h;
	it.each([
		[59 * s, { kind: "now" }],
		[59 * m, { kind: "ago", n: 59, unit: "m" }],
		[23 * h + 59 * m, { kind: "ago", n: 23, unit: "h" }],
		[6 * d + 23 * h, { kind: "ago", n: 6, unit: "d" }],
		[29 * d, { kind: "ago", n: 4, unit: "w" }],
		[45 * d, { kind: "ago", n: 1, unit: "mo" }],
	])("%d ms ago", (ago, expected) => {
		expect(formatShortAgo(now - ago, now)).toEqual(expected);
	});

	it("a future time reads now; an invalid time reads nothing", () => {
		expect(formatShortAgo(now + 5 * m, now)).toEqual({ kind: "now" });
		expect(formatShortAgo(Number.NaN, now)).toBeNull();
		expect(formatShortAgo(null, now)).toBeNull();
	});
});

describe("T10 match-value highlight is clipped at truncation", () => {
	it("cuts the text with an ellipsis and drops or shortens ranges past the cut", () => {
		const text = "Add BRIXpedia guidance to interview skills";
		const out = clipMatchValue(text, [[4, 13], [20, 30], [35, 40]], 24);
		expect(out.text).toBe(text.slice(0, 23) + "…");
		expect(out.text).toHaveLength(24);
		expect(out.matches).toEqual([[4, 13], [20, 23]]);
	});

	it("leaves a short value and its ranges unchanged", () => {
		expect(clipMatchValue("MyProject", [[0, 4]], 24)).toEqual({ text: "MyProject", matches: [[0, 4]] });
	});
});

describe("last activity", () => {
	it("prefers lastTurnAt, falls back to updatedAt, and is null without a record", () => {
		expect(
			lastActivityOf(rec({ lastTurnAt: "2026-02-01T00:00:00.000Z", updatedAt: "2026-03-01T00:00:00.000Z" })),
		).toBe(Date.UTC(2026, 1, 1));
		expect(lastActivityOf(rec({ lastTurnAt: "garbage", updatedAt: "2026-03-01T00:00:00.000Z" }))).toBe(
			Date.UTC(2026, 2, 1),
		);
		expect(lastActivityOf(rec({ updatedAt: "2026-03-01T00:00:00.000Z" }))).toBe(Date.UTC(2026, 2, 1));
		expect(lastActivityOf(undefined)).toBeNull();
	});
});

describe("placement", () => {
	const rect = (left: number, top: number, w = 24, h = 24) => ({
		left,
		top,
		width: w,
		height: h,
		right: left + w,
		bottom: top + h,
	});

	it("aligns the panel's right edge with the chevron's, 4 px below", () => {
		expect(
			deriveTabListAnchor({ rect: rect(900, 40), viewportWidth: 1200, viewportHeight: 800, panelWidth: 340 }),
		).toEqual({ left: 924 - 340, top: 68 });
	});

	it("stays 8 px inside the window and needs a sized chevron", () => {
		expect(
			deriveTabListAnchor({ rect: rect(20, 40), viewportWidth: 1200, viewportHeight: 800, panelWidth: 340 })?.left,
		).toBe(8);
		expect(
			deriveTabListAnchor({ rect: rect(0, 0, 0, 0), viewportWidth: 1200, viewportHeight: 800, panelWidth: 340 }),
		).toBeNull();
		expect(deriveTabListAnchor({ rect: null, viewportWidth: 1, viewportHeight: 1, panelWidth: 340 })).toBeNull();
	});

	it("waits for a stable non-zero rect, up to the timeout", () => {
		const a = rect(10, 10);
		expect(decideAnchorWait({ previous: null, current: a, elapsedMs: 16, timeoutMs: 300 })).toBe("wait");
		expect(decideAnchorWait({ previous: rect(5, 10), current: a, elapsedMs: 32, timeoutMs: 300 })).toBe("wait");
		expect(decideAnchorWait({ previous: a, current: rect(10, 10), elapsedMs: 48, timeoutMs: 300 })).toBe("anchored");
		expect(
			decideAnchorWait({ previous: rect(0, 0, 0, 0), current: rect(0, 0, 0, 0), elapsedMs: 100, timeoutMs: 300 }),
		).toBe("wait");
		expect(decideAnchorWait({ previous: null, current: null, elapsedMs: 300, timeoutMs: 300 })).toBe("centered");
	});
});

describe("helper mark on a tab-list row ([[Agent-Spawned Sessions]] §2 Marking)", () => {
	it("a tab with spawnedBy carries the parent label from its snapshot", () => {
		const helper: TabInfo = {
			...tab("h", "Lint"),
			spawnedBy: { tabId: "p", sessionId: "sp", label: "Parent at link" },
		};
		const [c] = candidates([[helper, { helperParentLabel: "Parent now" }]]);
		expect(c.helperParentLabel).toBe("Parent now");
	});

	it("falls back to the link-time label when the snapshot has none", () => {
		const helper: TabInfo = {
			...tab("h", "Lint"),
			spawnedBy: { tabId: "p", sessionId: "sp", label: "Parent at link" },
		};
		const [c] = candidates([[helper, {}]]);
		expect(c.helperParentLabel).toBe("Parent at link");
	});

	it("an ordinary tab carries none, and the mark is not a search field", () => {
		const [c] = candidates([[tab("a", "Chat"), { helperParentLabel: "ignored" }]]);
		expect(c.helperParentLabel).toBeNull();
		expect(Object.values(c.fields)).not.toContain("ignored");
	});
});
