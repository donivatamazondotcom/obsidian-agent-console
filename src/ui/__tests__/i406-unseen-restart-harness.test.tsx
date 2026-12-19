/**
 * I406 — lifecycle harness for the unread mark across a restart
 * ([[Persist Unread Tab Mark Across Reload]] tests 4, 5, 8; review M2).
 *
 * Models ChatView's structure for this feature: a leaf parent that builds the
 * restored marks with the same resolver ChatView calls, runs
 * `useUnseenPersistence` and `useTabPersistence` wired as ChatView wires them,
 * and renders one panel child per tab that runs `useTabUnseen` with the seed
 * and report props ChatPanel passes. Rendering the real ChatComponent would
 * need plugin, ACP client and vault mocks and would test mounting plumbing,
 * not the mark (the precedent in draft-persistence-tab-switch.test.tsx).
 *
 * Boundary: what reaches storage, then a fresh mount of the leaf from that
 * saved state. Outcome: the icon each restored tab derives.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";

import {
	useTabPersistence,
	type TabPersistenceStorage,
} from "../../hooks/useTabPersistence";
import {
	useTabUnseen,
	useUnseenPersistence,
	UNSEEN_SAVE_DEBOUNCE_MS,
} from "../../hooks/useTabUnseen";
import { buildRestoredUnseenByTabId } from "../../resolvers/tab-unseen";
import { deriveTabState } from "../../resolvers/tab-state";
import type { PerLeafTabState, TabInfo, TabUnseen } from "../../types/tab";
import type { TurnEnd } from "../../hooks/useAgentMessages";

beforeEach(() => {
	vi.spyOn(document, "hasFocus").mockImplementation(() => true);
	vi.spyOn(document, "visibilityState", "get").mockImplementation(() => "visible");
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

type Storage = TabPersistenceStorage & { saveTabStateForLeaf: ReturnType<typeof vi.fn> };
function storage(): Storage {
	return {
		saveTabStateForLeaf: vi.fn().mockResolvedValue(undefined),
		loadTabStateForLeaf: vi.fn().mockResolvedValue(null),
		loadSessionMessages: vi.fn().mockResolvedValue(null),
		loadSessionContextNotes: vi.fn().mockResolvedValue(null),
	} as Storage;
}
const lastSaved = (s: Storage): PerLeafTabState =>
	(s.saveTabStateForLeaf.mock.calls.at(-1) as [string, PerLeafTabState])[1];

const settle = (ms = UNSEEN_SAVE_DEBOUNCE_MS + 100) =>
	act(() => new Promise<void>((r) => window.setTimeout(r, ms)));

function tabInfo(tabId: string): TabInfo {
	return {
		tabId,
		agentId: "claude-code-acp",
		origin: "restored",
		label: `Chat ${tabId}`,
		state: "ready",
		createdAt: new Date("2026-12-14T10:00:00Z"),
	};
}

/** ChatPanel's half: seed from the leaf, report every change back up. */
function Panel(props: {
	tabId: string;
	isActive: boolean;
	lastTurnEnd: TurnEnd | null;
	initialUnseen: TabUnseen;
	onUnseenChange: (u: TabUnseen) => void;
}) {
	const containerRef = React.useRef<HTMLDivElement>(null);
	const unseen = useTabUnseen({
		lastTurnEnd: props.lastTurnEnd,
		isUserSending: false,
		isActive: props.isActive,
		containerRef,
		initialUnseen: props.initialUnseen,
		onUnseenChange: props.onUnseenChange,
	});
	// A restored tab that hasn't woken, as ChatPanel derives it (I292).
	const state = deriveTabState({
		releaseCause: null,
		lifecycle: "idle",
		isSending: false,
		hasActivePermission: false,
		unseen,
		hasHeldSession: true,
		hasFailedTurnBanner: false,
	});
	return <div ref={containerRef} data-testid={`tab-${props.tabId}`} data-state={state} />;
}

/** ChatView's half for this feature. */
function Leaf(props: {
	saved: PerLeafTabState | null;
	tabIds: string[];
	activeTabId: string;
	turnEnds: Record<string, TurnEnd | null>;
	s: Storage;
}) {
	const [restoredLeaf] = React.useState(props.saved);
	const restoredUnseenByTabId = React.useMemo(
		() => buildRestoredUnseenByTabId(restoredLeaf?.tabs ?? [], () => {}),
		[restoredLeaf],
	);
	const unseenPersistence = useUnseenPersistence({
		restoredUnseenByTabId,
		tabIds: props.tabIds,
	});
	const tabs = React.useMemo(() => props.tabIds.map(tabInfo), [props.tabIds]);
	useTabPersistence({
		leafId: "leaf-1",
		tabs,
		activeTabId: props.activeTabId,
		getSessionId: (id) => `session-${id}`,
		getScrollPosition: () => 0,
		getDraft: () => "",
		getWorkingDirectory: () => "",
		getUnseen: unseenPersistence.getUnseen,
		unseenSignature: unseenPersistence.signature,
		storage: props.s,
		restoreEnabled: true,
	});
	return (
		<>
			{props.tabIds.map((id) => (
				<Panel
					key={id}
					tabId={id}
					isActive={id === props.activeTabId}
					lastTurnEnd={props.turnEnds[id] ?? null}
					initialUnseen={unseenPersistence.seedFor(id)}
					onUnseenChange={(u) => unseenPersistence.report(id, u)}
				/>
			))}
		</>
	);
}

const stateOf = (c: HTMLElement, id: string) =>
	c.querySelector(`[data-testid="tab-${id}"]`)?.getAttribute("data-state");

const IDS = ["A", "B"];
const endTurn: TurnEnd = { seq: 1, outcome: "endTurn" };

describe("I406 restart harness", () => {
	it("a background tab that finished still shows the tick after a restart (test 4)", async () => {
		const s = storage();
		const first = render(
			<Leaf saved={null} tabIds={IDS} activeTabId="A" turnEnds={{}} s={s} />,
		);
		await settle(50);
		first.rerender(
			<Leaf saved={null} tabIds={IDS} activeTabId="A" turnEnds={{ B: endTurn }} s={s} />,
		);
		expect(stateOf(first.container, "B")).toBe("doneUnseen");
		await settle();
		const saved = lastSaved(s);
		expect(saved.tabs.find((t) => t.tabId === "B")?.unseen).toBe("done");
		first.unmount();

		const second = render(
			<Leaf saved={saved} tabIds={IDS} activeTabId="A" turnEnds={{}} s={storage()} />,
		);
		expect(stateOf(second.container, "B")).toBe("doneUnseen");
		expect(stateOf(second.container, "A")).toBe("released");
	});

	it("a mark you viewed before the restart doesn't come back (test 5)", async () => {
		const s = storage();
		const view = render(
			<Leaf saved={null} tabIds={IDS} activeTabId="A" turnEnds={{}} s={s} />,
		);
		await settle(50);
		view.rerender(
			<Leaf saved={null} tabIds={IDS} activeTabId="A" turnEnds={{ B: endTurn }} s={s} />,
		);
		await settle();
		view.rerender(
			<Leaf saved={null} tabIds={IDS} activeTabId="B" turnEnds={{ B: endTurn }} s={s} />,
		);
		expect(stateOf(view.container, "B")).toBe("released");
		await settle();
		const saved = lastSaved(s);
		expect("unseen" in saved.tabs.find((t) => t.tabId === "B")!).toBe(false);
		view.unmount();

		const again = render(
			<Leaf saved={saved} tabIds={IDS} activeTabId="A" turnEnds={{}} s={storage()} />,
		);
		expect(stateOf(again.container, "B")).toBe("released");
	});

	it("restoring a marked tab as the active tab clears it, and the clear is saved", async () => {
		const saved: PerLeafTabState = {
			leafId: "leaf-1",
			activeTabId: "B",
			tabs: [
				{ tabId: "A", agentId: "claude-code-acp", label: "Chat A", sessionId: "s-A", tabOrder: 0, scrollPosition: 0 },
				{ tabId: "B", agentId: "claude-code-acp", label: "Chat B", sessionId: "s-B", tabOrder: 1, scrollPosition: 0, unseen: "done" },
			],
		};
		const s = storage();
		const r = render(<Leaf saved={saved} tabIds={IDS} activeTabId="B" turnEnds={{}} s={s} />);
		expect(stateOf(r.container, "B")).toBe("released");
		await settle();
		expect("unseen" in lastSaved(s).tabs.find((t) => t.tabId === "B")!).toBe(false);
	});

	it("a restored background mark survives the first save after startup", async () => {
		const saved: PerLeafTabState = {
			leafId: "leaf-1",
			activeTabId: "A",
			tabs: [
				{ tabId: "A", agentId: "claude-code-acp", label: "Chat A", sessionId: "s-A", tabOrder: 0, scrollPosition: 0 },
				{ tabId: "B", agentId: "claude-code-acp", label: "Chat B", sessionId: "s-B", tabOrder: 1, scrollPosition: 0, unseen: "stopped" },
			],
		};
		const s = storage();
		const r = render(<Leaf saved={saved} tabIds={IDS} activeTabId="A" turnEnds={{}} s={s} />);
		expect(stateOf(r.container, "B")).toBe("stoppedUnseen");
		await settle();
		expect(s.saveTabStateForLeaf).toHaveBeenCalled();
		expect(lastSaved(s).tabs.find((t) => t.tabId === "B")?.unseen).toBe("stopped");
	});
});
