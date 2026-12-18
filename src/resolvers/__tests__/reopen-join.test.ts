/**
 * I420 part 1 §1–§2: which process a reopened closed chat joins.
 * Pure truth tables (R2: the resolvers are the decision seam; R3: the
 * returned decision is the outcome).
 * Spec: [[I420 closed-chat woken turn – spec]].
 */
import { describe, expect, it } from "vitest";
import { decideReopenJoin, pickSessionKeeper } from "../reopen-join";

const k = (id: string, openTurn: boolean, lastArrivedAt: number) => ({
	keeper: id,
	kept: { openTurn, lastArrivedAt },
});

describe("pickSessionKeeper", () => {
	it("none → null", () => {
		expect(pickSessionKeeper([])).toBeNull();
	});
	it("an open turn wins over a later arrival", () => {
		expect(pickSessionKeeper([k("a", false, 900), k("b", true, 100)])?.keeper).toBe("b");
	});
	it("between equals, the latest arrival wins", () => {
		expect(pickSessionKeeper([k("a", false, 100), k("b", false, 300), k("c", false, 200)])?.keeper).toBe("b");
		expect(pickSessionKeeper([k("a", true, 100), k("b", true, 300)])?.keeper).toBe("b");
	});
});

describe("decideReopenJoin", () => {
	const keeper = { id: "A" };
	const base = { mode: "restore" as const, holderTabId: null, keeper, payloadHasHelperLoad: false };
	it("joins a restore with a keeper, no holder, no helper load", () => {
		expect(decideReopenJoin(base)).toEqual({ kind: "join", keeper });
	});
	it("a fork never joins", () => {
		expect(decideReopenJoin({ ...base, mode: "fork" })).toEqual({ kind: "none" });
	});
	it("no keeper → none", () => {
		expect(decideReopenJoin({ ...base, keeper: null })).toEqual({ kind: "none" });
	});
	it("a tab already holding the chat anywhere → none", () => {
		expect(decideReopenJoin({ ...base, holderTabId: "t9" })).toEqual({ kind: "none" });
	});
	it("a stale helper record (helper load) → none (D4)", () => {
		expect(decideReopenJoin({ ...base, payloadHasHelperLoad: true })).toEqual({ kind: "none" });
	});
});
