/**
 * [[Claude Code sub-agent tabs]] R12 (the record), R13 (no helperOf
 * consumer reads it), R15 (revealSessionTab's order), R16 (no detached row
 * in a read-only tab), R20 (Reload refused) and R27 (the continuation
 * decision). Real SessionStore over an in-memory port (R4: the settings
 * port is the boundary).
 */
import { describe, expect, it, vi } from "vitest";
import { SessionStore } from "../../services/session-store";
import { normalizeSavedSessions, withoutHelperFields } from "../../services/session-record";
import { deriveEarlierHelpers } from "../../resolvers/helper-tray";
import { decideNotLiveHelperOpen } from "../../resolvers/helper-tab";
import { decideMirrorContinuation } from "../../resolvers/mirror-seed";
import { revealSessionTab } from "../helper-link-ports";
import { runHelperDetach, runReloadWithQueue } from "../ChatPanel";
import type { SavedSessionInfo } from "../../types/session";

function store(initial: SavedSessionInfo[] = []) {
	let sessions = [...initial];
	const port = {
		getSavedSessions: () => sessions,
		saveSession: vi.fn(async (info: SavedSessionInfo) => {
			sessions = [...sessions.filter((s) => s.recordId !== info.recordId), info];
		}),
	};
	return { s: new SessionStore(port), port, all: () => sessions };
}

describe("R12 the sub-agent record", () => {
	it("recordSubagentOpen creates a record with subagentOf and createdAt === updatedAt", async () => {
		const { s, all } = store();
		await s.recordSubagentOpen({ sessionId: "c", parentSessionId: "p", agentId: "claude-code", cwd: "/v", title: "Count files", now: "2026-12-21T10:00:00Z" });
		expect(all()[0]).toMatchObject({ sessionId: "c", subagentOf: "p", title: "Count files", createdAt: "2026-12-21T10:00:00Z", updatedAt: "2026-12-21T10:00:00Z" });
		expect(all()[0].helperOf).toBeUndefined();
	});

	it("sets a missing subagentOf on an existing record without changing title or recency", async () => {
		const existing = { recordId: "r", sessionId: "c", agentId: "claude-code", cwd: "/v", title: "Renamed", createdAt: "a", updatedAt: "b" } as SavedSessionInfo;
		const { s, all } = store([existing]);
		await s.recordSubagentOpen({ sessionId: "c", parentSessionId: "p", agentId: "claude-code", cwd: "/v", title: "Other" });
		expect(all()[0]).toMatchObject({ title: "Renamed", updatedAt: "b", subagentOf: "p" });
	});

	it("validation drops a bad subagentOf; withoutHelperFields drops it", () => {
		const warn = vi.fn();
		const list = normalizeSavedSessions(
			[{ recordId: "r", sessionId: "c", agentId: "test-agent", cwd: "/", title: "t", createdAt: "x", updatedAt: "x", subagentOf: "" }],
			warn,
		);
		expect("subagentOf" in list[0]).toBe(false);
		expect(warn).toHaveBeenCalledWith("[SessionRecord] Dropped an invalid subagentOf", expect.anything());
		const rec = { recordId: "r", sessionId: "c", agentId: "test-agent", subagentOf: "p" } as SavedSessionInfo;
		expect(withoutHelperFields(rec).subagentOf).toBeUndefined();
	});
});

describe("R13 helperOf consumers ignore a subagentOf record", () => {
	it("deriveEarlierHelpers lists none; decideNotLiveHelperOpen is ordinary", () => {
		const records = [
			{ recordId: "rp", sessionId: "p", agentId: "test-agent", title: "P" },
			{ recordId: "rc", sessionId: "c", agentId: "test-agent", title: "C", subagentOf: "p" },
		] as SavedSessionInfo[];
		expect(deriveEarlierHelpers({ chatSessionId: "p", chatRecordId: "rp", savedSessions: records, liveIds: [] })).toEqual([]);
		expect(decideNotLiveHelperOpen({ helperOf: undefined, stale: true })).toEqual({ kind: "ordinary" });
	});
});

describe("R15 revealSessionTab order", () => {
	const holder = (attachedTo: string | null) => ({
		viewId: "v",
		tabId: "t",
		label: "L",
		reveal: vi.fn(),
		attachHelper: vi.fn(),
		isAttachedHelper: (id: string) => attachedTo === id,
		retryHelperLoad: vi.fn(),
	});
	const parent = () => ({
		viewId: "v",
		tabId: "tp",
		label: "P",
		sessionId: "p",
		generation: 1,
		client: { getHelperTraits: () => null } as never,
		openHelper: vi.fn(),
	});

	it("a live helper no tab holds opens its tab", () => {
		const p = parent();
		revealSessionTab({ viewRegistry: { findSessionHolder: () => null, findHelperParent: () => p } }, "c");
		expect(p.openHelper).toHaveBeenCalledWith("c");
	});

	it("a detached holder of a live helper is attached in place, not only revealed", () => {
		const p = parent();
		const h = holder(null);
		revealSessionTab({ viewRegistry: { findSessionHolder: () => h, findHelperParent: () => p } }, "c");
		expect(h.attachHelper).toHaveBeenCalled();
		expect(h.reveal).toHaveBeenCalled();
	});

	it("not live: the holder is revealed", () => {
		const h = holder(null);
		revealSessionTab({ viewRegistry: { findSessionHolder: () => h, findHelperParent: () => null } }, "c");
		expect(h.reveal).toHaveBeenCalled();
		expect(h.attachHelper).not.toHaveBeenCalled();
	});
});

describe("R16 detach of a read-only tab", () => {
	const ports = (readOnly: boolean) => ({
		retired: () => false,
		endTurn: vi.fn(() => true),
		lazyDetach: vi.fn(),
		rearmPicks: vi.fn(),
		appendRow: vi.fn(),
		releaseHeldMessage: vi.fn(),
		holdReconnect: vi.fn(),
		commitAfterRender: vi.fn(),
		chatName: () => "Parent",
		isReadOnly: () => readOnly,
	});
	it("writes no detached row; a Kiro helper tab still does", () => {
		const ro = ports(true);
		runHelperDetach({ cause: "parent-exited", asHelper: true, parentSessionId: "p" } as never, ro as never);
		expect(ro.appendRow).not.toHaveBeenCalled();
		expect(ro.endTurn).toHaveBeenCalled();
		const kiro = ports(false);
		runHelperDetach({ cause: "parent-exited", asHelper: true, parentSessionId: "p" } as never, kiro as never);
		expect(kiro.appendRow).toHaveBeenCalledWith("detached", expect.any(String));
	});
});

describe("R20 Reload in a read-only tab", () => {
	it.each([false, true])("hard=%s shows the notice and changes nothing", async (hard) => {
		const refuse = vi.fn();
		const reload = vi.fn();
		const openNewTab = vi.fn();
		await runReloadWithQueue(hard, {
			isAttached: () => true,
			isHelperTab: () => true,
			refuseHardReload: vi.fn(),
			openNewTab,
			countWorkingHelpers: () => 0,
			messageCount: () => 3,
			confirm: vi.fn(),
			dispatchQueue: vi.fn(),
			reload,
			isReadOnly: () => true,
			refuseReadOnlyReload: refuse,
		} as never);
		expect(refuse).toHaveBeenCalledTimes(1);
		expect(reload).not.toHaveBeenCalled();
		expect(openNewTab).not.toHaveBeenCalled();
	});
});

describe("R27 decideMirrorContinuation", () => {
	const started = Date.parse("2026-12-21T10:00:00Z");
	it.each([
		["no history facts", null, { startedAt: started, fromReplay: false }, "fresh"],
		["no record", "x", null, "fresh"],
		["a fromReplay history", "2026-12-20T10:00:00Z", { startedAt: started, fromReplay: true }, "fresh"],
		["a record created after the history started", "2026-12-21T10:00:01Z", { startedAt: started, fromReplay: false }, "fresh"],
		["a record created at the history's start", "2026-12-21T10:00:00Z", { startedAt: started, fromReplay: false }, "fresh"],
		["a record created before the history", "2026-12-20T10:00:00Z", { startedAt: started, fromReplay: false }, "continued"],
		["an unparseable createdAt", "not a date", { startedAt: started, fromReplay: false }, "continued"],
	] as const)("%s", (_name, createdAt, history, expected) => {
		const input =
			createdAt === "x"
				? { recordCreatedAt: null, history: null }
				: history === null
					? { recordCreatedAt: createdAt, history: null }
					: { recordCreatedAt: createdAt, history };
		expect(decideMirrorContinuation(input as never)).toBe(expected);
	});
});

describe("code review r1 M2: a reopen after the parent trimmed the history", () => {
	const started = Date.parse("2026-12-21T10:00:00Z");
	it("is trimmed when items were dropped and a save landed; fresh otherwise", () => {
		const history = { startedAt: started, fromReplay: false, dropped: 3 };
		expect(
			decideMirrorContinuation({ recordCreatedAt: "2026-12-21T10:00:01Z", recordUpdatedAt: "2026-12-21T10:01:00Z", history }),
		).toBe("trimmed");
		expect(
			decideMirrorContinuation({ recordCreatedAt: "2026-12-21T10:00:01Z", recordUpdatedAt: "2026-12-21T10:00:01Z", history }),
		).toBe("fresh");
		expect(
			decideMirrorContinuation({
				recordCreatedAt: "2026-12-21T10:00:01Z",
				recordUpdatedAt: "2026-12-21T10:01:00Z",
				history: { ...history, dropped: 0 },
			}),
		).toBe("fresh");
		// A fromReplay history with drops and saves is trimmed too.
		expect(
			decideMirrorContinuation({
				recordCreatedAt: "2026-12-20T10:00:00Z",
				recordUpdatedAt: "2026-12-20T11:00:00Z",
				history: { ...history, fromReplay: true },
			}),
		).toBe("trimmed");
	});
});

describe("code review r2 N1: the trimmed baseline", () => {
	const started = Date.parse("2026-12-21T10:00:00Z");
	const rec = { recordCreatedAt: "2026-12-21T10:00:01Z", recordUpdatedAt: "2026-12-21T10:05:00Z" };
	it("open past the bound, save, reopen with no new drops: fresh; with new drops: trimmed", () => {
		expect(decideMirrorContinuation({ ...rec, history: { startedAt: started, fromReplay: false, dropped: 5, savedTakeDropped: 5 } })).toBe("fresh");
		expect(decideMirrorContinuation({ ...rec, history: { startedAt: started, fromReplay: false, dropped: 7, savedTakeDropped: 5 } })).toBe("trimmed");
	});
	it("with no baseline in this process, any drop with a landed save is trimmed (conservative)", () => {
		expect(decideMirrorContinuation({ ...rec, history: { startedAt: started, fromReplay: true, dropped: 1, savedTakeDropped: null } })).toBe("trimmed");
	});
});
