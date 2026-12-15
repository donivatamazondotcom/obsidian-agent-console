/**
 * T2 / T4 — grouped recently-closed stack.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §2.
 */
import { describe, it, expect } from "vitest";
import {
	type ClosedTabGroup,
	type ClosedTabRecord,
	RECENTLY_CLOSED_CAP,
	RECENTLY_CLOSED_RECORD_CAP,
	planGroupReopen,
	popClosedTab,
	pushClosedGroup,
} from "../recently-closed-stack";

function rec(sessionId: string, position: number): ClosedTabRecord {
	return {
		sessionId,
		label: sessionId,
		labelIsCustom: false,
		agentId: "test-agent",
		position,
	};
}
function group(prefix: string, n: number, start = 0): ClosedTabRecord[] {
	return Array.from({ length: n }, (_, i) => rec(`${prefix}${i}`, start + i));
}
const total = (s: ClosedTabGroup[]) => s.reduce((n, g) => n + g.length, 0);

describe("pushClosedGroup", () => {
	it("keeps a bulk close of 12 as one whole entry (over the old 10-tab cap)", () => {
		const s = pushClosedGroup([], group("g", 12, 1), 0);
		expect(s).toHaveLength(1);
		expect(s[0]).toHaveLength(12);
	});

	it("does not push an empty group", () => {
		expect(pushClosedGroup([], [], 0)).toEqual([]);
	});

	it(`drops the oldest group past ${RECENTLY_CLOSED_CAP} groups`, () => {
		let s: ClosedTabGroup[] = [];
		for (let i = 0; i < RECENTLY_CLOSED_CAP + 1; i++) {
			s = pushClosedGroup(s, [rec(`s${i}`, 0)], 0);
		}
		expect(s).toHaveLength(RECENTLY_CLOSED_CAP);
		expect(s[0][0].sessionId).toBe("s1");
	});

	it(`drops whole oldest groups when records total over ${RECENTLY_CLOSED_RECORD_CAP}`, () => {
		let s = pushClosedGroup([], group("a", 30, 1), 0);
		s = pushClosedGroup(s, group("b", 30, 1), 0);
		expect(s).toHaveLength(1);
		expect(s[0][0].sessionId).toBe("b0");
		expect(total(s)).toBeLessThanOrEqual(RECENTLY_CLOSED_RECORD_CAP);
	});

	it("trims one group of 60 to the 50 nearest the anchor — 'others' (middle anchor)", () => {
		// positions 0..60 with the kept tab at 30; targets are every other position.
		const targets = Array.from({ length: 61 }, (_, i) => i)
			.filter((p) => p !== 30)
			.map((p) => rec(`p${p}`, p));
		const s = pushClosedGroup([], targets, 30);
		const kept = s[0].map((r) => r.position);
		expect(kept).toHaveLength(50);
		// nearest 50 around 30: distances 1..25 on both sides
		expect(Math.min(...kept)).toBe(5);
		expect(Math.max(...kept)).toBe(55);
		// stays in bar order
		expect(kept).toEqual([...kept].sort((x, y) => x - y));
	});

	it("trims one group of 60 to the 50 nearest the anchor — 'right' (anchor left of all)", () => {
		const s = pushClosedGroup([], group("r", 60, 1), 0);
		const kept = s[0].map((r) => r.position);
		expect(kept).toHaveLength(50);
		expect(kept[0]).toBe(1);
		expect(kept[49]).toBe(50);
	});

	it("ties keep the lower position", () => {
		// anchor 2; positions 1 and 3 are both distance 1; record cap 1 keeps the lower.
		const s = pushClosedGroup([], [rec("p1", 1), rec("p3", 3)], 2, {
			groups: 10,
			records: 1,
		});
		expect(s[0].map((r) => r.position)).toEqual([1]);
	});

	it("pops whole groups, newest first", () => {
		let s = pushClosedGroup([], [rec("single", 0)], 0);
		s = pushClosedGroup(s, group("bulk", 3, 1), 0);
		const first = popClosedTab(s);
		expect(first.record!.map((r) => r.sessionId)).toEqual(["bulk0", "bulk1", "bulk2"]);
		const second = popClosedTab(first.stack);
		expect(second.record![0].sessionId).toBe("single");
	});
});

describe("planGroupReopen", () => {
	it("returns records in ascending original position regardless of capture order", () => {
		const g = [rec("c", 5), rec("a", 1), rec("b", 3)];
		expect(planGroupReopen(g).map((r) => r.sessionId)).toEqual(["a", "b", "c"]);
		expect(g.map((r) => r.sessionId)).toEqual(["c", "a", "b"]); // not mutated
	});
});
