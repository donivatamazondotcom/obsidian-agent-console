/**
 * Agent-Spawned Sessions b3, commit 5: message state (T27c).
 *
 * A helper's request shown in its parent's chat (`askedBy`) is never one of
 * the parent's own calls: the parent's turn end doesn't close it, the live
 * activity doesn't list it, and its wait isn't the parent turn's. The
 * permission-wait fact is read from the manager (the port), so a restored
 * stale row can't hide a real wait.
 *
 * Seam (R2): the public `useAgentMessages` API; the ACP port is faked (R4)
 * with `createPendingPort`, which follows the rows the manager emits.
 * Assertions on persisted message fields (R3).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1
 * "Its row in the parent".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type {
	ChatSession,
	SessionUpdate,
	TurnStopKind,
} from "../../types/session";
import type { ChatMessage, MessageContent } from "../../types/chat";

import { createPendingPort } from "./fake-pending-port";

let currentPendingPort: ReturnType<typeof createPendingPort> | null = null;

const T0 = Date.UTC(2026, 10, 15, 17, 0, 0);
const SEC = 1000;
const MIN = 60 * SEC;

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

type Prompt = {
	resolve: (r: { stopKind: TurnStopKind }) => void;
	reject: (e: unknown) => void;
};

function setup(titleStrategy = "agent-timestamp") {
	const prompts: Prompt[] = [];
	const sendPrompt = vi.fn(
		() =>
			new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => {
				prompts.push({ resolve, reject });
			}),
	);
	const pendingPort = createPendingPort();
	currentPendingPort = pendingPort;
	const agentClient = { sendPrompt, ...pendingPort.port } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy, windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const hook = renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
	return { ...hook, prompts };
}

type Result = { current: ReturnType<typeof useAgentMessages> };

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function send(result: Result, isFirstMessage = false) {
	act(() => {
		void result.current.sendMessage("go", {
			vaultBasePath: "/vault",
			contextNotes: [],
			isFirstMessage,
		});
	});
	await flushBatch();
}

async function feed(result: Result, ...updates: SessionUpdate[]) {
	act(() => {
		for (const u of updates) {
			// b3: the manager's pending fact follows the rows it emits.
			currentPendingPort?.observe(u);
			result.current.enqueueUpdate(u);
		}
	});
	await flushBatch();
}

async function answer(prompts: Prompt[], stopKind: TurnStopKind = "endTurn") {
	await act(async () => {
		prompts[prompts.length - 1].resolve({ stopKind });
		await Promise.resolve();
	});
	await flushBatch();
}

function at(ms: number) {
	vi.setSystemTime(ms);
}

const options = [{ optionId: "ok", name: "Allow", kind: "allow_once" as const }];
const helperAsk = (id: string, requestId: string): SessionUpdate =>
	({
		type: "tool_call",
		sessionId: "s1",
		toolCallId: id,
		status: "pending",
		requestedAt: Date.now(),
		askedBy: "helper-1",
		title: "Helper Review wants to: Run ls",
		permissionRequest: { requestId, options, isActive: true },
	}) as SessionUpdate;
const ownAsk = (id: string, requestId: string, isActive: boolean): SessionUpdate =>
	({
		type: "tool_call",
		sessionId: "s1",
		toolCallId: id,
		status: "pending",
		requestedAt: Date.now(),
		permissionRequest: { requestId, options, isActive },
	}) as SessionUpdate;
const approve = (id: string, requestId: string): SessionUpdate =>
	({
		type: "tool_call_update",
		sessionId: "s1",
		toolCallId: id,
		answeredAt: Date.now(),
		permissionRequest: { requestId, options, selectedOptionId: "ok", isActive: false },
	}) as SessionUpdate;

const thePrompt = (ms: ChatMessage[]) => ms.filter((m) => m.role === "user").at(-1)!;
const call = (ms: ChatMessage[], id: string) =>
	ms.flatMap((m) => m.content).find((c) => c.type === "tool_call" && c.toolCallId === id) as
		| (MessageContent & { status: string; interrupted?: boolean; askedBy?: string; permissionRequest?: { isActive?: boolean } })
		| undefined;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	at(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("T27c: a helper's request in the parent's chat", () => {
	it("adds nothing to the parent turn's wait, and the parent's turn end leaves it open with live buttons", async () => {
		const { result, prompts } = setup();
		await send(result);
		at(T0 + 1 * MIN);
		await feed(result, helperAsk("h1", "r1"));
		at(T0 + 11 * MIN);
		await answer(prompts);
		const p = thePrompt(result.current.messages);
		expect(p.turnWaitMs).toBe(0);
		expect(p.turnMs).toBe(11 * MIN);
		const row = call(result.current.messages, "h1");
		expect(row?.askedBy).toBe("helper-1");
		expect(row?.interrupted).toBeFalsy();
		expect(row?.permissionRequest?.isActive).toBe(true);
	});

	it("the parent's own request queued behind a helper's active one counts toward the parent's wait", async () => {
		const { result, prompts } = setup();
		await send(result);
		at(T0 + 1 * MIN);
		await feed(result, helperAsk("h1", "r1"), ownAsk("p1", "r2", false));
		at(T0 + 6 * MIN);
		await feed(result, approve("p1", "r2"));
		at(T0 + 7 * MIN);
		await answer(prompts);
		expect(thePrompt(result.current.messages)).toMatchObject({
			turnWaitMs: 5 * MIN,
			turnMs: 2 * MIN,
		});
	});

	it("a restored chat with a stale active row, then a parent request between turns: the next send counts its wait from the send", async () => {
		const { result, prompts } = setup();
		const stale: ChatMessage = {
			id: "old-a",
			role: "assistant",
			timestamp: new Date(T0),
			content: [
				{
					type: "tool_call",
					toolCallId: "old",
					status: "pending",
					permissionRequest: { requestId: "gone", options, isActive: true },
				},
			],
		} as ChatMessage;
		act(() => result.current.setMessagesFromLocal([stale]));
		at(T0 + 1 * MIN);
		await feed(result, ownAsk("p1", "r2", false));
		at(T0 + 2 * MIN);
		await send(result);
		at(T0 + 5 * MIN);
		await feed(result, approve("p1", "r2"));
		at(T0 + 6 * MIN);
		await answer(prompts);
		expect(thePrompt(result.current.messages)).toMatchObject({
			turnWaitMs: 3 * MIN,
			turnMs: 1 * MIN,
		});
	});
});
