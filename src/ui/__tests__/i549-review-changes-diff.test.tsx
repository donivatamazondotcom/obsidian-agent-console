/**
 * I549: Kiro V3's end-of-turn "Review changes" card shows the changes it
 * asks about, and every diff marks changed lines with − / + (not color
 * alone).
 *
 * Seams (R2): the real path a row takes. Edit rows go through
 * `applySingleUpdate`; the review ask goes through `PermissionManager.request`
 * (as AcpClient wires it) whose emitted rows go through `applySingleUpdate`;
 * the row renders in `<ToolCallBlock>`, the component MessageBubble mounts.
 * Only the Obsidian module is stubbed (R4). Outcomes asserted (R3): rendered
 * text, attributes and row state; the probe's text is written out (R5).
 * Fixtures: `../../acp/__tests__/i549-fixtures.ts` (probe, nightly.12).
 *
 * Spec: [[I549 Accept or Reject changes card shows no diff]].
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {
		getBasePath() {
			return "/vault";
		}
	},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import { PermissionManager } from "../../acp/permission-handler";
import { readTurnApprovalFiles } from "../../acp/kiro-session-parsers";
import { applySingleUpdate, applyTurnEnd } from "../../services/message-state";
import type { ChatMessage, MessageContent } from "../../types/chat";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";
import { FileSystemAdapter } from "obsidian";
import {
	EDIT,
	HELLO,
	NOTES,
	REVIEW_ID,
	WRITE,
	editUpdates,
	reviewRequest,
} from "../../acp/__tests__/i549-fixtures";

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const plugin = {
	app: { vault: { adapter: new FileSystemAdapter() }, workspace: { openLinkText: vi.fn() } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

afterEach(cleanup);

/** A transcript fed the probed turn, then the review ask through the manager. */
function runTurn(opts: { autoAllow?: boolean; files?: unknown; edits?: SessionUpdate[] } = {}) {
	let messages: ChatMessage[] = [];
	const index = new Map<string, number>();
	const apply = (u: SessionUpdate) => {
		messages = applySingleUpdate(messages, u, index);
	};
	for (const u of opts.edits ?? editUpdates()) apply(u);
	const manager = new PermissionManager({ onSessionUpdate: apply }, () => opts.autoAllow ?? false);
	const answer = manager.request(reviewRequest(opts.files));
	return {
		manager,
		answer,
		get messages() {
			return messages;
		},
		setMessages(m: ChatMessage[]) {
			messages = m;
		},
	};
}

function findRow(messages: ChatMessage[], id: string): ToolCall {
	for (const m of messages) {
		for (const c of m.content) if (c.type === "tool_call" && c.toolCallId === id) return c;
	}
	throw new Error(`no row ${id}`);
}

function renderRow(row: ToolCall) {
	return render(<ToolCallBlock content={row} plugin={plugin} />);
}

describe("I549 T1: the waiting Review changes card shows both files' diffs", () => {
	it("renders the removed and added lines, the new file, both paths and the buttons", () => {
		const turn = runTurn();
		const view = renderRow(findRow(turn.messages, REVIEW_ID));
		const text = view.container.textContent ?? "";
		expect(text).toContain("color: red");
		expect(text).toContain("color: blue");
		expect(text).toContain("hello");
		expect(text).toContain("notes.txt");
		expect(text).toContain("hello.txt");
		expect(text).toContain("Accept changes");
		expect(text).toContain("Reject changes");
		expect(view.container.querySelectorAll(".agent-client-tool-call-diff")).toHaveLength(2);
	});
});

describe("I549 T2: readTurnApprovalFiles", () => {
	it("reads the probed request's two files", () => {
		expect(readTurnApprovalFiles(reviewRequest())).toEqual([
			{ path: NOTES, toolCallId: EDIT },
			{ path: HELLO, toolCallId: WRITE },
		]);
	});

	it("is null for a per-tool ask and for a request without _meta", () => {
		const tool = { ...reviewRequest(), _meta: { kiro: { askKind: "tool_call_approval", files: [{ path: NOTES }] } } };
		expect(readTurnApprovalFiles(tool)).toBeNull();
		const bare = { ...reviewRequest() } as Record<string, unknown>;
		delete bare._meta;
		expect(readTurnApprovalFiles(bare)).toBeNull();
	});

	it("keeps only well-formed entries", () => {
		expect(readTurnApprovalFiles(reviewRequest("nope"))).toEqual([]);
		expect(
			readTurnApprovalFiles(reviewRequest([{ toolCallId: EDIT }, { path: 3 }, { path: NOTES, toolCallId: 7 }, null])),
		).toEqual([{ path: NOTES }]);
	});
});

describe("I549 T3: after Reject, the card keeps its diffs and reads completed", () => {
	it("shows no buttons, keeps the diffs, and the turn end doesn't close it as interrupted", async () => {
		const turn = runTurn();
		const prompt: ChatMessage = { id: "p1", role: "user", content: [{ type: "text", text: "go" }], timestamp: new Date(0) };
		turn.setMessages([prompt, ...turn.messages]);
		const requestId = findRow(turn.messages, REVIEW_ID).permissionRequest!.requestId;
		turn.manager.respond(requestId, "reject");
		await turn.answer;
		// Reject: Kiro ends the turn `cancelled`, which the hook writes as `stopped`.
		turn.setMessages(applyTurnEnd(turn.messages, { promptId: "p1", now: 5, kind: "stopped", waitMs: 0 }));
		const row = findRow(turn.messages, REVIEW_ID);
		expect(row.status).toBe("completed");
		expect(row.interrupted).toBeFalsy();
		const view = renderRow(row);
		fireEvent.click(view.container.querySelector("button.agent-client-message-tool-call-summary")!);
		const text = view.container.textContent ?? "";
		expect(text).toContain("color: blue");
		expect(text).not.toContain("Accept changes");
		expect(view.container.querySelector(".lucide-circle-stop")).toBeNull();
	});
});

describe("I549 T4: files with no diff in this chat", () => {
	it("a file whose edit row isn't here shows its path only; the placeholder is never copied", () => {
		const edits = editUpdates().filter((u) => (u as { toolCallId: string }).toolCallId !== WRITE);
		// Only the placeholder update for the edit row: it must not be copied.
		const placeholderOnly = edits.slice(0, 2);
		const turn = runTurn({ edits: placeholderOnly });
		const row = findRow(turn.messages, REVIEW_ID);
		expect(row.reviewFiles?.map((f) => f.diffs)).toEqual([undefined, undefined]);
		const view = renderRow(row);
		const labels = Array.from(view.container.querySelectorAll(".agent-client-tool-call-review-file")).map(
			(e) => e.textContent,
		);
		expect(labels).toEqual([NOTES, HELLO]);
		expect(view.container.querySelector(".agent-client-tool-call-diff")).toBeNull();
		expect(view.container.textContent).not.toContain("New file");
	});

	it("T4b: a row shown under another session (askedBy) lists paths and does no lookup", async () => {
		let messages: ChatMessage[] = [];
		const index = new Map<string, number>();
		const apply = (u: SessionUpdate) => {
			messages = applySingleUpdate(messages, u, index);
		};
		// The parent tab holds a row with the helper's raw edit id.
		for (const u of editUpdates("P")) apply(u);
		const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
		void manager.request(reviewRequest(undefined, "H"), { sessionId: "P" });
		const review = messages.flatMap((m) => m.content).find(
			(c): c is ToolCall => c.type === "tool_call" && c.toolCallId.endsWith(REVIEW_ID),
		)!;
		expect(review.askedBy).toBe("H");
		expect(review.reviewFiles?.map((f) => f.path)).toEqual([NOTES, HELLO]);
		expect(review.reviewFiles?.every((f) => f.diffs === undefined)).toBe(true);
	});

	it("T4b: a moved row lists a path Kiro repeats once", () => {
		let messages: ChatMessage[] = [];
		const index = new Map<string, number>();
		const apply = (u: SessionUpdate) => {
			messages = applySingleUpdate(messages, u, index);
		};
		const manager = new PermissionManager({ onSessionUpdate: apply }, () => false);
		void manager.request(
			reviewRequest([{ path: NOTES, toolCallId: EDIT }, { path: NOTES, toolCallId: WRITE }], "H"),
			{ sessionId: "P" },
		);
		const review = messages.flatMap((m) => m.content).find(
			(c): c is ToolCall => c.type === "tool_call" && c.toolCallId.endsWith(REVIEW_ID),
		)!;
		expect(review.reviewFiles?.map((f) => f.path)).toEqual([NOTES]);
	});
});

describe("I549 T5: the answered card survives save and restore", () => {
	it("restores collapsed with its badge and shows the diffs on expand", async () => {
		const turn = runTurn();
		turn.manager.respond(findRow(turn.messages, REVIEW_ID).permissionRequest!.requestId, "accept");
		await turn.answer;
		const restored = JSON.parse(JSON.stringify(turn.messages)) as ChatMessage[];
		const row = findRow(restored, REVIEW_ID);
		expect(row.reviewFiles?.[0].diffs?.[0].newText).toContain("color: blue");
		const view = renderRow(row);
		expect(view.container.querySelector(".agent-client-tool-call-diff")).toBeNull();
		const badge = view.container.querySelector(".agent-client-message-tool-call-summary-lines")?.textContent ?? "";
		expect(Number(/(\d+)/.exec(badge)?.[1] ?? 0)).toBeGreaterThan(0);
		fireEvent.click(view.container.querySelector("button.agent-client-message-tool-call-summary")!);
		expect(view.container.querySelectorAll(".agent-client-tool-call-diff")).toHaveLength(2);
	});
});

describe("I549 T6: Auto-allow on still asks, with the files", () => {
	it("enqueues the review with reviewFiles set", async () => {
		const turn = runTurn({ autoAllow: true });
		const row = findRow(turn.messages, REVIEW_ID);
		expect(row.permissionRequest?.isActive).toBe(true);
		expect(row.reviewFiles).toHaveLength(2);
	});
});

describe("I549 T9: − / + markers on every diff line", () => {
	function editRow(): ToolCall {
		return {
			type: "tool_call",
			toolCallId: "tc-1",
			title: "Replace in File",
			status: "completed",
			kind: "edit",
			content: [{ type: "diff", path: "/vault/a.md", oldText: "a\nred\nc\n", newText: "a\nblue\nc\n" }],
		} as ToolCall;
	}

	it("marks removed −, added +, context empty, never in the text and with no aria-label", () => {
		const view = renderRow(editRow());
		fireEvent.click(view.container.querySelector("button.agent-client-message-tool-call-summary")!);
		const lines = Array.from(view.container.querySelectorAll<HTMLElement>(".agent-client-diff-line"));
		const byType = (cls: string) => lines.filter((l) => l.classList.contains(cls));
		expect(byType("agent-client-diff-line-removed").map((l) => l.dataset.marker)).toEqual(["\u2212"]);
		expect(byType("agent-client-diff-line-added").map((l) => l.dataset.marker)).toEqual(["+"]);
		expect(byType("agent-client-diff-line-context").every((l) => l.dataset.marker === "")).toBe(true);
		for (const l of lines) {
			expect(l.hasAttribute("aria-label")).toBe(false);
			expect(l.textContent).not.toMatch(/^[\u2212+]/);
		}
		expect(byType("agent-client-diff-line-removed")[0].textContent).toBe("red");
	});

	it("hunk headers and the new-file line carry no marker", () => {
		const view = renderRow({
			...editRow(),
			content: [{ type: "diff", path: "/vault/b.md", oldText: "", newText: "x\n" }],
		} as ToolCall);
		fireEvent.click(view.container.querySelector("button.agent-client-message-tool-call-summary")!);
		const info = view.container.querySelector<HTMLElement>(".agent-client-diff-line-info")!;
		expect(info.dataset.marker).toBeUndefined();
	});

	it("styles.css draws the marker from the attribute and keeps it out of selection", () => {
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
		const rule = /\.agent-client-diff-line::before\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
		expect(rule).toMatch(/content:\s*attr\(data-marker\)/);
		expect(rule).toMatch(/user-select:\s*none/);
		expect(rule).toMatch(/color:\s*var\(--text-muted\)/);
		expect(css).not.toMatch(/\.agent-client-diff-line-context\s+\.agent-client-diff-line-marker/);
	});
});

describe("I549 T10: variant B, a path line above each file's diffs", () => {
	it("labels each file in Kiro's order, each above its own diff", () => {
		const turn = runTurn();
		const view = renderRow(findRow(turn.messages, REVIEW_ID));
		const body = Array.from(
			view.container.querySelectorAll(".agent-client-tool-call-review-file, .agent-client-tool-call-diff"),
		).map((e) => (e.classList.contains("agent-client-tool-call-review-file") ? `path:${e.textContent}` : "diff"));
		expect(body).toEqual([`path:${NOTES}`, "diff", `path:${HELLO}`, "diff"]);
	});

	it("the Accept and Reject buttons sit below the diffs (I546 banner placement)", () => {
		const turn = runTurn();
		const view = renderRow(findRow(turn.messages, REVIEW_ID));
		const order = Array.from(
			view.container.querySelectorAll(".agent-client-tool-call-diff, .agent-client-message-permission-request"),
		).map((e) => (e.classList.contains("agent-client-tool-call-diff") ? "diff" : "buttons"));
		expect(order).toEqual(["diff", "diff", "buttons"]);
	});

	it("a review row with paths but no diffs shows its buttons first (I546 banner placement)", () => {
		const turn = runTurn({ edits: [] });
		const view = renderRow(findRow(turn.messages, REVIEW_ID));
		const order = Array.from(
			view.container.querySelectorAll(".agent-client-tool-call-review-file, .agent-client-message-permission-request"),
		).map((e) => (e.classList.contains("agent-client-tool-call-review-file") ? "path" : "buttons"));
		expect(order[0]).toBe("buttons");
	});
});

