/**
 * Agent-Spawned Sessions b3 delta-3 §12 (T38, T37b): earlier helpers in the
 * Helpers tray. Renders the real tray against a fake rows source and real
 * saved records: a tray with no live rows still shows the chat's saved
 * helpers as "Not running here" rows (the I423 symptom), with Clear and no
 * time, Stop or Review; live rows follow them; the header counts only live
 * rows; the walk doesn't rerun on a render with unchanged inputs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import type { HelperRowFacts, SavedSessionInfo } from "../../types/session";

const walk = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../resolvers/helper-tray", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../resolvers/helper-tray")>();
	return {
		...actual,
		deriveEarlierHelpers: (...args: Parameters<typeof actual.deriveEarlierHelpers>) => {
			walk.calls += 1;
			return actual.deriveEarlierHelpers(...args);
		},
	};
});

import { HelperTray, type HelperRowsSource } from "../HelperTray";
import { resolveHelperChatSessionId } from "../../resolvers/helper-tray";

function facts(over: Partial<HelperRowFacts>): HelperRowFacts {
	return {
		sessionId: "s",
		parentSessionId: "P",
		title: "Live helper",
		reportedStatus: null,
		currentTurnId: "t1",
		openInteractions: 0,
		oldestInteractionOpenedAt: null,
		turnStartedAt: 0,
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

function source(initial: HelperRowFacts[]) {
	let rows = initial;
	const listeners = new Set<() => void>();
	const src: HelperRowsSource = {
		getHelperRows: () => rows,
		onHelperRowsChange: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
	};
	return {
		src,
		set(next: HelperRowFacts[]) {
			rows = next;
			act(() => {
				for (const l of [...listeners]) l();
			});
		},
	};
}

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: `r-${over.sessionId}`,
	sessionId: "x",
	agentId: "kiro",
	cwd: "/vault",
	title: `Title ${over.sessionId}`,
	createdAt: "2026-12-16T10:00:00.000Z",
	updatedAt: "2026-12-16T10:00:00.000Z",
	...over,
});

const SAVED: SavedSessionInfo[] = [
	rec({ recordId: "chat", sessionId: "P", title: "Parent chat" }),
	rec({ sessionId: "a", helperOf: "P", title: "Research A", createdAt: "2026-12-16T09:00:00.000Z" }),
	rec({ sessionId: "b", helperOf: "P", title: "Research B", createdAt: "2026-12-16T09:30:00.000Z" }),
	rec({ sessionId: "c", helperOf: "a", title: "Nested C", createdAt: "2026-12-16T09:40:00.000Z" }),
];

beforeEach(() => {
	vi.useFakeTimers();
	walk.calls = 0;
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function renderTray(rows: HelperRowFacts[], saved = SAVED) {
	const s = source(rows);
	const props = {
		onOpenHelper: vi.fn(),
		onReview: vi.fn(),
		onStop: vi.fn(),
		onClear: vi.fn(),
	};
	const el = (savedSessions: SavedSessionInfo[]) => (
		<HelperTray
			source={s.src}
			savedSessions={savedSessions}
			chatSessionId="P"
			chatRecordId="chat"
			isActive
			now={() => 1_000_000}
			{...props}
		/>
	);
	const view = render(el(saved));
	return { ...s, ...props, ...view, rerenderWith: (next: SavedSessionInfo[]) => view.rerender(el(next)) };
}

const rowTexts = (container: HTMLElement) =>
	Array.from(container.querySelectorAll(".agent-client-helper-tray-row")).map((r) =>
		(r.textContent ?? "").replace(/\s+/g, " ").trim(),
	);

describe("earlier helpers in the tray (T38)", () => {
	it("a tray with no live rows shows the chat's saved helpers (I423)", () => {
		const { container, getByRole } = renderTray([]);
		expect(getByRole("region", { name: "Helpers" })).toBeTruthy();
		expect(rowTexts(container)).toEqual([
			"Research A·Not running hereClear",
			"Research B·Not running hereClear",
			"Nested C·Not running hereClear",
		]);
		expect(container.querySelector(".agent-client-helper-tray-stop")).toBeNull();
		expect(container.querySelector(".agent-client-helper-tray-review")).toBeNull();
		expect(container.querySelector(".agent-client-helper-tray-time")).toBeNull();
		expect(container.querySelectorAll(".agent-client-helper-tray-not-running")).toHaveLength(3);
		expect(container.querySelector(".agent-client-helper-tray-header")?.textContent).toContain("none working");
	});

	it("earlier rows come before live rows, and the header counts only live ones", () => {
		const { container } = renderTray([facts({ sessionId: "new", title: "New one" })]);
		const rows = rowTexts(container);
		expect(rows).toHaveLength(4);
		expect(rows[3]).toMatch(/^New one·Working·/);
		expect(container.querySelector(".agent-client-helper-tray-header")?.textContent).toContain("1 working");
	});

	it("a relink turns an earlier row live, and a teardown turns it back", () => {
		const t = renderTray([]);
		t.set([facts({ sessionId: "a", title: "Research A" })]);
		let rows = rowTexts(t.container);
		expect(rows.filter((r) => r.startsWith("Research A"))).toHaveLength(1);
		expect(rows[rows.length - 1]).toMatch(/^Research A·Working/);
		t.set([]);
		rows = rowTexts(t.container);
		expect(rows[0]).toBe("Research A·Not running hereClear");
	});

	it("Clear passes that row's ID and moves focus to the next row's title", () => {
		const t = renderTray([]);
		const clear = t.getByRole("button", { name: "Clear Research A" });
		fireEvent.click(clear);
		expect(t.onClear).toHaveBeenCalledWith("a");
		expect(document.activeElement?.textContent).toBe("Research B");
	});

	it("Clear on the last row moves focus to the previous title, else the header", () => {
		const t = renderTray([], [SAVED[0], SAVED[1]]);
		fireEvent.click(t.getByRole("button", { name: "Clear Research A" }));
		expect(document.activeElement?.classList.contains("agent-client-helper-tray-header")).toBe(true);
	});

	it("a hidden record has no row; the title opens the helper; the nested tooltip names its requester", () => {
		const saved = SAVED.map((r) =>
			r.sessionId === "b" ? { ...r, helperLinks: 1, helperTrayHiddenAt: 1 } : r,
		);
		const t = renderTray([], saved);
		expect(rowTexts(t.container).some((r) => r.startsWith("Research B"))).toBe(false);
		fireEvent.click(t.getByRole("button", { name: "Research A" }));
		expect(t.onOpenHelper).toHaveBeenCalledWith("a");
		const nested = Array.from(t.container.querySelectorAll(".agent-client-helper-tray-row")).find((r) =>
			r.textContent?.startsWith("Nested C"),
		) as HTMLElement;
		expect(nested.getAttribute("aria-label")).toContain("Started by Research A");
		expect(nested.getAttribute("aria-label")).toContain("This chat's Kiro process doesn't run this helper.");
	});

	it("the collapsed tray hides earlier rows", () => {
		const t = renderTray([]);
		fireEvent.click(t.container.querySelector(".agent-client-helper-tray-header")!);
		expect(rowTexts(t.container)).toEqual([]);
	});
});

describe("the walk is memoized (T37b)", () => {
	it("doesn't rerun on a render with unchanged inputs; does on a new savedSessions array", () => {
		const t = renderTray([]);
		const after = walk.calls;
		t.rerenderWith(SAVED);
		t.rerenderWith(SAVED);
		expect(walk.calls).toBe(after);
		t.rerenderWith([...SAVED]);
		expect(walk.calls).toBe(after + 1);
	});
});

describe("the chat the tray starts from (review r1 H1, T42)", () => {
	it("resolveHelperChatSessionId: bound, else kept; a reset (both null) gives none", () => {
		expect(resolveHelperChatSessionId("B", "K")).toBe("B");
		expect(resolveHelperChatSessionId(null, "K")).toBe("K");
		expect(resolveHelperChatSessionId(null, null)).toBeNull();
		expect(resolveHelperChatSessionId(undefined, "")).toBeNull();
	});

	it("a New chat (no session ID) shows none of the old chat's helpers", () => {
		const s = source([]);
		const props = { onOpenHelper: vi.fn(), onReview: vi.fn(), onStop: vi.fn(), onClear: vi.fn() };
		const view = render(
			<HelperTray source={s.src} savedSessions={SAVED} chatSessionId="P" chatRecordId="chat" isActive {...props} />,
		);
		expect(view.container.querySelectorAll(".agent-client-helper-tray-row")).toHaveLength(3);
		view.rerender(
			<HelperTray
				source={s.src}
				savedSessions={SAVED}
				chatSessionId={resolveHelperChatSessionId(null, null)}
				chatRecordId={null}
				isActive
				{...props}
			/>,
		);
		expect(view.container.querySelector(".agent-client-helper-tray")).toBeNull();
	});

	it("unmount and remount from the saved records (a reload) shows the rows again", () => {
		const first = renderTray([facts({ sessionId: "a", title: "Research A" })]);
		expect(rowTexts(first.container).some((r) => r.startsWith("Research A·Working"))).toBe(true);
		first.unmount();
		const again = renderTray([]);
		expect(rowTexts(again.container)[0]).toBe("Research A·Not running hereClear");
	});
});
