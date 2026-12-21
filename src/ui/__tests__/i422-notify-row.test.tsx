/**
 * I422: helper results in the parent chat.
 *
 * T3 the folded notify row, T4 the folded anchor and its end stamp, T5 the
 * session-name pass in assistant text, T5b names freeze at render, T6 names
 * after a restart (from the transcript's own notify rows).
 *
 * The real MarkdownRenderer component runs; only Obsidian's render call is
 * replaced by a tiny converter (the declared Obsidian stub boundary).
 *
 * Spec: [[I422 spec – helper results in the parent chat]] Test cases.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import { MarkdownRenderer as ObsidianMarkdownRenderer } from "obsidian";

import { MessageList } from "../MessageList";
import { HelperLinkContext, type HelperLinkPorts } from "../ToolCallBlock";
import { MessageBubble, NotifyRowScrollContext, SessionNameContext } from "../MessageBubble";
import { localDayStore } from "../../services/local-day-store";
import { createSessionNameResolver } from "../../resolvers/notify-row";
import type { ChatMessage } from "../../types/chat";
import type { IChatViewHost } from "../view-host";
import { makeMessageListPlugin } from "../../__test_stubs__/message-list-plugin";

/** Enough markdown for these tests: headings, fences, inline code, links. */
function miniMarkdown(text: string, el: HTMLElement): void {
	const inline = (s: string) =>
		s
			.replace(/`([^`]+)`/g, "<code>$1</code>")
			.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" class="external-link">$1</a>');
	const out: string[] = [];
	const lines = text.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (line.startsWith("```")) {
			const body: string[] = [];
			while (++i < lines.length && !lines[i].startsWith("```")) body.push(lines[i]);
			out.push(`<pre><code>${body.join("\n")}</code></pre>`);
			continue;
		}
		const h = /^(#{1,6})\s+(.*)$/.exec(line);
		if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
		else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
	}
	el.innerHTML = out.join("");
}

const reveal = vi.fn();
const holders = new Map<string, { label: string; reveal: () => void }>();
const PLUGIN = makeMessageListPlugin({
	app: { workspace: { getActiveFile: () => null }, vault: { adapter: {} }, metadataCache: null },
	settings: { displaySettings: { showEmojis: false }, windowsWslMode: false },
	viewRegistry: { findSessionHolder: (id: string) => holders.get(id) ?? null },
} as never);
const VIEW = { registerDomEvent: vi.fn() } as unknown as IChatViewHost;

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
			miniMarkdown(text, el);
		},
	);
	holders.clear();
	reveal.mockReset();
});
afterEach(() => {
	cleanup();
	localDayStore.dispose();
	vi.mocked(ObsidianMarkdownRenderer.render).mockReset();
});

const T = Date.now() - 60_000;
const TS = new Date(T);
const HELPER = "sess_495c9bc6-3b95-44b3-bcf8-107443ed390f";
const LONG = "## marked v15\n\n- **Bottom line:** fast\n- [docs](https://marked.js.org)";

function notify(id: string, text: string, caller: string | null = HELPER, label = "Parser research: marked"): ChatMessage {
	return {
		id,
		role: "system",
		content: [
			{
				type: "session_notification",
				callerSessionId: caller,
				senderLabel: label,
				severity: "warning",
				text,
				notifyId: null,
			},
		],
		timestamp: TS,
	};
}
function anchor(id: string, ended = false): ChatMessage {
	return {
		id,
		role: "system",
		content: [{ type: "system_note", noteKind: "engine_turn", text: "Kiro started a turn" }],
		timestamp: TS,
		sentAt: T + 10_000,
		...(ended ? { turnEndedAt: T + 20_000, turnEndKind: "done" as const, turnMs: 10_000 } : {}),
	};
}
function assistant(id: string, text: string): ChatMessage {
	return { id, role: "assistant", content: [{ type: "text", text, arrivedAt: T + 11_000 }], timestamp: TS };
}

function renderList(messages: ChatMessage[]) {
	return render(
		<MessageList
			lastTurnEnd={null}
			messages={messages}
			isSending={false}
			isUserSending={false}
			lazyState="ready"
			isRestoringSession={false}
			agentLabel="Kiro"
			plugin={PLUGIN}
			view={VIEW}
			hasActivePermission={false}
		/>,
	);
}

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

const toggleOf = (c: HTMLElement) =>
	c.querySelector<HTMLButtonElement>("button.agent-client-notify-row-toggle");

describe("T3 the folded notify row", () => {
	it("starts folded: chevron, sender, excerpt, aria-expanded false and no aria-controls", async () => {
		const { container } = renderList([notify("n1", LONG)]);
		await flush();
		const toggle = toggleOf(container);
		expect(toggle).not.toBeNull();
		expect(toggle?.getAttribute("aria-expanded")).toBe("false");
		expect(toggle?.hasAttribute("aria-controls")).toBe(false);
		// I433: the toggle is stretched behind the text layer; it is named by it.
		const textId = toggle?.getAttribute("aria-labelledby");
		const text = textId ? container.ownerDocument.getElementById(textId) : null;
		expect(text?.textContent).toContain("Message from Parser research: marked");
		expect(text?.querySelector(".agent-client-notify-row-excerpt")?.textContent).toBe("marked v15");
		expect(container.querySelector(".agent-client-notify-row-chevron")?.getAttribute("aria-hidden")).toBe("true");
		expect(container.querySelector(".agent-client-notify-row-body")).toBeNull();
		expect(container.textContent).not.toContain("Bottom line");
	});

	it("opens on click (Enter and Space activate the native button) and shows the markdown body", async () => {
		const { container } = renderList([notify("n1", LONG)]);
		const toggle = toggleOf(container)!;
		expect(toggle.tagName).toBe("BUTTON");
		fireEvent.click(toggle);
		await flush();
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		const body = container.querySelector(".agent-client-notify-row-body");
		expect(body).not.toBeNull();
		expect(toggle.getAttribute("aria-controls")).toBe(body?.id);
		expect(body?.querySelector("h2")?.textContent).toBe("marked v15");
		expect(body?.querySelector(".agent-client-markdown-text-renderer")).not.toBeNull();
		expect(container.querySelector(".agent-client-notify-row-excerpt")).toBeNull();
		fireEvent.click(toggle);
		await flush();
		expect(container.querySelector(".agent-client-notify-row-body")).toBeNull();
	});

	it("the toggle and the sender link are separate focus stops; the link reveals the holder (I433)", async () => {
		holders.set(HELPER, { label: "marked", reveal });
		const { container } = renderList([notify("n1", LONG)]);
		const link = container.querySelector<HTMLButtonElement>("button.agent-client-notify-row-sender-link");
		expect(link?.textContent).toBe("Parser research: marked");
		expect(container.querySelector(".agent-client-notify-row-go")).toBeNull();
		expect(toggleOf(container)?.contains(link!)).toBe(false);
		fireEvent.click(link!);
		expect(reveal).toHaveBeenCalledTimes(1);
		expect(toggleOf(container)?.getAttribute("aria-expanded")).toBe("false");
	});

	it("no sender link without a caller ID", () => {
		const { container } = renderList([notify("n1", LONG, null, "another session")]);
		expect(container.querySelector(".agent-client-notify-row-sender-link")).toBeNull();
		expect(container.textContent).toContain("Message from another session");
	});

	it("a one-paragraph message renders in full with no toggle, in the muted class", async () => {
		const para = "x ".repeat(150).trim();
		const { container } = renderList([notify("n1", para)]);
		await flush();
		expect(toggleOf(container)).toBeNull();
		const plain = container.querySelector(".agent-client-notify-row-plain");
		expect(plain?.textContent).toContain(para);
	});

	it("a one-line message with a link renders a clickable link", async () => {
		const { container } = renderList([notify("n1", "DONE, see [the report](https://x.test/r)")]);
		await flush();
		const a = container.querySelector(".agent-client-notify-row-plain a");
		expect(a?.getAttribute("href")).toBe("https://x.test/r");
	});

	it("a one-line heading renders inside the plain row (CSS sets its size to the row's)", async () => {
		const { container } = renderList([notify("n1", "# All done")]);
		await flush();
		expect(container.querySelector(".agent-client-notify-row-plain h1")?.textContent).toBe("All done");
	});

	it("the opened body and the plain row both sit under the muted notify scope", async () => {
		const { container } = renderList([notify("n1", LONG), notify("n2", "DONE")]);
		fireEvent.click(toggleOf(container)!);
		await flush();
		const scopes = container.querySelectorAll(
			".agent-client-system-notify .agent-client-notify-row-body .agent-client-markdown-text-renderer, " +
				".agent-client-system-notify .agent-client-notify-row-plain .agent-client-markdown-text-renderer",
		);
		expect(scopes).toHaveLength(2);
	});

	it("an empty message shows only the sender line", () => {
		const { container } = renderList([notify("n1", "")]);
		expect(toggleOf(container)).toBeNull();
		expect(container.querySelector(".agent-client-notify-row-plain")).toBeNull();
		expect(container.textContent).toContain("Message from Parser research: marked");
	});
});

describe("T4 the folded anchor", () => {
	it("a folded anchor renders no text and no prompt stamp; the notify row shows its time", () => {
		const { container } = renderList([notify("n1", LONG), anchor("s1"), assistant("a1", "ok")]);
		const anchorRow = container.querySelector('[data-message-id="s1"]');
		expect(anchorRow?.classList.contains("agent-client-message-row-folded")).toBe(true);
		expect(anchorRow?.textContent).toBe("");
		expect(container.querySelectorAll(".agent-client-stamp-prompt")).toHaveLength(0);
		const time = container.querySelector('[data-message-id="n1"] .agent-client-notify-row-time');
		expect(time?.getAttribute("aria-label")).toMatch(/^Kiro started a turn at /);
		// I433: the time sits outside the toggle's positioning box.
		expect(time?.closest(".agent-client-notify-row-main")).toBeNull();
	});

	it("an anchor not right after a notify stays its own row", () => {
		const { container } = renderList([notify("n1", LONG), assistant("a0", "x"), anchor("s1")]);
		expect(container.querySelector('[data-message-id="s1"]')?.textContent).toContain("Kiro started a turn");
		expect(container.querySelector(".agent-client-notify-row-time")).toBeNull();
	});

	it("when the folded anchor carries its turn's end stamp, the stamp renders under the notify row", () => {
		const { container } = renderList([notify("n1", LONG), anchor("s1", true)]);
		const stamps = Array.from(container.querySelectorAll(".agent-client-stamp-end")).map(
			(el) => el.closest("[data-message-id]")?.getAttribute("data-message-id"),
		);
		expect(stamps).toEqual(["n1"]);
	});
});

function bubble(message: ChatMessage, resolve: ((token: string) => { id: string; name: string } | null) | null, a2ui = true) {
	const a2uiCtx = {
		answers: new Map<string, string>(),
		latestSurfaceId: null,
		isFirstDefinition: () => true,
		onActivate: () => {},
	};
	return (
		<SessionNameContext.Provider value={resolve}>
			<MessageBubble
				message={message}
				plugin={PLUGIN}
				a2ui={a2ui ? (a2uiCtx as never) : undefined}
			/>
		</SessionNameContext.Provider>
	);
}

describe("T5 the session-name pass", () => {
	const resolve = (token: string) =>
		token === "sess_495c9bc6" ? { id: HELPER, name: "Parser research: marked" } : null;

	it("a known code span becomes a link with the name and the ID in its tooltip", async () => {
		const { container } = render(bubble(assistant("a1", "Waiting on `sess_495c9bc6` and `sess_deadbeef`."), resolve));
		await flush();
		const link = container.querySelector<HTMLAnchorElement>("a.agent-client-session-ref");
		expect(link?.textContent).toBe("Parser research: marked");
		expect(link?.getAttribute("aria-label")).toContain(HELPER);
		expect(container.querySelector("code")?.textContent).toBe("sess_deadbeef");
	});

	it("a left click reveals the holder and doesn't navigate; a middle click does nothing", async () => {
		holders.set(HELPER, { label: "marked", reveal });
		const { container } = render(bubble(assistant("a1", "See `sess_495c9bc6`."), resolve));
		await flush();
		const link = container.querySelector<HTMLAnchorElement>("a.agent-client-session-ref")!;
		const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
		link.dispatchEvent(click);
		expect(click.defaultPrevented).toBe(true);
		expect(reveal).toHaveBeenCalledTimes(1);
		const middle = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
		link.dispatchEvent(middle);
		expect(middle.defaultPrevented).toBe(true);
		expect(reveal).toHaveBeenCalledTimes(1);
	});

	it("a closed helper's link says the chat isn't open in a tab", async () => {
		const { Notice } = await import("obsidian");
		const notices = (Notice as unknown as { instances: Array<{ message: unknown }> }).instances;
		notices.length = 0;
		const { container } = render(bubble(assistant("a1", "See `sess_495c9bc6`."), resolve));
		await flush();
		fireEvent.click(container.querySelector("a.agent-client-session-ref")!);
		expect(reveal).not.toHaveBeenCalled();
		expect(notices.map((n) => n.message)).toEqual(["[Agent Console] That chat isn't open in a tab."]);
	});

	it("code in a fenced block is left alone", async () => {
		const { container } = render(bubble(assistant("a1", "```\nsess_495c9bc6\n```"), resolve));
		await flush();
		expect(container.querySelector("a.agent-client-session-ref")).toBeNull();
		expect(container.querySelector("pre code")?.textContent).toBe("sess_495c9bc6");
	});

	it("the bare assistant path (no a2ui context) gets the pass too", async () => {
		const { container } = render(bubble(assistant("a1", "`sess_495c9bc6`"), resolve, false));
		await flush();
		expect(container.querySelector("a.agent-client-session-ref")).not.toBeNull();
	});

	it("user text and a notify body get no pass", async () => {
		const userMsg: ChatMessage = { id: "u1", role: "user", content: [{ type: "text", text: "`sess_495c9bc6`" }], timestamp: TS };
		const { container } = render(
			<>
				{bubble(userMsg, resolve)}
				{bubble(notify("n1", "`sess_495c9bc6` done"), resolve)}
			</>,
		);
		await flush();
		expect(container.querySelector("a.agent-client-session-ref")).toBeNull();
	});
});

describe("T5b names freeze at render", () => {
	it("an ID that becomes known after its message rendered stays raw until remount", async () => {
		let known = false;
		const resolve = (token: string) =>
			known && token === "sess_495c9bc6" ? { id: HELPER, name: "marked" } : null;
		const msg = assistant("a1", "`sess_495c9bc6`");
		const { container, rerender, unmount } = render(bubble(msg, resolve));
		await flush();
		known = true;
		rerender(bubble(msg, resolve));
		await flush();
		expect(container.querySelector("a.agent-client-session-ref")).toBeNull();
		unmount();
		const again = render(bubble(msg, resolve));
		await flush();
		expect(again.container.querySelector("a.agent-client-session-ref")?.textContent).toBe("marked");
	});
});

describe("T6 names after restart", () => {
	it("with no linked helpers and no tab, a notify row in the transcript still names its sender", () => {
		const messages = [notify("n1", "done", HELPER, "Parser research: marked"), assistant("a1", "x")];
		const resolve = createSessionNameResolver({
			linkedHelperIds: () => [],
			messages: () => messages,
			tabLabel: () => null,
			titleRule: (id) => id.slice(0, 8),
		});
		expect(resolve("sess_495c9bc6")).toEqual({ id: HELPER, name: "Parser research: marked" });
	});

	it("the tab label and the title rule come before the notify row's label", () => {
		const messages = [notify("n1", "done", HELPER, "Old label")];
		const base = { linkedHelperIds: () => [HELPER], messages: () => messages };
		expect(
			createSessionNameResolver({ ...base, tabLabel: () => "Tab", titleRule: () => "Rule" })("sess_495c9bc6")?.name,
		).toBe("Tab");
		expect(
			createSessionNameResolver({ ...base, tabLabel: () => null, titleRule: () => "Rule" })("sess_495c9bc6")?.name,
		).toBe("Rule");
	});

	it("a linked helper nothing names stays raw", () => {
		const resolve = createSessionNameResolver({
			linkedHelperIds: () => [HELPER],
			messages: () => [],
			tabLabel: () => null,
			titleRule: (id) => id.slice(0, 8),
		});
		expect(resolve("sess_495c9bc6")).toBeNull();
	});
});

describe("T3c opening a row runs the pinned jump through the real wiring", () => {
	function renderWithPorts(messages: ChatMessage[], pinned: boolean) {
		const calls: Array<{ inRow: string | null; bodyRendered: boolean }> = [];
		const ports = {
			isPinned: () => pinned,
			jumpToElement: (el: HTMLElement) =>
				calls.push({
					inRow: el.closest("[data-message-id]")?.getAttribute("data-message-id") ?? null,
					bodyRendered: el.querySelector(".agent-client-notify-row-body h2") !== null,
				}),
		};
		const rows = messages.map((m) => (
			<div key={m.id} data-message-id={m.id}>
				<MessageBubble message={m} plugin={PLUGIN} />
			</div>
		));
		const view = render(<NotifyRowScrollContext.Provider value={ports}>{rows}</NotifyRowScrollContext.Provider>);
		return { ...view, calls };
	}

	it("pinned: one jump at the row, after the opened body rendered; again on each reopen", async () => {
		const { container, calls } = renderWithPorts([notify("n1", LONG)], true);
		const toggle = toggleOf(container)!;
		fireEvent.click(toggle);
		await flush();
		expect(calls).toEqual([{ inRow: "n1", bodyRendered: true }]);
		fireEvent.click(toggle);
		await flush();
		fireEvent.click(toggle);
		await flush();
		expect(calls).toHaveLength(2);
	});

	it("unpinned: no jump", async () => {
		const { container, calls } = renderWithPorts([notify("n1", LONG)], false);
		fireEvent.click(toggleOf(container)!);
		await flush();
		expect(calls).toEqual([]);
	});

	it("the plain row and the folded excerpt never jump", async () => {
		const { calls } = renderWithPorts([notify("n1", "DONE"), notify("n2", LONG)], true);
		await flush();
		expect(calls).toEqual([]);
	});
});

describe("T5c a session ID inside a markdown link", () => {
	it("stays code inside the outer link (no nested links)", async () => {
		const resolve = () => ({ id: HELPER, name: "marked" });
		const { container } = render(bubble(assistant("a1", "[`sess_495c9bc6`](https://x.test)"), resolve));
		await flush();
		expect(container.querySelector("a.agent-client-session-ref")).toBeNull();
		expect(container.querySelector("a code")?.textContent).toBe("sess_495c9bc6");
	});
});

describe("T6b the name resolver follows the transcript", () => {
	it("a new transcript array refreshes the names its notify rows give", () => {
		let current: ChatMessage[] = [notify("n1", "done", HELPER, "Old")];
		const resolve = createSessionNameResolver({
			linkedHelperIds: () => [],
			messages: () => current,
			tabLabel: () => null,
			titleRule: () => null,
		});
		expect(resolve("sess_495c9bc6")?.name).toBe("Old");
		expect(resolve("sess_495c9bc6")?.name).toBe("Old");
		current = [notify("n1", "done", HELPER, "New")];
		expect(resolve("sess_495c9bc6")?.name).toBe("New");
	});
});

describe("I420 part 1 §4: the panel's open-or-reveal port", () => {
	const resolve = (token: string) =>
		token === "sess_495c9bc6" ? { id: HELPER, name: "Parser research: marked" } : null;
	const ports = (open: (id: string) => void): HelperLinkPorts => ({
		openHelper: vi.fn(),
		helperTitle: (id) => id,
		subscribe: () => () => {},
		revealOrOpenSession: open,
	});

	it("a session-name link in a reply runs the port, not the reveal-only path", async () => {
		const open = vi.fn();
		const { container } = render(
			<HelperLinkContext.Provider value={ports(open)}>{bubble(assistant("a1", "See `sess_495c9bc6`."), resolve)}</HelperLinkContext.Provider>,
		);
		await flush();
		fireEvent.click(container.querySelector("a.agent-client-session-ref")!);
		expect(open).toHaveBeenCalledWith(HELPER);
		expect(reveal).not.toHaveBeenCalled();
	});

	it("a closed sender with no saved record stays plain text with the port present", () => {
		const p = { ...ports(vi.fn()), canOpenSession: () => false };
		const { container } = render(
			<HelperLinkContext.Provider value={p}>
				<MessageList
					lastTurnEnd={null}
					messages={[notify("n1", LONG)]}
					isSending={false}
					isUserSending={false}
					lazyState="ready"
					isRestoringSession={false}
					agentLabel="Kiro"
					plugin={PLUGIN}
					view={VIEW}
					hasActivePermission={false}
				/>
			</HelperLinkContext.Provider>,
		);
		expect(container.querySelector("button.agent-client-notify-row-sender-link")).toBeNull();
		expect(container.querySelector("span.agent-client-system-notify-sender")).not.toBeNull();
	});

	it("a saved record deleted while the sender is closed stops linking (I420 review r4 L1)", () => {
		let hasRecord = true;
		const listeners = new Set<() => void>();
		const p: HelperLinkPorts = {
			...ports(vi.fn()),
			subscribe: (l) => {
				listeners.add(l);
				return () => listeners.delete(l);
			},
			canOpenSession: () => hasRecord,
		};
		const { container } = render(
			<HelperLinkContext.Provider value={p}>
				<MessageList
					lastTurnEnd={null}
					messages={[notify("n1", LONG)]}
					isSending={false}
					isUserSending={false}
					lazyState="ready"
					isRestoringSession={false}
					agentLabel="Kiro"
					plugin={PLUGIN}
					view={VIEW}
					hasActivePermission={false}
				/>
			</HelperLinkContext.Provider>,
		);
		expect(container.querySelector("button.agent-client-notify-row-sender-link")).not.toBeNull();
		act(() => {
			hasRecord = false;
			for (const l of listeners) l();
		});
		expect(container.querySelector("button.agent-client-notify-row-sender-link")).toBeNull();
	});

	it("a closed sender with a saved record links, and its click runs the port (merged with I433)", () => {
		const open = vi.fn();
		const p = { ...ports(open), canOpenSession: (id: string) => id === HELPER };
		const { container } = render(
			<HelperLinkContext.Provider value={p}>
				<MessageList
					lastTurnEnd={null}
					messages={[notify("n1", LONG)]}
					isSending={false}
					isUserSending={false}
					lazyState="ready"
					isRestoringSession={false}
					agentLabel="Kiro"
					plugin={PLUGIN}
					view={VIEW}
					hasActivePermission={false}
				/>
			</HelperLinkContext.Provider>,
		);
		const link = container.querySelector<HTMLButtonElement>("button.agent-client-notify-row-sender-link");
		expect(link).not.toBeNull();
		fireEvent.click(link!);
		expect(open).toHaveBeenCalledWith(HELPER);
	});
});
