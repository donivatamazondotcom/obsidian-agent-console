/**
 * I501 resolvers: which tab shows the tray, which live rows a tab's tray
 * lists, what "this chat" means, Review in a joined tab, and the chat
 * record a session ID belongs to. Pure functions, exercised through their
 * truth tables (R2: these are the decisions ChatPanel's hook reads).
 */
import { describe, expect, it } from "vitest";
import type { HelperRowFacts, SavedSessionInfo } from "../../types/session";
import {
	chatRootIds,
	decideJoinedHelperReview,
	deriveHelperTrayMount,
	selectChatHelperRows,
} from "../helper-tray";
import { findChatRecordForSessionId } from "../../utils/session-record-key";

function row(sessionId: string, parentSessionId: string, over: Partial<HelperRowFacts> = {}): HelperRowFacts {
	return {
		sessionId,
		parentSessionId,
		title: sessionId,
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
const ids = (rows: HelperRowFacts[]) => rows.map((r) => r.sessionId);
const set = (...xs: string[]) => new Set(xs);

describe("deriveHelperTrayMount", () => {
	it.each([
		[{ attached: false, attachedAsHelper: false }, "tray"],
		[{ attached: true, attachedAsHelper: false }, "tray"],
		[{ attached: true, attachedAsHelper: true }, "none"],
		[{ attached: false, attachedAsHelper: true }, "tray"],
	] as const)("%o → %s", (input, expected) => {
		expect(deriveHelperTrayMount(input)).toBe(expected);
	});
});

describe("chatRootIds", () => {
	it("the tab's ID plus the record's ID and prior IDs; empty input gives none", () => {
		expect([...chatRootIds("B", { sessionId: "B2", priorSessionIds: ["B0", "B1"] })].sort()).toEqual(["B", "B0", "B1", "B2"]);
		expect([...chatRootIds(null, null)]).toEqual([]);
		expect([...chatRootIds(null, { sessionId: "", priorSessionIds: undefined })]).toEqual([]);
	});
});

describe("selectChatHelperRows", () => {
	// A owns the process; B joined it. H, N belong to B; K to A; O to a chat C that left.
	const rows = [
		row("K", "A"),
		row("H", "B", { startedBy: { sessionId: "B", engineTitle: "B title" } }),
		row("N", "H", { startedBy: { sessionId: "H", engineTitle: "H title" } }),
		row("O", "C", { startedBy: { sessionId: "C", engineTitle: null } }),
	];

	it("the joined tab lists its own chat's helpers, nested ones included, and nothing else", () => {
		const out = selectChatHelperRows(rows, { roots: set("B"), claimedRoots: set(), isProcessOwner: false });
		expect(ids(out)).toEqual(["H", "N"]);
		expect(out[0].startedBy).toBeNull();
		expect(out[1].startedBy).toEqual({ sessionId: "H", engineTitle: "H title" });
	});

	it("the owner drops the joined chat's rows and keeps its own and an unclaimed chat's", () => {
		const out = selectChatHelperRows(rows, { roots: set("A"), claimedRoots: set("B"), isProcessOwner: true });
		expect(ids(out)).toEqual(["K", "O"]);
		expect(out[1].startedBy).toEqual({ sessionId: "C", engineTitle: null });
	});

	it("a joined tab never takes unclaimed rows (only the owner does)", () => {
		const out = selectChatHelperRows(rows, { roots: set("B"), claimedRoots: set(), isProcessOwner: false });
		expect(ids(out)).not.toContain("O");
	});

	it("the owner keeps a claimed row while its request is held in its own area (I504: heldByOwner, not pending elsewhere)", () => {
		const pendingRows = [
			row("H", "B", { pending: true, tabless: true, heldByOwner: true }),
			row("J", "B", { pending: true, tabless: false }),
			row("K", "B", { pending: true, tabless: true, heldByOwner: false }),
		];
		const out = selectChatHelperRows(pendingRows, { roots: set("A"), claimedRoots: set("B"), isProcessOwner: true });
		expect(ids(out)).toEqual(["H"]);
	});

	it("a prior session ID of the chat counts as the chat; startedBy is cleared for its direct helpers", () => {
		const out = selectChatHelperRows([row("P", "B0", { startedBy: { sessionId: "B0", engineTitle: null } })], {
			roots: set("B", "B0"),
			claimedRoots: set(),
			isProcessOwner: false,
		});
		expect(ids(out)).toEqual(["P"]);
		expect(out[0].startedBy).toBeNull();
	});

	it("a cycle in the parent chain terminates; an empty parent is root ''", () => {
		const cyc = [row("X", "Y"), row("Y", "X"), row("E", "")];
		const owner = selectChatHelperRows(cyc, { roots: set("A"), claimedRoots: set(), isProcessOwner: true });
		expect(ids(owner)).toEqual(["X", "Y", "E"]);
		expect(owner[2].startedBy).toBeNull();
		const joined = selectChatHelperRows(cyc, { roots: set("B"), claimedRoots: set(), isProcessOwner: false });
		expect(ids(joined)).toEqual([]);
	});

	it("keeps link order and returns the same object when nothing changes", () => {
		const k = row("K", "A");
		const out = selectChatHelperRows([k, row("L", "A")], { roots: set("A"), claimedRoots: set(), isProcessOwner: true });
		expect(ids(out)).toEqual(["K", "L"]);
		expect(out[0]).toBe(k);
	});
});

describe("decideJoinedHelperReview", () => {
	it("a joined tab sends a scroll to the owner's tab; other actions and the owner are unchanged", () => {
		const scroll = { kind: "scroll", toolCallId: "t1", ahead: null } as const;
		expect(decideJoinedHelperReview(scroll, true)).toEqual({ kind: "in_owner_tab" });
		expect(decideJoinedHelperReview(scroll, false)).toEqual({ kind: "here", action: scroll });
		const open = { kind: "open_tab" } as const;
		expect(decideJoinedHelperReview(open, true)).toEqual({ kind: "here", action: open });
		const none = { kind: "none" } as const;
		expect(decideJoinedHelperReview(none, true)).toEqual({ kind: "here", action: none });
	});
});

describe("findChatRecordForSessionId", () => {
	const r = (sessionId: string, priorSessionIds?: string[]) => ({ recordId: `r-${sessionId}`, sessionId, priorSessionIds }) as SavedSessionInfo;
	it("prefers a sessionId match, then the first record holding it as a prior ID", () => {
		const records = [r("X", ["B"]), r("B"), r("Y", ["B"])];
		expect(findChatRecordForSessionId(records, "B")?.recordId).toBe("r-B");
		expect(findChatRecordForSessionId([r("X", ["B"]), r("Y", ["B"])], "B")?.recordId).toBe("r-X");
		expect(findChatRecordForSessionId(records, "Z")).toBeUndefined();
		expect(findChatRecordForSessionId(records, "")).toBeUndefined();
	});
});
