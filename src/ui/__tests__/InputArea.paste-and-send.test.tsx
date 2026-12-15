/**
 * InputArea — LIVE wiring for Paste and send ([[Agent Console Paste and Go]]).
 *
 * Renders the REAL InputArea (real deriveSendAffordance and
 * decideComposerEnterAction, no mocks) and drives the `pasteAndSendRequests`
 * prop, asserting what reaches onSendMessage / onQueueMessage — the text the
 * agent would receive — plus the notices and the composer value.
 */

import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, cleanup, act, fireEvent } from "@testing-library/react";
import * as React from "react";
import { Notice } from "obsidian";

import { InputArea, type InputAreaProps } from "../InputArea";
import type AgentClientPlugin from "../../plugin";
import type { IChatViewHost } from "../view-host";
import type { UseSuggestionsReturn } from "../../hooks/useSuggestions";
import type { AttachedFile } from "../../types/chat";
import { t } from "../../i18n";

beforeAll(() => {
	class IO {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver =
		IO;
});

beforeEach(() => {
	notices.instances = [];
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

function makeSuggestions(mentionOpen = false) {
	const mk = (open: boolean) => ({
		isOpen: open,
		suggestions: open ? [{ name: "x" }] : ([] as unknown[]),
		selectedIndex: 0,
		createRow: null,
		updateSuggestions: vi.fn(),
		close: vi.fn(),
		selectSuggestion: (v: string) => ({ newText: v, newCursorPos: v.length }),
	});
	const mentions = mk(mentionOpen);
	const commands = mk(false);
	const quickPrompts = mk(false);
	return {
		mentions,
		commands,
		quickPrompts,
		activePicker: mentionOpen ? "mention" : null,
	} as unknown as UseSuggestionsReturn & {
		mentions: { close: ReturnType<typeof vi.fn> };
		commands: { close: ReturnType<typeof vi.fn> };
		quickPrompts: { close: ReturnType<typeof vi.fn> };
	};
}

function baseProps(overrides: Partial<InputAreaProps>): InputAreaProps {
	return {
		isSending: false,
		isSessionReady: true,
		lazyState: "ready",
		isRestoringSession: false,
		agentLabel: "Claude Code",
		availableCommands: [],
		restoredMessage: null,
		suggestions: makeSuggestions(),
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

/**
 * Controlled harness: owns inputValue like ChatPanel does, so the composer
 * value after the command is observable.
 */
function Harness(
	props: Partial<InputAreaProps> & {
		initial?: string;
		valueSink?: { current: string };
	},
) {
	const [value, setValue] = React.useState(props.initial ?? "");
	if (props.valueSink) props.valueSink.current = value;
	return (
		<InputArea
			{...baseProps(props)}
			inputValue={value}
			onInputChange={setValue}
		/>
	);
}

const notices = Notice as unknown as {
	instances: Array<{ message: string | DocumentFragment }>;
};
function noticeTexts(): string[] {
	return notices.instances.map((n) => String(n.message));
}

function textarea(container: HTMLElement): HTMLTextAreaElement {
	const ta = container.querySelector(
		"textarea.agent-client-chat-input-textarea",
	) as HTMLTextAreaElement;
	expect(ta).not.toBeNull();
	return ta;
}

async function fire(
	rerender: (ui: React.ReactElement) => void,
	el: (req: InputAreaProps["pasteAndSendRequests"]) => React.ReactElement,
	seq: number,
	text: string,
) {
	await act(async () => {
		rerender(el([{ seq, text }]));
	});
}

describe("InputArea — Paste and send (live wiring)", () => {
	it("T1: empty composer, ready tab → sends the clipboard text, composer clears", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness onSendMessage={onSendMessage} valueSink={sink} pasteAndSendRequests={req} />
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "explain this repo");
		expect(onSendMessage).toHaveBeenCalledTimes(1);
		expect(onSendMessage).toHaveBeenCalledWith("explain this repo", undefined);
		expect(sink.current).toBe("");
	});

	it("T2: inserts at the caret of an existing draft", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness initial="abc" onSendMessage={onSendMessage} pasteAndSendRequests={req} />
		);
		const { rerender, container } = render(el(undefined));
		textarea(container).setSelectionRange(1, 1);
		await fire(rerender, el, 1, "X");
		expect(onSendMessage).toHaveBeenCalledWith("aXbc", undefined);
	});

	it("T2b: replaces a selection", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness initial="abc" onSendMessage={onSendMessage} pasteAndSendRequests={req} />
		);
		const { rerender, container } = render(el(undefined));
		textarea(container).setSelectionRange(1, 2);
		await fire(rerender, el, 1, "X");
		expect(onSendMessage).toHaveBeenCalledWith("aXc", undefined);
	});

	it("T3: streaming → queues the combined text, composer shows it, no send", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				isSending
				isStreaming
				onSendMessage={onSendMessage}
				onQueueMessage={onQueueMessage}
				valueSink={sink}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "next step");
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).toHaveBeenCalledWith("next step", []);
		expect(sink.current).toBe("next step");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.queued"));
	});

	it("T4: not-ready tab (idle and error) → queue path", async () => {
		for (const lazyState of ["idle", "error"] as const) {
			const onQueueMessage = vi.fn();
			const onSendMessage = vi.fn(async () => undefined);
			const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
				<Harness
					isSessionReady={false}
					lazyState={lazyState}
					onSendMessage={onSendMessage}
					onQueueMessage={onQueueMessage}
					pasteAndSendRequests={req}
				/>
			);
			const { rerender, unmount } = render(el(undefined));
			await fire(rerender, el, 1, "hello");
			expect(onQueueMessage).toHaveBeenCalledWith("hello", []);
			expect(onSendMessage).not.toHaveBeenCalled();
			unmount();
		}
	});

	it("T5/T20: landing, empty composer → launch with the text + new-tab notice", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				isSessionReady={false}
				lazyState="idle"
				launches
				onSendMessage={onSendMessage}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "plan the week");
		expect(onSendMessage).toHaveBeenCalledWith("plan the week", undefined);
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.launched"));
	});

	it("T6: locked composer → nothing inserted, nothing sent, locked notice", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				initial="held"
				isQueued
				onSendMessage={onSendMessage}
				onQueueMessage={onQueueMessage}
				valueSink={sink}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "X");
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).not.toHaveBeenCalled();
		expect(sink.current).toBe("held");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.locked"));
	});

	it("T8: composer attachments go with the send", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const files = [
			{ id: "f1", name: "a.png", mimeType: "image/png", type: "image" },
		] as unknown as AttachedFile[];
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				attachedFiles={files}
				onSendMessage={onSendMessage}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "describe this");
		expect(onSendMessage).toHaveBeenCalledWith("describe this", files);
	});

	it("T9: the same seq never fires twice across re-renders or a remount", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const req = [{ seq: 4, text: "once" }];
		const el = (r?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness onSendMessage={onSendMessage} pasteAndSendRequests={r} />
		);
		// Mounting with an existing request must not fire it.
		const { rerender, unmount } = render(el(req));
		await act(async () => {
			rerender(el(req));
			rerender(el([...req]));
		});
		expect(onSendMessage).not.toHaveBeenCalled();
		unmount();
		render(el(req));
		expect(onSendMessage).not.toHaveBeenCalled();
	});

	it("T12: restoring history (button disabled) → inserted, not sent, not-sent notice", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				isRestoringSession
				onSendMessage={onSendMessage}
				onQueueMessage={onQueueMessage}
				valueSink={sink}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "later");
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).not.toHaveBeenCalled();
		expect(sink.current).toBe("later");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.notSent"));
	});

	it("T13: an open picker is closed and the combined text is sent", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const suggestions = makeSuggestions(true);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				initial="@no"
				suggestions={suggestions}
				onSendMessage={onSendMessage}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender, container } = render(el(undefined));
		textarea(container).setSelectionRange(3, 3);
		await fire(rerender, el, 1, " go");
		expect(suggestions.mentions.close).toHaveBeenCalled();
		expect(suggestions.commands.close).toHaveBeenCalled();
		expect(suggestions.quickPrompts.close).toHaveBeenCalled();
		expect(onSendMessage).toHaveBeenCalledWith("@no go", undefined);
	});

	it("T15: tab shows the first-run card → setup notice, nothing queued or changed", async () => {
		const onQueueMessage = vi.fn();
		const onSendMessage = vi.fn(async () => undefined);
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				initial="draft"
				setupNeeded
				isSessionReady={false}
				lazyState="idle"
				onQueueMessage={onQueueMessage}
				onSendMessage={onSendMessage}
				valueSink={sink}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "X");
		expect(onQueueMessage).not.toHaveBeenCalled();
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(sink.current).toBe("draft");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.setup"));
	});

	it("T18: send from an unfocused composer → sent notice; focused → none", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness onSendMessage={onSendMessage} pasteAndSendRequests={req} />
		);
		const { rerender, container } = render(el(undefined));
		await fire(rerender, el, 1, "one");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.sent"));

		notices.instances = [];
		const ta = textarea(container);
		ta.focus();
		const hasFocus = vi
			.spyOn(ta.ownerDocument, "hasFocus")
			.mockReturnValue(true);
		await fire(rerender, el, 2, "two");
		expect(onSendMessage).toHaveBeenLastCalledWith("two", undefined);
		expect(noticeTexts()).not.toContain(t("notices.pasteAndSend.sent"));
		hasFocus.mockRestore();
	});

	it("T22: composer active in a window without focus → notice still shows", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness onSendMessage={onSendMessage} pasteAndSendRequests={req} />
		);
		const { rerender, container } = render(el(undefined));
		const ta = textarea(container);
		ta.focus();
		const hasFocus = vi
			.spyOn(ta.ownerDocument, "hasFocus")
			.mockReturnValue(false);
		await fire(rerender, el, 1, "x");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.sent"));
		hasFocus.mockRestore();
	});
	it("L2: two runs in one render → the first is pasted, the second gets the busy notice", async () => {
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness onSendMessage={onSendMessage} pasteAndSendRequests={req} />
		);
		const { rerender } = render(el(undefined));
		await act(async () => {
			rerender(
				el([
					{ seq: 1, text: "first" },
					{ seq: 2, text: "second" },
				]),
			);
		});
		expect(onSendMessage).toHaveBeenCalledTimes(1);
		expect(onSendMessage).toHaveBeenCalledWith("first", undefined);
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.busy"));
	});

	it("T6b: locked after a failed start (connect failed) → locked notice", async () => {
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				initial="held"
				isQueued
				isSessionReady={false}
				lazyState="error"
				onQueueMessage={onQueueMessage}
				valueSink={sink}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "X");
		expect(onQueueMessage).not.toHaveBeenCalled();
		expect(sink.current).toBe("held");
		expect(noticeTexts()).toContain(t("notices.pasteAndSend.locked"));
	});

	it("T4b: connecting tab → queue path", async () => {
		const onQueueMessage = vi.fn();
		const onSendMessage = vi.fn(async () => undefined);
		const el = (req?: InputAreaProps["pasteAndSendRequests"]) => (
			<Harness
				isSessionReady={false}
				lazyState="connecting"
				onSendMessage={onSendMessage}
				onQueueMessage={onQueueMessage}
				pasteAndSendRequests={req}
			/>
		);
		const { rerender } = render(el(undefined));
		await fire(rerender, el, 1, "hello");
		expect(onQueueMessage).toHaveBeenCalledWith("hello", []);
		expect(onSendMessage).not.toHaveBeenCalled();
	});
	it("T16: queue and none outcomes clear the slash hint overlay and keep the pasted text on ArrowUp", async () => {
		for (const mode of ["queue", "none"] as const) {
			const command = { name: "plan", description: "Plan", hint: "goal" };
			const slashOpen = {
				isOpen: true,
				suggestions: [command],
				selectedIndex: 0,
				createRow: null,
				updateSuggestions: vi.fn(),
				close: vi.fn(),
				selectSuggestion: () => ({ newText: "/plan ", newCursorPos: 6 }),
			};
			const closed = {
				isOpen: false,
				suggestions: [] as unknown[],
				selectedIndex: 0,
				createRow: null,
				updateSuggestions: vi.fn(),
				close: vi.fn(),
				selectSuggestion: (v: string) => ({ newText: v, newCursorPos: v.length }),
			};
			const pickerOpen = {
				mentions: closed,
				commands: slashOpen,
				quickPrompts: closed,
				activePicker: {
					kind: "slash",
					isOpen: true,
					items: [],
					selectedIndex: 0,
					navigate: () => undefined,
					dismiss: () => undefined,
					capabilities: {
						dismissOnShiftEnter: false,
						scopeOwnsModEnter: false,
					},
				},
			} as unknown as UseSuggestionsReturn;
			const pickerClosed = {
				mentions: closed,
				commands: closed,
				quickPrompts: closed,
				activePicker: null,
			} as unknown as UseSuggestionsReturn;
			const sink = { current: "" };
			const onQueueMessage = vi.fn();
			const modeProps =
				mode === "queue"
					? { isSending: true, isStreaming: true, onQueueMessage }
					: { isRestoringSession: true, onQueueMessage };
			const history = [
				{ id: "u1", role: "user", content: [{ type: "text", text: "older prompt" }], timestamp: new Date() },
			] as unknown as InputAreaProps["messages"];
			const el = (
				sug: UseSuggestionsReturn,
				req?: InputAreaProps["pasteAndSendRequests"],
			) => (
				<Harness
					{...modeProps}
					messages={history}
					suggestions={sug}
					valueSink={sink}
					pasteAndSendRequests={req}
				/>
			);
			const { rerender, container, unmount } = render(el(pickerOpen));
			await act(async () => {
				fireEvent.keyDown(textarea(container), { key: "Enter" });
			});
			expect(container.querySelector(".agent-client-hint-overlay")).not.toBeNull();
			await act(async () => {
				rerender(el(pickerClosed, [{ seq: 1, text: "ship it" }]));
			});
			expect(container.querySelector(".agent-client-hint-overlay")).toBeNull();
			expect(sink.current).toBe("/plan ship it");
			if (mode === "queue") expect(onQueueMessage).toHaveBeenCalledWith("/plan ship it", []);
			else expect(onQueueMessage).not.toHaveBeenCalled();
			await act(async () => {
				fireEvent.keyDown(textarea(container), { key: "ArrowUp" });
			});
			expect(sink.current).toBe("/plan ship it");
			unmount();
		}
	});
});
