/**
 * [[Agent-Spawned Sessions]] b2 step 4c: the helper banner, the panel's
 * attach step (the attach-in-place "Stopped" row) and the engine-title
 * apply (§1, §2 Marking and Label; T9c, T25). Renders the real banner and
 * drives the panel's exported steps through their ports (R2, R3).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import { HelperBanner } from "../HelperBanner";
import {
	attachSignalAtMount,
	makeEngineTitleApplier,
	runHelperAttach,
	type HelperAttachPorts,
} from "../ChatPanel";

afterEach(cleanup);

describe("HelperBanner (§2 Marking)", () => {
	it("hides the separator from assistive tech (UX rules check)", () => {
		const { container } = render(
			<HelperBanner parentLabel="Plan the release" parentOpen onRevealParent={vi.fn()} reportedStatus={null} />,
		);
		const sep = container.querySelector('[aria-hidden="true"]');
		expect(sep?.textContent).toBe(" · ");
	});

	it("names an open parent as a native button that switches to it", () => {
		const onRevealParent = vi.fn();
		const { container } = render(
			<HelperBanner parentLabel="Plan the release" parentOpen onRevealParent={onRevealParent} reportedStatus={null} />,
		);
		const button = container.querySelector("button.agent-client-helper-banner-parent");
		expect(button?.textContent).toBe("Plan the release");
		expect(container.textContent).toBe(
			"Started by Plan the release · Works in the same folder and can edit the same files.",
		);
		fireEvent.click(button as HTMLButtonElement);
		expect(onRevealParent).toHaveBeenCalledTimes(1);
	});

	it("names a gone parent as plain text", () => {
		const { container } = render(
			<HelperBanner parentLabel="Plan the release" parentOpen={false} onRevealParent={vi.fn()} reportedStatus={null} />,
		);
		expect(container.querySelector("button")).toBeNull();
		expect(container.textContent).toContain("Started by Plan the release");
	});

	it("adds the agent's reported status in its own words", () => {
		const { container } = render(
			<HelperBanner parentLabel="P" parentOpen={false} onRevealParent={vi.fn()} reportedStatus="running eslint" />,
		);
		expect(container.textContent).toContain("Status the agent reported: running eslint");
	});

	it("a long status is one clamped line block whose tooltip carries the full words", () => {
		const long = "x".repeat(2000);
		const { container } = render(
			<HelperBanner parentLabel="P" parentOpen={false} onRevealParent={vi.fn()} reportedStatus={long} />,
		);
		const line = container.querySelector(".agent-client-helper-banner-status");
		expect(line?.classList.contains("agent-client-clamp-2")).toBe(true);
		expect(line?.getAttribute("aria-label")).toBe(`Status the agent reported: ${long}`);
	});

	it("styles.css clamps the status line to two lines with overflow hidden", () => {
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
		const at = css.indexOf(".agent-client-helper-banner-status.agent-client-clamp-2 {");
		expect(at).toBeGreaterThan(-1);
		const rule = css.slice(at, css.indexOf("}", at));
		expect(rule).toContain("-webkit-line-clamp: 2;");
		expect(rule).toContain("overflow: hidden;");
	});

	it("shows no status line for a blank status", () => {
		const { container } = render(
			<HelperBanner parentLabel="P" parentOpen={false} onRevealParent={vi.fn()} reportedStatus="  " />,
		);
		expect(container.textContent).not.toContain("Status the agent reported");
	});
});

describe("runHelperAttach (§1 Stopped row, §2 Attach signal)", () => {
	function ports(over: Partial<HelperAttachPorts> = {}) {
		const calls: string[] = [];
		const rows: Array<[string, string]> = [];
		const p: HelperAttachPorts = {
			applyInitCapabilities: () => calls.push("caps"),
			markStarted: () => calls.push("started"),
			adoptNow: (id) => calls.push(`adopt:${id}`),
			appendRow: (kind, text) => {
				calls.push(`row:${kind}`);
				rows.push([kind, text]);
			},
			parentLabel: () => "Plan the release",
			attachedAsHelper: () => true,
			claimRunsInRow: () => true,
			...over,
		};
		return { p, calls, rows };
	}
	const change = (stoppedHelpers: number, parentSessionId: string | null = "abcdef1234") => ({
		attached: true as const,
		helperId: "H",
		epoch: 1,
		stoppedHelpers,
		parentSessionId,
		turnId: null as string | null,
	});

	it("with no stopped helpers: capabilities, then adopt, and no row", () => {
		const { p, calls } = ports();
		runHelperAttach(change(0), p);
		expect(calls).toEqual(["caps", "started", "adopt:H"]);
	});

	it("writes the Stopped row naming the parent tab, before adopt", () => {
		const { p, calls, rows } = ports();
		runHelperAttach(change(2), p);
		expect(calls).toEqual(["caps", "row:helpers_stopped", "started", "adopt:H"]);
		expect(rows[0]?.[1]).toBe(
			"Stopped 2 helper sessions because Plan the release's Kiro process loaded this session.",
		);
	});

	it("uses the singular for one, and the parent's short ID when no tab holds it", () => {
		const { p, rows } = ports({ parentLabel: () => null });
		runHelperAttach(change(1), p);
		expect(rows[0]?.[1]).toBe(
			"Stopped 1 helper session because abcdef12's Kiro process loaded this session.",
		);
	});

	// b3 commit 13, §2 Marking: a tab attached by §8 (not a helper) gets the
	// "now runs in" row, before adopt; a helper tab gets none.
	it("a §8 attach writes the 'now runs in' row naming the process's tab, before adopt", () => {
		const { p, calls, rows } = ports({ attachedAsHelper: () => false });
		runHelperAttach(change(0), p);
		expect(calls).toEqual(["caps", "row:now_runs_in", "started", "adopt:H"]);
		expect(rows[0]?.[1]).toBe("This chat now runs in Plan the release's Kiro process.");
	});

	it("a §8 attach names the process's session by short ID when no tab holds it", () => {
		const { p, rows } = ports({ attachedAsHelper: () => false, parentLabel: () => null });
		runHelperAttach(change(0), p);
		expect(rows).toEqual([["now_runs_in", "This chat now runs in abcdef12's Kiro process."]]);
	});

	it("a §8 attach replayed on remount (same epoch) writes the row once (review L3)", () => {
		let claimed = false;
		const claimRunsInRow = () => {
			if (claimed) return false;
			claimed = true;
			return true;
		};
		const { p, rows } = ports({ attachedAsHelper: () => false, claimRunsInRow });
		runHelperAttach(change(0), p);
		runHelperAttach(change(0), p);
		expect(rows.map((r) => r[0])).toEqual(["now_runs_in"]);
	});

	it("I518: a §8 attach during an engine turn passes the turn to the 'now runs in' row", () => {
		const turns: Array<string | undefined> = [];
		const { p } = ports({
			attachedAsHelper: () => false,
			appendRow: (_kind, _text, turnId) => turns.push(turnId),
		});
		runHelperAttach({ ...change(0), turnId: "T1" }, p);
		runHelperAttach({ ...change(0), epoch: 2 }, p);
		expect(turns).toEqual(["T1", undefined]);
	});

	it("a helper attach writes no 'now runs in' row", () => {
		const { rows, p } = ports();
		runHelperAttach(change(0), p);
		expect(rows).toEqual([]);
	});
});

describe("I518: attachSignalAtMount (the panel's replay of an attach nobody heard)", () => {
	const client = (attached: boolean, turnId: string | null) => ({
		isAttached: () => attached,
		getAttachedHelperId: () => (attached ? "B" : null),
		getAttachEpoch: () => 3,
		getAttachedParentSessionId: () => (attached ? "abcdef1234" : null),
		getAttachedTurnId: () => turnId,
	});

	it("a reopened tab attached during turn b1 replays the turn, and its now-runs-in row carries it", () => {
		const replay = attachSignalAtMount(client(true, "b1"));
		expect(replay).toEqual({
			attached: true,
			helperId: "B",
			epoch: 3,
			stoppedHelpers: 0,
			parentSessionId: "abcdef1234",
			turnId: "b1",
		});
		const rows: Array<[string, string, string | undefined]> = [];
		runHelperAttach(replay!, {
			applyInitCapabilities: () => {},
			markStarted: () => {},
			adoptNow: () => {},
			appendRow: (kind, text, turnId) => rows.push([kind, text, turnId]),
			parentLabel: () => "Plan the release",
			attachedAsHelper: () => false,
			claimRunsInRow: () => true,
		});
		expect(rows).toEqual([["now_runs_in", "This chat now runs in Plan the release's Kiro process.", "b1"]]);
	});

	it("a client that isn't attached replays nothing", () => {
		expect(attachSignalAtMount(client(false, null))).toBeNull();
	});
});

describe("makeEngineTitleApplier (§2 Label)", () => {
	function setup(over: { helper?: boolean; custom?: boolean; marked?: boolean } = {}) {
		const labels: string[] = [];
		const records: string[] = [];
		const state = { helper: over.helper ?? true, custom: over.custom ?? false, marked: over.marked ?? false };
		const apply = makeEngineTitleApplier({
			isHelperTab: () => state.helper,
			labelIsCustom: () => state.custom,
			recordMarked: () => state.marked,
			applyLabel: (t) => labels.push(t),
			applyRecordTitle: (t) => records.push(t),
		});
		return { apply, labels, records, state };
	}

	it("applies a title to the label and the record once", () => {
		const { apply, labels, records } = setup();
		apply("Lint the vault");
		apply("Lint the vault");
		apply("Lint and fix");
		expect(labels).toEqual(["Lint the vault", "Lint and fix"]);
		expect(records).toEqual(["Lint the vault", "Lint and fix"]);
	});

	it("does nothing over a custom label or a renamed record, or outside a helper tab", () => {
		for (const over of [{ custom: true }, { marked: true }, { helper: false }]) {
			const { apply, labels, records } = setup(over);
			apply("Lint the vault");
			expect(labels).toEqual([]);
			expect(records).toEqual([]);
		}
	});

	it("a title-less update changes nothing", () => {
		const { apply, labels } = setup();
		apply(undefined);
		apply("");
		expect(labels).toEqual([]);
	});
});
