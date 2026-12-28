/**
 * I546 D2: the approve and reject commands' decision, every branch.
 * Spec: [[I546 A waiting approval shows no Review in the Helpers tray and no
 * waiting icon on the tab]] § Fix plan 2 (Commands).
 */
import { describe, expect, it } from "vitest";
import { decidePermissionCommand, permissionCommandFeedback } from "../permission-command";
import type { ActivePermission } from "../../types/chat";

const p = (id: string): ActivePermission => ({
	requestId: `req-${id}`,
	toolCallId: `tc-${id}`,
	options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
});

describe("decidePermissionCommand", () => {
	it("nothing waiting: none", () => {
		expect(decidePermissionCommand([], null)).toEqual({ kind: "none" });
	});
	it("one waiting: answer it, whatever the manager reports", () => {
		expect(decidePermissionCommand([p("a")], "req-x")).toEqual({ kind: "answer", permission: p("a") });
	});
	it("several waiting: choose, pointing at the manager's oldest", () => {
		expect(decidePermissionCommand([p("a"), p("b"), p("c")], "req-b")).toEqual({
			kind: "choose",
			toolCallId: "tc-b",
			count: 3,
		});
	});
	it("several waiting, oldest held elsewhere: choose, pointing at the first in the chat", () => {
		expect(decidePermissionCommand([p("a"), p("b")], "req-x")).toEqual({
			kind: "choose",
			toolCallId: "tc-a",
			count: 2,
		});
	});
});

describe("permissionCommandFeedback (what ChatPanel shows)", () => {
	it("choose: scroll to the oldest card and say how many wait; never 'no active request'", () => {
		expect(permissionCommandFeedback({ kind: "choose", toolCallId: "tc-b", count: 3 })).toEqual({
			notice: { key: "notices.approvalsWaitingChooseOne_other", count: 3 },
			scrollTo: "tc-b",
		});
	});
	it("none: the 'no active request' notice, no scroll", () => {
		expect(permissionCommandFeedback({ kind: "none" })).toEqual({
			notice: { key: "notices.noActivePermissionRequest" },
			scrollTo: null,
		});
	});
	it("answered: nothing to show", () => {
		expect(permissionCommandFeedback({ kind: "answered" })).toEqual({ notice: null, scrollTo: null });
	});
});
