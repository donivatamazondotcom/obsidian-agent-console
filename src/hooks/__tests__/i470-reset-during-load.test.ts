/**
 * I470: New chat or an agent switch while a restored tab's `session/load` is
 * in flight leaves nothing of the old session behind, and the killed load's
 * late rejection starts no fallback.
 *
 * Seams (R2): the dispatcher's steps in order, as ChatPanel's
 * `handleNewChatWithPersist` runs them: `decideSessionIntent` with the
 * client-held input, the public `useSessionRetirement().retire` with the
 * `holdsSession` re-read, then the public `useLazySession` reset. The lazy
 * owner's `loadExistingSession` runs the real `reconnectExistingSession`
 * against a REAL AcpClient; only the ACP connection (the declared `acp/`
 * port, R4) is faked, with `session/load` held until the test ends the
 * stream (the SDK rejects pending requests on close). Outcomes (R3): the
 * method log, `getSessionId()`, and whether a fallback `session/new` was
 * asked for. Literal ids (R5).
 *
 * Spec: [[I470 fix plan]] § Proposed solution 1, 3, 4; test plan, I259
 * harness bullet.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as acp from "@agentclientprotocol/sdk";

import { AcpClient } from "../../acp/acp-client";
import { AcpTypeConverter } from "../../acp/type-converter";
import type AgentClientPlugin from "../../plugin";
import { decideSessionIntent } from "../../resolvers/agent-switch";
import { clientHoldsSessionToRetire } from "../../services/retire-live-session";
import { useSessionRetirement } from "../useSessionRetirement";
import { useLazySession, type UseLazySessionOptions } from "../useLazySession";
import { reconnectExistingSession } from "../loadExistingSessionFlow";

type Seams = {
	connection: unknown;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	agentProcess: unknown;
};

function makeAgent() {
	const plugin = {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const seams = client as unknown as Seams;
	const log: string[] = [];
	const held: Array<(e: Error) => void> = [];
	const request = vi.fn((method: string, params: { sessionId?: string }) => {
		log.push(params?.sessionId ? `${method} ${params.sessionId}` : method);
		if (method === acp.methods.agent.session.load) {
			return new Promise((_, reject) => held.push(reject));
		}
		return Promise.resolve({});
	});
	seams.connection = { agent: { request, notify: vi.fn(async () => undefined) } };
	seams.isInitializedFlag = true;
	seams.agentProcess = { pid: undefined, stdin: null, exitCode: null, killed: false, once: () => undefined };
	seams.cachedInitResult = {
		capabilities: AcpTypeConverter.toAgentCapabilities({
			loadSession: true,
			sessionCapabilities: { list: {}, close: {}, delete: {} },
		}),
	};
	vi.spyOn(client, "disconnect").mockImplementation(() => {
		log.push("disconnect");
		seams.connection = null;
		seams.isInitializedFlag = false;
		(client as unknown as { currentSessionId: string | null }).currentSessionId = null;
		return Promise.resolve();
	});
	/** The old process's stdout ended: the SDK rejects what was pending. */
	const endStream = async () => {
		for (const reject of held.splice(0)) reject(new Error("ACP connection closed"));
		await new Promise((r) => setTimeout(r, 0));
	};
	return { client, log, endStream };
}

function mountTab(client: AcpClient) {
	const acquireNewSession = vi.fn(async () => ({ ok: true as const, sessionId: "sess_C" }));
	const lazyOptions: UseLazySessionOptions = {
		restoredSessionId: "sess_B",
		acquireNewSession,
		loadExistingSession: ((id: string, stillCurrent?: () => boolean) =>
			reconnectExistingSession({
				sessionId: id,
				cwd: "/vault",
				client,
				initialize: async () => undefined,
				haveLocalHistory: () => true,
				onLoaded: () => undefined,
				setIgnoreUpdates: () => undefined,
				stillCurrent,
			} as Parameters<typeof reconnectExistingSession>[0])) as UseLazySessionOptions["loadExistingSession"],
		sendPrompt: vi.fn().mockResolvedValue(undefined),
	};
	const lazy = renderHook(() => useLazySession(lazyOptions));
	const retirement = renderHook(() =>
		useSessionRetirement({
			client,
			getSessionId: () => lazy.result.current.sessionId,
			getMessageCount: () => 3,
			isQueued: () => false,
			hasAttemptedSend: () => true,
			getRecordId: () => "rec_B",
			warn: vi.fn(),
		}),
	);
	return { lazy, retirement, acquireNewSession };
}

/** ChatPanel's dispatcher order: decide at entry, retire, then reset. */
async function resetTab(
	tab: ReturnType<typeof mountTab>,
	client: AcpClient,
	requestedAgentId?: string,
	beforeRetire?: () => void,
) {
	const snap = tab.retirement.result.current.snapshot();
	const decision = decideSessionIntent({
		intent: requestedAgentId ? "switch-agent" : "new-chat",
		currentAgentId: "kiro-cli",
		requestedAgentId,
		hasSession: tab.lazy.result.current.sessionId !== null,
		messageCount: 3,
		closesSessions: true,
		clientHoldsSession: client.getSessionId() !== null,
	} as Parameters<typeof decideSessionIntent>[0]);
	if (decision.kind !== "recreate-eager" && decision.kind !== "recreate-lazy") {
		throw new Error(`unexpected ${decision.kind}`);
	}
	beforeRetire?.();
	await tab.retirement.result.current.retire(
		decision.retire,
		{
			closeLiveSession: async () => undefined,
			respawn: () => client.disconnect(),
			warn: () => undefined,
			holdsSession: () => clientHoldsSessionToRetire(client),
		} as Parameters<ReturnType<typeof useSessionRetirement>["retire"]>[1],
		snap,
	);
	act(() => {
		tab.lazy.result.current.reset();
	});
	return decision;
}

describe("I470 reset while session/load of the restored session is in flight", () => {
	it.each([
		["same-agent New chat", undefined],
		["agent switch", "claude-code-acp"],
	] as const)("%s: the process ends, the killed load starts no fallback", async (_label, requested) => {
		const { client, log, endStream } = makeAgent();
		const tab = mountTab(client);
		act(() => {
			tab.lazy.result.current.recoverHistory();
		});
		await act(() => new Promise((r) => setTimeout(r, 0)));
		expect(log).toEqual(["session/load sess_B"]);
		expect(client.getSessionId()).toBe("sess_B");

		const decision = await resetTab(tab, client, requested);
		expect(decision.retire).toBe("respawn");
		expect(log).toEqual(["session/load sess_B", "disconnect"]);
		expect(client.getSessionId()).toBeNull();

		await act(endStream);
		expect(tab.acquireNewSession).not.toHaveBeenCalled();
		expect(client.getSessionId()).toBeNull();
	});

	it("a session bound while the confirm was open is caught by the retire-step re-read", async () => {
		const { client, log } = makeAgent();
		const tab = mountTab(client);
		// Decided with nothing held; a send in the gap starts the load.
		const decision = await resetTab(tab, client, "claude-code-acp", () => {
			void client.loadSession("sess_B", "/vault").catch(() => undefined);
		});
		expect(decision.retire).toBe("none");
		expect(log).toEqual(["session/load sess_B", "disconnect"]);
		expect(client.getSessionId()).toBeNull();
	});
});
