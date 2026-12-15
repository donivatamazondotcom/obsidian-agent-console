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
