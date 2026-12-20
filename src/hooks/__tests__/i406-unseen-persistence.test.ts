/**
 * I406 — the unread mark survives a reload, a restart and a panel reopen
 * ([[Persist Unread Tab Mark Across Reload]] tests 1, 3–6, 8–11).
 *
 * Seams: the public hooks ChatView and ChatPanel call (`useTabPersistence`,
 * `useTabUnseen`, `useUnseenPersistence`) and the pure resolvers they feed
 * (`deriveTabState`, `buildClosedLeafRecord`). Only storage and the browser
 * focus signals are faked. Outcome: what is written to storage, and the tab
 * icon state a restored tab derives.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import {
	useTabPersistence,
	type TabPersistenceStorage,
	type UseTabPersistenceProps,
} from "../useTabPersistence";
import {
	useTabUnseen,
	useUnseenPersistence,
	UNSEEN_SAVE_DEBOUNCE_MS,
	type UseTabUnseenInput,
	type UseUnseenPersistenceInput,
} from "../useTabUnseen";
import { deriveTabState } from "../../resolvers/tab-state";
import { readPersistedUnseen } from "../../resolvers/tab-unseen";
import { buildClosedLeafRecord } from "../../services/recently-closed-stack";
import type { PerLeafTabState, TabInfo, TabUnseen } from "../../types/tab";
import type { TurnEnd } from "../useAgentMessages";

let focused = true;
beforeEach(() => {
	focused = true;
	vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
	vi.spyOn(document, "visibilityState", "get").mockImplementation(() => "visible");
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function tab(tabId: string): TabInfo {
	return {
		tabId,
		agentId: "claude-code-acp",
		origin: "restored",
		label: `Chat ${tabId}`,
		state: "ready",
		createdAt: new Date("2026-12-14T10:00:00Z"),
	};
}

type Storage = TabPersistenceStorage & { saveTabStateForLeaf: ReturnType<typeof vi.fn> };
function storage(): Storage {
	return {
		saveTabStateForLeaf: vi.fn().mockResolvedValue(undefined),
		loadTabStateForLeaf: vi.fn().mockResolvedValue(null),
		loadSessionMessages: vi.fn().mockResolvedValue(null),
		loadSessionContextNotes: vi.fn().mockResolvedValue(null),
	} as Storage;
}

function persistenceProps(
	tabs: TabInfo[],
	s: Storage,
	getUnseen: (tabId: string) => TabUnseen,
	unseenSignature = "",
): UseTabPersistenceProps {
	return {
		leafId: "leaf-1",
		tabs,
		activeTabId: tabs[0].tabId,
		getSessionId: (id) => `session-${id}`,
		getScrollPosition: () => 0,
		getDraft: () => "",
		getWorkingDirectory: () => "",
		getUnseen,
		unseenSignature,
		storage: s,
		restoreEnabled: true,
	};
}

const lastSaved = (s: Storage): PerLeafTabState =>
	(s.saveTabStateForLeaf.mock.calls.at(-1) as [string, PerLeafTabState])[1];

/** A tab's unread hook, mounted in a background (not viewed) position. */
function backgroundTab(initialUnseen?: TabUnseen) {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const props: UseTabUnseenInput = {
		lastTurnEnd: null,
		isUserSending: false,
		isActive: false,
		containerRef: { current: container },
		initialUnseen,
	};
	const hook = renderHook((p: UseTabUnseenInput) => useTabUnseen(p), { initialProps: props });
	return { ...hook, props };
}

const turn = (seq: number, outcome: TurnEnd["outcome"]): TurnEnd => ({ seq, outcome });

/** The icon a restored tab that hasn't woken derives, as ChatPanel wires it. */
const restoredIcon = (unseen: TabUnseen) =>
	deriveTabState({
		releaseCause: null,
		lifecycle: "idle",
		isSending: false,
		hasActivePermission: false,
		unseen,
		hasHeldSession: true,
		hasFailedTurnBanner: false,
	});

describe("I406: saving the mark", () => {
	it("a marked tab is saved with unseen; an unmarked one without the key (test 1)", async () => {
		const s = storage();
		const marks: Record<string, TabUnseen> = { A: { kind: "done" }, B: null };
		renderHook(() =>
			useTabPersistence(persistenceProps([tab("A"), tab("B")], s, (id) => marks[id])),
		);
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalled());
		const [a, b] = lastSaved(s).tabs;
		expect(a.unseen).toBe("done");
		expect("unseen" in b).toBe(false);
	});

	it("a change to the unseen signature alone triggers one save (test 6)", async () => {
		const s = storage();
		let mark: TabUnseen = null;
		const { rerender } = renderHook(
			({ sig }: { sig: string }) =>
				useTabPersistence(persistenceProps([tab("A")], s, () => mark, sig)),
			{ initialProps: { sig: "" } },
		);
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalled());
		s.saveTabStateForLeaf.mockClear();
		mark = { kind: "stopped" };
		rerender({ sig: "A:stopped" });
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalledTimes(1));
		expect(lastSaved(s).tabs[0].unseen).toBe("stopped");
		s.saveTabStateForLeaf.mockClear();
		mark = null;
		rerender({ sig: "" });
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalledTimes(1));
		expect("unseen" in lastSaved(s).tabs[0]).toBe(false);
	});
});

describe("I406: seeding the mark on restore (test 3)", () => {
	it("a restored mark shows on a background tab", () => {
		const { result } = backgroundTab({ kind: "done" });
		expect(result.current).toEqual({ kind: "done" });
	});

	it("a restored mark on the tab you're looking at clears on mount", () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		const { result } = renderHook(() =>
			useTabUnseen({
				lastTurnEnd: null,
				isUserSending: false,
				isActive: true,
				containerRef: { current: container },
				initialUnseen: { kind: "done" },
			}),
		);
		expect(result.current).toBeNull();
	});
});

describe("I406: lifecycle harness — persist → unmount → remount", () => {
	async function persistBackgroundTurn(outcome: TurnEnd["outcome"]) {
		const live = backgroundTab();
		live.rerender({ ...live.props, lastTurnEnd: turn(1, outcome) });
		const mark = live.result.current;
		const s = storage();
		const p = renderHook(() =>
			useTabPersistence(persistenceProps([tab("A")], s, () => mark)),
		);
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalled());
		await act(() => p.result.current.flushSave());
		live.unmount();
		p.unmount();
		return lastSaved(s);
	}

	it("a background tab that finished shows the tick after a restart (test 4)", async () => {
		const saved = await persistBackgroundTurn("endTurn");
		const seed = readPersistedUnseen(saved.tabs[0].unseen, () => {});
		const restored = backgroundTab(seed);
		expect(restoredIcon(restored.result.current)).toBe("doneUnseen");
	});

	it("a background tab that stopped early shows the stopped mark after a restart", async () => {
		const saved = await persistBackgroundTurn("maxTokens");
		const seed = readPersistedUnseen(saved.tabs[0].unseen, () => {});
		expect(restoredIcon(backgroundTab(seed).result.current)).toBe("stoppedUnseen");
	});

	it("a mark you viewed before the restart doesn't come back (test 5)", async () => {
		const s = storage();
		const p = renderHook(() =>
			useTabPersistence(persistenceProps([tab("A")], s, () => null)),
		);
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalled());
		await act(() => p.result.current.flushSave());
		const seed = readPersistedUnseen(lastSaved(s).tabs[0].unseen, () => {});
		expect(restoredIcon(backgroundTab(seed).result.current)).toBe("released");
	});

	it("closing and reopening the panel carries the mark (test 8)", async () => {
		const s = storage();
		const marks: Record<string, TabUnseen> = { A: null, B: { kind: "done" } };
		const p = renderHook(() =>
			useTabPersistence(
				persistenceProps([tab("A"), tab("B")], s, (id) => marks[id], "B:done"),
			),
		);
		await waitFor(() => expect(s.saveTabStateForLeaf).toHaveBeenCalled());
		const changeDriven = lastSaved(s);
		await act(() => p.result.current.flushSave());
		const flushed = lastSaved(s);
		expect(flushed.tabs.map((t) => t.unseen)).toEqual(
			changeDriven.tabs.map((t) => t.unseen),
		);
		const record = buildClosedLeafRecord(flushed);
		expect(record).not.toBeNull();
		const adoptedB = record!.tabs.find((t) => t.tabId === "B")!;
		const seed = readPersistedUnseen(adoptedB.unseen, () => {});
		expect(restoredIcon(backgroundTab(seed).result.current)).toBe("doneUnseen");
	});
});

describe("I406: useUnseenPersistence (ChatView's live map and debounced trigger)", () => {
	function setup(initial: Partial<UseUnseenPersistenceInput> = {}) {
		const props: UseUnseenPersistenceInput = {
			restoredUnseenByTabId: {},
			tabIds: ["A"],
			...initial,
		};
		return renderHook((p: UseUnseenPersistenceInput) => useUnseenPersistence(p), {
			initialProps: props,
		});
	}

	it("two marks within the debounce produce one signature change (test 11)", () => {
		vi.useFakeTimers();
		const h = setup({ tabIds: ["A", "B"] });
		const first = h.result.current.signature;
		act(() => {
			h.result.current.report("A", { kind: "done" });
			h.result.current.report("B", { kind: "stopped" });
		});
		expect(h.result.current.signature).toBe(first);
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
		const second = h.result.current.signature;
		expect(second).not.toBe(first);
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS * 3));
		expect(h.result.current.signature).toBe(second);
	});

	it("a tab reporting no mark never changes the signature (test 9)", () => {
		vi.useFakeTimers();
		const h = setup();
		const first = h.result.current.signature;
		act(() => h.result.current.report("A", null));
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
		expect(h.result.current.signature).toBe(first);
	});

	it("after a marked tab closes, a new tab's empty report doesn't change it (test 9, L1)", () => {
		vi.useFakeTimers();
		const h = setup({ tabIds: ["A", "B"] });
		act(() => h.result.current.report("A", { kind: "done" }));
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
		const marked = h.result.current.signature;
		h.rerender({ restoredUnseenByTabId: {}, tabIds: ["B", "C"] });
		act(() => h.result.current.report("C", null));
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
		expect(h.result.current.signature).toBe(marked);
		expect(h.result.current.getUnseen("A")).toBeNull();
	});

	it("restored marks re-reported at startup don't change it (L5)", () => {
		vi.useFakeTimers();
		const h = setup({ restoredUnseenByTabId: { A: { kind: "done" } } });
		const first = h.result.current.signature;
		act(() => h.result.current.report("A", { kind: "done" }));
		act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
		expect(h.result.current.signature).toBe(first);
	});

	it("a restored tab that never reported keeps its saved mark (L5)", () => {
		const h = setup({ restoredUnseenByTabId: { A: { kind: "done" } } });
		expect(h.result.current.getUnseen("A")).toEqual({ kind: "done" });
	});

	it.each([
		["closed", ["A"]],
		["added", ["A", "B", "C"]],
	])(
		"a clear after a tab is %s during the debounce still triggers a save (review M1)",
		(_label, nextIds) => {
			vi.useFakeTimers();
			const h = setup({ tabIds: ["A", "B"] });
			act(() => h.result.current.report("A", { kind: "done" }));
			h.rerender({ restoredUnseenByTabId: {}, tabIds: nextIds });
			act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
			const beforeView = h.result.current.signature;
			act(() => h.result.current.report("A", null));
			act(() => vi.advanceTimersByTime(UNSEEN_SAVE_DEBOUNCE_MS));
			expect(h.result.current.signature).not.toBe(beforeView);
			expect(h.result.current.getUnseen("A")).toBeNull();
		},
	);

	it("a Retry remount seeds from the live mark, not the startup one (test 10)", () => {
		const h = setup({ restoredUnseenByTabId: { A: { kind: "done" } } });
		act(() => h.result.current.report("A", null));
		expect(h.result.current.seedFor("A")).toBeNull();
		expect(backgroundTab(h.result.current.seedFor("A")).result.current).toBeNull();
	});
});
