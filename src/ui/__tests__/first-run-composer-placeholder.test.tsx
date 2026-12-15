/**
 * The composer under a first-run card (design C § 6): typing stays allowed
 * and the placeholder reads "Finish setting up an agent to chat", rendered
 * at the real InputArea seam (R2).
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */

import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import * as React from "react";

import { InputArea, type InputAreaProps } from "../InputArea";

// Draw a real <svg> so the send icon's color class can be read.
vi.mock("obsidian", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	setIcon: (el: HTMLElement) => {
		el.replaceChildren(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
	},
}));
import type AgentClientPlugin from "../../plugin";
import type { IChatViewHost } from "../view-host";
import type { UseSuggestionsReturn } from "../../hooks/useSuggestions";

beforeAll(() => {
	class IO {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver =
		IO;
});

afterEach(cleanup);

const settingsSnapshot = { sendMessageShortcut: "enter" };

function makePlugin(): AgentClientPlugin {
	return {
		settings: { displaySettings: { showEmojis: false } },
		settingsService: {
			subscribe: () => () => {},
			getSnapshot: () => settingsSnapshot,
		},
		app: { vault: { getConfig: () => true } },
	} as unknown as AgentClientPlugin;
}

function closedSuggestions(): UseSuggestionsReturn {
	const closed = {
		isOpen: false,
		suggestions: [] as unknown[],
		selectedIndex: 0,
		createRow: null,
		updateSuggestions: () => undefined,
		close: () => undefined,
		selectSuggestion: (v: string) => ({ newText: v, newCursorPos: v.length }),
	};
	return {
		mentions: closed,
		commands: closed,
		quickPrompts: closed,
		activePicker: null,
	} as unknown as UseSuggestionsReturn;
}

function baseProps(overrides: Partial<InputAreaProps>): InputAreaProps {
	return {
		isSending: false,
		isSessionReady: false,
		lazyState: "connecting",
		isRestoringSession: false,
		agentLabel: "Claude Code",
		availableCommands: [],
		restoredMessage: null,
		suggestions: closedSuggestions(),
		plugin: makePlugin(),
		view: {} as IChatViewHost,
		onSendMessage: vi.fn(async () => undefined),
		onStopGeneration: vi.fn(async () => undefined),
		onRestoredMessageConsumed: () => undefined,
		supportsImages: false,
		imageCapabilityKnown: true,
		agentId: "claude-code-acp",
		inputValue: "",
		onInputChange: () => undefined,
		attachedFiles: [],
		onAttachedFilesChange: () => undefined,
		errorInfo: null,
		onClearError: () => undefined,
		agentUpdateNotification: null,
		onClearAgentUpdate: () => undefined,
		messages: [],
		isActive: true,
		...overrides,
	};
}


const textarea = (c: HTMLElement) => c.querySelector("textarea") as HTMLTextAreaElement;

describe("InputArea under a first-run card", () => {
	it("placeholder asks to finish setup; typing stays enabled", () => {
		const { container } = render(<InputArea {...baseProps({ setupNeeded: true })} />);
		const ta = textarea(container);
		expect(ta.getAttribute("placeholder")).toBe("Finish setting up an agent to chat");
		expect(ta.disabled).toBe(false);
	});

	it("without a card the normal placeholder shows", () => {
		const { container } = render(<InputArea {...baseProps({ setupNeeded: false })} />);
		expect(textarea(container).getAttribute("placeholder")).toContain("Message Claude Code");
	});

	it("typed text under a card: the send icon looks inactive, matching the disabled button", () => {
		const { container } = render(
			<InputArea {...baseProps({ setupNeeded: true, inputValue: "hello" })} />,
		);
		const button = container.querySelector(".agent-client-chat-send-button") as HTMLButtonElement;
		expect(button.disabled).toBe(true);
		const svg = button.querySelector("svg");
		expect(svg?.classList.contains("agent-client-icon-active")).toBe(false);
		expect(svg?.classList.contains("agent-client-icon-inactive")).toBe(true);
	});

	it("typed text with send allowed: the send icon looks active", () => {
		const { container } = render(
			<InputArea
				{...baseProps({ setupNeeded: false, inputValue: "hello", isSessionReady: true, lazyState: "ready" })}
			/>,
		);
		const button = container.querySelector(".agent-client-chat-send-button") as HTMLButtonElement;
		expect(button.disabled).toBe(false);
		expect(button.querySelector("svg")?.classList.contains("agent-client-icon-active")).toBe(true);
	});

	it.each([
		["queued", { isQueued: true }, false],
		["restoring", { isRestoringSession: true }, false],
		["error retry", { lazyState: "error" as const }, true],
	])("send icon with text, %s: active only when the button is enabled", (_n, extra, active) => {
		const { container } = render(<InputArea {...baseProps({ setupNeeded: false, inputValue: "hello", ...extra })} />);
		const button = container.querySelector(".agent-client-chat-send-button") as HTMLButtonElement;
		expect(button.disabled).toBe(!active);
		expect(button.querySelector("svg")?.classList.contains("agent-client-icon-active")).toBe(active);
	});
});
