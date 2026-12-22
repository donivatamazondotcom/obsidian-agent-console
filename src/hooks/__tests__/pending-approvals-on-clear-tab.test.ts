/**
 * [[Pending approvals when a chat clears]], tab side: §1's clear (P1/P5) and
 * §3's restore (P6), through the real `useAgentMessages` hook.
 *
 * - A clear that leaves the session (`clearMessages({ retiring: true })`)
 *   tells the client in the same run, and drops updates queued before it.
 * - A restored transcript's saved active request is live only when this
 *   client's own manager still holds it; otherwise it shows with no buttons
 *   and no "cancelled" claim, and holds nothing.
 */
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import type { ErrorInfo } from "../../types/errors";

function makeDeps(held: ReadonlySet<string> = new Set()) {
	const calls: string[] = [];
	const agentClient = {
		beginRetire: vi.fn(() => calls.push("beginRetire")),
		holdsRequest: (requestId: string) => held.has(requestId),
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({
			titleStrategy: "agent-timestamp",
			windowsWslMode: false,
		}),
	} as unknown as ISettingsAccess;
	const vaultAccess = {} as unknown as IVaultAccess & IMentionService;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: false, image: false, audio: false },
	} as unknown as ChatSession;
	const setErrorInfo = vi.fn<(e: ErrorInfo | null) => void>();
	return { agentClient, settingsAccess, vaultAccess, session, setErrorInfo, calls };
}

function render(d: ReturnType<typeof makeDeps>) {
	return renderHook(() =>
		useAgentMessages(
			d.agentClient,
			d.settingsAccess,
			d.vaultAccess,
			d.session,
			d.setErrorInfo,
		),
	);
}

const OPTIONS = [
	{ optionId: "allow", name: "Allow", kind: "allow_once" },
	{ optionId: "reject", name: "Reject", kind: "reject_once" },
];

function permissionUpdate(toolCallId: string, requestId: string): SessionUpdate {
	return {
		type: "tool_call",
		sessionId: "s1",
		toolCallId,
		title: "Run command",
		status: "pending",
		kind: "execute",
		permissionRequest: { requestId, options: OPTIONS, isActive: true },
	} as unknown as SessionUpdate;
}

function savedChat(requestId: string): ChatMessage[] {
	return [
		{
			id: "m1",
			role: "assistant",
			timestamp: new Date(0),
			content: [
				{
					type: "tool_call",
					toolCallId: "tc-1",
					title: "Run command",
					status: "pending",
					kind: "execute",
					permissionRequest: { requestId, options: OPTIONS, isActive: true },
				},
			],
		},
	] as unknown as ChatMessage[];
}

function permissionOf(messages: ChatMessage[]) {
	const block = messages[0]?.content[0] as
		| { type: string; permissionRequest?: { isActive?: boolean; isCancelled?: boolean } }
		| undefined;
	return block?.permissionRequest;
}

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

describe("§1 clear that leaves the session", () => {
	it("tells the client the session is retiring, in the same run", () => {
		const d = makeDeps();
		const { result } = render(d);
		act(() => result.current.clearMessages({ retiring: true }));
		expect(d.agentClient.beginRetire).toHaveBeenCalledTimes(1);
	});

	it("a plain clear (replay into an empty transcript) does not retire", () => {
		const d = makeDeps();
		const { result } = render(d);
		act(() => result.current.clearMessages());
		expect(d.agentClient.beginRetire).not.toHaveBeenCalled();
	});

	it("P5: an item queued before the clear doesn't flush into the new chat", async () => {
		const d = makeDeps();
		const { result } = render(d);
		act(() => {
			result.current.enqueueUpdate(permissionUpdate("tc-old", "req-old"));
			result.current.clearMessages({ retiring: true });
		});
		await flushBatch();
		expect(result.current.messages).toHaveLength(0);
		expect(result.current.hasActivePermission).toBe(false);
	});
});

describe("P6 §3 a saved request no manager holds shows with no buttons", () => {
	it("not held here: no buttons, not marked cancelled, not an active permission", () => {
		const d = makeDeps();
		const { result } = render(d);
		act(() => result.current.setMessagesFromLocal(savedChat("req-1")));
		const p = permissionOf(result.current.messages);
		expect(p?.isActive).toBe(false);
		expect(p?.isCancelled).toBeUndefined();
		expect(result.current.hasActivePermission).toBe(false);
	});

	it("held by this client's manager (by requestId): stays active", () => {
		const d = makeDeps(new Set(["req-1"]));
		const { result } = render(d);
		act(() => result.current.setMessagesFromLocal(savedChat("req-1")));
		expect(permissionOf(result.current.messages)?.isActive).toBe(true);
		expect(result.current.hasActivePermission).toBe(true);
	});

	it("a helper tab whose request waits in the parent: pending without buttons", () => {
		// The parent's manager holds it, not this (attached) tab's own.
		const d = makeDeps();
		const { result } = render(d);
		act(() => result.current.setMessagesFromLocal(savedChat("req-in-parent")));
		const p = permissionOf(result.current.messages);
		expect(p?.isActive).toBe(false);
		expect(p?.isCancelled).toBeUndefined();
		expect(result.current.hasActivePermission).toBe(false);
	});
});
