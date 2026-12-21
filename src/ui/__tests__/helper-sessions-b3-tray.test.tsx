/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §12, the
 * Helpers tray component (T30, T30b): header counts and collapse, the
 * buttons and their order, the time written in place by the timer (focus
 * kept), the tray clearing with the registry, Review's scroll target, and
 * a styles.css rule for every class the tray uses. Renders the real tray
 * against a fake rows source (the `acp/` port), R2–R4.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import type { HelperRowFacts } from "../../types/session";
import { HelperTray, applyReviewTarget, type HelperRowsSource } from "../HelperTray";
import { ko } from "../../i18n/ko";
import { ja } from "../../i18n/ja";

function facts(over: Partial<HelperRowFacts>): HelperRowFacts {
	return {
		sessionId: "s",
		parentSessionId: "P",
		title: "Helper",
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
		listeners,
	};
}

const T0 = 1_000_000;
let now = T0;

beforeEach(() => {
	vi.useFakeTimers();
	now = T0;
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function renderTray(rows: HelperRowFacts[], isActive = true) {
	const s = source(rows);
	const props = {
		onOpenHelper: vi.fn(),
		onReview: vi.fn(),
		onStop: vi.fn(),
	};
	const view = render(
		<HelperTray
			source={s.src}
			savedSessions={[]}
			chatSessionId={null}
			chatRecordId={null}
			onClear={vi.fn()}
			isActive={isActive}
			now={() => now}
			{...props}
		/>,
	);
	return { ...s, ...props, ...view };
}

const working = facts({ sessionId: "w", title: "Run the tests", currentTurnId: "t", turnStartedAt: T0 - 120_000 });
const waiting = facts({ sessionId: "a", title: "Update the docs", pending: true, currentTurnId: "t", turnStartedAt: T0 - 300_000 });
const done = facts({ sessionId: "d", title: "Check lint", lastTurnEnd: { stopKind: "endTurn", at: T0 - 60_000 } });

describe("Helpers tray (T30)", () => {
	// b3 UX rules check: decorative icons and separators stay out of the
	// accessible names; the counts are announced politely.
	it("hides decorative icons and separators from assistive tech and announces the counts", () => {
		const { container } = renderTray([working, waiting]);
		expect(container.querySelector(".agent-client-helper-tray-chevron")?.getAttribute("aria-hidden")).toBe("true");
		const seps = Array.from(container.querySelectorAll(".agent-client-helper-tray-sep"));
		expect(seps.length).toBeGreaterThan(0);
		for (const s of seps) expect(s.getAttribute("aria-hidden")).toBe("true");
		const rowIcon = container.querySelector(".agent-client-helper-tray-row > span:first-child");
		expect(rowIcon?.getAttribute("aria-hidden")).toBe("true");
		const status = container.querySelector('.agent-client-helper-tray [role="status"]');
		expect(status?.textContent).toBe("1 working, 1 needs approval");
	});

	it("renders nothing while no helper is linked, and clears when the last one goes", () => {
		const { container, set } = renderTray([]);
		expect(container.querySelector(".agent-client-helper-tray")).toBeNull();
		set([working]);
		expect(container.querySelector(".agent-client-helper-tray")).not.toBeNull();
		set([]);
		expect(container.querySelector(".agent-client-helper-tray")).toBeNull();
	});

	it("is a labelled region whose header counts working and approval, else says none working", () => {
		const { container, set } = renderTray([working, waiting, done]);
		const region = container.querySelector(".agent-client-helper-tray");
		expect(region?.getAttribute("role")).toBe("region");
		expect(region?.getAttribute("aria-label")).toBe("Helpers");
		const header = container.querySelector("button.agent-client-helper-tray-header");
		expect(header?.textContent).toBe("Helpers1 working·1 needs approval");
		set([done]);
		expect(container.querySelector("button.agent-client-helper-tray-header")?.textContent).toBe(
			"Helpersnone working",
		);
		set([waiting, { ...waiting, sessionId: "a2" }]);
		expect(container.querySelector("button.agent-client-helper-tray-header")?.textContent).toBe(
			"Helpers2 need approval",
		);
	});

	it("one row per helper in order, with state word and time", () => {
		const { container } = renderTray([working, waiting, done]);
		const rows = Array.from(container.querySelectorAll(".agent-client-helper-tray-row"));
		expect(rows.map((r) => r.querySelector(".agent-client-helper-tray-title")?.textContent)).toEqual([
			"Run the tests",
			"Update the docs",
			"Check lint",
		]);
		expect(rows.map((r) => r.querySelector(".agent-client-helper-tray-state")?.textContent)).toEqual([
			"Working",
			"Needs approval",
			"Done",
		]);
		expect(rows.map((r) => r.querySelector(".agent-client-helper-tray-time")?.textContent)).toEqual([
			"2m",
			"5m",
			"1m",
		]);
	});

	it("uses the tab-strip state icon classes", () => {
		const { container } = renderTray([working, waiting, done]);
		const icons = Array.from(container.querySelectorAll(".agent-client-helper-tray-row .agent-client-tab-state-icon"));
		expect(icons.map((i) => i.className)).toEqual([
			"agent-client-tab-state-icon agent-client-tab-state-busy",
			"agent-client-tab-state-icon agent-client-tab-state-permission",
			"agent-client-tab-state-icon agent-client-tab-state-doneUnseen",
		]);
	});

	// I434: every end state names what Kiro reported; Error only for a reported error.
	it("names each end state in words, with the tab strip's icon for that kind", () => {
		const ended = (sessionId: string, stopKind: NonNullable<HelperRowFacts["lastTurnEnd"]>["stopKind"]) =>
			facts({ sessionId, title: sessionId, lastTurnEnd: { stopKind, at: T0 - 1_000 } });
		const { container } = renderTray([
			ended("a", "endTurn"),
			ended("b", "cancelled"),
			ended("c", "error"),
			ended("d", "maxTokens"),
			ended("e", "maxRequests"),
			ended("f", "refusal"),
			ended("g", "unknown"),
		]);
		const rows = Array.from(container.querySelectorAll(".agent-client-helper-tray-row"));
		expect(rows.map((r) => r.querySelector(".agent-client-helper-tray-state")?.textContent)).toEqual([
			"Done",
			"Stopped",
			"Error",
			"Hit output limit",
			"Hit step limit",
			"Refused",
			"Ended",
		]);
		expect(rows.map((r) => r.querySelector(".agent-client-tab-state-icon")?.className)).toEqual([
			"agent-client-tab-state-icon agent-client-tab-state-doneUnseen",
			"agent-client-tab-state-icon agent-client-tab-state-stoppedUnseen",
			"agent-client-tab-state-icon agent-client-tab-state-failed",
			"agent-client-tab-state-icon agent-client-tab-state-stoppedUnseen",
			"agent-client-tab-state-icon agent-client-tab-state-stoppedUnseen",
			"agent-client-tab-state-icon agent-client-tab-state-stoppedUnseen",
			"agent-client-tab-state-icon agent-client-tab-state-doneUnseen",
		]);
	});

	it("Korean and Japanese translate the new end-state labels", () => {
		for (const key of ["output_limit", "step_limit", "refused", "ended"]) {
			expect(Object.keys(ko())).toContain(`chat.helperTray.state.${key}`);
			expect(Object.keys(ja())).toContain(`chat.helperTray.state.${key}`);
		}
	});

	it("collapsed: the header plus only the rows that need approval; Review still works", () => {
		const { container, onReview } = renderTray([working, waiting, done]);
		const header = container.querySelector("button.agent-client-helper-tray-header") as HTMLButtonElement;
		expect(header.getAttribute("aria-expanded")).toBe("true");
		fireEvent.click(header);
		expect(header.getAttribute("aria-expanded")).toBe("false");
		const titles = Array.from(container.querySelectorAll(".agent-client-helper-tray-title")).map((t) => t.textContent);
		expect(titles).toEqual(["Update the docs"]);
		fireEvent.click(container.querySelector("button.agent-client-helper-tray-review") as HTMLButtonElement);
		expect(onReview).toHaveBeenCalledWith("a");
		fireEvent.click(header);
		expect(container.querySelectorAll(".agent-client-helper-tray-row")).toHaveLength(3);
	});

	it("native buttons in Tab order: header, then per row title, Review, Stop; each acts on its helper", () => {
		const { container, onOpenHelper, onReview, onStop } = renderTray([working, waiting, done]);
		const buttons = Array.from(container.querySelectorAll("button"));
		expect(buttons.map((b) => b.className.split(" ").find((c) => c.startsWith("agent-client-helper-tray-")))).toEqual([
			"agent-client-helper-tray-header",
			"agent-client-helper-tray-title",
			"agent-client-helper-tray-stop",
			"agent-client-helper-tray-title",
			"agent-client-helper-tray-review",
			"agent-client-helper-tray-stop",
			"agent-client-helper-tray-title",
		]);
		expect(buttons.every((b) => b.getAttribute("type") === "button")).toBe(true);
		fireEvent.click(buttons[1]);
		expect(onOpenHelper).toHaveBeenCalledWith("w");
		fireEvent.click(buttons[2]);
		expect(onStop).toHaveBeenCalledWith("w");
		fireEvent.click(buttons[4]);
		expect(onReview).toHaveBeenCalledWith("a");
		expect(buttons[2].getAttribute("aria-label")).toBe("Stop Run the tests");
		expect(buttons[4].getAttribute("aria-label")).toBe("Review Update the docs");
	});

	it("the timer updates the time in place: focus stays, the row isn't re-rendered", () => {
		const { container } = renderTray([working]);
		const stop = container.querySelector("button.agent-client-helper-tray-stop") as HTMLButtonElement;
		stop.focus();
		const row = container.querySelector(".agent-client-helper-tray-row");
		const time = container.querySelector(".agent-client-helper-tray-time");
		expect(time?.textContent).toBe("2m");
		now = T0 + 61_000;
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(time?.textContent).toBe("3m");
		expect(container.querySelector(".agent-client-helper-tray-row")).toBe(row);
		expect(document.activeElement).toBe(stop);
	});

	it("an inactive tab pauses the timer", () => {
		const { container } = renderTray([working], false);
		now = T0 + 61_000;
		act(() => {
			vi.advanceTimersByTime(5000);
		});
		expect(container.querySelector(".agent-client-helper-tray-time")?.textContent).toBe("2m");
	});

	it("a state change rewrites the time from the new starting point", () => {
		const { container, set } = renderTray([working]);
		set([{ ...working, currentTurnId: null, lastTurnEnd: { stopKind: "cancelled", at: T0 - 3_000 } }]);
		expect(container.querySelector(".agent-client-helper-tray-state")?.textContent).toBe("Stopped");
		expect(container.querySelector(".agent-client-helper-tray-time")?.textContent).toBe("3s");
	});

	it("unsubscribes on unmount", () => {
		const { listeners, unmount } = renderTray([working]);
		expect(listeners.size).toBe(1);
		unmount();
		expect(listeners.size).toBe(0);
	});
});

describe("applyReviewTarget (§12 Review)", () => {
	function list() {
		const content = document.createElement("div");
		content.innerHTML = `
			<div data-message-id="m1"><div data-tool-call-id="x1"><div class="agent-client-message-permission-request"><button>Yes</button><button>No</button></div></div></div>
			<div data-message-id="m2"><div data-tool-call-id="h1"><button class="agent-client-message-tool-call-header">hdr</button><div class="agent-client-message-permission-request"><button>Allow</button></div></div></div>`;
		document.body.appendChild(content);
		return content;
	}

	it("jumps to the request, focuses its first answer button and highlights it briefly", () => {
		const content = list();
		const jump = vi.fn();
		expect(applyReviewTarget(content, "h1", jump)).toBe(true);
		const row = content.querySelector('[data-tool-call-id="h1"]') as HTMLElement;
		expect(jump).toHaveBeenCalledWith(row);
		expect(document.activeElement?.textContent).toBe("Allow");
		expect(row.classList.contains("agent-client-review-highlight")).toBe(true);
		vi.advanceTimersByTime(2000);
		expect(row.classList.contains("agent-client-review-highlight")).toBe(false);
		content.remove();
	});

	it("returns false when the row isn't rendered yet", () => {
		const content = list();
		const jump = vi.fn();
		expect(applyReviewTarget(content, "nope", jump)).toBe(false);
		expect(jump).not.toHaveBeenCalled();
		content.remove();
	});
});

describe("styles.css (every tray class has a rule)", () => {
	it.each([
		"agent-client-helper-tray",
		"agent-client-helper-tray-header",
		"agent-client-helper-tray-heading",
		"agent-client-helper-tray-count",
		"agent-client-helper-tray-sep",
		"agent-client-helper-tray-chevron",
		"agent-client-helper-tray-rows",
		"agent-client-helper-tray-row",
		"agent-client-helper-tray-title",
		"agent-client-helper-tray-state",
		"agent-client-helper-tray-time",
		"agent-client-helper-tray-actions",
		"agent-client-helper-tray-review",
		"agent-client-helper-tray-stop",
		"agent-client-review-highlight",
	])("%s", (cls) => {
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
		expect(new RegExp(`\\.${cls}(?![a-zA-Z0-9-])`).test(css)).toBe(true);
	});

	it("a tray row is 26 px tall", () => {
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
		const at = css.indexOf(".agent-client-helper-tray-row {");
		expect(at).toBeGreaterThan(-1);
		const block = css.slice(at, css.indexOf("}", at));
		expect(block).toMatch(/height:\s*26px/);
	});
});

// Smoke F1: at a narrow panel the title button was centred and clipped on
// both sides, because Obsidian's `button` rules (display: flex, centred)
// out-ranked a class-only selector. The rule must be button-qualified and
// start-aligned so the ellipsis shows.
describe("tray title CSS (smoke F1)", () => {
	it("styles.css gives button.agent-client-helper-tray-title a start-aligned block with an ellipsis", async () => {
		const { readFileSync } = await import("node:fs");
		const { resolve } = await import("node:path");
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf-8");
		const m = css.match(/button\.agent-client-helper-tray-title\s*\{([^}]*)\}/);
		expect(m, "button-qualified rule").not.toBeNull();
		const body = m![1];
		expect(body).toMatch(/display:\s*block/);
		expect(body).toMatch(/text-align:\s*(left|start)/);
		expect(body).toMatch(/text-overflow:\s*ellipsis/);
		expect(body).toMatch(/background:\s*transparent/);
	});
});
