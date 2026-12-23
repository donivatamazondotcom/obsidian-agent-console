/**
 * I527: the read-only sub-agent composer button – label, inert vs active
 * Stop, and the hint as its description. Real InputArea; harness from
 * InputArea.attach.test.tsx.
 */
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import * as React from "react";

vi.mock("../../utils/file-path", () => ({
	getFilePathForFile: (file: File) =>
		(file as File & { __path?: string }).__path ?? "",
}));

import { InputArea, type InputAreaProps } from "../InputArea";
import { en } from "../../i18n/en";
import type AgentClientPlugin from "../../plugin";
import type { IChatViewHost } from "../view-host";
import type { UseSuggestionsReturn } from "../../hooks/useSuggestions";
import type { AttachedFile } from "../../types/chat";


beforeAll(() => {
	class IO {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver =
		IO;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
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

type HarnessProps = Partial<InputAreaProps> & {
	initialFiles?: AttachedFile[];
	onList?: (files: AttachedFile[]) => void;
};

/** Holds the attachment list like ChatPanel does; reports every change. */
function Harness({ initialFiles = [], onList, ...overrides }: HarnessProps) {
	const [files, setFiles] = React.useState<AttachedFile[]>(initialFiles);
	const onChange = React.useCallback(
		(next: AttachedFile[]) => {
			setFiles(next);
			onList?.(next);
		},
		[onList],
	);
	return (
		<InputArea
			isSending={false}
			isSessionReady={true}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Claude Code"
			availableCommands={[]}
			restoredMessage={null}
			suggestions={closedSuggestions()}
			plugin={makePlugin()}
			view={{} as IChatViewHost}
			onSendMessage={vi.fn(async () => undefined)}
			onStopGeneration={vi.fn(async () => undefined)}
			onRestoredMessageConsumed={() => undefined}
			supportsImages={true}
			imageCapabilityKnown={true}
			agentId="claude-code-acp"
			inputValue=""
			onInputChange={() => undefined}
			errorInfo={null}
			onClearError={() => undefined}
			agentUpdateNotification={null}
			onClearAgentUpdate={() => undefined}
			messages={[]}
			isActive={true}
			showAttachButton={true}
			{...overrides}
			attachedFiles={overrides.attachedFiles ?? files}
			onAttachedFilesChange={overrides.onAttachedFilesChange ?? onChange}
		/>
	);
}


// ---- I527: the read-only composer button ----------------------------------

const HINT = "This sub-agent can't take messages. Stop ends it.";

function button(c: HTMLElement): HTMLButtonElement {
	const b = c.querySelector(".agent-client-chat-send-button");
	expect(b).not.toBeNull();
	return b as HTMLButtonElement;
}
function describedText(c: HTMLElement, b: HTMLElement): string | null {
	const id = b.getAttribute("aria-describedby");
	if (!id) return null;
	const el = c.ownerDocument.getElementById(id);
	// The copy is for the description only; browse mode reads the placeholder.
	expect(el?.getAttribute("aria-hidden")).toBe("true");
	return el?.textContent ?? null;
}

describe("I527 read-only composer button", () => {
	it("an active Stop is named Stop sub-agent, stops, and is described by the hint", () => {
		const onStop = vi.fn(async () => undefined);
		const { container } = render(
			<Harness readOnlyHint={HINT} readOnlyStop="active" isSending={true} onStopGeneration={onStop} />,
		);
		const b = button(container);
		expect(b.getAttribute("aria-label")).toBe("Stop sub-agent");
		expect(container.querySelector("textarea")?.getAttribute("placeholder")).toBe(HINT);
		expect(b.disabled).toBe(false);
		expect(b.getAttribute("aria-disabled")).toBeNull();
		expect(describedText(container, b)).toBe(HINT);
		fireEvent.click(b);
		expect(onStop).toHaveBeenCalledTimes(1);
	});

	it.each(["disabled", "none"] as const)(
		"Stop %s while sending is focusable, inert and says Stop isn't available",
		(stop) => {
			const onStop = vi.fn(async () => undefined);
			const { container } = render(
				<Harness readOnlyHint={HINT} readOnlyStop={stop} isSending={true} onStopGeneration={onStop} />,
			);
			const b = button(container);
			expect(b.getAttribute("aria-label")).toBe("Stop isn't available for this sub-agent");
			expect(b.hasAttribute("disabled")).toBe(false);
			expect(b.getAttribute("aria-disabled")).toBe("true");
			b.focus();
			expect(b.ownerDocument.activeElement).toBe(b);
			fireEvent.click(b);
			expect(onStop).not.toHaveBeenCalled();
			expect(describedText(container, b)).toBe(HINT);
		},
	);

	it("not sending (a restored tab, idle) says it can't send, not Send to connect", () => {
		const onSend = vi.fn(async () => undefined);
		const { container } = render(
			<Harness
				readOnlyHint="This sub-agent isn't running here. It can't take messages."
				lazyState="idle"
				isSessionReady={false}
				onSendMessage={onSend}
			/>,
		);
		const b = button(container);
		expect(b.getAttribute("aria-label")).toBe("Can't send in a sub-agent tab");
		expect(b.getAttribute("aria-disabled")).toBe("true");
		expect(b.hasAttribute("disabled")).toBe(false);
		fireEvent.click(b);
		expect(onSend).not.toHaveBeenCalled();
		expect(describedText(container, b)).toBe("This sub-agent isn't running here. It can't take messages.");
	});

	it("a writable tab keeps Stop generation, native disabled and no description", () => {
		const sending = render(<Harness isSending={true} />);
		const s = button(sending.container);
		expect(s.getAttribute("aria-label")).toBe("Stop generation");
		expect(s.getAttribute("aria-describedby")).toBeNull();
		expect(sending.container.querySelector(".agent-client-visually-hidden")).toBeNull();
		cleanup();
		const empty = render(<Harness />);
		const e = button(empty.container);
		expect(e.disabled).toBe(true);
		expect(e.getAttribute("aria-disabled")).toBeNull();
	});
	it("the can't-stop hint claims no state (true for Working and Needs approval)", () => {
		expect(en["chat.readOnlyTab.workingNoStop"]).not.toMatch(/is working/);
	});
});
