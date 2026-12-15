/**
 * [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §13 and §1
 * "Its row in the parent": the "Open helper" link on the spawn's tool call
 * (T31, T31c, T29 for the link) and the answered helper request row's
 * "Runs in helper ‹title›" line (T27c). Renders the real ToolCallBlock with
 * the panel's ports as a fake context (R2–R4); the save → load half goes
 * through the real SessionStorage.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
	Notice: class {},
}));

import { HelperLinkContext, ToolCallBlock, type HelperLinkPorts } from "../ToolCallBlock";
import type { ChatMessage, MessageContent } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";
import {
	decideHelperLinkOpen,
	deriveAskedByAnswer,
	readHelperLink,
} from "../../resolvers/helper-tab";
import { SessionStorage } from "../../services/session-storage";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const plugin = {
	app: { vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

afterEach(cleanup);

const OPTIONS = [
	{ optionId: "yes", name: "Yes", kind: "allow_once" as const },
	{ optionId: "always", name: "Always", kind: "allow_always" as const },
	{ optionId: "no", name: "No", kind: "reject_once" as const },
];

function spawn(rawOutput: unknown): ToolCall {
	return {
		type: "tool_call",
		toolCallId: "spawn-1",
		title: "Create Session",
		status: "completed",
		kind: "other",
		rawOutput: rawOutput as ToolCall["rawOutput"],
	} as ToolCall;
}

function renderWith(content: ToolCall, ports: Partial<HelperLinkPorts> = {}) {
	const full: HelperLinkPorts = {
		openHelper: vi.fn(),
		helperTitle: vi.fn(() => "Lint the docs"),
		subscribe: () => () => {},
		...ports,
	};
	const view = render(
		<HelperLinkContext.Provider value={full}>
			<ToolCallBlock content={content} plugin={plugin} />
		</HelperLinkContext.Provider>,
	);
	return { ...view, ports: full };
}

describe("readHelperLink (§13 link shape)", () => {
	it.each([
		["an object with sessionId and relationshipRecorded", { sessionId: "H1", relationshipRecorded: true }, "H1"],
		["the replayed string form (T31c)", JSON.stringify({ sessionId: "H2", relationshipRecorded: true }), "H2"],
		["relationshipRecorded missing", { sessionId: "H1" }, null],
		["relationshipRecorded not true", { sessionId: "H1", relationshipRecorded: "true" }, null],
		["a non-string sessionId", { sessionId: 7, relationshipRecorded: true }, null],
		["a string that isn't JSON", "created H1", null],
		["a JSON array", "[1,2]", null],
		["nothing", undefined, null],
	])("%s", (_name, raw, expected) => {
		expect(readHelperLink(raw)).toBe(expected);
	});
});

describe("decideHelperLinkOpen (§13 not-saved notice)", () => {
	it("opens a live helper, or a saved record; says not saved otherwise", () => {
		expect(decideHelperLinkOpen({ live: true, hasRecord: false })).toBe("open");
		expect(decideHelperLinkOpen({ live: false, hasRecord: true })).toBe("open");
		expect(decideHelperLinkOpen({ live: true, hasRecord: true })).toBe("open");
		expect(decideHelperLinkOpen({ live: false, hasRecord: false })).toBe("not_saved");
	});
});

describe("deriveAskedByAnswer (§1 row in the parent)", () => {
	it.each([
		[{ options: OPTIONS, selectedOptionId: "yes" }, "allowed"],
		[{ options: OPTIONS, selectedOptionId: "always" }, "always_allowed"],
		[{ options: OPTIONS, selectedOptionId: "no" }, "denied"],
		[{ options: OPTIONS, isCancelled: true }, "cancelled"],
		[{ options: OPTIONS }, null],
		[{ options: OPTIONS, selectedOptionId: "gone" }, null],
		[undefined, null],
	])("%j → %s", (req, expected) => {
		expect(deriveAskedByAnswer(req)).toBe(expected);
	});
});

describe('"Open helper" on the spawn tool call (T31, T31c, T29)', () => {
	it("names the helper it opens, and hides its icon from assistive tech (UX rules check)", () => {
		const { container } = renderWith(spawn({ sessionId: "H1", relationshipRecorded: true }));
		const link = container.querySelector("button.agent-client-tool-call-open-helper");
		expect(link?.getAttribute("aria-label")).toMatch(/^Open helper /);
		expect(container.querySelector(".agent-client-tool-call-open-helper-icon")?.getAttribute("aria-hidden")).toBe("true");
	});

	it("a collapsed spawn row shows the link outside the summary button; a click opens that helper", () => {
		const { container, ports } = renderWith(spawn({ sessionId: "H1", relationshipRecorded: true }));
		const summary = container.querySelector("button.agent-client-message-tool-call-summary");
		const link = container.querySelector("button.agent-client-tool-call-open-helper");
		expect(link?.textContent).toBe("Open helper");
		expect(summary?.contains(link as Node)).toBe(false);
		fireEvent.click(link as HTMLButtonElement);
		expect(ports.openHelper).toHaveBeenCalledWith("H1");
		expect(summary?.getAttribute("aria-expanded")).toBe("false");
	});

	it("a replayed spawn (string rawOutput) shows it too (T31c)", () => {
		const { container } = renderWith(spawn(JSON.stringify({ sessionId: "H2", relationshipRecorded: true })));
		expect(container.querySelector("button.agent-client-tool-call-open-helper")).not.toBeNull();
	});

	it("an expanded spawn row keeps the link next to the header, and a click doesn't collapse it", () => {
		const { container, ports } = renderWith(spawn({ sessionId: "H1", relationshipRecorded: true }));
		fireEvent.click(container.querySelector("button.agent-client-message-tool-call-summary") as HTMLElement);
		const header = container.querySelector(".agent-client-message-tool-call-header") as HTMLElement;
		const link = container.querySelector("button.agent-client-tool-call-open-helper") as HTMLButtonElement;
		expect(header.contains(link)).toBe(false);
		fireEvent.click(link);
		expect(ports.openHelper).toHaveBeenCalledWith("H1");
		expect(header.getAttribute("aria-expanded")).toBe("true");
	});

	it("other tool calls and spawns without the link shape show no link", () => {
		const { container } = renderWith(spawn({ sessionId: "H1" }));
		expect(container.querySelector(".agent-client-tool-call-open-helper")).toBeNull();
		cleanup();
		const r2 = renderWith({ ...spawn(undefined), title: "Read a file", kind: "read" } as ToolCall);
		expect(r2.container.querySelector(".agent-client-tool-call-open-helper")).toBeNull();
	});

	it("survives save → load (T31): the restored row still shows the link", async () => {
		const files = new Map<string, string>();
		const adapter = {
			exists: vi.fn(async (p: string) => files.has(p)),
			read: vi.fn(async (p: string) => {
				const v = files.get(p);
				if (v === undefined) throw new Error(`not found: ${p}`);
				return v;
			}),
			write: vi.fn(async (p: string, data: string) => {
				files.set(p, data);
			}),
			mkdir: vi.fn(),
			remove: vi.fn(),
		};
		const storage = new SessionStorage(
			{
				app: { vault: { adapter, configDir: "cfg" } },
				manifest: { id: "agent-console" },
			} as unknown as ConstructorParameters<typeof SessionStorage>[0],
			{ getSnapshot: vi.fn(), updateSettings: vi.fn() },
		);
		const message: ChatMessage = {
			id: "m1",
			role: "assistant",
			content: [spawn({ sessionId: "H1", relationshipRecorded: true })],
			timestamp: new Date(0),
		};
		await storage.saveSessionMessages("P", "kiro", [message]);
		const loaded = await storage.loadSessionMessages("P");
		const restored = loaded?.[0].content[0] as ToolCall;
		const { container, ports } = renderWith(restored);
		fireEvent.click(container.querySelector("button.agent-client-tool-call-open-helper") as HTMLButtonElement);
		expect(ports.openHelper).toHaveBeenCalledWith("H1");
	});

	it("without the panel's ports (no provider) shows no link", () => {
		const { container } = render(
			<ToolCallBlock content={spawn({ sessionId: "H1", relationshipRecorded: true })} plugin={plugin} />,
		);
		expect(container.querySelector(".agent-client-tool-call-open-helper")).toBeNull();
	});
});

describe('a helper request row in the parent (T27c "Runs in helper")', () => {
	function asked(permissionRequest: ToolCall["permissionRequest"]): ToolCall {
		return {
			type: "tool_call",
			toolCallId: "H:h1",
			title: "Helper Lint the docs wants to: Run ls",
			status: "completed",
			kind: "execute",
			askedBy: "H",
			permissionRequest,
		} as ToolCall;
	}

	it.each([
		["yes", "Allowed · Runs in helper Lint the docs"],
		["always", "Always allowed · Runs in helper Lint the docs"],
		["no", "Denied · Runs in helper Lint the docs"],
	])("answered %s: shows the answer and the helper", (optionId, text) => {
		const { container, ports } = renderWith(
			asked({ requestId: "r", options: OPTIONS, selectedOptionId: optionId, isActive: false }),
		);
		expect(container.querySelector(".agent-client-tool-call-asked-by")?.textContent).toBe(text);
		expect(ports.helperTitle).toHaveBeenCalledWith("H");
	});

	it("settled cancelled: Canceled", () => {
		const { container } = renderWith(
			asked({ requestId: "r", options: OPTIONS, isCancelled: true, isActive: false }),
		);
		expect(container.querySelector(".agent-client-tool-call-asked-by")?.textContent).toBe(
			"Canceled · Runs in helper Lint the docs",
		);
	});

	it("still waiting: the buttons, no answer line", () => {
		const { container } = renderWith(asked({ requestId: "r", options: OPTIONS, isActive: true }));
		expect(container.querySelector(".agent-client-tool-call-asked-by")).toBeNull();
		expect(container.querySelectorAll(".agent-client-message-permission-request button").length).toBe(3);
	});

	it("the parent's own answered request shows no such line", () => {
		const own = { ...asked({ requestId: "r", options: OPTIONS, selectedOptionId: "yes" }), askedBy: undefined };
		const { container } = renderWith(own as ToolCall);
		expect(container.querySelector(".agent-client-tool-call-asked-by")).toBeNull();
	});
});

describe("styles.css (every new class has a rule)", () => {
	it.each(["agent-client-tool-call-open-helper", "agent-client-tool-call-open-helper-icon", "agent-client-tool-call-asked-by", "agent-client-tool-call-row", "agent-client-tool-call-has-link"])(
		"%s",
		async (cls) => {
			const { readFileSync } = await import("node:fs");
			const { resolve } = await import("node:path");
			const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
			expect(new RegExp(`\\.${cls}(?![a-zA-Z0-9-])`).test(css)).toBe(true);
		},
	);
});
