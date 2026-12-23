/**
 * [[Pending approvals when a chat clears]]: the clear-then-retire step of
 * New chat (close), agent switch (respawn) and hard reload (respawn), end
 * to end through a REAL AcpClient, the real `useAgentMessages` transcript,
 * `decideSessionIntent` and `retireLiveSession`. Only the ACP connection is
 * faked (R4). The outcome asserted (R3) is the new chat's transcript and
 * the manager's held requests.
 *
 * Also: a resume that answers during the close (review M1), a close that
 * fails and falls back to respawn, and a real `loadSession(oldId)` after
 * the clear (P1).
 *
 * The four call sites pass `{ retiring: true }` before their retire; the
 * source guard at the end keeps that from being dropped by a later edit.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as acp from "@agentclientprotocol/sdk";
import { readFileSync } from "fs";
import { join } from "path";

import { AcpClient } from "../../acp/acp-client";
import { AcpTypeConverter } from "../../acp/type-converter";
import type AgentClientPlugin from "../../plugin";
import { useAgentMessages } from "../useAgentMessages";
import { decideSessionIntent, type SessionRetirement } from "../../resolvers/agent-switch";
import { retireLiveSession } from "../../services/retire-live-session";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession } from "../../types/session";
import type { ErrorInfo } from "../../types/errors";

type Seams = {
	connection: unknown;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	agentProcess: unknown;
	currentSessionId: string | null;
	killProcessTree: () => void;
	handler: { resetProcessTracking: (c: "ended-by-plugin") => boolean; emitSessionUpdate: (u: unknown) => void };
	permissionManager: {
		request: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
		hasPendingFor: (id: string) => boolean;
	};
};

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function makeAgent() {
	const plugin = {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const seams = client as unknown as Seams;
	const replies = new Map<string, ReturnType<typeof deferred<unknown>>>();
	const hold = (method: string) => {
		const d = deferred<unknown>();
		replies.set(method, d);
		return d;
	};
	const request = vi.fn((method: string) => {
		const held = replies.get(method);
		if (held) {
			replies.delete(method);
			return held.promise;
		}
		return Promise.resolve({});
	});
	const connect = () => {
		seams.connection = { agent: { request, notify: vi.fn(async () => undefined) } };
		seams.isInitializedFlag = true;
		seams.agentProcess = { pid: undefined, stdin: null, exitCode: null, killed: false, once: () => undefined };
	};
	connect();
	seams.cachedInitResult = {
		capabilities: AcpTypeConverter.toAgentCapabilities({
			loadSession: true,
			sessionCapabilities: { list: {}, close: {}, resume: {} },
		}),
	};
	// The OS signal is the boundary; keep the contract (process gone,
	// per-process tracking reset).
	vi.spyOn(seams, "killProcessTree").mockImplementation(() => {
		seams.agentProcess = null;
		seams.handler.resetProcessTracking("ended-by-plugin");
	});
	seams.currentSessionId = "old";
	return { client, seams, hold, connect };
}

function renderTab(client: AcpClient) {
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "old",
		authMethods: [],
		promptCapabilities: { embeddedContext: false, image: false, audio: false },
	} as unknown as ChatSession;
	const hook = renderHook(() =>
		useAgentMessages(
			client,
			settingsAccess,
			{} as unknown as IVaultAccess & IMentionService,
			session,
			vi.fn<(e: ErrorInfo | null) => void>(),
		),
	);
	// useAgent's subscription.
	client.onSessionUpdate((u) => hook.result.current.enqueueUpdate(u));
	return hook;
}

let tool = 0;
function ask(seams: Seams, sessionId: string) {
	let settled: acp.RequestPermissionResponse | null = null;
	void seams.permissionManager
		.request({
			sessionId,
			toolCall: { toolCallId: `tc-${++tool}`, title: "Run command" },
			options: [
				{ optionId: "allow", name: "Allow", kind: "allow_once" },
				{ optionId: "reject", name: "Reject", kind: "reject_once" },
			],
		} as acp.RequestPermissionRequest)
		.then((r) => {
			settled = r;
		});
	return () => settled;
}

async function flushBatch() {
	await act(async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve();
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

const CANCELLED = { outcome: { outcome: "cancelled" } };

/** The paths' shared step: clear (retiring), then run the decided retire. */
async function clearThenRetire(
	hook: ReturnType<typeof renderTab>,
	client: AcpClient,
	retire: SessionRetirement,
) {
	act(() => hook.result.current.clearMessages({ retiring: true }));
	await act(() =>
		retireLiveSession(retire, {
			closeLiveSession: () => client.closeSession("old"),
			respawn: () => client.disconnect(),
			warn: () => undefined,
		}),
	);
}

function decide(intent: "new-chat" | "switch-agent" | "hard-reload", requestedAgentId?: string) {
	const d = decideSessionIntent({
		intent,
		currentAgentId: "claude-code",
		requestedAgentId,
		hasSession: true,
		messageCount: 2,
		closesSessions: true,
	});
	if (d.kind === "respawn-lazy") return "respawn" as const;
	if (d.kind !== "recreate-eager" && d.kind !== "recreate-lazy") throw new Error(d.kind);
	return d.retire;
}

describe("the four paths: no row from the old chat, nothing held", () => {
	it.each([
		["New chat (close)", decide("new-chat"), "close"],
		["agent switch (respawn)", decide("switch-agent", "kiro-cli"), "respawn"],
		["hard reload (respawn)", decide("hard-reload"), "respawn"],
	] as const)("%s", async (_name, retire, expected) => {
		expect(retire).toBe(expected);
		const { client, seams, connect } = makeAgent();
		const hook = renderTab(client);
		const held = ask(seams, "old");
		await flushBatch();
		expect(hook.result.current.hasActivePermission).toBe(true);

		await clearThenRetire(hook, client, retire);
		await flushBatch();

		expect(held()).toEqual(CANCELLED);
		expect(seams.permissionManager.hasPendingFor("old")).toBe(false);
		expect(hook.result.current.messages).toHaveLength(0);

		// The new chat's first request has working buttons.
		if (retire === "respawn") connect();
		await act(() => client.newSession("/tmp"));
		const next = client.getSessionId();
		ask(seams, next ?? "");
		await flushBatch();
		expect(hook.result.current.messages).toHaveLength(1);
		expect(hook.result.current.hasActivePermission).toBe(true);
	});
});

describe("review M1: a resume answering during the close keeps the session retiring", () => {
	it("no settle row or late item reaches the new chat", async () => {
		const { client, seams, hold } = makeAgent();
		const hook = renderTab(client);
		const resumeReply = hold(acp.methods.agent.session.resume);
		const resuming = client.resumeSession("old", "/tmp");
		const held = ask(seams, "old");
		await flushBatch();

		act(() => hook.result.current.clearMessages({ retiring: true }));
		const closeReply = hold(acp.methods.agent.session.close);
		const closing = client.closeSession("old");
		resumeReply.resolve({});
		await act(async () => {
			await resuming;
		});
		seams.handler.emitSessionUpdate({ type: "agent_message_chunk", sessionId: "old", text: "late" });
		closeReply.resolve({});
		await act(async () => {
			await closing;
		});
		await flushBatch();

		expect(held()).toEqual(CANCELLED);
		expect(hook.result.current.messages).toHaveLength(0);
	});
});

describe("a close that fails falls back to respawn", () => {
	it("no row in the new chat; the manager holds nothing", async () => {
		const { client, seams, hold } = makeAgent();
		const hook = renderTab(client);
		const held = ask(seams, "old");
		await flushBatch();
		hold(acp.methods.agent.session.close).reject(new Error("close failed"));
		await clearThenRetire(hook, client, "close");
		await flushBatch();
		expect(held()).toEqual(CANCELLED);
		expect(seams.permissionManager.hasPendingFor("old")).toBe(false);
		expect(hook.result.current.messages).toHaveLength(0);
	});
});

describe("P1: a real loadSession(oldId) after the clear delivers its replay", () => {
	it("the replay reaches the transcript", async () => {
		const { client, seams, hold } = makeAgent();
		const hook = renderTab(client);
		act(() => hook.result.current.clearMessages({ retiring: true }));
		const loadReply = hold(acp.methods.agent.session.load);
		const loading = client.loadSession("old", "/tmp");
		await act(async () => {
			for (let i = 0; i < 5; i++) await Promise.resolve();
		});
		seams.handler.emitSessionUpdate({
			type: "agent_message_chunk",
			sessionId: "old",
			text: "replayed",
		});
		loadReply.resolve({});
		await act(async () => {
			await loading;
		});
		await flushBatch();
		expect(hook.result.current.messages.length).toBeGreaterThan(0);
	});
});

describe("source guard: each path clears with { retiring: true } before its retire", () => {
	const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");
	it.each([
		["ui/ChatPanel.tsx", "handleNewChatWithPersist = useCallback(", "retirementRef.current?.retire("],
		["ui/ChatPanel.tsx", "handleNewChatInDirectory = useCallback(", "retirementRef.current?.retire("],
		["hooks/useChatActions.ts", "if (hard) {", "retirement.retire("],
	] as const)("%s %s", (file, start, retireCall) => {
		const src = read(file);
		const from = src.indexOf(start);
		expect(from).toBeGreaterThan(-1);
		const clearAt = src.indexOf("agent.clearMessages(", from);
		const retireAt = src.indexOf(retireCall, from);
		expect(retireAt).toBeGreaterThan(-1);
		expect(clearAt).toBeGreaterThan(-1);
		expect(clearAt).toBeLessThan(retireAt);
		expect(src.slice(clearAt, clearAt + 50)).toContain("agent.clearMessages({ retiring: true })");
	});
});
