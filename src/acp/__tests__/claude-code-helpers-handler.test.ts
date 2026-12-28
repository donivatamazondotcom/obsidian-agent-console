/**
 * [[Claude Code Helpers]] §3, §4, §6 through the handler's protocol entries:
 * U6, U7, U8, U10, U11, U12, U13, U27 (the parts that land with slice 2's
 * routing), with a real PermissionManager (R2, R4: the `acp/` port only).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { PermissionManager } from "../permission-handler";
import { buildClientCapabilities } from "../kiro-v3";
import type { SessionUpdate } from "../../types/session";
import type { AgentConfig } from "../acp-client";
// The SDK's own frame schema (not a public export): the parse 2.15.0 runs.
// @ts-expect-error -- untyped generated module
import { zSessionNotification } from "../../../node_modules/@agentclientprotocol/sdk/dist/v1/schema/zod.gen.js";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const P = "parent-1";
const C = "child-1";

function terminals() {
	return {
		createTerminal: vi.fn(() => "t"),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		killAllTerminals: vi.fn(),
		hasLiveTerminals: vi.fn(() => false),
	};
}

function setup(opts: { v3?: boolean } = {}) {
	const received: SessionUpdate[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, () => false);
	handler = new AcpHandler(
		perm,
		terminals() as unknown as Terminals,
		() => "/w",
		() => P,
		logger,
		() => "posix",
		() => opts.v3 === true,
		() => opts.v3 === true,
		null,
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received };
}

const frame = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const announce = (extra: Record<string, unknown> = {}) =>
	frame(P, {
		sessionUpdate: "subagent_update",
		sessionId: C,
		title: "Count files",
		description: "general-purpose",
		capabilities: { cancel: {} },
		state: { state: "running" },
		...extra,
	});
const state = (st: Record<string, unknown> | null) =>
	frame(P, { sessionUpdate: "subagent_update", sessionId: C, state: st });
const ask = (sessionId: string, toolCallId: string) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Bash" },
		options: [
			{ optionId: "allow", name: "Allow", kind: "allow_once" },
			{ optionId: "reject", name: "Reject", kind: "reject_once" },
		],
	}) as unknown as acp.RequestPermissionRequest;
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};
const ofType = <T extends SessionUpdate["type"]>(r: SessionUpdate[], type: T) =>
	r.filter((u): u is Extract<SessionUpdate, { type: T }> => u.type === type);

describe("U6 a child's items on the parent's connection", () => {
	it("a child tool_call reaches the parent with the parent's ID, the raw toolCallId and askedBy", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		await handler.sessionUpdate(
			frame(C, { sessionUpdate: "tool_call", toolCallId: "toolu_1", title: "Bash", status: "pending" }),
		);
		await handler.sessionUpdate(
			frame(C, { sessionUpdate: "tool_call_update", toolCallId: "toolu_1", status: "completed" }),
		);
		const calls = received.filter((u) => u.type === "tool_call" || u.type === "tool_call_update");
		expect(calls).toHaveLength(2);
		for (const c of calls) {
			expect(c.sessionId).toBe(P);
			expect((c as { toolCallId: string }).toolCallId).toBe("toolu_1");
			expect((c as { askedBy?: string }).askedBy).toBe(C);
		}
		expect(handler.getHelperRegistry().sessions[C].lastActivity).toBe("Bash");
	});

	it("a child's text, usage, options, commands and own-session messages don't reach the parent or the counts", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		received.length = 0;
		handler.resetUpdateCount();
		for (const u of [
			{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "child says" } },
			{ sessionUpdate: "usage_update", size: 10, used: 1 },
			{ sessionUpdate: "config_option_update", configOptions: [] },
			{ sessionUpdate: "available_commands_update", availableCommands: [] },
			{ sessionUpdate: "session_message", messageId: "m1", senderSessionId: P, content: [] },
		]) {
			await handler.sessionUpdate(frame(C, u));
		}
		expect(received).toEqual([]);
		expect(handler.hasReceivedUpdates()).toBe(false);
	});
});

describe("U10 an ID not known as a mirror child takes today's path", () => {
	it("the I108 guard still drops a foreign session's update", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(
			frame("stranger", { sessionUpdate: "tool_call", toolCallId: "x", title: "t", status: "pending" }),
		);
		expect(received.filter((u) => u.type === "tool_call")).toEqual([]);
	});
});

describe("U7 a child's permission request", () => {
	it("shows on the parent session, keyed by the raw toolCallId, askedBy the child, titled helperAsks", async () => {
		const { handler, perm, received } = setup();
		await handler.sessionUpdate(announce());
		void handler.requestPermission(ask(C, "toolu_2"));
		await flush();
		const row = ofType(received, "tool_call").find((u) => u.permissionRequest);
		expect(row?.sessionId).toBe(P);
		expect(row?.toolCallId).toBe("toolu_2");
		expect(row?.askedBy).toBe(C);
		expect(row?.title).toBe("Helper Count files wants to: Bash");
		expect(perm.hasPendingFor(C)).toBe(true);
		expect(perm.locatePendingFor(C)?.toolCallId).toBe("toolu_2");
	});

	it("U19 Allow adds no status to the mirrored row (the child's own update sets it)", async () => {
		const { handler, perm, received } = setup();
		await handler.sessionUpdate(announce());
		void handler.requestPermission(ask(C, "toolu_3"));
		await flush();
		const req = ofType(received, "tool_call").find((u) => u.permissionRequest)!;
		received.length = 0;
		perm.respond(req.permissionRequest!.requestId, "allow");
		const answered = ofType(received, "tool_call_update")[0];
		expect(answered.status).toBeUndefined();
		expect(answered.permissionRequest?.selectedOptionId).toBe("allow");
	});
});

describe("U8 requests when the child's work ends", () => {
	it("child idle while its request is open answers it cancelled, with no status", async () => {
		const { handler, perm, received } = setup();
		await handler.sessionUpdate(announce());
		const answer = handler.requestPermission(ask(C, "toolu_4"));
		await flush();
		received.length = 0;
		await handler.sessionUpdate(state({ state: "idle", stopReason: "cancelled" }));
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(perm.hasPendingFor(C)).toBe(false);
		const settle = ofType(received, "tool_call_update").find((u) => u.permissionRequest?.isCancelled);
		expect(settle?.status).toBeUndefined();
	});

	it("unknown settles nothing; the request stays answerable", async () => {
		const { handler, perm } = setup();
		await handler.sessionUpdate(announce());
		void handler.requestPermission(ask(C, "toolu_5"));
		await flush();
		await handler.sessionUpdate(state({ state: "unknown" }));
		expect(perm.hasPendingFor(C)).toBe(true);
	});

	it("an aborted mirrored request settles cancelled with no status, the other stays answerable untouched (I546), a later unknown settles nothing more", async () => {
		const { handler, perm, received } = setup();
		await handler.sessionUpdate(announce());
		const ac = new AbortController();
		const first = handler.requestPermission(ask(C, "toolu_6"), ac.signal);
		void handler.requestPermission(ask(C, "toolu_7"));
		await flush();
		received.length = 0;
		ac.abort();
		await expect(first).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		const updates = ofType(received, "tool_call_update");
		const settled = updates.find((u) => u.toolCallId === "toolu_6");
		expect(settled?.permissionRequest?.isCancelled).toBe(true);
		expect(settled?.status).toBeUndefined();
		// I546: the other request was answerable from arrival; nothing re-activates it.
		expect(updates.find((u) => u.toolCallId === "toolu_7")).toBeUndefined();
		expect(perm.hasPendingFor(C)).toBe(true);
		received.length = 0;
		await handler.sessionUpdate(state({ state: "unknown" }));
		expect(received.filter((u) => u.type === "tool_call_update")).toEqual([]);
		expect(perm.locatePendingFor(C)?.toolCallId).toBe("toolu_7");
	});

	it("a mirrored request arriving already aborted is answered cancelled and shows no row", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		received.length = 0;
		const ac = new AbortController();
		ac.abort();
		await expect(handler.requestPermission(ask(C, "toolu_8"), ac.signal)).resolves.toEqual({
			outcome: { outcome: "cancelled" },
		});
		expect(received).toEqual([]);
	});

	it("an abort after respond or cancelAll changes nothing; the parent's own aborted request is unchanged", async () => {
		const { handler, perm, received } = setup();
		await handler.sessionUpdate(announce());
		const ac = new AbortController();
		void handler.requestPermission(ask(C, "toolu_9"), ac.signal);
		await flush();
		const req = ofType(received, "tool_call").find((u) => u.permissionRequest)!;
		perm.respond(req.permissionRequest!.requestId, "allow");
		received.length = 0;
		ac.abort();
		expect(received).toEqual([]);

		const ac2 = new AbortController();
		void handler.requestPermission(ask(C, "toolu_10"), ac2.signal);
		await flush();
		perm.cancelAll();
		received.length = 0;
		ac2.abort();
		expect(received).toEqual([]);

		const own = new AbortController();
		void handler.requestPermission(ask(P, "own_1"), own.signal);
		await flush();
		own.abort();
		expect(perm.hasPendingFor(P)).toBe(true);
	});
});

describe("§4 session messages on the parent's session", () => {
	it("a message to a known child is direction to, with the child as peer; one from it is from", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		await handler.sessionUpdate(
			frame(P, {
				sessionUpdate: "session_message",
				messageId: "m-to",
				senderSessionId: P,
				recipientSessionId: C,
				content: [
					{ type: "text", text: "Run ls" },
					{ type: "resource_link", name: "notes.md", uri: "file:///n.md" },
					{ type: "image", data: "", mimeType: "image/png" },
				],
			}),
		);
		await handler.sessionUpdate(
			frame(P, { sessionUpdate: "session_message", messageId: "m-from", senderSessionId: C, content: [] }),
		);
		await handler.sessionUpdate(
			frame(P, { sessionUpdate: "session_message_chunk", messageId: "m-from", content: { type: "text", text: "12" } }),
		);
		await handler.sessionUpdate(
			frame(P, { sessionUpdate: "session_message", messageId: "m-x", senderSessionId: "someone" }),
		);
		const msgs = ofType(received, "session_message");
		expect(msgs[0]).toMatchObject({ messageId: "m-to", direction: "to", peerSessionId: C, text: "Run ls\n\nnotes.md" });
		expect(msgs[1]).toMatchObject({ messageId: "m-from", direction: "from", peerSessionId: C, text: "" });
		expect(msgs[2]).toMatchObject({ messageId: "m-from", appendText: "12" });
		expect(msgs[2].direction).toBeUndefined();
		expect(msgs[3]).toMatchObject({ messageId: "m-x", direction: "other", peerSessionId: "someone" });
	});
});

describe("U13 row facts and events", () => {
	it("a capabilities-only and a role-only update fire onHelperRowsChange; the announcement fires no linked event", async () => {
		const { handler } = setup();
		const events: unknown[] = [];
		handler.onHelperEvent((e) => events.push(e));
		await handler.sessionUpdate(announce());
		const rows = vi.fn();
		handler.onHelperRowsChange(rows);
		await handler.sessionUpdate(frame(P, { sessionUpdate: "subagent_update", sessionId: C, capabilities: null }));
		expect(rows).toHaveBeenCalledTimes(1);
		await handler.sessionUpdate(frame(P, { sessionUpdate: "subagent_update", sessionId: C, description: "Explore" }));
		expect(rows).toHaveBeenCalledTimes(2);
		expect(events).toEqual([]);
	});
});

describe("U27 adapters stay apart", () => {
	it("on a Kiro V3 connection a subagent_update links nothing and changes no row", async () => {
		const { handler } = setup({ v3: true });
		const rows = vi.fn();
		handler.onHelperRowsChange(rows);
		await handler.sessionUpdate(announce());
		expect(handler.getHelperRegistry().sessions[C]).toBeUndefined();
		expect(rows).not.toHaveBeenCalled();
	});

	it("a child's config_option_update reaches neither the parent nor anything else", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		received.length = 0;
		await handler.sessionUpdate(frame(C, { sessionUpdate: "config_option_update", configOptions: [] }));
		expect(received).toEqual([]);
	});
});

describe("§2 unlink at load, resume and close; §3 helper_calls_ended", () => {
	it("discardMirrorChildren forgets the parent's children and fires a row change", async () => {
		const { handler } = setup();
		await handler.sessionUpdate(announce());
		const rows = vi.fn();
		handler.onHelperRowsChange(rows);
		handler.discardMirrorChildren(P);
		expect(handler.getHelperRegistry().sessions[C]).toBeUndefined();
		expect(rows).toHaveBeenCalled();
	});

	it("child idle emits helper_calls_ended: cancelled → stopped, end_turn → open", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		await handler.sessionUpdate(state({ state: "idle", stopReason: "cancelled" }));
		await handler.sessionUpdate(state({ state: "running" }));
		await handler.sessionUpdate(state({ state: "idle", stopReason: "end_turn" }));
		expect(ofType(received, "helper_calls_ended").map((u) => [u.childIds, u.endedBy])).toEqual([
			[[C], "stopped"],
			[[C], "open"],
		]);
	});

	it("U18 resetProcessTracking with a child linked emits helper_calls_ended for it", async () => {
		const { handler, received } = setup();
		await handler.sessionUpdate(announce());
		handler.resetProcessTracking("ended-by-plugin");
		handler.resetProcessTracking("exited");
		const ended = ofType(received, "helper_calls_ended");
		expect(ended).toEqual([{ type: "helper_calls_ended", sessionId: P, childIds: [C], endedBy: "stopped" }]);
	});

	it("a replayed announcement during the parent's load is history", async () => {
		const { handler } = setup();
		handler.beginReplayCount(P);
		await handler.sessionUpdate(announce());
		const s = handler.getHelperRegistry().sessions[C];
		expect(s.observed).toBe("unknown");
		expect(s.canCancel).toBe(false);
		handler.endReplayCount(P);
		await handler.sessionUpdate(state({ state: "idle", stopReason: "end_turn" }));
		expect(handler.getHelperRegistry().sessions[C].observed).toBeUndefined();
	});
});

describe("U11 and U12", () => {
	it("buildClientCapabilities declares subagents for Claude, Kiro V3 and a generic config", () => {
		for (const config of [
			{ id: "claude-code", command: "claude-agent-acp" },
			{ id: "kiro-cli", command: "kiro-cli", kiroEngine: "v3" },
			{ id: "custom", command: "x" },
		]) {
			expect(buildClientCapabilities(config as unknown as AgentConfig).subagents).toEqual({});
		}
	});

	it("the SDK's schema accepts the recorded subagent_update and session_message frames", () => {
		const schema = zSessionNotification as { safeParse: (v: unknown) => { success: boolean } };
		const frames = [
			{
				sessionId: P,
				update: {
					sessionUpdate: "subagent_update",
					sessionId: C,
					title: "Count files",
					description: "general-purpose",
					capabilities: { cancel: {} },
					state: { state: "running" },
				},
			},
			{ sessionId: P, update: { sessionUpdate: "subagent_update", sessionId: C, state: { state: "idle", stopReason: "end_turn" } } },
			{
				sessionId: P,
				update: {
					sessionUpdate: "session_message",
					messageId: "toolu_1:reply",
					senderSessionId: C,
					recipientSessionId: P,
					content: [{ type: "text", text: "12" }],
				},
			},
			{ sessionId: P, update: { sessionUpdate: "session_message_chunk", messageId: "m", content: { type: "text", text: "x" } } },
		];
		for (const f of frames) expect(schema.safeParse(f).success).toBe(true);
	});
});

describe("U14 New chat respawns while an ACP child is linked", () => {
	it("an announced child counts as a linked helper, so the retire is respawn; with none, Claude keeps close", async () => {
		const { decideSessionIntent } = await import("../../resolvers/agent-switch");
		const { linkedHelperIds } = await import("../helper-sessions");
		const { handler } = setup();
		await handler.sessionUpdate(announce());
		const linked = linkedHelperIds(handler.getHelperRegistry()).length > 0;
		const base = {
			intent: "new-chat",
			currentAgentId: "claude-code",
			requestedAgentId: "claude-code",
			hasSession: true,
			messageCount: 2,
			closesSessions: true,
		} as const;
		expect(linked).toBe(true);
		expect((decideSessionIntent({ ...base, hasLinkedHelpers: linked } as never) as { retire?: string }).retire).toBe("respawn");
		handler.discardMirrorChildren(P);
		const none = linkedHelperIds(handler.getHelperRegistry()).length > 0;
		expect((decideSessionIntent({ ...base, hasLinkedHelpers: none } as never) as { retire?: string }).retire).toBe("close");
	});
});
