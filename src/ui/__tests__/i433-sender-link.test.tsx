/**
 * I433: the "Message from ‹sender›" row's sender name is the link to the
 * sender's tab; the separate go arrow is gone.
 *
 * Seams (R2): the real MessageList and MessageBubble, and the real
 * ChatViewRegistry with its holders-changed signal. Fakes only at the
 * declared boundaries (R4): one registered view container whose holder
 * lookup answers from a test map (the view side is ChatView, not
 * unit-mountable), and Obsidian's markdown render call.
 *
 * Assertions (R3): the rendered row (link or plain name, accessible names,
 * focus order, fold state) and the notice shown on a stale click.
 *
 * Spec: [[I433 change spec – sender name is the link]] Test cases T1–T5, T8, T9.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import { MarkdownRenderer as ObsidianMarkdownRenderer } from "obsidian";
import { computeAccessibleDescription, computeAccessibleName } from "dom-accessibility-api";

import { MessageList } from "../MessageList";
import { localDayStore } from "../../services/local-day-store";
import { ChatViewRegistry, type IChatViewContainer } from "../../services/view-registry";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

const SENDER = "sess_495c9bc6-3b95-44b3-bcf8-107443ed390f";
const LABEL = "Parser research: marked";
const LONG = "## marked v15\n\n- **Bottom line:** fast";
const SHORT = "done, all green";

const reveal = vi.fn();
const holders = new Map<string, { label: string; reveal: () => void }>();

function fakeView(id: string): IChatViewContainer {
	return {
		viewId: id,
		viewType: "sidebar",
		onActivate: () => {},
		onDeactivate: () => {},
		findSessionHolder: (sid: string) => holders.get(sid) ?? null,
	} as unknown as IChatViewContainer;
}

let registry: ChatViewRegistry;
const VIEW = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;
function pluginWith(reg: ChatViewRegistry) {
	return makeMessageListPlugin({
		app: { workspace: { getActiveFile: () => null }, vault: { adapter: {} }, metadataCache: null },
		settings: { displaySettings: { showEmojis: false }, windowsWslMode: false },
		viewRegistry: reg,
	} as never);
}

beforeAll(() => {
	(window as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
beforeEach(() => {
	vi.mocked(ObsidianMarkdownRenderer.render).mockImplementation(
		async (_app: unknown, text: string, el: HTMLElement) => {
			el.innerHTML = text
				.split("\n")
				.filter((l) => l.trim())
				.map((l) => `<p>${l.replace(/^#+\s*/, "")}</p>`)
				.join("");
		},
	);
	holders.clear();
	reveal.mockReset();
	registry = new ChatViewRegistry();
});
afterEach(() => {
	cleanup();
	localDayStore.dispose();
	vi.mocked(ObsidianMarkdownRenderer.render).mockReset();
});

function notify(text: string, caller: string | null = SENDER, label = LABEL): ChatMessage {
	return {
		id: "n1",
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: caller,
				senderLabel: label,
				severity: null,
				text,
				notifyId: null,
			},
		],
		timestamp: new Date(),
	};
}

function renderRow(text: string, caller: string | null = SENDER, label = LABEL) {
	return render(
		<MessageList
			lastTurnEnd={null}
			messages={[notify(text, caller, label)]}
			isSending={false}
			isUserSending={false}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Kiro"
			plugin={pluginWith(registry)}
			view={VIEW}
			hasActivePermission={false}
		/>,
	);
}

const linkOf = (c: HTMLElement) =>
	c.querySelector<HTMLButtonElement>("button.agent-client-notify-row-sender-link");
const toggleOf = (c: HTMLElement) =>
	c.querySelector<HTMLButtonElement>("button.agent-client-notify-row-toggle");
const plainOf = (c: HTMLElement) =>
	c.querySelector<HTMLElement>("span.agent-client-system-notify-sender");

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe("I433 T1 the sender name is the link while a tab holds the sender", () => {
	it("renders a native link button named by the sender, described as opening its tab; no arrow", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		const link = linkOf(container);
		expect(link).not.toBeNull();
		expect(link?.textContent).toBe(LABEL);
		expect(link?.hasAttribute("aria-label")).toBe(false);
		expect(computeAccessibleName(link!)).toBe(LABEL);
		expect(computeAccessibleDescription(link!)).toBe(`Open the ${LABEL} tab`);
		expect(container.querySelector(".agent-client-notify-row-go")).toBeNull();
	});

	it("clicking the name reveals the sender's tab and doesn't fold or open the row", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		fireEvent.click(linkOf(container)!);
		expect(reveal).toHaveBeenCalledTimes(1);
		expect(toggleOf(container)?.getAttribute("aria-expanded")).toBe("false");
	});
});

describe("I433 T2 plain name when no tab holds the sender", () => {
	it("shows the sender as plain semibold text with nothing to click", () => {
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		expect(linkOf(container)).toBeNull();
		expect(plainOf(container)?.textContent).toBe(LABEL);
		expect(container.querySelector(".agent-client-notify-row-go")).toBeNull();
	});

	it("a message with no caller ID says 'another session' with no link", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG, null, "another session");
		expect(linkOf(container)).toBeNull();
		expect(container.textContent).toContain("Message from another session");
	});
});

describe("I433 T3 the row follows the holder without a parent re-render", () => {
	it("turns plain when the sender's tab closes and back to a link when it reopens", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		expect(linkOf(container)).not.toBeNull();
		act(() => {
			holders.delete(SENDER);
			registry.notifyHoldersChanged();
		});
		expect(linkOf(container)).toBeNull();
		expect(plainOf(container)?.textContent).toBe(LABEL);
		act(() => {
			holders.set(SENDER, { label: "marked", reveal });
			registry.notifyHoldersChanged();
		});
		expect(linkOf(container)).not.toBeNull();
	});

	it("turns plain when the view holding the sender closes", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		act(() => registry.unregister("v1"));
		expect(linkOf(container)).toBeNull();
	});
});

describe("I433 T4 the fold toggle still works and keeps its own name", () => {
	it("the toggle's name is exactly the sender line and excerpt; toggle then link in focus order; time outside the toggle's box", async () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		const toggle = toggleOf(container)!;
		expect(computeAccessibleName(toggle)).toBe(`Message from ${LABEL} marked v15`);
		const focusables = Array.from(
			container.querySelectorAll<HTMLElement>(".agent-client-notify-row button"),
		);
		expect(focusables).toEqual([toggle, linkOf(container)]);
		expect(toggle.contains(linkOf(container))).toBe(false);
		fireEvent.click(toggle);
		await flush();
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(container.querySelector(".agent-client-notify-row-body")).not.toBeNull();
	});
});

describe("I433 T5 a one-paragraph message", () => {
	it("shows the inline link and no toggle", () => {
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(SHORT);
		expect(toggleOf(container)).toBeNull();
		expect(linkOf(container)?.textContent).toBe(LABEL);
		expect(container.querySelector(".agent-client-system-notify-from")?.textContent).toBe(
			`Message from ${LABEL}`,
		);
	});
});

describe("I433 T8 a stale click", () => {
	it("the tab closed after render without a signal: the click shows the notice and reveals nothing", async () => {
		const { Notice } = await import("obsidian");
		const notices = (Notice as unknown as { instances: Array<{ message: unknown }> }).instances;
		notices.length = 0;
		holders.set(SENDER, { label: "marked", reveal });
		registry.register(fakeView("v1"));
		const { container } = renderRow(LONG);
		holders.delete(SENDER);
		fireEvent.click(linkOf(container)!);
		expect(reveal).not.toHaveBeenCalled();
		expect(notices.map((n) => n.message)).toEqual([
			"[Agent Console] That chat isn't open in a tab.",
		]);
	});
});

describe("I433 T9 a view registered after the row mounted", () => {
	it("the row starts plain and becomes a link once the holding view registers", () => {
		holders.set(SENDER, { label: "marked", reveal });
		const { container } = renderRow(LONG);
		expect(linkOf(container)).toBeNull();
		act(() => registry.register(fakeView("v1")));
		expect(linkOf(container)).not.toBeNull();
	});
});
