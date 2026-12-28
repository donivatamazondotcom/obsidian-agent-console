/**
 * [[Claude Code Helpers]] through the public `useAgentMessages` API (R2):
 * U16 (parent Stop in `cancelOperation`'s order leaves a held child request
 * answerable and keeps its queued items), U18 hook half (`helper_calls_ended`
 * flushes, then closes, and no Stop wipes it), U21 (New chat with a queued
 * child item), and §4 session-message rows. Only the ACP port is faked (R4).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

const C = "child-1";
const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup(held: Set<string>) {
	const agentClient = {
		sendPrompt: vi.fn(() => new Promise(() => {})),
		isAttached: () => false,
		hasPendingFor: (id: string) => held.has(id),
		// I546 L1: Stop keeps a helper row per held request, so the fake holds
		// the child's request while its asker is held.
		holdsRequest: (id: string) => id === "r-child" && held.has(C),
		beginRetire: vi.fn(),
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "P",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() => useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()));
}

type Result = { current: ReturnType<typeof useAgentMessages> };

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function feed(result: Result, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) result.current.enqueueUpdate(u);
	});
	await flushBatch();
}

const calls = (m: ChatMessage[]) =>
	m.flatMap((x) => x.content).filter((c) => c.type === "tool_call") as Array<{
		toolCallId: string;
		interrupted?: boolean;
		endedBy?: string;
		permissionRequest?: { isActive?: boolean };
	}>;

const childAsk: SessionUpdate = {
	type: "tool_call",
	sessionId: "P",
	toolCallId: "toolu_ask",
	title: "Helper Write marker wants to: Bash",
	status: "pending",
	askedBy: C,
	permissionRequest: { requestId: "r-child", options: [], isActive: true },
};
const ownAsk: SessionUpdate = {
	type: "tool_call",
	sessionId: "P",
	toolCallId: "own_ask",
	title: "Bash",
	status: "pending",
	permissionRequest: { requestId: "r-own", options: [], isActive: true },
};

describe("U16 parent Stop leaves a helper's held request answerable", () => {
	it("in cancelOperation's order a held child request stays active; the parent's own deactivates; a queued child item survives both wipes", async () => {
		const held = new Set([C]);
		const { result } = setup(held);
		await feed(result, childAsk, ownAsk);
		act(() => {
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: "P",
				toolCallId: "toolu_queued",
				title: "Read",
				status: "in_progress",
				askedBy: C,
			});
			result.current.enqueueUpdate({ type: "agent_message_chunk", sessionId: "P", text: "dropped" });
			result.current.discardPendingTurn();
			result.current.clearPendingUpdates();
		});
		await flushBatch();
		const byId = Object.fromEntries(calls(result.current.messages).map((c) => [c.toolCallId, c]));
		expect(byId.toolu_ask.permissionRequest?.isActive).toBe(true);
		expect(byId.own_ask.permissionRequest?.isActive).toBe(false);
		expect(byId.toolu_queued).toBeDefined();
		expect(JSON.stringify(result.current.messages)).not.toContain("dropped");
	});
});

describe("U18 helper_calls_ended in the hook", () => {
	it("flushes a child call queued in the same frame, then closes it; a later Stop doesn't reopen it", async () => {
		const { result } = setup(new Set());
		act(() => {
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: "P",
				toolCallId: "toolu_q",
				title: "Bash",
				status: "in_progress",
				askedBy: C,
			});
			result.current.enqueueUpdate({ type: "helper_calls_ended", sessionId: "P", childIds: [C], endedBy: "stopped" });
			result.current.discardPendingTurn();
		});
		await flushBatch();
		const call = calls(result.current.messages).find((c) => c.toolCallId === "toolu_q");
		expect(call?.interrupted).toBe(true);
		expect(call?.endedBy).toBe("stopped");
	});
});

describe("U21 New chat with a queued child item", () => {
	it("leaves the new transcript empty", async () => {
		const { result } = setup(new Set());
		act(() => {
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: "P",
				toolCallId: "toolu_late",
				title: "Bash",
				status: "in_progress",
				askedBy: C,
			});
			result.current.clearMessages();
		});
		await flushBatch();
		expect(result.current.messages).toEqual([]);
	});
});

describe("§4 session-message rows through the hook", () => {
	it("writes a Message to row, then appends a chunk to a Message from row", async () => {
		const { result } = setup(new Set());
		await feed(
			result,
			{ type: "session_message", sessionId: "P", messageId: "m1", direction: "to", peerSessionId: C, text: "Run ls" },
			{ type: "session_message", sessionId: "P", messageId: "m2", direction: "from", peerSessionId: C, text: "" },
			{ type: "session_message", sessionId: "P", messageId: "m2", appendText: "12" },
		);
		const rows = result.current.messages.map((m) => m.content[0]) as Array<{ direction?: string; text: string }>;
		expect(rows.map((r) => [r.direction, r.text])).toEqual([
			["to", "Run ls"],
			["from", "12"],
		]);
	});
});

describe("U20 New chat with a held mirrored request from a working child", () => {
	it("the new transcript has no tool row after clearMessages", async () => {
		const { result } = setup(new Set([C]));
		act(() => {
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: "P",
				toolCallId: "toolu_held",
				title: "Bash",
				status: "pending",
				askedBy: C,
				permissionRequest: { requestId: "r1", options: [{ optionId: "a", name: "Allow", kind: "allow_once" }], isActive: true },
			} as unknown as SessionUpdate);
		});
		await flushBatch();
		expect(result.current.messages.length).toBe(1);
		act(() => result.current.clearMessages());
		await flushBatch();
		expect(result.current.messages).toEqual([]);
	});
});
