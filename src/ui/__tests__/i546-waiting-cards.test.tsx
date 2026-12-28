/**
 * I546 (rendered): every waiting card shows its buttons, and answering a
 * newer card first answers that card only.
 *
 * Real `PermissionManager` → real `useAgentMessages` → the real
 * `ToolCallBlock` for each tool call row, wired the way the chat renders
 * them (`onApprovePermission` → `approvePermission`). Only the Obsidian stub
 * and the client port (delegating to the manager) are faked.
 *
 * RED on main `cdeba8be`: the second helper's card is open with no buttons
 * (step 1 states (b)–(d)).
 *
 * Spec: [[I546 A waiting approval shows no Review in the Helpers tray and no
 * waiting icon on the tab]] § Tests.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import * as React from "react";
import * as acp from "@agentclientprotocol/sdk";

vi.mock("obsidian", () => ({
	FileSystemAdapter: class {},
	Platform: { isMacOS: true, isWin: false, isLinux: false },
	setIcon: () => {},
	setTooltip: () => {},
	Notice: class {},
}));

import { ToolCallBlock } from "../ToolCallBlock";
import { useAgentMessages } from "../../hooks/useAgentMessages";
import { PermissionManager } from "../../acp/permission-handler";
import type { AcpClient } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

afterEach(cleanup);

const plugin = {
	app: { vault: { adapter: {} } },
	settings: { displaySettings: { showEmojis: true } },
	mcpAuthManager: { getPending: () => [], onChange: () => () => {} },
} as unknown as AgentClientPlugin;

const OPTIONS: acp.PermissionOption[] = [
	{ optionId: "allow", name: "Allow", kind: "allow_once" },
	{ optionId: "reject", name: "Reject", kind: "reject_once" },
];
const req = (sessionId: string, toolCallId: string) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Read File", status: "pending", kind: "read" },
		options: OPTIONS,
	}) as acp.RequestPermissionRequest;

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

function Chat({
	messages,
	onApprove,
}: {
	messages: ChatMessage[];
	onApprove: (requestId: string, optionId: string) => Promise<void>;
}) {
	return (
		<div>
			{messages.flatMap((m) =>
				m.content.map((c) =>
					c.type === "tool_call" ? (
						<ToolCallBlock key={c.toolCallId} content={c} plugin={plugin} onApprovePermission={onApprove} />
					) : null,
				),
			)}
		</div>
	);
}

describe("I546: every waiting card can be answered", () => {
	it("two helpers' asks: both cards show buttons, and clicking the newer answers only it", async () => {
		let enqueue: (u: SessionUpdate) => void = () => {};
		const manager = new PermissionManager({ onSessionUpdate: (u) => enqueue(u) }, () => false);
		const answered: Array<acp.RequestPermissionResponse> = [];
		const agentClient = {
			respondToPermission: (requestId: string, optionId: string) => {
				manager.respond(requestId, optionId);
				return Promise.resolve();
			},
			hasPendingFor: (id: string) => manager.hasPendingFor(id),
		} as unknown as AcpClient;
		const { result } = renderHook(() =>
			useAgentMessages(
				agentClient,
				{ getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }) } as unknown as ISettingsAccess,
				{} as unknown as IVaultAccess & IMentionService,
				{ sessionId: "P", authMethods: [], promptCapabilities: {} } as unknown as ChatSession,
				vi.fn(),
			),
		);
		enqueue = (u) => result.current.enqueueUpdate(u);

		const first = manager.request(req("H1", "r1"), { sessionId: "P", title: "Helper One wants to: Read File" });
		void manager
			.request(req("H2", "r2"), { sessionId: "P", title: "Helper Two wants to: Read File" })
			.then((r) => answered.push(r));
		await flushBatch();

		const view = render(<Chat messages={result.current.messages} onApprove={result.current.approvePermission} />);
		const cards = () => Array.from(view.container.querySelectorAll("[data-tool-call-id]"));
		const buttonsOf = (id: string) =>
			cards()
				.find((c) => c.getAttribute("data-tool-call-id") === id)
				?.querySelectorAll(".agent-client-permission-option") ?? [];
		expect(buttonsOf("H1:r1")).toHaveLength(2);
		expect(buttonsOf("H2:r2")).toHaveLength(2);

		await act(async () => {
			fireEvent.click(buttonsOf("H2:r2")[0]);
		});
		await flushBatch();
		view.rerender(<Chat messages={result.current.messages} onApprove={result.current.approvePermission} />);

		expect(answered).toEqual([{ outcome: { outcome: "selected", optionId: "allow" } }]);
		expect(manager.hasPendingFor("H1")).toBe(true);
		expect(buttonsOf("H2:r2")).toHaveLength(0);
		expect(buttonsOf("H1:r1")).toHaveLength(2);
		void first;
	});
});
