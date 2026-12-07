/**
 * T6 (button sends) — held and flushed button sends attach nothing
 * ([[Wikilink Note References in the Composer]]).
 */
import { describe, it, expect, vi } from "vitest";
import {
	decideTabSend,
	flushSendOptions,
	heldSendMessage,
} from "../detached-send";
import {
	initialQueueState,
	queueOrchestrationReducer,
} from "../../services/queue-orchestration-reducer";
import { createSessionDispatchPort } from "../../services/session-dispatch-port";

describe("detached button sends", () => {
	it("a button send held while ready without a session id stays detached", () => {
		const held = heldSendMessage("Selected: [[A]]", undefined, {
			attachReferences: false,
			detachedSurfaceId: "s-1",
		});
		expect(held).toEqual({
			content: "Selected: [[A]]",
			attachments: undefined,
			detachedSurfaceId: "s-1",
		});
		expect(flushSendOptions(held)).toEqual({ attachReferences: false });
	});

	it("an ordinary held send keeps attaching references at flush", () => {
		const held = heldSendMessage("see [[A]]", undefined, undefined);
		expect(held).not.toHaveProperty("detachedSurfaceId");
		expect(flushSendOptions(held)).toBeUndefined();
	});

	it("the dispatch port hands the surfaceId to the send path", async () => {
		const sendMessage = vi.fn(async () => {});
		const port = createSessionDispatchPort({
			lazyState: () => "ready",
			isSending: () => false,
			isQueued: () => false,
			isRestoringSession: () => false,
			sendMessage,
			holdForAcquisition: vi.fn(),
			notify: vi.fn(),
		});
		await port.sendDetached("Selected: [[A]]", "s-1");
		expect(sendMessage).toHaveBeenCalledWith("Selected: [[A]]", "s-1");
	});
});

// Click → decide → hold → connect-flush, the route a button send takes when
// the tab isn't ready to send (I394).
function clickThenFlush(ready: boolean, hasSessionId: boolean) {
	const decision = decideTabSend({
		ready,
		hasSessionId,
		content: "Selected: [[A]]",
		attachments: undefined,
		options: { attachReferences: false, detachedSurfaceId: "s-1" },
	});
	if (decision.kind !== "hold") return { decision, effects: [] as never[] };
	const held = queueOrchestrationReducer(initialQueueState, {
		type: "sendWhilePreReady",
		message: decision.message,
	});
	const flushed = queueOrchestrationReducer(held.state, {
		type: "acquisitionComplete",
		hasSessionId: true,
		modeUnmet: false,
	} as Parameters<typeof queueOrchestrationReducer>[1]);
	return { decision, effects: flushed.effects };
}

describe("button sends through the tab send path", () => {
	it("ready with a session id: sends now and attaches nothing", () => {
		expect(clickThenFlush(true, true).decision).toEqual({
			kind: "send",
			sendOptions: { attachReferences: false },
		});
	});

	it.each([
		["ready, no session id yet (I103 gap)", true, false],
		["idle", false, false],
	])("%s: held, flushed without clearing the draft, attaches nothing", (_l, ready, sid) => {
		const { decision, effects } = clickThenFlush(ready, sid);
		expect(decision.kind).toBe("hold");
		expect(effects.map((e) => e.kind)).toEqual(["flushDispatch"]);
		const flushedMessage = (effects[0] as { message: Parameters<typeof flushSendOptions>[0] })
			.message;
		expect(flushSendOptions(flushedMessage)).toEqual({ attachReferences: false });
	});

	it("an ordinary composer send held pre-ready still clears the composer on flush", () => {
		const decision = decideTabSend({
			ready: false,
			hasSessionId: false,
			content: "see [[A]]",
			attachments: undefined,
			options: undefined,
		});
		if (decision.kind !== "hold") throw new Error("expected hold");
		const held = queueOrchestrationReducer(initialQueueState, {
			type: "sendWhilePreReady",
			message: decision.message,
		});
		const flushed = queueOrchestrationReducer(held.state, {
			type: "acquisitionComplete",
			hasSessionId: true,
			modeUnmet: false,
		} as Parameters<typeof queueOrchestrationReducer>[1]);
		expect(flushed.effects.map((e) => e.kind)).toEqual(["clearComposer", "flushDispatch"]);
	});
});
