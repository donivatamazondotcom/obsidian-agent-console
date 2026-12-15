/**
 * First-run card § 6 (T6c, bridge part): under a card, `fireOrQueue` neither
 * sends nor queues. It only puts the text in the composer, so in-tab quick
 * prompts and a stored first prompt become a draft.
 *
 * Seam (R2): the real bridge factory that ChatPanel builds. Outcome (R3): the
 * composer text and the send / queue effects the tab would run.
 */
import { describe, expect, it, vi } from "vitest";
import {
	createQuickPromptBridge,
	type QuickPromptBridgeDeps,
} from "../quick-prompt-bridge";

function makeDeps(
	over: Partial<QuickPromptBridgeDeps> = {},
): QuickPromptBridgeDeps {
	return {
		getComposerText: () => "",
		getSelectionText: () => null,
		isSending: () => false,
		isSessionLive: () => true,
		isQueued: () => false,
		setComposerText: vi.fn(),
		queueMessage: vi.fn(),
		sendMessage: vi.fn(),
		openInNewTab: vi.fn(),
		getContainer: () => null,
		notify: vi.fn(),
		getActiveAgentId: () => null,
		getActiveModes: () => null,
		getAgents: () => [],
		...over,
	};
}

describe("fireOrQueue under a first-run card", () => {
	it("a live tab under a card: text lands in the composer, nothing sends", () => {
		const deps = makeDeps({ isSetupNeeded: () => true });
		createQuickPromptBridge(deps).fireOrQueue("summarize this");
		expect(deps.setComposerText).toHaveBeenCalledWith("summarize this");
		expect(deps.sendMessage).not.toHaveBeenCalled();
		expect(deps.queueMessage).not.toHaveBeenCalled();
	});

	it("a not-yet-live tab under a card: text lands in the composer, nothing queues", () => {
		const deps = makeDeps({
			isSessionLive: () => false,
			isSetupNeeded: () => true,
		});
		createQuickPromptBridge(deps).fireOrQueue("summarize this");
		expect(deps.setComposerText).toHaveBeenCalledWith("summarize this");
		expect(deps.queueMessage).not.toHaveBeenCalled();
		expect(deps.sendMessage).not.toHaveBeenCalled();
	});

	it("no card: a live tab sends as today", () => {
		const deps = makeDeps({ isSetupNeeded: () => false });
		createQuickPromptBridge(deps).fireOrQueue("summarize this");
		expect(deps.sendMessage).toHaveBeenCalledWith("summarize this");
	});
});
