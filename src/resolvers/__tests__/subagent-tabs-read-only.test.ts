/**
 * [[Claude Code sub-agent tabs]] R7, R8, R21, R22 and the resolver half of
 * R20: the read-only tab's pure decisions.
 */
import { describe, expect, it } from "vitest";
import { deriveReadOnlyTab } from "../read-only-tab";
import { deriveSendAffordance } from "../send-affordance";
import { deriveComposerAffordances } from "../composer-affordances";
import { decideProcessHold } from "../process-hold";
import { deriveA2uiTabDispatch } from "../a2ui-dispatch";
import { decideHelperTabAction } from "../helper-tab";

describe("R7 deriveReadOnlyTab", () => {
	it.each([
		[{ attached: true, state: "working", stoppable: true }, "chat.readOnlyTab.working", "active"],
		[{ attached: true, state: "approval", stoppable: true }, "chat.readOnlyTab.working", "active"],
		[{ attached: true, state: "working", stoppable: false }, "chat.readOnlyTab.workingNoStop", "disabled"],
		[{ attached: true, state: "approval", stoppable: false }, "chat.readOnlyTab.workingNoStop", "disabled"],
		[{ attached: true, state: "done", stoppable: true }, "chat.readOnlyTab.done", "none"],
		[{ attached: true, state: "stopped", stoppable: true }, "chat.readOnlyTab.stopped", "none"],
		[{ attached: true, state: "error", stoppable: true }, "chat.readOnlyTab.failed", "none"],
		[{ attached: true, state: "idle", stoppable: true }, "chat.readOnlyTab.cantTake", "none"],
		[{ attached: true, state: "unknown", stoppable: true }, "chat.readOnlyTab.cantTake", "none"],
		[{ attached: false, state: "working", stoppable: true }, "chat.readOnlyTab.ended", "none"],
		[{ attached: true, state: null, stoppable: true }, "chat.readOnlyTab.ended", "none"],
	] as const)("%o → %s, Stop %s", (facts, hint, stop) => {
		expect(deriveReadOnlyTab({ readOnly: true, ...facts })).toEqual({ kind: "read-only", hint, stop });
	});

	it("a Kiro helper tab and an ordinary tab are writable", () => {
		expect(deriveReadOnlyTab({ readOnly: false, attached: true, state: "working", stoppable: true })).toEqual({
			kind: "writable",
		});
		expect(deriveReadOnlyTab({ readOnly: false, attached: false, state: null, stoppable: false })).toEqual({
			kind: "writable",
		});
	});
});

describe("R8 send and composer affordances with readOnly", () => {
	const base = { lazyState: "ready", isSending: false, isQueued: false, hasContent: true, isRestoringSession: false } as const;
	it("reason read-only, canSend false, button disabled when not sending; Stop when sending", () => {
		expect(deriveSendAffordance({ ...base, readOnly: true })).toEqual({
			canSend: false,
			buttonDisabled: true,
			reason: "read-only",
		});
		expect(deriveSendAffordance({ ...base, readOnly: true, isSending: true })).toMatchObject({
			reason: "sending",
			buttonDisabled: false,
			canSend: false,
		});
	});
	it("no attachments, quick prompts, context or selectors", () => {
		expect(
			deriveComposerAffordances({
				surface: "tab",
				capabilities: { supportsImages: true, hasConfigSelectors: true },
				hasQuickPrompts: true,
				readOnly: true,
			}),
		).toEqual({
			sendMode: "session",
			quickPromptFire: "none",
			context: "off",
			showAttachments: false,
			showAttachButton: false,
			showConfigSelectors: false,
		});
	});
});

describe("R21 decideProcessHold", () => {
	it("defers a read-only detached tab even when active; holds an attached one", () => {
		const input = { isActive: true, busy: [], liveSession: false, idleMs: 0, hasForkSource: false, origin: "restored" } as never;
		expect(decideProcessHold({ ...(input as object), readOnlyDetached: true } as never)).toEqual({
			kind: "defer",
			reason: "read-only",
		});
		expect(decideProcessHold({ ...(input as object), readOnlyDetached: false, attached: true } as never)).toEqual({
			kind: "hold",
			reason: "active",
		});
	});
});

describe("R22 a2ui dispatch", () => {
	it("refuses a read-only tab", () => {
		expect(
			deriveA2uiTabDispatch({ sessionState: "ready", isSending: false, isQueued: false, isRestoringSession: false, readOnly: true }),
		).toEqual({ kind: "refuse", reason: "read-only" });
	});
});

describe("R20 (resolver half) actions in a read-only tab", () => {
	it.each(["newChat", "agentSwitch", "newChatInDirectory"] as const)("%s opens a new tab, also restored with no spawnedBy", (action) => {
		expect(
			decideHelperTabAction({ attachedAsHelper: false, spawnedBy: false, readOnly: true, action }).kind,
		).toBe("open_new_tab");
	});
});
