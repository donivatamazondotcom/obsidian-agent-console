/**
 * Agent-Spawned Sessions b2, §11 — system rows on screen and in the export.
 *
 * The render half of T23: where a turn's end stamp lands with the measured
 * order of rows, a system row's muted render, a notify row's sender line, an
 * `a2ui` block in a notify that renders no buttons, and the exporter's System
 * sections.
 *
 * Spec: [[Agent-Spawned Sessions]] § 11 and T23.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

vi.mock("../shared/MarkdownRenderer", async () => {
	const React = await import("react");
	return {
		MarkdownRenderer: (props: { text: string }) =>
			React.createElement("div", { className: "test-markdown" }, props.text),
	};
});

import { MessageList } from "../MessageList";
import { localDayStore } from "../../services/local-day-store";
import type { ChatMessage, MessageContent } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";
import { ChatExporter } from "../../services/chat-exporter";

const PLUGIN = makeMessageListPlugin({
	app: { workspace: { getActiveFile: () => null } },
	settings: { displaySettings: { showEmojis: false } },
});
const VIEW = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;

beforeAll(() => {
	(window as { ResizeObserver?: unknown }).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
afterEach(() => {
	cleanup();
	localDayStore.dispose();
});

const T = Date.now() - 60_000;
const TS = new Date(T);

function user(id: string): ChatMessage {
	return {
		id,
		role: "user",
		content: [{ type: "text", text: "hi" }],
		timestamp: TS,
		sentAt: T,
		turnEndedAt: T + 2_000,
		turnEndKind: "done",
		turnMs: 2_000,
	};
}
function assistant(id: string, text = "reply", extra: MessageContent[] = []): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "text", text, arrivedAt: T + 1_000 } as MessageContent, ...extra],
		timestamp: TS,
	};
}
function anchor(id: string, ended = true): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		timestamp: TS,
		sentAt: T + 10_000,
		...(ended ? { turnEndedAt: T + 20_000, turnEndKind: "stopped" as const, turnMs: 10_000 } : {}),
	};
}
function notify(id: string, text = "please run the tests"): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: null,
				senderLabel: "Test runner",
				severity: "warning",
				text,
				notifyId: null,
			},
		],
		timestamp: TS,
	};
}
function detachRow(id: string): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "detached", text: "The parent tab stopped." }],
		timestamp: TS,
	};
}

function renderList(messages: ChatMessage[], isSending = false) {
	return render(
		<MessageList
			lastTurnEnd={null}
			messages={messages}
			isSending={isSending}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Kiro"
			plugin={PLUGIN}
			view={VIEW}
			hasActivePermission={false}
		/>,
	);
}

function stampHolders(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll(".agent-client-stamp-end")).map(
		(el) => el.closest("[data-message-id]")?.getAttribute("data-message-id") ?? "?",
	);
}

describe("end stamp placement", () => {
	it("[prompt, reply, notify, anchor, text]: under the reply and under the wake's text", () => {
		const { container } = renderList([
			user("u1"),
			assistant("a1"),
			notify("n1"),
			anchor("s1"),
			assistant("a2", "wake"),
		]);
		expect(stampHolders(container)).toEqual(["a1", "a2"]);
	});

	it("a detach row after an ended turn leaves the stamp under the reply", () => {
		const { container } = renderList([user("u1"), assistant("a1"), detachRow("d1")]);
		expect(stampHolders(container)).toEqual(["a1"]);
	});

	it("an anchor saved mid-turn shows no stamp", () => {
		const { container } = renderList([anchor("s1", false), assistant("a1", "x")]);
		expect(stampHolders(container)).toEqual([]);
	});
});

describe("system row render", () => {
	it("renders the anchor and a detach row as muted system rows with their text", () => {
		const { container } = renderList([anchor("s1"), detachRow("d1")]);
		const rows = container.querySelectorAll(".agent-client-message-system");
		expect(rows).toHaveLength(2);
		expect(rows[0].textContent).toContain("Kiro started a turn");
		expect(rows[1].textContent).toContain("The parent tab stopped.");
		expect(container.textContent).not.toContain("Unsupported content type");
	});

	it("an anchor shows its sent time like a prompt", () => {
		const { container } = renderList([anchor("s1")]);
		expect(container.querySelectorAll(".agent-client-stamp-prompt")).toHaveLength(1);
	});

	// Smoke F1: Kiro marks a routine task hand-off "warning", so the engine's
	// severity token is kept in the record but never shown.
	it("a notify row shows the sender line and its text, not the engine's severity token", () => {
		const { container } = renderList([notify("n1")]);
		const row = container.querySelector(".agent-client-message-system");
		expect(row?.textContent).toContain("Message from Test runner");
		expect(row?.textContent).toContain("please run the tests");
		expect(row?.textContent).not.toContain("warning");
		expect(row?.querySelector(".agent-client-system-notify-severity")).toBeNull();
	});

	it("a notify's text renders as markdown, never as an a2ui surface host", () => {
		const fence = "```a2ui\n{}\n```";
		const { container } = renderList([notify("n1", fence)]);
		// I422: a multi-line message starts folded; open it to read the body.
		fireEvent.click(container.querySelector("button.agent-client-notify-row-toggle") as HTMLButtonElement);
		const md = container.querySelector(".agent-client-message-system .test-markdown");
		expect(md?.textContent).toBe(fence);
		expect(container.querySelector(".agent-client-a2ui-surface")).toBeNull();
	});
});

describe("export", () => {
	it("prints a System section for each row and Message from ‹sender› for a notify", async () => {
		const created = new Map<string, string>();
		const vault = {
			getAbstractFileByPath: () => null,
			createFolder: vi.fn(),
			create: vi.fn(async (path: string, data: string) => {
				created.set(path, data);
				return { path };
			}),
			createBinary: vi.fn(),
		};
		const plugin = {
			app: {
				vault,
				metadataCache: { getFileCache: () => null },
				workspace: { getLeaf: () => ({ openFile: vi.fn() }) },
				fileManager: { getAvailablePathForAttachment: vi.fn() },
			},
			settings: {
				exportSettings: {
					defaultFolder: "Agent Console",
					filenameTemplate: "x_{date}_{time}",
					includeImages: false,
					imageLocation: "obsidian",
					imageCustomFolder: "Agent Console",
					frontmatterTag: "agent-client",
				},
			},
		} as unknown as ConstructorParameters<typeof ChatExporter>[0];
		const path = await new ChatExporter(plugin).exportToMarkdown(
			[user("u1"), assistant("a1"), notify("n1"), anchor("s1"), assistant("a2", "wake")],
			"Kiro",
			"kiro",
			"sess-1",
			TS,
			false,
			null,
		);
		const md = created.get(path) ?? "";
		expect(md.match(/^## .* - System$/gm)).toHaveLength(2);
		expect(md).toContain("Message from Test runner\n\nplease run the tests");
		expect(md).toContain("Kiro started a turn");
	});
});

describe("§4 notify sender (step 4c)", () => {
	async function senderPlugin(holder: { reveal: () => void } | null) {
		return makeMessageListPlugin({
			app: { workspace: { getActiveFile: () => null } },
			settings: { displaySettings: { showEmojis: false } },
			viewRegistry: { findSessionHolder: vi.fn(() => holder) },
		});
	}
	function senderRow(callerSessionId: string | null): ChatMessage {
		return {
			id: "n1",
			role: "system",
			content: [
				{
					type: "session_notification",
					callerSessionId,
					senderLabel: "Lint helper",
					severity: null,
					text: "done",
					notifyId: null,
				},
			],
			timestamp: TS,
		};
	}
	function renderWith(plugin: ReturnType<typeof makeMessageListPlugin>, m: ChatMessage) {
		return render(
			<MessageList
				lastTurnEnd={null}
				messages={[m]}
				isSending={false}
				lazyState="ready"
				isRestoringSession={false}
				agentLabel="Kiro"
				plugin={plugin}
				view={VIEW}
				hasActivePermission={false}
			/>,
		);
	}

	// I422: the sender name is plain text inside the row; a separate
	// "go to the helper's tab" icon button does the switch.
	it("a sender with a caller ID gets a native go button that switches to the holder's tab", async () => {
		const reveal = vi.fn();
		const plugin = await senderPlugin({ reveal });
		const { container } = renderWith(plugin, senderRow("helper-1"));
		expect(container.querySelector(".agent-client-system-notify-sender")?.textContent).toBe("Lint helper");
		const button = container.querySelector("button.agent-client-notify-row-go");
		expect(button?.getAttribute("aria-label")).toBe("Open the Lint helper tab");
		(button as HTMLButtonElement).click();
		expect(reveal).toHaveBeenCalledTimes(1);
	});

	it("a click when no tab holds the sender shows the notice", async () => {
		const { Notice } = await import("obsidian");
		const notices = (Notice as unknown as { instances: Array<{ message: unknown }> }).instances;
		notices.length = 0;
		const plugin = await senderPlugin(null);
		const { container } = renderWith(plugin, senderRow("helper-1"));
		(container.querySelector("button.agent-client-notify-row-go") as HTMLButtonElement).click();
		expect(notices.map((n) => n.message)).toEqual(["[Agent Console] That chat isn't open in a tab."]);
	});

	it("a sender with no caller ID is plain text, with no go button", async () => {
		const plugin = await senderPlugin(null);
		const { container } = renderWith(plugin, senderRow(null));
		expect(container.querySelector("button.agent-client-notify-row-go")).toBeNull();
		expect(container.querySelector(".agent-client-system-notify-head")?.textContent).toContain(
			"Message from Lint helper",
		);
	});
});
