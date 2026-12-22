/**
 * Agent-Spawned Sessions b3, commit 6: opening a helper tab on demand (§2).
 *
 * - `ChatViewRegistry.findHelperParent` finds the view whose tab runs a
 *   live linked helper.
 * - `decideHelperOpen` and `runLiveHelperOpen`: one tab per helper. A tab
 *   that holds the ID is switched to (attached in place first, or its
 *   failed load retried); otherwise the parent's view opens the tab.
 *   A helper that isn't live falls through to the ordinary open (T29).
 * - `planHelperTabOpen`: the new tab goes after the parent and its helper
 *   tabs, marked, labelled with the record's rename, else the engine
 *   title, else "Helper of ‹parent›".
 * - `collectHelperTitleWrites`: a later engine title for a tab-less helper
 *   is written to its record; the first sighting and a helper with a tab
 *   write nothing (T34 view half).
 * - `HelperBanner`'s waiting line (§2 step 6).
 *
 * Seams: the registry, the pure decisions, the runner with its ports, and
 * the banner component as rendered.
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1, §2.
 */
import { describe, expect, it, vi, afterEach } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { render, fireEvent, cleanup } from "@testing-library/react";
import {
	ChatViewRegistry,
	type HelperParent,
	type IChatViewContainer,
	type SessionHolder,
} from "../../services/view-registry";
import { decideHelperOpen, collectHelperTitleWrites } from "../../resolvers/helper-tab";
import { planHelperTabOpen, runLiveHelperOpen } from "../ChatView";
import { HelperBanner } from "../HelperBanner";
import type { AcpClient } from "../../acp/acp-client";

afterEach(cleanup);

// The parent's client reports no traits (a Kiro helper's tests read none).
const client = { getHelperTraits: () => null } as unknown as AcpClient;

function parentIn(viewId: string, tabId = "tab-P"): HelperParent {
	return { viewId, tabId, label: "Plan", sessionId: "P", generation: 4, client, openHelper: vi.fn() };
}

function holder(attachedTo: string | null) {
	return {
		viewId: "v1",
		tabId: "tab-H",
		label: "H",
		reveal: vi.fn(),
		attachHelper: vi.fn(),
		isAttachedHelper: (id: string) => attachedTo === id,
		retryHelperLoad: vi.fn(),
	} satisfies SessionHolder;
}

describe("ChatViewRegistry.findHelperParent", () => {
	it("finds the view whose tab runs the live helper, and null when none does", () => {
		const reg = new ChatViewRegistry();
		const found = parentIn("v2");
		const view = (viewId: string, extra: Partial<IChatViewContainer> = {}) =>
			({ viewId, viewType: "sidebar", onActivate: () => {}, onDeactivate: () => {}, ...extra }) as unknown as IChatViewContainer;
		reg.register(view("v1", { findHelperParent: () => null }));
		reg.register(view("v2", { findHelperParent: (id: string) => (id === "H" ? found : null) }));
		reg.register(view("v3"));
		expect(reg.findHelperParent("H")).toBe(found);
		expect(reg.findHelperParent("X")).toBeNull();
	});
});

describe("decideHelperOpen (T29 truth table)", () => {
	it.each([
		[{ live: false, holder: null }, { kind: "not-live" }],
		[{ live: false, holder: { attachedToHelper: true } }, { kind: "not-live" }],
		[{ live: true, holder: null }, { kind: "open-tab" }],
		[{ live: true, holder: { attachedToHelper: false } }, { kind: "switch", attachInPlace: true }],
		[{ live: true, holder: { attachedToHelper: true } }, { kind: "switch", attachInPlace: false }],
	])("%j → %j", (input, expected) => {
		expect(decideHelperOpen(input)).toEqual(expected);
	});
});

describe("runLiveHelperOpen: one tab per helper on every open path (T29)", () => {
	it("a live helper with no tab: the parent's view opens one", () => {
		const parent = parentIn("v2");
		const result = runLiveHelperOpen("H", {
			findHelperParent: () => parent,
			findSessionHolder: () => null,
		});
		expect(result).toBe("opened");
		expect(parent.openHelper).toHaveBeenCalledWith("H");
	});

	it("a tab holding the ID, attached: switches to it and retries a failed load; opens nothing", () => {
		const parent = parentIn("v2");
		const h = holder("H");
		const result = runLiveHelperOpen("H", {
			findHelperParent: () => parent,
			findSessionHolder: () => h,
		});
		expect(result).toBe("switched");
		expect(h.reveal).toHaveBeenCalled();
		expect(h.retryHelperLoad).toHaveBeenCalled();
		expect(h.attachHelper).not.toHaveBeenCalled();
		expect(parent.openHelper).not.toHaveBeenCalled();
	});

	it("a tab holding the ID, detached: attaches it in place on the parent (marked, §1 recheck), then switches", () => {
		const parent = parentIn("v2");
		const h = holder(null);
		runLiveHelperOpen("H", { findHelperParent: () => parent, findSessionHolder: () => h });
		expect(h.attachHelper).toHaveBeenCalledWith(
			client,
			"H",
			{ tabId: "tab-P", sessionId: "P", label: "Plan" },
			{ parentGeneration: 4 },
		);
		expect(h.reveal).toHaveBeenCalled();
		expect(parent.openHelper).not.toHaveBeenCalled();
	});

	it("R18 a mirror helper's holder attaches with mode load; a Kiro helper's still adopts", () => {
		const mirrorClient = {
			getHelperTraits: () => ({ transcript: "mirror", acceptsPrompts: false, approvals: "parent", callsInParent: true, canCancel: true, revivable: false }),
		} as unknown as AcpClient;
		const parent = { ...parentIn("v2"), client: mirrorClient };
		const h = holder(null);
		runLiveHelperOpen("H", { findHelperParent: () => parent, findSessionHolder: () => h });
		expect(h.attachHelper).toHaveBeenCalledWith(
			mirrorClient,
			"H",
			{ tabId: "tab-P", sessionId: "P", label: "Plan" },
			{ parentGeneration: 4, mode: "load" },
		);
	});

	it("not live: returns null so the caller takes the ordinary open", () => {
		const h = holder("H");
		expect(runLiveHelperOpen("H", { findHelperParent: () => null, findSessionHolder: () => h })).toBeNull();
		expect(h.reveal).not.toHaveBeenCalled();
	});
});

describe("planHelperTabOpen (§2 steps 2–3)", () => {
	const parentTab = { tabId: "tab-P", label: "Plan the release" };

	it("inserts after the parent, marked, with the engine title", () => {
		expect(
			planHelperTabOpen({ parentTab, parentSessionId: "P", helperSessionId: "H", record: null, engineTitle: "Lint docs" }),
		).toEqual({
			label: "Lint docs",
			labelIsCustom: false,
			insertAfter: "tab-P",
			spawnedBy: { tabId: "tab-P", sessionId: "P", label: "Plan the release" },
		});
	});

	it("the user's rename of the record wins and sticks as a custom label", () => {
		const plan = planHelperTabOpen({
			parentTab,
			parentSessionId: "P",
			helperSessionId: "H",
			record: { title: "My helper", titleIsCustom: true },
			engineTitle: "Lint docs",
		});
		expect(plan.label).toBe("My helper");
		expect(plan.labelIsCustom).toBe(true);
	});

	it("no rename and no engine title: the record's title, else \"Helper of ‹parent›\"", () => {
		expect(
			planHelperTabOpen({ parentTab, parentSessionId: "P", helperSessionId: "H", record: { title: "Saved" }, engineTitle: null }).label,
		).toBe("Saved");
		expect(
			planHelperTabOpen({ parentTab, parentSessionId: "P", helperSessionId: "H", record: null, engineTitle: "  " }).label,
		).toBe("Helper of Plan the release");
	});
});

describe("collectHelperTitleWrites (T34 view half)", () => {
	const row = (sessionId: string, title: string | null, tabless = true) => ({ sessionId, title, tabless });

	it("the first sighting writes nothing (the link record carries it); a later title for a tab-less helper is written", () => {
		const first = collectHelperTitleWrites(new Map(), [row("H", "Draft")]);
		expect(first.writes).toEqual([]);
		const second = collectHelperTitleWrites(first.seen, [row("H", "Lint the docs")]);
		expect(second.writes).toEqual([{ sessionId: "H", title: "Lint the docs" }]);
		const again = collectHelperTitleWrites(second.seen, [row("H", "Lint the docs")]);
		expect(again.writes).toEqual([]);
	});

	it("a helper with a tab open writes nothing (its panel writes the title), and an empty title writes nothing", () => {
		const seen = collectHelperTitleWrites(new Map(), [row("H", "A"), row("K", "B")]).seen;
		const next = collectHelperTitleWrites(seen, [row("H", "A2", false), row("K", " ")]);
		expect(next.writes).toEqual([]);
	});

	it("a helper that left the rows is forgotten", () => {
		const seen = collectHelperTitleWrites(new Map(), [row("H", "A")]).seen;
		expect(collectHelperTitleWrites(seen, []).seen.has("H")).toBe(false);
	});
});

describe("HelperBanner: the waiting line (§2 step 6)", () => {
	it("shows \"Waiting for your approval in ‹parent›\" with the label as a button that reviews it", () => {
		const onReview = vi.fn();
		const { getByText, getAllByRole } = render(
			<HelperBanner
				parentLabel="Plan"
				parentOpen
				onRevealParent={vi.fn()}
				reportedStatus={null}
				waitingInParent
				onReviewInParent={onReview}
			/>,
		);
		expect(getByText(/Waiting for your approval in/)).toBeTruthy();
		const buttons = getAllByRole("button", { name: "Plan" });
		expect(buttons).toHaveLength(2);
		fireEvent.click(buttons[1]);
		expect(onReview).toHaveBeenCalledTimes(1);
	});

	it("no line while nothing waits in the parent", () => {
		const { queryByText } = render(
			<HelperBanner parentLabel="Plan" parentOpen onRevealParent={vi.fn()} reportedStatus={null} />,
		);
		expect(queryByText(/Waiting for your approval/)).toBeNull();
	});
});
