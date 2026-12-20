/**
 * I478 slice 1 §4 (U7): the panel's own-process-exit step, in order. A tab
 * re-arms its picks, ends the live turn as failed, clears a banner the same
 * exit caused, keeps its session ID as `released` (cause `ended`), writes one
 * `process_ended` row naming the agent unless the handler already wrote it
 * (a loss banner gets the row too in slice 1), releases a held message,
 * holds the reconnect on the teardown and commits after render. A closed tab
 * only detaches; a tab acquiring does nothing.
 *
 * Seam (R2): the exported `runOwnProcessExit` with recording ports.
 * Literals (R5).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { runOwnProcessExit, type OwnProcessExitPorts } from "../ChatPanel";
import type { OwnProcessExit } from "../../acp/acp-client";

function ports(overrides: Partial<OwnProcessExitPorts> = {}) {
	const calls: string[] = [];
	const p: OwnProcessExitPorts = {
		retired: () => false,
		acquiring: () => false,
		rearmPicks: vi.fn(() => calls.push("rearmPicks")),
		endTurn: vi.fn(() => {
			calls.push("endTurn");
			return true;
		}),
		clearTurnFailureBanner: vi.fn(() => calls.push("clearTurnFailureBanner")),
		lazyDetach: vi.fn(() => calls.push("lazyDetach")),
		appendRow: vi.fn((kind: string, text: string) => calls.push(`row:${kind}:${text}`)),
		releaseHeldMessage: vi.fn(() => calls.push("releaseHeldMessage")),
		holdReconnect: vi.fn(() => calls.push("holdReconnect")),
		commitAfterRender: vi.fn(() => calls.push("commitAfterRender")),
		agentName: () => "Claude Code",
		...overrides,
	};
	return { p, calls };
}

const exit = (over: Partial<OwnProcessExit> = {}): OwnProcessExit => ({
	sessionId: "s1",
	connectionLost: false,
	ownProcessEndedRowWritten: false,
	...over,
});

const ROW = "row:process_ended:Claude Code stopped running in this chat. Send a message to restart it.";

describe("I478 runOwnProcessExit (U7)", () => {
	it("detach: every step in order, with the row", () => {
		const { p, calls } = ports();
		expect(runOwnProcessExit(exit(), p)).toBe("detach");
		expect(calls).toEqual([
			"rearmPicks",
			"endTurn",
			"clearTurnFailureBanner",
			"lazyDetach",
			ROW,
			"releaseHeldMessage",
			"holdReconnect",
			"commitAfterRender",
		]);
		expect(p.endTurn).toHaveBeenCalledWith("exited");
		expect(p.lazyDetach).toHaveBeenCalledWith("ended");
	});

	it("no row when the handler already wrote it (Kiro V3 engine turn)", () => {
		const { p, calls } = ports();
		runOwnProcessExit(exit({ ownProcessEndedRowWritten: true }), p);
		expect(calls).not.toContain(ROW);
		expect(calls).toContain("commitAfterRender");
	});

	it("a recorded connection loss writes no row: the banner carries the restart hint (slice 2 U29)", () => {
		const { p, calls } = ports();
		runOwnProcessExit(exit({ connectionLost: true }), p);
		expect(calls).not.toContain(ROW);
		expect(calls).toContain("commitAfterRender");
	});

	it("retired: only detaches", () => {
		const { p, calls } = ports({ retired: () => true });
		expect(runOwnProcessExit(exit(), p)).toBe("retiredDetach");
		expect(calls).toEqual(["lazyDetach"]);
	});

	it("acquiring: does nothing", () => {
		const { p, calls } = ports({ acquiring: () => true });
		expect(runOwnProcessExit(exit(), p)).toBe("ignore");
		expect(calls).toEqual([]);
	});
});
