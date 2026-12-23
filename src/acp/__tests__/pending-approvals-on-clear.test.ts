/**
 * [[Pending approvals when a chat clears]] §1–§2, client side (P1–P5, P7, P8).
 *
 * When New chat, agent switch, New chat in directory or hard reload clears a
 * chat, the old session's held approvals must end with it and none of its
 * rows may reach the new chat. Entered at the AcpClient's public API
 * (`beginRetire`, `disconnect`, `closeSession`, `initialize`) with the
 * process and the connection mocked at the OS / SDK boundary.
 */

import { describe, it, expect, vi } from "vitest";
import type { ChildProcess } from "child_process";
import type * as acp from "@agentclientprotocol/sdk";
import { AcpClient } from "../acp-client";
import type { AcpHandler } from "../acp-handler";
import type AgentClientPlugin from "../../plugin";
import type { SessionUpdate } from "../../types/session";
import type { AgentConfig } from "../acp-client";
import { decideSessionIntent } from "../../resolvers/agent-switch";
import { retireLiveSession } from "../../services/retire-live-session";

/** The agent switch's decided retire, run as ChatPanel runs it. */
async function switchAgent(client: AcpClient, closesSessions: boolean) {
	const d = decideSessionIntent({
		intent: "switch-agent",
		currentAgentId: "claude-code",
		requestedAgentId: "kiro-cli",
		hasSession: true,
		messageCount: 2,
		closesSessions,
	});
	if (d.kind !== "recreate-lazy") throw new Error(d.kind);
	client.beginRetire();
	return retireLiveSession(d.retire, {
		closeLiveSession: () => client.closeSession("old"),
		respawn: () => client.disconnect(),
		warn: () => undefined,
	});
}

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	isInitializedFlag: boolean;
	currentSessionId: string | null;
	handler: AcpHandler;
	killProcessTree: () => void;
	permissionManager: {
		request: (
			p: acp.RequestPermissionRequest,
			display?: { sessionId: string; title?: string },
		) => Promise<acp.RequestPermissionResponse>;
		hasPendingFor: (sessionId: string) => boolean;
		onPendingChange: (l: (sessionId: string) => void) => () => void;
	};
};

function deferred<T>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

function setup() {
	const plugin = {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const c = client as unknown as Internals;
	// The OS signal is the boundary; keep killProcessTree's contract (it
	// nulls agentProcess and resets the handler's per-process tracking).
	vi.spyOn(c, "killProcessTree").mockImplementation(() => {
		c.agentProcess = null;
		c.handler.resetProcessTracking("ended-by-plugin");
	});
	const updates: SessionUpdate[] = [];
	client.onSessionUpdate((u) => updates.push(u));
	const closeReply = deferred<unknown>();
	const request = vi.fn((method: string) =>
		method === "session/close" ? closeReply.promise : Promise.resolve({}),
	);
	c.agentProcess = {
		pid: 7001,
		kill: vi.fn(),
		stdin: { end: vi.fn() },
	} as unknown as ChildProcess;
	c.connection = { agent: { request } };
	c.isInitializedFlag = true;
	c.currentSessionId = "old";
	return { client, c, updates, request, closeReply };
}

let nextTool = 0;
function ask(
	c: Internals,
	askedBy: string,
	display?: { sessionId: string; title?: string },
) {
	const toolCallId = `tc-${++nextTool}`;
	let settled: acp.RequestPermissionResponse | null = null;
	void c.permissionManager
		.request(
			{
				sessionId: askedBy,
				toolCall: { toolCallId, title: "Run command" },
				options: [
					{ optionId: "allow", name: "Allow", kind: "allow_once" },
					{ optionId: "reject", name: "Reject", kind: "reject_once" },
				],
			} as acp.RequestPermissionRequest,
			display,
		)
		.then((r) => {
			settled = r;
		});
	return { toolCallId, result: () => settled };
}

const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

const chunk = (sessionId: string): SessionUpdate =>
	({
		type: "agent_message_chunk",
		sessionId,
		text: "late",
	}) as unknown as SessionUpdate;

/** Rows whose permission request is active (a working Allow/Deny). */
function activeRows(updates: SessionUpdate[]) {
	return updates.filter(
		(u) =>
			(u.type === "tool_call" || u.type === "tool_call_update") &&
			u.permissionRequest?.isActive === true,
	);
}

describe("P1 a retiring session's updates reach no transcript", () => {
	it("drops the retiring session's updates and passes the next session's", () => {
		const { client, c, updates } = setup();
		client.beginRetire();
		c.handler.emitSessionUpdate(chunk("old"));
		expect(updates).toHaveLength(0);
		c.currentSessionId = "new";
		c.handler.emitSessionUpdate(chunk("new"));
		expect(updates.map((u) => u.sessionId)).toEqual(["new"]);
	});

	// A real loadSession(oldId) after the clear: pending-approvals-on-clear-paths.test.ts.

	it("the set clears at the end of resetProcessTracking, after its own emits", () => {
		const { client, c, updates } = setup();
		client.beginRetire();
		c.handler.resetProcessTracking("ended-by-plugin");
		// Still current after the reset (no assignment): no longer retiring.
		c.handler.emitSessionUpdate(chunk("old"));
		expect(updates.map((u) => u.sessionId)).toEqual(["old"]);
	});

	it("initialize replacing a process with a held request answers it and emits no row", async () => {
		const { client, c, updates } = setup();
		const held = ask(c, "old");
		await flush();
		updates.length = 0;
		client.beginRetire();
		// An empty command fails validation after the old process is cleaned up.
		await expect(
			client.initialize({ id: "test-agent", displayName: "Test", command: "", args: [], env: {} } as unknown as AgentConfig),
		).rejects.toThrow(/Command not configured/);
		await flush();
		expect(held.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(c.permissionManager.hasPendingFor("old")).toBe(false);
		expect(updates).toHaveLength(0);
	});
});

describe("P2 respawn with a held helper request and a held parent request", () => {
	it("after clear + disconnect the transcript gets no row and the manager holds nothing", async () => {
		const { client, c, updates } = setup();
		const helper = ask(c, "helper-1", { sessionId: "old", title: "Helper wants to" });
		const parent = ask(c, "old");
		await flush();
		updates.length = 0;

		client.beginRetire();
		await client.disconnect();
		await flush();

		expect(updates).toHaveLength(0);
		expect(helper.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(parent.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(c.permissionManager.hasPendingFor("old")).toBe(false);
		expect(c.permissionManager.hasPendingFor("helper-1")).toBe(false);
	});
});

describe("P3/P4 close settles the closed session's requests", () => {
	it("P3: a held parent request with no prompt in flight settles; the next request is active", async () => {
		const { client, c, updates, closeReply } = setup();
		const parent = ask(c, "old");
		await flush();
		updates.length = 0;

		client.beginRetire();
		const closing = client.closeSession("old");
		closeReply.resolve({});
		await closing;
		await flush();

		expect(parent.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(c.permissionManager.hasPendingFor("old")).toBe(false);
		expect(updates).toHaveLength(0);

		c.currentSessionId = "new";
		ask(c, "new");
		await flush();
		expect(activeRows(updates).map((u) => u.sessionId)).toEqual(["new"]);
	});

	it("P4: a linked helper's request queued behind the parent's settles too; both askers are notified", async () => {
		const { client, c, updates, closeReply } = setup();
		const parent = ask(c, "old");
		const helper = ask(c, "helper-1", { sessionId: "old", title: "Helper wants to" });
		await flush();
		updates.length = 0;
		const notified: string[] = [];
		c.permissionManager.onPendingChange((id) => notified.push(id));

		client.beginRetire();
		const closing = client.closeSession("old");
		closeReply.resolve({});
		await closing;
		await flush();

		expect(parent.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(helper.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(updates).toHaveLength(0);
		expect(new Set(notified)).toEqual(new Set(["old", "helper-1"]));
	});

	it("a request shown under another session stays held", async () => {
		const { client, c, closeReply } = setup();
		const other = ask(c, "other");
		await flush();
		client.beginRetire();
		const closing = client.closeSession("old");
		closeReply.resolve({});
		await closing;
		await flush();
		expect(other.result()).toBeNull();
		expect(c.permissionManager.hasPendingFor("other")).toBe(true);
	});
});

describe("P5 items during the close", () => {
	it("an update and requests arriving before the close returns reach no transcript and settle", async () => {
		const { client, c, updates, closeReply } = setup();
		client.beginRetire();
		const closing = client.closeSession("old");
		await flush();

		c.handler.emitSessionUpdate(chunk("old"));
		const parent = ask(c, "old");
		const helper = ask(c, "helper-1", { sessionId: "old", title: "Helper wants to" });
		await flush();
		expect(updates).toHaveLength(0);

		closeReply.resolve({});
		await closing;
		await flush();

		expect(updates).toHaveLength(0);
		expect(parent.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(helper.result()).toEqual({ outcome: { outcome: "cancelled" } });

		c.currentSessionId = "new";
		ask(c, "new");
		await flush();
		expect(activeRows(updates).map((u) => u.sessionId)).toEqual(["new"]);
	});
});

describe("P7/P8 agent switch retires by respawn", () => {
	it("P7: after the switch's respawn the manager holds nothing, no row, and the new agent's first request is active", async () => {
		const { client, c, updates } = setup();
		const held = ask(c, "old");
		await flush();
		updates.length = 0;

		// The agent being left can close sessions; the switch still respawns.
		await expect(switchAgent(client, true)).resolves.toBe("respawned");
		await flush();
		expect(held.result()).toEqual({ outcome: { outcome: "cancelled" } });
		expect(updates).toHaveLength(0);

		// The new agent's process and session.
		c.connection = { agent: { request: vi.fn(() => Promise.resolve({})) } };
		c.currentSessionId = "b-1";
		ask(c, "b-1");
		await flush();
		expect(activeRows(updates).map((u) => u.sessionId)).toEqual(["b-1"]);
	});

	it("P8: A→B→A before sending: A's session ends at the first switch; the fresh A session's first request is active", async () => {
		const { client, c, updates } = setup();
		const held = ask(c, "old");
		await flush();
		updates.length = 0;

		// A → B (respawn ends A's session and process).
		await expect(switchAgent(client, true)).resolves.toBe("respawned");
		await flush();
		expect(held.result()).toEqual({ outcome: { outcome: "cancelled" } });
		// B → A before sending: B has no session, so nothing retires; A starts fresh.
		c.connection = { agent: { request: vi.fn(() => Promise.resolve({})) } };
		c.currentSessionId = "a-2";
		c.handler.emitSessionUpdate(chunk("old"));
		ask(c, "a-2");
		await flush();
		expect(updates.some((u) => u.sessionId === "old")).toBe(false);
		expect(activeRows(updates).map((u) => u.sessionId)).toEqual(["a-2"]);
	});
});
