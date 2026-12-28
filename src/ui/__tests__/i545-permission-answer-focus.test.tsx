/**
 * I545: focus doesn't return to the composer after answering a permission
 * prompt.
 *
 * Clicking Allow, Always allow or Deny focuses the clicked button; the answer
 * then removes the option row (or swaps it for the scope step), so focus fell
 * to <body> and typing did nothing until the user clicked the composer. The
 * fix: the option row and the scope step return focus to this tab's composer
 * through `scheduleViewRefocus` when they unmount while focused, the scope
 * step takes focus on mount (Always allow), and Back focuses the option that
 * opened the step.
 *
 * Real frame flushes, not a sync rAF mock: the unmount cleanup runs while the
 * button still has focus, and the refocus runs a frame later.
 *
 * Spec: 04-initiatives/Agent Console/I545 Focus doesn't return to the composer
 * after answering a permission prompt.md
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as React from "react";

import { ToolCallBlock } from "../ToolCallBlock";
import type { MessageContent, PermissionOption, PermissionScopeOffer } from "../../types/chat";
import type AgentClientPlugin from "../../plugin";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
}));

const plugin = {
	app: { vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

type ToolCall = Extract<MessageContent, { type: "tool_call" }>;
type Request = NonNullable<ToolCall["permissionRequest"]>;

const COMPOSER = "textarea.agent-client-chat-input-textarea";
const WITH_GROUPS: PermissionScopeOffer = { workspace: true, resource: "npm test", pattern: "npm *" };
const NO_GROUPS: PermissionScopeOffer = { workspace: false, resource: "Draft.md" };

function options(offer: PermissionScopeOffer = WITH_GROUPS): PermissionOption[] {
	return [
		{ optionId: "allow", name: "Allow", kind: "allow_once" },
		{ optionId: "always", name: "Always allow", kind: "allow_always", scopeOffer: offer },
		{ optionId: "deny", name: "Deny", kind: "reject_once" },
	];
}

function request(partial: Partial<Request> = {}): Request {
	return { requestId: "r1", options: options(), isActive: true, ...partial };
}

const approve = vi.fn(() => Promise.resolve());

interface Row {
	toolCallId: string;
	req: Request;
}

/** The per-tab ChatPanel root: tool rows, another input and this tab's composer. */
function View({ rows, hidden }: { rows: Row[]; hidden?: boolean }) {
	return (
		<div style={hidden ? { display: "none" } : undefined}>
			<div className="agent-client-chat-view-container">
				<input data-testid="other" />
				{rows.map((row) => (
					<ToolCallBlock
						key={row.toolCallId}
						content={
							{
								type: "tool_call",
								toolCallId: row.toolCallId,
								title: "Write Draft.md",
								status: "pending",
								kind: "edit",
								permissionRequest: row.req,
							} as ToolCall
						}
						plugin={plugin}
						onApprovePermission={approve}
					/>
				))}
				<textarea className="agent-client-chat-input-textarea" />
			</div>
		</div>
	);
}

const one = (req: Request = request()): Row[] => [{ toolCallId: "tc-1", req }];

/** Wait for a real animation frame of the given window. */
const flushFrame = (win: Window = window) =>
	act(async () => {
		await new Promise<void>((r) => win.requestAnimationFrame(() => r()));
	});

function button(root: ParentNode, label: string): HTMLButtonElement {
	const found = Array.from(
		root.querySelectorAll<HTMLButtonElement>("button.agent-client-permission-option"),
	).find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`no permission button "${label}"`);
	return found;
}

/** A mouse click: Chromium on macOS focuses the clicked button first. */
function click(el: HTMLElement) {
	el.focus();
	expect(el.ownerDocument.activeElement).toBe(el);
	fireEvent.click(el);
}

afterEach(() => {
	cleanup();
	approve.mockClear();
});

describe("I545: focus after answering a permission prompt", () => {
	it("T1: clicking Allow moves focus to the composer", async () => {
		const { container } = render(<View rows={one()} />);
		click(button(container, "Allow"));
		await flushFrame();
		expect(approve).toHaveBeenCalledWith("r1", "allow");
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T2: clicking Deny moves focus to the composer", async () => {
		const { container } = render(<View rows={one()} />);
		click(button(container, "Deny"));
		await flushFrame();
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T3: Always allow focuses the checked radio of the scope step's first group", async () => {
		const { container } = render(<View rows={one()} />);
		click(button(container, "Always allow"));
		await flushFrame();
		const first = container.querySelector(".agent-client-permission-scope-group");
		const checked = first?.querySelector<HTMLInputElement>("input[type=radio]:checked");
		expect(checked).toBeTruthy();
		expect(document.activeElement).toBe(checked);
	});

	it("T3b: Always allow with no scope groups focuses the confirm button", async () => {
		const { container } = render(<View rows={one(request({ options: options(NO_GROUPS) }))} />);
		click(button(container, "Always allow"));
		await flushFrame();
		expect(container.querySelector(".agent-client-permission-scope-group")).toBeNull();
		expect(document.activeElement).toBe(button(container, "Always allow"));
	});

	it("T3c: Always allow with only a pattern group focuses that group's checked radio", async () => {
		const PATTERN_ONLY: PermissionScopeOffer = { workspace: false, resource: "npm test", pattern: "npm *" };
		const { container } = render(<View rows={one(request({ options: options(PATTERN_ONLY) }))} />);
		click(button(container, "Always allow"));
		await flushFrame();
		const groups = container.querySelectorAll(".agent-client-permission-scope-group");
		expect(groups).toHaveLength(1);
		expect(document.activeElement).toBe(groups[0].querySelector("input[type=radio]:checked"));
	});

	it("T4: confirming the scope step moves focus to the composer", async () => {
		const { container } = render(<View rows={one()} />);
		click(button(container, "Always allow"));
		await flushFrame();
		click(button(container, "Always allow"));
		await flushFrame();
		expect(approve).toHaveBeenCalledWith("r1", "always", { scope: "workspace", match: "exact" });
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T5: Back focuses the Always allow button that opened the step", async () => {
		const { container } = render(<View rows={one()} />);
		click(button(container, "Always allow"));
		await flushFrame();
		click(button(container, "Back"));
		await flushFrame();
		expect(container.querySelector(".agent-client-permission-scope")).toBeNull();
		expect(document.activeElement).toBe(button(container, "Always allow"));
	});

	it("T6 (guard): a card in a hidden tab doesn't move focus to the composer", async () => {
		const { container, rerender } = render(<View rows={one()} />);
		const allow = button(container, "Allow");
		allow.focus();
		rerender(<View rows={one(request({ selectedOptionId: "allow", isActive: false }))} hidden />);
		await flushFrame();
		expect(document.activeElement).not.toBe(container.querySelector(COMPOSER));
	});

	it("T7 (guard): an answer by the command keeps focus in another input", async () => {
		const { container, getByTestId, rerender } = render(<View rows={one()} />);
		const other = getByTestId("other");
		other.focus();
		rerender(<View rows={one(request({ selectedOptionId: "allow", isActive: false }))} />);
		await flushFrame();
		expect(document.activeElement).toBe(other);
		expect(container.querySelector(".agent-client-permission-option")).toBeNull();
	});

	it("T8: a card in a popout focuses that document's composer", async () => {
		const frame = document.createElement("iframe");
		document.body.appendChild(frame);
		const win = frame.contentWindow as Window & typeof globalThis;
		const doc = frame.contentDocument as Document;
		const host = doc.createElement("div");
		doc.body.appendChild(host);
		try {
			render(<View rows={one()} />, { container: host });
			click(button(host, "Allow"));
			await flushFrame(win);
			expect(doc.activeElement).toBe(host.querySelector(COMPOSER));
		} finally {
			cleanup();
			frame.remove();
		}
	});

	it("T9: an answer through props while Allow has focus moves focus to the composer", async () => {
		const { container, rerender } = render(<View rows={one()} />);
		button(container, "Allow").focus();
		rerender(<View rows={one(request({ selectedOptionId: "allow", isActive: false }))} />);
		await flushFrame();
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T10a: two waiting, the second activated on answer: composer focused, second not", async () => {
		const second = request({ requestId: "r2", isActive: false });
		const { container, rerender } = render(
			<View rows={[{ toolCallId: "tc-1", req: request() }, { toolCallId: "tc-2", req: second }]} />,
		);
		click(button(container, "Allow"));
		rerender(
			<View
				rows={[
					{ toolCallId: "tc-1", req: request({ selectedOptionId: "allow" }) },
					{ toolCallId: "tc-2", req: { ...second, isActive: true } },
				]}
			/>,
		);
		await flushFrame();
		expect(container.querySelectorAll(".agent-client-message-permission-request")).toHaveLength(1);
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T10b: two waiting, both active: composer focused, second banner not focused", async () => {
		const { container } = render(
			<View
				rows={[
					{ toolCallId: "tc-1", req: request() },
					{ toolCallId: "tc-2", req: request({ requestId: "r2" }) },
				]}
			/>,
		);
		click(button(container, "Allow"));
		await flushFrame();
		const banners = container.querySelectorAll(".agent-client-message-permission-request");
		expect(banners).toHaveLength(1);
		expect(banners[0].contains(document.activeElement)).toBe(false);
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T11: cancelling the request while the scope step has focus moves focus to the composer", async () => {
		const { container, rerender } = render(<View rows={one()} />);
		click(button(container, "Always allow"));
		await flushFrame();
		// Focus a control in the scope step (on main nothing takes focus on mount).
		container.querySelector<HTMLInputElement>(".agent-client-permission-scope input")!.focus();
		rerender(<View rows={one(request({ isCancelled: true }))} />);
		await flushFrame();
		expect(document.activeElement).toBe(container.querySelector(COMPOSER));
	});

	it("T12: a new request on the same row starts at the option row and leaves composer focus", async () => {
		const { container, rerender } = render(<View rows={one()} />);
		click(button(container, "Always allow"));
		await flushFrame();
		rerender(<View rows={one(request({ selectedOptionId: "always" }))} />);
		await flushFrame();
		const composer = container.querySelector<HTMLTextAreaElement>(COMPOSER)!;
		composer.focus();
		rerender(<View rows={one(request({ requestId: "r2" }))} />);
		await flushFrame();
		expect(container.querySelector(".agent-client-permission-scope")).toBeNull();
		expect(button(container, "Allow")).toBeTruthy();
		expect(document.activeElement).toBe(composer);
	});
});
