/**
 * T6 (button sends) — held and flushed button sends attach nothing
 * ([[Wikilink Note References in the Composer]]).
 */
import { describe, it, expect, vi } from "vitest";
import { flushSendOptions, heldSendMessage } from "../detached-send";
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
