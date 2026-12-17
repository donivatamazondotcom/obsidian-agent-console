/**
 * Agent-Spawned Sessions b3 delta-3 §12 and §14, the pure halves (T37 and
 * the §14 list): which saved helper records are this chat's earlier helpers,
 * and which of those the next prompt's status block names.
 */
import { describe, expect, it } from "vitest";

import {
	deriveEarlierHelpers,
	selectHelperStatusList,
	type EarlierHelper,
} from "../helper-tray";
import type { SavedSessionInfo } from "../../types/session";

let n = 0;
const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => {
	n += 1;
	return {
		recordId: over.recordId ?? `r-${over.sessionId ?? n}`,
		sessionId: `s${n}`,
		agentId: "kiro",
		cwd: "/vault",
		title: over.sessionId ? `T ${over.sessionId}` : "T",
		createdAt: `2026-12-16T10:00:${String(n).padStart(2, "0")}.000Z`,
		updatedAt: "2026-12-16T10:00:00.000Z",
		...over,
	};
};

const ids = (list: EarlierHelper[]) => list.map((h) => h.sessionId);

describe("deriveEarlierHelpers (T37)", () => {
	const chat = rec({ recordId: "chat", sessionId: "P" });

	it("returns nothing without a session ID", () => {
		expect(
			deriveEarlierHelpers({
				chatSessionId: null,
				chatRecordId: "chat",
				savedSessions: [chat, rec({ sessionId: "a", helperOf: "P" })],
				liveIds: [],
			}),
		).toEqual([]);
	});

	it("finds direct children and nested ones, and stops a cycle", () => {
		const saved = [
			chat,
			rec({ sessionId: "a", helperOf: "P" }),
			rec({ sessionId: "b", helperOf: "a" }),
			rec({ sessionId: "c", helperOf: "b" }),
			rec({ sessionId: "x", helperOf: "y" }),
			rec({ sessionId: "y", helperOf: "x" }),
			rec({ sessionId: "other", helperOf: "Q" }),
		];
		const out = deriveEarlierHelpers({
			chatSessionId: "P",
			chatRecordId: "chat",
			savedSessions: saved,
			liveIds: [],
		});
		expect(ids(out)).toEqual(["a", "b", "c"]);
		expect(out.map((h) => h.direct)).toEqual([true, false, false]);
		expect(out[0].startedByTitle).toBeNull();
		expect(out[1].startedByTitle).toBe("T a");
	});

	it("roots include the record's own sessionId when it differs and its priorSessionIds", () => {
		const moved = rec({ recordId: "chat", sessionId: "OLD", priorSessionIds: ["OLDER"] });
		const saved = [
			moved,
			rec({ sessionId: "a", helperOf: "OLD" }),
			rec({ sessionId: "b", helperOf: "OLDER" }),
			rec({ sessionId: "c", helperOf: "NEW" }),
		];
		const out = deriveEarlierHelpers({
			chatSessionId: "NEW",
			chatRecordId: "chat",
			savedSessions: saved,
			liveIds: [],
		});
		expect(ids(out)).toEqual(["a", "b", "c"]);
		expect(out.every((h) => h.direct)).toBe(true);
		expect(out.every((h) => h.startedByTitle === null)).toBe(true);
	});

	it("drops live IDs but still walks their children; never lists the chat's own record", () => {
		const saved = [
			rec({ recordId: "chat", sessionId: "P", helperOf: "P" }),
			rec({ sessionId: "a", helperOf: "P" }),
			rec({ sessionId: "b", helperOf: "a" }),
		];
		const out = deriveEarlierHelpers({
			chatSessionId: "P",
			chatRecordId: "chat",
			savedSessions: saved,
			liveIds: ["a"],
		});
		expect(ids(out)).toEqual(["b"]);
	});

	it("flags a hidden record and shows it again once helperLinks rose; its children stay", () => {
		const saved = [
			chat,
			rec({ sessionId: "a", helperOf: "P", helperLinks: 2, helperTrayHiddenAt: 2 }),
			rec({ sessionId: "b", helperOf: "a" }),
		];
		const out = deriveEarlierHelpers({
			chatSessionId: "P",
			chatRecordId: "chat",
			savedSessions: saved,
			liveIds: [],
		});
		expect(out.map((h) => [h.sessionId, h.hidden])).toEqual([
			["a", true],
			["b", false],
		]);
		const relinked = saved.map((r) => (r.sessionId === "a" ? { ...r, helperLinks: 3 } : r));
		expect(
			deriveEarlierHelpers({
				chatSessionId: "P",
				chatRecordId: "chat",
				savedSessions: relinked,
				liveIds: [],
			})[0].hidden,
		).toBe(false);
	});

	it("orders by createdAt then session ID, and uses the title rule", () => {
		const saved = [
			chat,
			rec({ sessionId: "z", helperOf: "P", createdAt: "2026-12-16T09:00:00.000Z" }),
			rec({ sessionId: "m", helperOf: "P", createdAt: "2026-12-16T08:00:00.000Z" }),
			rec({ sessionId: "k", helperOf: "P", createdAt: "2026-12-16T08:00:00.000Z" }),
			rec({ sessionId: "renamed", helperOf: "P", title: "Mine", titleIsCustom: true, createdAt: "2026-12-16T10:00:00.000Z" }),
			rec({ sessionId: "abcdefghijk", helperOf: "P", title: "  ", createdAt: "2026-12-16T11:00:00.000Z" }),
		];
		const out = deriveEarlierHelpers({
			chatSessionId: "P",
			chatRecordId: "chat",
			savedSessions: saved,
			liveIds: [],
		});
		expect(ids(out)).toEqual(["k", "m", "z", "renamed", "abcdefghijk"]);
		expect(out[3].title).toBe("Mine");
		expect(out[4].title).toBe("abcdefgh");
	});
});

describe("selectHelperStatusList (§14)", () => {
	const base = (over: Partial<EarlierHelper>): EarlierHelper => ({
		sessionId: "a",
		title: "A",
		direct: true,
		hidden: false,
		startedByTitle: null,
		createdAt: "2026-12-16T10:00:00.000Z",
		links: 1,
		endNoted: null,
		...over,
	});

	it("keeps direct, unheld, unnoted helpers, hidden ones included, newest first", () => {
		const list = [
			base({ sessionId: "old", createdAt: "2026-12-16T09:00:00.000Z" }),
			base({ sessionId: "new", createdAt: "2026-12-16T11:00:00.000Z", hidden: true }),
			base({ sessionId: "nested", direct: false }),
			base({ sessionId: "held" }),
			base({ sessionId: "noted", links: 2, endNoted: 2 }),
			base({ sessionId: "relinked", links: 3, endNoted: 2 }),
			base({ sessionId: "legacy", links: 0, endNoted: null }),
		];
		const out = selectHelperStatusList(list, (id) => id === "held");
		expect(out.map((h) => h.sessionId)).toEqual(["new", "relinked", "legacy", "old"].sort((x, y) => {
			const at = (id: string) => list.find((h) => h.sessionId === id)!.createdAt;
			return at(y).localeCompare(at(x)) || x.localeCompare(y);
		}));
		expect(out.map((h) => h.sessionId)).not.toContain("nested");
		expect(out.map((h) => h.sessionId)).not.toContain("held");
		expect(out.map((h) => h.sessionId)).not.toContain("noted");
	});

	it("a legacy record noted at 0 is not listed again", () => {
		expect(selectHelperStatusList([base({ links: 0, endNoted: 0 })], () => false)).toEqual([]);
	});
});
