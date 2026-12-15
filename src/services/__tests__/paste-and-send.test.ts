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

import { createClipboardReader } from "../paste-and-send";

describe("createClipboardReader (T15)", () => {
	it("uses the system clipboard when it answers", async () => {
		const readNavigator = vi.fn(async () => "nav");
		const read = createClipboardReader({ readSystem: () => "sys", readNavigator });
		await expect(read()).resolves.toBe("sys");
		expect(readNavigator).not.toHaveBeenCalled();
	});
	it("an empty system clipboard is an answer, not a miss", async () => {
		const readNavigator = vi.fn(async () => "nav");
		const read = createClipboardReader({ readSystem: () => "", readNavigator });
		await expect(read()).resolves.toBe("");
		expect(readNavigator).not.toHaveBeenCalled();
	});
	it("falls back to navigator when the system read is unavailable", async () => {
		const read = createClipboardReader({
			readSystem: () => null,
			readNavigator: async () => "nav",
		});
		await expect(read()).resolves.toBe("nav");
	});
	it("both unavailable → couldn't-read notice through runPasteAndSend", async () => {
		const notify = vi.fn();
		const deliver = vi.fn();
		await runPasteAndSend({
			readClipboard: createClipboardReader({
				readSystem: () => null,
				readNavigator: async () => {
					throw new DOMException("denied", "NotAllowedError");
				},
			}),
			deliver,
			notify,
		});
		expect(deliver).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith("notices.pasteAndSend.readFailed");
	});
});
