/**
 * I546: waiting approvals at the hook seam, a real `PermissionManager`
 * feeding the real `useAgentMessages` hook through `enqueueUpdate`, as
 * AcpClient does. Only the client port is faked, by delegating to that
 * manager.
 *
 * - Step 1 state (e): a Stop that cancels the parent's own request while a
 *   helper's request waits keeps the helper's card answerable and the tab
 *   in its permission state (the rail's `permission` icon). RED on main:
 *   the helper's row never became active, because the activation update
 *   was dropped with the Stop's discarded batch.
 * - D2: with several requests waiting, the approve and reject commands
 *   answer nothing and point at the oldest by arrival; with one waiting,
 *   they answer it. RED on main: the commands return a boolean and answer
 *   the first active row.
 *
 * Spec: [[I546 A waiting approval shows no Review in the Helpers tray and no
 * waiting icon on the tab]] § Fix plan 2, 4; § Tests.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as acp from "@agentclientprotocol/sdk";

import { useAgentMessages } from "../useAgentMessages";
import { PermissionManager } from "../../acp/permission-handler";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ErrorInfo } from "../../types/errors";
import type { ChatMessage } from "../../types/chat";
import { deriveTabState, type TabStateInput } from "../../resolvers/tab-state";

const OPTIONS: acp.PermissionOption[] = [
	{ optionId: "allow", name: "Allow", kind: "allow_once" },
	{ optionId: "reject", name: "Reject", kind: "reject_once" },
];

function req(sessionId: string, toolCallId: string): acp.RequestPermissionRequest {
	return {
		sessionId,
		toolCall: { toolCallId, title: `run ${toolCallId}`, status: "pending" },
		options: OPTIONS,
	} as acp.RequestPermissionRequest;
}

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

function setup() {
	const answers: Array<{ requestId: string; optionId: string }> = [];
	let enqueue: (u: SessionUpdate) => void = () => {};
	const manager = new PermissionManager({ onSessionUpdate: (u) => enqueue(u) }, () => false);
	const agentClient = {
		respondToPermission: (requestId: string, optionId: string) => {
			answers.push({ requestId, optionId });
			manager.respond(requestId, optionId);
			return Promise.resolve();
		},
		hasPendingFor: (id: string) => manager.hasPendingFor(id),
		holdsRequest: (id: string) => manager.holdsRequest(id),
		oldestPendingRequestId: () => manager.oldestPendingRequestId(),
	} as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "P",
		authMethods: [],
		promptCapabilities: { embeddedContext: false, image: false, audio: false },
	} as unknown as ChatSession;
	const { result } = renderHook(() =>
		useAgentMessages(
			agentClient,
			settingsAccess,
			{} as unknown as IVaultAccess & IMentionService,
			session,
			vi.fn<(e: ErrorInfo | null) => void>(),
		),
	);
	enqueue = (u) => result.current.enqueueUpdate(u);
	return { manager, result, answers };
}

function waitingRows(messages: ChatMessage[]) {
	const out: Array<{ toolCallId: string; requestId: string }> = [];
	for (const m of messages)
		for (const c of m.content)
			if (
				c.type === "tool_call" &&
				c.permissionRequest?.isActive &&
				!c.permissionRequest.selectedOptionId &&
				!c.permissionRequest.isCancelled
			)
				out.push({ toolCallId: c.toolCallId, requestId: c.permissionRequest.requestId });
	return out;
}

const helper = (title: string) => ({ sessionId: "P", title: `Helper ${title} wants to` });

describe("I546 Stop with a helper's request waiting (step 1 state (e))", () => {
	it("keeps the helper's card answerable and the tab waiting for permission", async () => {
		const { manager, result } = setup();
		void manager.request(req("P", "spawn-1"));
		void manager.request(req("H1", "read-1"), helper("one"));
		await flushBatch();

		// Production Stop: the client cancels its own requests (emitting
		// updates into the batch), then the hook discards the turn's batch.
		act(() => {
			manager.cancelExcept(["H1"]);
			result.current.discardPendingTurn();
			result.current.clearPendingUpdates();
		});
		await flushBatch();

		expect(waitingRows(result.current.messages).map((r) => r.toolCallId)).toEqual(["H1:read-1"]);
		expect(result.current.hasActivePermission).toBe(true);
		// The rail icon reads this: a waiting helper ask wins over "helpers working".
		expect(
			deriveTabState({
				lifecycle: "ready",
				isSending: false,
				hasActivePermission: result.current.hasActivePermission,
				workingHelpers: 1,
			} as TabStateInput),
		).toBe("permission");
	});
});

describe("I546 review L1: Stop keeps only the helper rows the manager still holds", () => {
	it("a withdrawn helper row whose settle update the Stop dropped loses its buttons; the held one keeps them", async () => {
		const { manager, result } = setup();
		const ac = new AbortController();
		void manager.request(req("H1", "read-1"), { ...helper("one"), settlesOnWithdraw: true }, ac.signal);
		void manager.request(req("H1", "read-2"), helper("one"));
		await flushBatch();
		act(() => {
			ac.abort();
			result.current.discardPendingTurn();
			result.current.clearPendingUpdates();
		});
		await flushBatch();
		expect(waitingRows(result.current.messages).map((r) => r.toolCallId)).toEqual(["H1:read-2"]);
	});
});

describe("I546 D2: approve and reject commands with several waiting", () => {
	it("answers nothing and points at the oldest by arrival when two wait", async () => {
		const { manager, result, answers } = setup();
		// A Create Session card streams first; a helper's ask arrives; then
		// the parent's own approval for the earlier card merges into it, so
		// transcript order (spawn first) differs from arrival (helper first).
		act(() => {
			result.current.enqueueUpdate({
				type: "tool_call",
				sessionId: "P",
				toolCallId: "spawn-1",
				title: "Create Session",
				status: "pending",
				kind: "other",
			} as SessionUpdate);
		});
		await flushBatch();
		void manager.request(req("H1", "read-1"), helper("one"));
		await new Promise((r) => setTimeout(r, 2));
		void manager.request(req("P", "spawn-1"));
		await flushBatch();
		expect(waitingRows(result.current.messages)).toHaveLength(2);

		let outcome: unknown;
		await act(async () => {
			outcome = await result.current.approveActivePermission();
		});
		expect(outcome).toEqual({ kind: "choose", toolCallId: "H1:read-1", count: 2 });
		await act(async () => {
			outcome = await result.current.rejectActivePermission();
		});
		expect(outcome).toEqual({ kind: "choose", toolCallId: "H1:read-1", count: 2 });
		expect(answers).toEqual([]);
	});

	it("answers the only waiting request, and reports none when nothing waits", async () => {
		const { manager, result, answers } = setup();
		let outcome: unknown;
		await act(async () => {
			outcome = await result.current.approveActivePermission();
		});
		expect(outcome).toEqual({ kind: "none" });

		void manager.request(req("H1", "read-1"), helper("one"));
		await flushBatch();
		await act(async () => {
			outcome = await result.current.approveActivePermission();
		});
		expect(outcome).toEqual({ kind: "answered" });
		expect(answers).toHaveLength(1);
		expect(answers[0].optionId).toBe("allow");
		expect(manager.pendingCount()).toBe(0);
	});
});
