/**
 * b4 — lifecycle harness for a helper tab's mark across a restart
 * ([[Agent-Spawned Sessions – b4 delta, helper tab mark across restart]]
 * T20 and T18 restore fallback).
 *
 * Models ChatView's structure for this feature, the I406 harness way: a leaf
 * that restores through the real `persistedToRuntime` into the real
 * `useTabManager`, saves through the real `useTabPersistence`, and renders one
 * panel child per tab. The panel seeds its helper ID with the real
 * `useHelperIdRef` from the props ChatView passes (`spawnedBy`, the tab's
 * persisted session ID) and leaves the helper through the real
 * `departFromHelperRef` + `runHelperDeparture`, as ChatPanel's
 * `onSessionFallback` and `onReset` do. The leaf's departure handler is
 * ChatView's `handleHelperDeparted` (setSpawnedBy null + the real
 * `clearHelperSessionEntries`). Mounting ChatPanel itself needs the ACP,
 * plugin and vault stack (I404).
 *
 * Boundary: what reaches storage, then a fresh mount from that saved state
 * (R2). Outcome: the restored tab's `spawnedBy`, the saved payload and the
 * session maps (R3). Literal expected values (R5).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { persistedToRuntime } from "../ChatView";
import { departFromHelperRef } from "../ChatPanel";
import { useHelperIdRef } from "../../hooks/useHelperIdRef";
import { useTabManager, type UseTabManagerReturn } from "../../hooks/useTabManager";
import {
	useTabPersistence,
	type TabPersistenceStorage,
} from "../../hooks/useTabPersistence";
import { clearHelperSessionEntries } from "../../services/session-helpers";
import type { PerLeafTabState, SpawnedBy, TabInfo } from "../../types/tab";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

type Storage = TabPersistenceStorage & { saveTabStateForLeaf: ReturnType<typeof vi.fn> };
function storage(): Storage {
	return {
		saveTabStateForLeaf: vi.fn().mockResolvedValue(undefined),
		loadTabStateForLeaf: vi.fn().mockResolvedValue(null),
		loadSessionMessages: vi.fn().mockResolvedValue([]),
		loadSessionContextNotes: vi.fn().mockResolvedValue(null),
	} as Storage;
}
const lastSaved = (s: Storage): PerLeafTabState =>
	(s.saveTabStateForLeaf.mock.calls.at(-1) as [string, PerLeafTabState])[1];
const settle = () => act(() => new Promise<void>((r) => window.setTimeout(r, 30)));

const PARENT: SpawnedBy = { tabId: "parent-tab", sessionId: "parent-sid", label: "Plan the trip" };

interface PanelHandle {
	/** The lazy owner fell back to a new session (onSessionFallback). */
	fallback: (newSessionId: string) => void;
	/** The lazy owner reset (onReset). */
	reset: () => void;
}

/** ChatPanel's half: the seed, and the detached rule on fallback or reset. */
function Panel(props: {
	tab: TabInfo;
	restoredSessionId: string | null;
	onDeparted: (helperId: string) => void;
	onSessionId: (sessionId: string | null) => void;
	handles: Record<string, PanelHandle>;
	departed: string[];
}) {
	const helperIdRef = useHelperIdRef(props.tab.spawnedBy ?? null, props.restoredSessionId);
	const depart = () =>
		departFromHelperRef(helperIdRef, false, {
			lazyReset: () => {},
			unbindSessionId: () => {},
			drop: () => {},
			forgetSessionId: () => {},
			clearFromView: (id) => {
				props.departed.push(id);
				props.onDeparted(id);
			},
			clearStatus: () => {},
		});
	props.handles[props.tab.tabId] = {
		fallback: (sid) => {
			// §2 detached rule, then the session-ID report (ChatPanel.tsx).
			depart();
			props.onSessionId(sid);
		},
		reset: () => depart(),
	};
	return null;
}

/** ChatView's half for this feature. */
function Leaf(props: {
	saved: PerLeafTabState | null;
	s: Storage;
	handles: Record<string, PanelHandle>;
	departed: string[];
	manager: { current: UseTabManagerReturn | null };
	sessions: { live: Map<string, string | null>; persisted: Map<string, string | null> };
	setSessionRef: { current: ((tabId: string, sid: string | null) => void) | null };
}) {
	const [restoredLeaf] = React.useState(props.saved);
	const restoredTabs = React.useMemo(
		() => (restoredLeaf ? persistedToRuntime(restoredLeaf.tabs) : undefined),
		[restoredLeaf],
	);
	const [persisted] = React.useState(() => {
		const m = props.sessions.persisted;
		for (const t of restoredLeaf?.tabs ?? []) if (t.sessionId) m.set(t.tabId, t.sessionId);
		return m;
	});
	const tabManager = useTabManager(
		"claude-code-acp",
		restoredTabs,
		restoredLeaf?.activeTabId,
		() => "Claude Code",
	);
	props.manager.current = tabManager;
	const [sig, setSig] = React.useState(0);
	const live = props.sessions.live;
	const setSession = (tabId: string, sid: string | null) => {
		live.set(tabId, sid);
		setSig((n) => n + 1);
	};
	props.setSessionRef.current = setSession;
	const handleHelperDeparted = (tabId: string, helperId: string) => {
		tabManager.setSpawnedBy(tabId, null);
		clearHelperSessionEntries([live, persisted], tabId, helperId);
		setSig((n) => n + 1);
	};
	useTabPersistence({
		leafId: "leaf-1",
		tabs: tabManager.tabs,
		activeTabId: tabManager.activeTabId,
		getSessionId: (id) => (live.has(id) ? (live.get(id) ?? null) : (persisted.get(id) ?? null)),
		getScrollPosition: () => 0,
		getDraft: () => "",
		getWorkingDirectory: () => "",
		storage: props.s,
		restoreEnabled: true,
		restoreSource: restoredLeaf,
		sessionSignature: String(sig),
	});
	return (
		<>
			{tabManager.tabs.map((tab) => (
				<Panel
					key={tab.tabId}
					tab={tab}
					restoredSessionId={persisted.get(tab.tabId) ?? null}
					onDeparted={(id) => handleHelperDeparted(tab.tabId, id)}
					onSessionId={(sid) => setSession(tab.tabId, sid)}
					handles={props.handles}
					departed={props.departed}
				/>
			))}
		</>
	);
}

function mount(saved: PerLeafTabState | null, s: Storage = storage()) {
	const ctx = {
		s,
		handles: {} as Record<string, PanelHandle>,
		departed: [] as string[],
		manager: { current: null as UseTabManagerReturn | null },
		sessions: { live: new Map<string, string | null>(), persisted: new Map<string, string | null>() },
		setSessionRef: { current: null as ((tabId: string, sid: string | null) => void) | null },
	};
	const view = render(<Leaf saved={saved} {...ctx} />);
	return { ...ctx, view };
}

function savedLeaf(tabs: Array<Record<string, unknown>>): PerLeafTabState {
	return {
		leafId: "leaf-1",
		activeTabId: String(tabs[0].tabId),
		tabs: tabs.map((t, i) => ({
			agentId: "claude-code-acp",
			label: `Chat ${String(t.tabId)}`,
			labelIsCustom: false,
			sessionId: null,
			tabOrder: i,
			scrollPosition: 0,
			draftText: "",
			...t,
		})) as PerLeafTabState["tabs"],
	};
}

describe("T20: spawnedBy survives save → unmount → restore", () => {
	it("a mark set in place saves (the mark alone triggers the save) and restores", async () => {
		const first = mount(null);
		await settle();
		const tabId = first.manager.current!.tabs[0].tabId;
		act(() => first.setSessionRef.current!(tabId, "helper-1"));
		await settle();
		const before = first.s.saveTabStateForLeaf.mock.calls.length;
		expect(lastSaved(first.s).tabs[0].spawnedBy).toBeUndefined();

		act(() => first.manager.current!.setSpawnedBy(tabId, PARENT));
		await settle();
		expect(first.s.saveTabStateForLeaf.mock.calls.length).toBeGreaterThan(before);
		const saved = lastSaved(first.s);
		expect(saved.tabs[0].sessionId).toBe("helper-1");
		expect(saved.tabs[0].spawnedBy).toEqual({
			tabId: "parent-tab",
			sessionId: "parent-sid",
			label: "Plan the trip",
		});
		first.view.unmount();

		const second = mount(saved);
		await settle();
		expect(second.manager.current!.tabs[0].spawnedBy).toEqual({
			tabId: "parent-tab",
			sessionId: "parent-sid",
			label: "Plan the trip",
		});
	});

	it("clearing the mark saves without spawnedBy", async () => {
		const ctx = mount(savedLeaf([{ tabId: "h", sessionId: "helper-1", spawnedBy: PARENT }]));
		await settle();
		expect(ctx.manager.current!.tabs[0].spawnedBy).toEqual(PARENT);
		act(() => ctx.manager.current!.setSpawnedBy("h", null));
		await settle();
		expect("spawnedBy" in lastSaved(ctx.s).tabs[0]).toBe(false);
	});

	it("a mark on a tab with no session is not written", async () => {
		const first = mount(null);
		await settle();
		const tabId = first.manager.current!.tabs[0].tabId;
		act(() => first.manager.current!.setSpawnedBy(tabId, PARENT));
		await settle();
		const tab = lastSaved(first.s).tabs[0];
		expect(tab.sessionId).toBeNull();
		expect("spawnedBy" in tab).toBe(false);
	});
});

describe("T18: a restored marked tab is a detached helper tab", () => {
	it("a restore fallback clears the mark, saves without it, and drops the helper from the maps", async () => {
		const ctx = mount(
			savedLeaf([
				{ tabId: "h", sessionId: "helper-1", spawnedBy: PARENT },
				{ tabId: "o", sessionId: "other-1" },
			]),
		);
		await settle();
		expect(ctx.manager.current!.tabs[0].spawnedBy).toEqual(PARENT);

		act(() => ctx.handles["h"].fallback("new-1"));
		await settle();
		expect(ctx.departed).toEqual(["helper-1"]);
		expect(ctx.manager.current!.tabs[0].spawnedBy).toBeUndefined();
		const saved = lastSaved(ctx.s);
		expect(saved.tabs[0].sessionId).toBe("new-1");
		expect("spawnedBy" in saved.tabs[0]).toBe(false);
		expect(ctx.sessions.persisted.has("h")).toBe(false);
		expect(ctx.sessions.live.get("h")).toBe("new-1");
		// The other tab is untouched.
		expect(saved.tabs[1].sessionId).toBe("other-1");
	});

	it("a reset clears the mark too", async () => {
		const ctx = mount(savedLeaf([{ tabId: "h", sessionId: "helper-1", spawnedBy: PARENT }]));
		await settle();
		act(() => ctx.handles["h"].reset());
		await settle();
		expect(ctx.departed).toEqual(["helper-1"]);
		expect(ctx.manager.current!.tabs[0].spawnedBy).toBeUndefined();
		expect("spawnedBy" in lastSaved(ctx.s).tabs[0]).toBe(false);
		expect(lastSaved(ctx.s).tabs[0].sessionId).toBeNull();
	});

	it("control: an unmarked restored tab that falls back runs no departure", async () => {
		const ctx = mount(savedLeaf([{ tabId: "u", sessionId: "old-1" }]));
		await settle();
		act(() => ctx.handles["u"].fallback("new-1"));
		await settle();
		expect(ctx.departed).toEqual([]);
		expect(ctx.sessions.persisted.get("u")).toBe("old-1");
		expect(lastSaved(ctx.s).tabs[0].sessionId).toBe("new-1");
	});

	it("the departure runs once: a second fallback finds no helper", async () => {
		const ctx = mount(savedLeaf([{ tabId: "h", sessionId: "helper-1", spawnedBy: PARENT }]));
		await settle();
		act(() => ctx.handles["h"].fallback("new-1"));
		act(() => ctx.handles["h"].fallback("new-2"));
		await settle();
		expect(ctx.departed).toEqual(["helper-1"]);
	});
});
