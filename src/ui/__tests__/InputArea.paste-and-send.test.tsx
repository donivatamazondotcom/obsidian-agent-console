/**
 * InputArea — the composer right-click menu and Paste and send, live wiring
 * ([[Agent Console Paste and Go]]).
 *
 * Renders the REAL InputArea (real deriveSendAffordance and
 * decideComposerEnterAction, no mocks), fires a real `contextmenu` on the
 * textarea, clicks items in the Obsidian `Menu` it shows (test stub), and
 * asserts what reaches onSendMessage / onQueueMessage — the text the agent
 * would receive — plus the notices and the composer value. The clipboard is
 * the browser `navigator.clipboard` (jsdom has no Electron, so the system
 * read is unavailable); the window's Electron handle is stubbed where the
 * webContents path is under test.
 */

import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, cleanup, act, fireEvent } from "@testing-library/react";
import * as React from "react";
import { Notice, Menu, Platform } from "obsidian";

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

let clip: { text: string | Error; written: string[] };
beforeEach(() => {
	notices.instances = [];
	(Menu as unknown as { instances: unknown[] }).instances = [];
	clip = { text: "", written: [] };
	Object.defineProperty(window.navigator, "clipboard", {
		configurable: true,
		value: {
			readText: async () => {
				if (clip.text instanceof Error) throw clip.text;
				return clip.text;
			},
			writeText: async (s: string) => {
				clip.written.push(s);
			},
		},
	});
});
afterEach(() => {
	cleanup();
	delete (window as unknown as { electron?: unknown }).electron;
	(Platform as unknown as { isMacOS?: boolean }).isMacOS = undefined;
});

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


/**
 * Render, then let InputArea's mount effects run (it focuses the composer
 * with the caret at the end in a timeout), so a selection a test sets
 * afterwards stays put.
 */
async function mount(ui: React.ReactElement) {
	const r = render(ui);
	await act(async () => {
		await new Promise((res) => setTimeout(res, 5));
	});
	return r;
}

interface StubItem {
	title: string;
	icon?: string;
	section?: string;
	disabled?: boolean;
	click?: (evt: unknown) => void;
}
interface StubMenu {
	items: Array<StubItem | "separator">;
	shown: boolean;
	hide(): void;
}
function lastMenu(): StubMenu {
	const all = (Menu as unknown as { instances: StubMenu[] }).instances;
	expect(all.length).toBeGreaterThan(0);
	return all[all.length - 1];
}
function item(menu: StubMenu, key: Parameters<typeof t>[0]): StubItem {
	const it = menu.items.find(
		(i): i is StubItem => i !== "separator" && i.title === t(key),
	);
	expect(it, `menu item ${key}`).toBeDefined();
	return it as StubItem;
}
async function openMenu(ta: HTMLTextAreaElement): Promise<{ prevented: boolean; menu: StubMenu }> {
	let notPrevented = true;
	await act(async () => {
		notPrevented = fireEvent.contextMenu(ta, { clientX: 10, clientY: 10 });
	});
	return { prevented: !notPrevented, menu: lastMenu() };
}
async function click(it: StubItem) {
	await act(async () => {
		it.click?.(new MouseEvent("click"));
		await new Promise((r) => setTimeout(r, 0));
	});
}

describe("InputArea — composer right-click menu", () => {
	it("T2: replaces Obsidian's menu with the composer menu, in order, with sections and states", async () => {
		const { container } = await mount(<Harness initial="Please review" />);
		const ta = textarea(container);
		ta.setSelectionRange(0, 6);
		const { prevented, menu } = await openMenu(ta);
		expect(prevented).toBe(true);
		expect(menu.shown).toBe(true);
		const titles = menu.items.map((i) => (i === "separator" ? "-" : i.title));
		expect(titles).toEqual([
			t("chat.composer.menu.cut"),
			t("chat.composer.menu.copy"),
			t("chat.composer.menu.paste"),
			t("chat.composer.menu.pasteAsPlainText"),
			t("chat.composer.menu.pasteAndSend"),
		]);
		const sections = menu.items.map((i) => (i === "separator" ? "-" : i.section));
		expect(sections).toEqual(["clipboard", "clipboard", "clipboard", "clipboard", "send"]);
		expect(menu.items.every((i) => i !== "separator" && !i.disabled)).toBe(true);
		expect(item(menu, "chat.composer.menu.pasteAndSend").icon).toBe("lucide-send");
	});

	it("T2: macOS with a selection adds Look up first", async () => {
		(Platform as unknown as { isMacOS: boolean }).isMacOS = true;
		const { container } = await mount(<Harness initial="Please review" />);
		const ta = textarea(container);
		ta.setSelectionRange(7, 13);
		const { menu } = await openMenu(ta);
		const first = menu.items[0] as StubItem;
		// Literal, not t(): a placeholder the catalog fails to fill must show here.
		expect(first.title).toBe("Look up “review”");
		expect(first.section).toBe("title");
	});

	it("T4: locked composer — only Copy is enabled", async () => {
		const { container } = await mount(<Harness initial="held" isQueued />);
		const ta = textarea(container);
		ta.setSelectionRange(0, 4);
		const { menu } = await openMenu(ta);
		expect(item(menu, "chat.composer.menu.cut").disabled).toBe(true);
		expect(item(menu, "chat.composer.menu.copy").disabled).toBe(false);
		expect(item(menu, "chat.composer.menu.paste").disabled).toBe(true);
		expect(item(menu, "chat.composer.menu.pasteAsPlainText").disabled).toBe(true);
		expect(item(menu, "chat.composer.menu.pasteAndSend").disabled).toBe(true);
	});

	it("clipboard items call the window's own webContents when it has one", async () => {
		const wc = {
			cut: vi.fn(),
			copy: vi.fn(),
			paste: vi.fn(),
			pasteAndMatchStyle: vi.fn(),
			showDefinitionForSelection: vi.fn(),
		};
		(window as unknown as { electron: unknown }).electron = {
			remote: { getCurrentWebContents: () => wc },
		};
		const sink = { current: "" };
		const { container } = await mount(<Harness initial="abc" valueSink={sink} />);
		const ta = textarea(container);
		ta.setSelectionRange(0, 1);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.paste"));
		expect(wc.paste).toHaveBeenCalledTimes(1);
		expect(ta.ownerDocument.activeElement).toBe(ta);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.pasteAsPlainText"));
		expect(wc.pasteAndMatchStyle).toHaveBeenCalledTimes(1);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.cut"));
		expect(wc.cut).toHaveBeenCalledTimes(1);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.copy"));
		expect(wc.copy).toHaveBeenCalledTimes(1);
		// The roles act on the textarea natively; the plugin doesn't edit the value.
		expect(sink.current).toBe("abc");
		expect(clip.written).toEqual([]);
	});

	it("T3: without webContents, Paste inserts clipboard text at the selection", async () => {
		clip.text = "X";
		const sink = { current: "" };
		const { container } = await mount(<Harness initial="abc" valueSink={sink} />);
		const ta = textarea(container);
		ta.setSelectionRange(1, 2);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.paste"));
		expect(sink.current).toBe("aXc");
	});

	it("T3: without webContents, Cut writes and removes the selection; Copy only writes", async () => {
		const sink = { current: "" };
		const { container } = await mount(<Harness initial="abcdef" valueSink={sink} />);
		const ta = textarea(container);
		ta.setSelectionRange(1, 3);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.copy"));
		expect(clip.written).toEqual(["bc"]);
		expect(sink.current).toBe("abcdef");
		ta.setSelectionRange(1, 3);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.cut"));
		expect(clip.written).toEqual(["bc", "bc"]);
		expect(sink.current).toBe("adef");
	});

	it("T8c (fallback): a lock that arrives while the menu is open blocks a fallback Paste", async () => {
		clip.text = "X";
		const sink = { current: "" };
		const el = (isQueued: boolean) => (
			<Harness initial="held" isQueued={isQueued} valueSink={sink} />
		);
		const { container, rerender } = await mount(el(false));
		const ta = textarea(container);
		ta.setSelectionRange(4, 4);
		const { menu } = await openMenu(ta);
		await act(async () => rerender(el(true)));
		await click(item(menu, "chat.composer.menu.paste"));
		expect(sink.current).toBe("held");
	});
});

describe("InputArea — Paste and send", () => {
	it("T5: ready tab, empty composer → sends the clipboard text, composer clears, no notice", async () => {
		clip.text = "explain this repo";
		const onSendMessage = vi.fn(async () => undefined);
		const sink = { current: "" };
		const { container } = await mount(<Harness onSendMessage={onSendMessage} valueSink={sink} />);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).toHaveBeenCalledTimes(1);
		expect(onSendMessage).toHaveBeenCalledWith("explain this repo", undefined);
		expect(sink.current).toBe("");
		expect(noticeTexts()).toEqual([]);
	});

	it("T5: inserts at the caret or over the selection of a draft", async () => {
		clip.text = "X";
		for (const [a, b, expected] of [
			[1, 1, "aXbc"],
			[1, 2, "aXc"],
		] as const) {
			const onSendMessage = vi.fn(async () => undefined);
			const { container, unmount } = await mount(<Harness initial="abc" onSendMessage={onSendMessage} />);
			const ta = textarea(container);
			ta.setSelectionRange(a, b);
			await click(item((await openMenu(ta)).menu, "chat.composer.menu.pasteAndSend"));
			expect(onSendMessage).toHaveBeenCalledWith(expected, undefined);
			unmount();
		}
	});

	it("T5: attached files go with the message", async () => {
		clip.text = "see attached";
		const onSendMessage = vi.fn(async () => undefined);
		const file = { id: "f1", name: "a.png", type: "image" } as unknown as AttachedFile;
		const { container } = await mount(<Harness onSendMessage={onSendMessage} attachedFiles={[file]} />);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).toHaveBeenCalledWith("see attached", [file]);
	});

	it("T6: streaming → queues the combined text, composer shows it, no notice", async () => {
		clip.text = "next step";
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const { container } = await mount(
			<Harness isSending isStreaming onSendMessage={onSendMessage} onQueueMessage={onQueueMessage} valueSink={sink} />,
		);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).toHaveBeenCalledWith("next step", []);
		expect(sink.current).toBe("next step");
		expect(noticeTexts()).toEqual([]);
	});

	it("T12: after a queue or a not-sent paste, the composer has focus", async () => {
		for (const props of [
			{ isSending: true, isStreaming: true },
			{ isRestoringSession: true },
		]) {
			clip.text = "later";
			const { container, unmount } = await mount(<Harness {...props} onQueueMessage={vi.fn()} />);
			const ta = textarea(container);
			const { menu } = await openMenu(ta);
			ta.blur();
			await click(item(menu, "chat.composer.menu.pasteAndSend"));
			expect(ta.ownerDocument.activeElement).toBe(ta);
			unmount();
		}
	});

	it("T6: not-ready tab (idle) → queue", async () => {
		clip.text = "hello";
		const onQueueMessage = vi.fn();
		const onSendMessage = vi.fn(async () => undefined);
		const { container } = await mount(
			<Harness isSessionReady={false} lazyState="idle" onSendMessage={onSendMessage} onQueueMessage={onQueueMessage} />,
		);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onQueueMessage).toHaveBeenCalledWith("hello", []);
		expect(onSendMessage).not.toHaveBeenCalled();
	});

	it("T7: zero-tab landing → launches with the text", async () => {
		clip.text = "plan the week";
		const onSendMessage = vi.fn(async () => undefined);
		const { container } = await mount(
			<Harness isSessionReady={false} lazyState="idle" launches onSendMessage={onSendMessage} />,
		);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).toHaveBeenCalledWith("plan the week", undefined);
		expect(noticeTexts()).toEqual([]);
	});

	it("T8: setupNeeded → setup notice, composer unchanged, nothing sent", async () => {
		clip.text = "hello";
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const { container } = await mount(
			<Harness initial="draft" setupNeeded onSendMessage={onSendMessage} onQueueMessage={onQueueMessage} valueSink={sink} />,
		);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(noticeTexts()).toEqual([t("notices.pasteAndSend.setup")]);
		expect(sink.current).toBe("draft");
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).not.toHaveBeenCalled();
	});

	it("T8b: the turn ends while the menu is open → sends, not queues", async () => {
		clip.text = "go";
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const el = (streaming: boolean) => (
			<Harness
				isSending={streaming}
				isStreaming={streaming}
				onSendMessage={onSendMessage}
				onQueueMessage={onQueueMessage}
			/>
		);
		const { container, rerender } = await mount(el(true));
		const { menu } = await openMenu(textarea(container));
		await act(async () => rerender(el(false)));
		await click(item(menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).toHaveBeenCalledWith("go", undefined);
		expect(onQueueMessage).not.toHaveBeenCalled();
	});

	it("T8c: a lock that arrives while the menu is open → locked notice, composer unchanged", async () => {
		clip.text = "go";
		const onSendMessage = vi.fn(async () => undefined);
		const sink = { current: "" };
		const el = (isQueued: boolean) => (
			<Harness initial="held" isQueued={isQueued} onSendMessage={onSendMessage} valueSink={sink} />
		);
		const { container, rerender } = await mount(el(false));
		const { menu } = await openMenu(textarea(container));
		await act(async () => rerender(el(true)));
		await click(item(menu, "chat.composer.menu.pasteAndSend"));
		expect(noticeTexts()).toEqual([t("notices.pasteAndSend.locked")]);
		expect(sink.current).toBe("held");
		expect(onSendMessage).not.toHaveBeenCalled();
	});

	it("T8c: a lock that arrives while the clipboard read is pending → locked notice", async () => {
		let release: (v: string) => void = () => undefined;
		Object.defineProperty(window.navigator, "clipboard", {
			configurable: true,
			value: { readText: () => new Promise<string>((r) => (release = r)), writeText: async () => undefined },
		});
		const onSendMessage = vi.fn(async () => undefined);
		const sink = { current: "" };
		const el = (isQueued: boolean) => (
			<Harness initial="held" isQueued={isQueued} onSendMessage={onSendMessage} valueSink={sink} />
		);
		const { container, rerender } = await mount(el(false));
		const { menu } = await openMenu(textarea(container));
		await click(item(menu, "chat.composer.menu.pasteAndSend"));
		await act(async () => rerender(el(true)));
		await act(async () => {
			release("go");
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(noticeTexts()).toEqual([t("notices.pasteAndSend.locked")]);
		expect(sink.current).toBe("held");
		expect(onSendMessage).not.toHaveBeenCalled();
	});

	it("T9: empty, whitespace-only or unreadable clipboard → notice, nothing changes", async () => {
		for (const [value, key] of [
			["", "notices.pasteAndSend.noText"],
			["  \n ", "notices.pasteAndSend.noText"],
			[new Error("denied"), "notices.pasteAndSend.readFailed"],
		] as const) {
			notices.instances = [];
			clip.text = value;
			const onSendMessage = vi.fn(async () => undefined);
			const sink = { current: "" };
			const { container, unmount } = await mount(
				<Harness initial="draft" onSendMessage={onSendMessage} valueSink={sink} />,
			);
			await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
			expect(noticeTexts()).toEqual([t(key)]);
			expect(sink.current).toBe("draft");
			expect(onSendMessage).not.toHaveBeenCalled();
			unmount();
		}
	});

	it("T10: send unavailable (history restoring) → text pasted, not sent, notice", async () => {
		clip.text = "later";
		const onSendMessage = vi.fn(async () => undefined);
		const onQueueMessage = vi.fn();
		const sink = { current: "" };
		const { container } = await mount(
			<Harness isRestoringSession onSendMessage={onSendMessage} onQueueMessage={onQueueMessage} valueSink={sink} />,
		);
		await click(item((await openMenu(textarea(container))).menu, "chat.composer.menu.pasteAndSend"));
		expect(onSendMessage).not.toHaveBeenCalled();
		expect(onQueueMessage).not.toHaveBeenCalled();
		expect(sink.current).toBe("later");
		expect(noticeTexts()).toEqual([t("notices.pasteAndSend.notSent")]);
	});

	it("T11: an open picker is closed and the combined text is sent", async () => {
		clip.text = " now";
		const onSendMessage = vi.fn(async () => undefined);
		const suggestions = makeSuggestions(true);
		const { container } = await mount(
			<Harness initial="@x" suggestions={suggestions} onSendMessage={onSendMessage} />,
		);
		const ta = textarea(container);
		ta.setSelectionRange(2, 2);
		await click(item((await openMenu(ta)).menu, "chat.composer.menu.pasteAndSend"));
		expect(suggestions.mentions.close).toHaveBeenCalled();
		expect(onSendMessage).toHaveBeenCalledWith("@x now", undefined);
	});
});

describe("InputArea — Paste and send paste point (T14)", () => {
	async function sendWith(
		setup: (ta: HTMLTextAreaElement) => void,
		opts: { mac?: boolean; beforeClick?: (menu: StubMenu) => void } = {},
	): Promise<string | undefined> {
		if (opts.mac) (Platform as unknown as { isMacOS: boolean }).isMacOS = true;
		clip.text = "!";
		const onSendMessage = vi.fn(async (_text: string) => undefined);
		const { container, unmount } = await mount(
			<Harness initial="Please review" onSendMessage={onSendMessage} />,
		);
		const ta = textarea(container);
		setup(ta);
		const { menu } = await openMenu(ta);
		opts.beforeClick?.(menu);
		await click(item(menu, "chat.composer.menu.pasteAndSend"));
		unmount();
		return onSendMessage.mock.calls[0]?.[0];
	}
	/** Caret at the end, focused, then a press; then the press "selects" the word. */
	function pressThenWordSelect(press: { button: number; ctrlKey?: boolean }) {
		return (ta: HTMLTextAreaElement) => {
			ta.focus();
			ta.setSelectionRange(13, 13);
			fireEvent.mouseDown(ta, press);
			ta.setSelectionRange(7, 13);
		};
	}

	it("right press records the pre-click caret; the word the click selected is kept", async () => {
		expect(await sendWith(pressThenWordSelect({ button: 2 }))).toBe("Please review!");
	});

	it("Control-click on macOS is recorded the same way", async () => {
		expect(
			await sendWith(pressThenWordSelect({ button: 0, ctrlKey: true }), { mac: true }),
		).toBe("Please review!");
	});

	it("the menu hiding before the item's click (native menus) keeps the point", async () => {
		expect(
			await sendWith(pressThenWordSelect({ button: 2 }), {
				beforeClick: (menu) => menu.hide(),
			}),
		).toBe("Please review!");
	});

	it("a keyboard-opened menu uses the current selection", async () => {
		expect(
			await sendWith((ta) => {
				ta.focus();
				ta.setSelectionRange(7, 13);
			}),
		).toBe("Please !");
	});

	it("right press while the composer isn't the active element → appends", async () => {
		expect(
			await sendWith((ta) => {
				ta.setSelectionRange(0, 0);
				ta.blur();
				expect(ta.ownerDocument.activeElement).not.toBe(ta);
				fireEvent.mouseDown(ta, { button: 2 });
				ta.setSelectionRange(7, 13);
			}),
		).toBe("Please review!");
	});

	it("a right press with no menu, then a keydown → the next menu uses the current selection", async () => {
		expect(
			await sendWith((ta) => {
				ta.focus();
				ta.setSelectionRange(13, 13);
				fireEvent.mouseDown(ta, { button: 2 });
				fireEvent.keyDown(ta, { key: "F10", shiftKey: true });
				ta.setSelectionRange(7, 13);
			}),
		).toBe("Please !");
	});

	it("a right press with no menu, then a left press → the next menu uses the current selection", async () => {
		expect(
			await sendWith((ta) => {
				ta.focus();
				ta.setSelectionRange(13, 13);
				fireEvent.mouseDown(ta, { button: 2 });
				fireEvent.mouseDown(ta, { button: 0 });
				ta.setSelectionRange(7, 13);
			}),
		).toBe("Please !");
	});
});
