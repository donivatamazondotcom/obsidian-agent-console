/**
 * I536 M1: InputArea passes the Auto-allow chip through to the toolbar
 * (the seam ChatPanel uses), and the chip's "Show permission requests"
 * write makes the next request from that agent ask.
 *
 * Seams (R2): the real InputArea, and a real PermissionManager over the
 * real per-agent rule after the chip's settings patch.
 */
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import * as React from "react";

import { InputArea, type InputAreaProps } from "../InputArea";
import type AgentClientPlugin from "../../plugin";
import type { IChatViewHost } from "../view-host";
import type { UseSuggestionsReturn } from "../../hooks/useSuggestions";
import { PermissionManager } from "../../acp/permission-handler";
import { autoAllowPatch, isAutoAllowOn } from "../../resolvers/auto-allow";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";

// InputArea installs an IntersectionObserver in an effect; jsdom lacks it.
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

// Stable snapshot — useSyncExternalStore requires getSnapshot to be cached.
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

/** All pickers closed — the composer is a plain textarea for these tests. */
function closedSuggestions(): UseSuggestionsReturn {
	const closed = {
		isOpen: false,
		suggestions: [] as unknown[],
		selectedIndex: 0,
		createRow: null,
		updateSuggestions: () => undefined,
		close: () => undefined,
		selectSuggestion: (v: string) => ({
			newText: v,
			newCursorPos: v.length,
		}),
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
		lazyState: "idle",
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
		inputValue: "explain this repo",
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



describe("I536: the Auto-allow chip through InputArea", () => {
	it("renders the chip only when ChatPanel passes its handlers", () => {
		const { container, rerender } = render(<InputArea {...baseProps({})} />);
		expect(container.querySelector(".agent-client-auto-allow-chip")).toBeNull();
		rerender(
			<InputArea
				{...baseProps({ autoAllow: { onTurnOff: vi.fn(), onOpenSettings: vi.fn() } })}
			/>,
		);
		expect(container.querySelector(".agent-client-auto-allow-chip")).not.toBeNull();
	});

	it("T5 (I544 P5 D8): after the chip's turn-off patch, the next request of every covered agent asks", async () => {
		let settings = {
			...DEFAULT_SETTINGS,
			globalAutoAllow: true,
			customAgents: [
				{ id: "custom-agent", displayName: "Custom", command: "custom", args: [], env: [], autoAllowPermissions: true },
			],
		};
		const custom = new PermissionManager({ onSessionUpdate: () => {} }, () => isAutoAllowOn(settings, { id: "custom-agent" }));
		const kiro = new PermissionManager({ onSessionUpdate: () => {} }, () => isAutoAllowOn(settings, { id: DEFAULT_SETTINGS.kiro.id, kiroEngine: "v3" }));
		const ask = {
			sessionId: "s",
			toolCall: { toolCallId: "t", title: "run", status: "pending" },
			options: [
				{ optionId: "y", name: "Yes", kind: "allow_once" },
				{ optionId: "n", name: "No", kind: "reject_once" },
			],
		} as never;
		expect(await kiro.request(ask)).toEqual({ outcome: { outcome: "selected", optionId: "y" } });
		settings = { ...settings, ...autoAllowPatch(settings, false) };
		let answered = false;
		void custom.request(ask).then(() => (answered = true));
		void kiro.request(ask);
		await Promise.resolve();
		await Promise.resolve();
		expect(answered).toBe(false);
		expect(custom.hasPendingFor("s")).toBe(true);
		expect(kiro.hasPendingFor("s")).toBe(true);
	});
});
