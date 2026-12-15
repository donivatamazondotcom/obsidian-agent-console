/**
 * runPasteAndSend – clipboard read → deliver or a factual notice (T7).
 */
import { describe, expect, it, vi } from "vitest";
import { runPasteAndSend } from "../paste-and-send";

function deps(read: () => Promise<string>) {
	return {
		readClipboard: vi.fn(read),
		deliver: vi.fn(),
		notify: vi.fn(),
	};
}

describe("runPasteAndSend", () => {
	it("delivers clipboard text", async () => {
		const d = deps(async () => "explain this repo");
		await runPasteAndSend(d);
		expect(d.deliver).toHaveBeenCalledWith("explain this repo");
		expect(d.notify).not.toHaveBeenCalled();
	});

	it("empty clipboard → no-text notice, nothing delivered", async () => {
		const d = deps(async () => "");
		await runPasteAndSend(d);
		expect(d.deliver).not.toHaveBeenCalled();
		expect(d.notify).toHaveBeenCalledWith("notices.pasteAndSend.noText");
	});

	it("whitespace-only clipboard → no-text notice", async () => {
		const d = deps(async () => "  \n\t ");
		await runPasteAndSend(d);
		expect(d.deliver).not.toHaveBeenCalled();
		expect(d.notify).toHaveBeenCalledWith("notices.pasteAndSend.noText");
	});

	it("rejected read → couldn't-read notice, nothing delivered", async () => {
		const d = deps(async () => {
			throw new DOMException("denied", "NotAllowedError");
		});
		await runPasteAndSend(d);
		expect(d.deliver).not.toHaveBeenCalled();
		expect(d.notify).toHaveBeenCalledWith("notices.pasteAndSend.readFailed");
	});

	it("delivers the text untrimmed (paste semantics)", async () => {
		const d = deps(async () => "  hi  ");
		await runPasteAndSend(d);
		expect(d.deliver).toHaveBeenCalledWith("  hi  ");
	});
});

import { deliverToFocusedView } from "../paste-and-send";

describe("deliverToFocusedView", () => {
	it("delivers to the focused view", () => {
		const view = { pasteAndSend: vi.fn() };
		const notify = vi.fn();
		deliverToFocusedView((action) => action(view), "hi", notify);
		expect(view.pasteAndSend).toHaveBeenCalledWith("hi");
		expect(notify).not.toHaveBeenCalled();
	});
	it("T17: no focused view → not-loaded notice", () => {
		const notify = vi.fn();
		deliverToFocusedView(() => null, "hi", notify);
		expect(notify).toHaveBeenCalledWith("notices.pasteAndSend.noView");
	});
});

import { createPasteAndSendRouter } from "../paste-and-send";

describe("createPasteAndSendRouter (ChatView, built once with live getters)", () => {
	function setup() {
		const state = {
			tabs: 2,
			card: false,
			active: { pasteAndSend: vi.fn<(text: string) => void>() } as {
				pasteAndSend: ReturnType<typeof vi.fn<(text: string) => void>>;
			} | null,
		};
		const requestLanding = vi.fn();
		const notifySetup = vi.fn();
		const route = createPasteAndSendRouter({
			getTabCount: () => state.tabs,
			isLandingCardShown: () => state.card,
			getActiveTab: () => state.active,
			requestLanding,
			notifySetup,
		});
		return { state, route, requestLanding, notifySetup };
	}

	it("T14: tabs open → the active tab gets the text", () => {
		const { state, route, requestLanding } = setup();
		const second = { pasteAndSend: vi.fn<(text: string) => void>() };
		state.active = second;
		route("hi");
		expect(second.pasteAndSend).toHaveBeenCalledWith("hi");
		expect(requestLanding).not.toHaveBeenCalled();
	});

	it("T10: last tab closed (stale active callbacks kept) → landing, closed tab untouched", () => {
		const { state, route, requestLanding } = setup();
		const stale = state.active!;
		state.tabs = 0;
		route("plan");
		expect(stale.pasteAndSend).not.toHaveBeenCalled();
		expect(requestLanding).toHaveBeenCalledWith("plan");
	});

	it("T11b: first-run card appears after the router is built → setup notice", () => {
		const { state, route, requestLanding, notifySetup } = setup();
		state.tabs = 0;
		state.card = true;
		route("plan");
		expect(notifySetup).toHaveBeenCalled();
		expect(requestLanding).not.toHaveBeenCalled();
	});
});
