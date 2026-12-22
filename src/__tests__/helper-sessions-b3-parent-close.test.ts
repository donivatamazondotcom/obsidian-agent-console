/**
 * b3 commit 12 ([[Agent-Spawned Sessions]] §7): the parent tab's busy,
 * close and retire rules, as pure decisions and services.
 *
 * - The `helpers` hold (T17): working helpers, or an attached tab on this
 *   connection that is active, has a draft or has a queued send.
 * - The connection store attached panels publish to.
 * - The one close gate (T18): counts working helpers over the process-owning
 *   tabs being closed, never attached tabs; merged into the multi-tab and
 *   bulk confirms, else its own confirm.
 * - Confirms for New chat, New chat in directory, agent switch, hard and
 *   soft reload: the helper line merged into an existing dialog, else its
 *   own dialog (T18).
 * - Forced `respawn` while any helper is linked (T9c §7), and "Stopped ‹N›
 *   helper sessions." counted at teardown.
 */
import { describe, expect, it, vi } from "vitest";

import { deriveHelpersBusy } from "../resolvers/process-hold";
import { HelperConnectionStore } from "../services/helper-connection-store";
import {
	countClosingHelpers,
	planCloseConfirm,
	requestBulkClose,
} from "../utils/close-confirm";
import { decideSessionIntent } from "../resolvers/agent-switch";
import { decideIntentConfirm } from "../resolvers/intent-confirm";
import { helperStopLine, sessionIntentCopy } from "../ui/ConfirmSessionIntentModal";
import { retireLiveSession } from "../services/retire-live-session";
import { helpersStoppedHereText } from "../resolvers/helper-tab";

describe("T17: the helpers hold", () => {
	it("holds while a helper is working, or an attached tab on the connection holds; else not", () => {
		expect(deriveHelpersBusy({ workingHelpers: 1, attachedTabHolding: false })).toBe(true);
		expect(deriveHelpersBusy({ workingHelpers: 0, attachedTabHolding: true })).toBe(true);
		expect(deriveHelpersBusy({ workingHelpers: 0, attachedTabHolding: false })).toBe(false);
	});
});

describe("HelperConnectionStore: attached panels publish active, draft and queued", () => {
	const idle = { active: false, draft: false, queued: false };

	it("a parent is held while any attached tab on it is active, has a draft or a queued send", () => {
		const store = new HelperConnectionStore();
		expect(store.isHolding("P")).toBe(false);
		store.publish("tab-h1", "P", idle);
		expect(store.isHolding("P")).toBe(false);
		store.publish("tab-h1", "P", { ...idle, draft: true });
		expect(store.isHolding("P")).toBe(true);
		store.publish("tab-h1", "P", { ...idle, queued: true });
		expect(store.isHolding("P")).toBe(true);
		store.publish("tab-h1", "P", { ...idle, active: true });
		expect(store.isHolding("P")).toBe(true);
		expect(store.isHolding("Q")).toBe(false);
		expect(store.isHolding(null)).toBe(false);
	});

	it("remove drops the tab's hold; a tab that moves to another parent stops holding the first", () => {
		const store = new HelperConnectionStore();
		store.publish("tab-h1", "P", { ...idle, draft: true });
		store.publish("tab-h1", "Q", { ...idle, draft: true });
		expect(store.isHolding("P")).toBe(false);
		expect(store.isHolding("Q")).toBe(true);
		store.remove("tab-h1");
		expect(store.isHolding("Q")).toBe(false);
	});

	it("listeners fire only when a published value changes", () => {
		const store = new HelperConnectionStore();
		const fired = vi.fn();
		const off = store.onChange(fired);
		store.publish("t", "P", { ...idle, draft: true });
		store.publish("t", "P", { ...idle, draft: true });
		expect(fired).toHaveBeenCalledTimes(1);
		store.remove("t");
		store.remove("t");
		expect(fired).toHaveBeenCalledTimes(2);
		off();
		store.publish("t", "P", idle);
		expect(fired).toHaveBeenCalledTimes(2);
	});
});

describe("T18: the one close gate", () => {
	const owner = (n: number) => ({ isAttached: () => false, countWorkingHelpers: () => n });
	const attached = { isAttached: () => true, countWorkingHelpers: () => 5 };

	it("counts working helpers over the process-owning tabs being closed, never attached tabs", () => {
		const clients: Record<string, ReturnType<typeof owner> | typeof attached> = {
			parent: owner(2),
			other: owner(1),
			helperTab: attached,
		};
		const get = (id: string) => clients[id];
		expect(countClosingHelpers(["parent", "helperTab"], get)).toBe(2);
		expect(countClosingHelpers(["parent", "other"], get)).toBe(3);
		// Closing a working helper's tab alone asks nothing.
		expect(countClosingHelpers(["helperTab"], get)).toBe(0);
		expect(countClosingHelpers(["gone"], get)).toBe(0);
	});

	it("merges the helper line into the multi-tab confirm, else asks on its own, else closes", () => {
		expect(planCloseConfirm({ count: 3, enabled: true, workingHelpers: 2 })).toEqual({ kind: "tabs", workingHelpers: 2 });
		expect(planCloseConfirm({ count: 3, enabled: true, workingHelpers: 0 })).toEqual({ kind: "tabs", workingHelpers: 0 });
		expect(planCloseConfirm({ count: 1, enabled: true, workingHelpers: 1 })).toEqual({ kind: "helpers", workingHelpers: 1 });
		expect(planCloseConfirm({ count: 3, enabled: false, workingHelpers: 1 })).toEqual({ kind: "helpers", workingHelpers: 1 });
		expect(planCloseConfirm({ count: 1, enabled: true, workingHelpers: 0 })).toEqual({ kind: "none" });
		expect(planCloseConfirm({ count: 3, enabled: false, workingHelpers: 0 })).toEqual({ kind: "none" });
	});

	it("a bulk close with one target and a working helper asks with the helper confirm; with none it runs", () => {
		const run = vi.fn();
		const confirm = vi.fn();
		const confirmHelpers = vi.fn();
		requestBulkClose({ count: 1, enabled: true, workingHelpers: 1, run, confirm, confirmHelpers });
		expect(run).not.toHaveBeenCalled();
		expect(confirm).not.toHaveBeenCalled();
		expect(confirmHelpers).toHaveBeenCalledWith(run, 1);
		requestBulkClose({ count: 3, enabled: true, workingHelpers: 2, run, confirm, confirmHelpers });
		expect(confirm).toHaveBeenCalledWith(run, 2);
		requestBulkClose({ count: 1, enabled: true, workingHelpers: 0, run, confirm, confirmHelpers });
		expect(run).toHaveBeenCalledTimes(1);
	});
});

describe("T18: confirms for the parent's session and process changes", () => {
	it("merges the helper count into an existing confirm, asks on its own when none shows, else asks nothing", () => {
		expect(decideIntentConfirm({ kind: "new-chat", hasMessages: true, workingHelpers: 2, canCarryOver: false })).toEqual({
			kind: "new-chat",
			canCarryOver: false,
			workingHelpers: 2,
		});
		expect(decideIntentConfirm({ kind: "new-chat", hasMessages: false, workingHelpers: 1, canCarryOver: false })).toEqual({
			kind: "stop-helpers",
			canCarryOver: false,
			workingHelpers: 1,
		});
		expect(decideIntentConfirm({ kind: "switch-agent", hasMessages: true, workingHelpers: 0, canCarryOver: true })).toEqual({
			kind: "switch-agent",
			canCarryOver: true,
			workingHelpers: 0,
		});
		expect(decideIntentConfirm({ kind: "reload", hasMessages: false, workingHelpers: 0, canCarryOver: false })).toBeNull();
		// Soft reload and New chat in directory have no confirm of their own.
		expect(decideIntentConfirm({ kind: "stop-helpers", hasMessages: true, workingHelpers: 0, canCarryOver: false })).toBeNull();
		expect(decideIntentConfirm({ kind: "stop-helpers", hasMessages: true, workingHelpers: 3, canCarryOver: false })).toEqual({
			kind: "stop-helpers",
			canCarryOver: false,
			workingHelpers: 3,
		});
	});

	it("the dialog's body ends with the helper line when helpers work, and the helpers-only dialog says it stops them", () => {
		const merged = sessionIntentCopy({ kind: "new-chat", canCarryOver: false, workingHelpers: 2 });
		expect(merged.body.endsWith("2 helper sessions are still working. This stops them.")).toBe(true);
		const plain = sessionIntentCopy({ kind: "new-chat", canCarryOver: false });
		expect(plain.body).not.toContain("helper");
		const own = sessionIntentCopy({ kind: "stop-helpers", canCarryOver: false, workingHelpers: 1 });
		expect(own.body).toBe("1 helper session is still working. This stops it.");
		expect(own.confirmCls).toBe("mod-warning");
	});

	it("the close lines name what closing stops", () => {
		expect(helperStopLine(2, "tab")).toBe("2 helper sessions are still working. Closing this tab stops them.");
		expect(helperStopLine(1, "chats")).toBe("1 helper session is still working. Closing these chats stops it.");
		expect(helperStopLine(3, "action")).toBe("3 helper sessions are still working. This stops them.");
	});
});

describe("T9c §7: forced respawn while any helper is linked", () => {
	const base = {
		currentAgentId: "kiro-cli",
		hasSession: true,
		messageCount: 4,
		closesSessions: true,
	};

	it("New chat and New chat in directory respawn instead of session/close", () => {
		expect(decideSessionIntent({ ...base, intent: "new-chat", hasLinkedHelpers: true })).toEqual({
			kind: "recreate-eager",
			agentId: "kiro-cli",
			retire: "respawn",
		});
		expect(decideSessionIntent({ ...base, intent: "new-chat-in-directory", hasLinkedHelpers: true })).toEqual({
			kind: "recreate-eager",
			agentId: "kiro-cli",
			retire: "respawn",
		});
		expect(decideSessionIntent({ ...base, intent: "new-chat" })).toEqual({
			kind: "recreate-eager",
			agentId: "kiro-cli",
			retire: "close",
		});
	});

	it("an agent switch in a parent with a linked helper ends the process at once", () => {
		expect(
			decideSessionIntent({ ...base, intent: "switch-agent", requestedAgentId: "claude", hasLinkedHelpers: true }),
		).toEqual({ kind: "recreate-lazy", agentId: "claude", retire: "respawn" });
		// Without helpers a switch to another agent respawns too
		// ([[Pending approvals when a chat clears]] §2).
		expect(decideSessionIntent({ ...base, intent: "switch-agent", requestedAgentId: "claude" })).toEqual({
			kind: "recreate-lazy",
			agentId: "claude",
			retire: "respawn",
		});
	});

	it("an attached tab retires nothing, linked helpers or not", () => {
		expect(
			decideSessionIntent({ ...base, intent: "new-chat", attached: true, hasLinkedHelpers: true }),
		).toMatchObject({ retire: "none" });
	});
});

describe("T18: Stopped ‹N› helper sessions, counted at teardown", () => {
	it("a respawn counts working helpers right before the teardown and reports them after", async () => {
		const order: string[] = [];
		let working = 0;
		const outcome = await retireLiveSession("respawn", {
			closeLiveSession: () => Promise.resolve(),
			respawn: async () => {
				order.push("respawn");
			},
			warn: () => {},
			discardUnsent: async () => {
				// A helper that linked while the confirm was open counts.
				working = 2;
				order.push("discard");
			},
			countWorkingHelpers: () => {
				order.push("count");
				return working;
			},
			onHelpersStopped: (n) => order.push(`stopped:${n}`),
		});
		expect(outcome).toBe("respawned");
		expect(order).toEqual(["discard", "count", "respawn", "stopped:2"]);
	});

	it("no working helper: no row", async () => {
		const stopped = vi.fn();
		await retireLiveSession("respawn", {
			closeLiveSession: () => Promise.resolve(),
			respawn: () => Promise.resolve(),
			warn: () => {},
			countWorkingHelpers: () => 0,
			onHelpersStopped: stopped,
		});
		expect(stopped).not.toHaveBeenCalled();
	});

	it("a close that falls back to a respawn counts too", async () => {
		const stopped = vi.fn();
		await retireLiveSession("close", {
			closeLiveSession: () => Promise.reject(new Error("no")),
			respawn: () => Promise.resolve(),
			warn: () => {},
			countWorkingHelpers: () => 1,
			onHelpersStopped: stopped,
		});
		expect(stopped).toHaveBeenCalledWith(1);
	});

	it("the row's text", () => {
		expect(helpersStoppedHereText(1)).toBe("Stopped 1 helper session.");
		expect(helpersStoppedHereText(3)).toBe("Stopped 3 helper sessions.");
	});
});
