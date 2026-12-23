/**
 * Agent-Spawned Sessions b3, commit 11: the §6 limit (T16 as revised, D5)
 * and the spawn approval row's task.
 *
 * - The count is `countWorkingHelpers` over the whole nesting tree plus the
 *   reserved spawns. A reservation is the registry's open spawn: made when
 *   a `create_session` request is answered allow or auto-allowed, released
 *   when that tool call ends (completed with the link, or failed) and on
 *   the `turn_end` of the asking turn. An open idle helper doesn't count.
 * - At the limit the request is answered `reject` before Auto-allow is
 *   considered, and a `helper_spawn_note` row goes to the tab that shows
 *   the asker's approvals (its own tab, a routed helper's tab, or the
 *   parent's for a tab-less helper). Unlimited never rejects.
 * - A helper that links with no reservation still links (its tray row
 *   appears, D3); when that puts the count over the limit, an `unasked`
 *   row goes to the parent's tab.
 * - The task from `_meta.kiro.createSession` reaches the request row as
 *   `spawnTask`, and survives the merge onto the engine's own tool call.
 *
 * Seams (R2): the handler's public `requestPermission` and `sessionUpdate`,
 * with a real PermissionManager, as AcpClient wires them; the limit port is
 * the declared boundary to the client (R4). Shapes are the probe traces'
 * (Kiro Session Messaging T09–T19). Literals (R5).
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler } from "../acp-handler";
import { PermissionManager } from "../permission-handler";
import { decideSpawnRequest, openSpawnCount } from "../helper-sessions";
import { readSpawnTask } from "../kiro-v3";
import { mergeToolCallContent } from "../../services/message-state";
import type { SessionUpdate } from "../../types/session";
import type { MessageContent } from "../../types/chat";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
type ToolCall = Extract<MessageContent, { type: "tool_call" }>;

const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function fakeTerminals() {
	return {
		createTerminal: vi.fn(() => "term-1"),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
	};
}

function makeHandler(
	current: string | null,
	opts: { autoAllow?: boolean; limit?: number | null } = {},
) {
	const received: SessionUpdate[] = [];
	const state = { limit: opts.limit === undefined ? 2 : opts.limit };
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager(
		{ onSessionUpdate: (u) => handler.emitSessionUpdate(u) },
		() => opts.autoAllow ?? false,
	);
	handler = new AcpHandler(
		perm,
		fakeTerminals() as unknown as Terminals,
		() => "/w",
		() => current,
		logger,
		() => "posix",
		() => true,
		() => true,
		null,
		() => ({ limit: state.limit, pendingFor: (id) => perm.hasPendingFor(id) }),
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received, state };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const failed = (toolCallId: string) => ({ sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
const spawnAsk = (sessionId: string, toolCallId: string, createSession: Record<string, unknown> = {}) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Create Session" },
		options: [
			{ optionId: "accept", name: "Allow", kind: "allow_once" },
			{ optionId: "reject", name: "Deny", kind: "reject_once" },
		],
		_meta: {
			kiro: {
				toolId: "create_session",
				createSession: { location: "local", prompt: "Reply with only OK.", ...createSession },
			},
		},
	}) as unknown as acp.RequestPermissionRequest;
const flush = () => new Promise((r) => setTimeout(r, 0));

const notes = (received: SessionUpdate[]) =>
	received
		.filter((u) => u.type === "helper_spawn_note")
		.map((u) => {
			const n = u as Extract<SessionUpdate, { type: "helper_spawn_note" }>;
			return { sessionId: n.sessionId, note: n.note, count: n.count };
		});

/** Link a helper H<n> to P and start a turn in it, so it's working. */
async function workingHelper(h: ReturnType<typeof makeHandler>, id: string, toolCallId: string) {
	await h.handler.sessionUpdate(upd("P", linkOutput(toolCallId, id)));
	await h.handler.sessionUpdate(upd(id, tstart(`${id}-t`)));
}

describe("decideSpawnRequest (§6)", () => {
	it.each([
		[null, 50, 50, "follow"],
		[8, 7, 0, "follow"],
		[8, 5, 2, "follow"],
		[8, 8, 0, "reject"],
		[8, 6, 2, "reject"],
		[1, 0, 1, "reject"],
		[1, 0, 0, "follow"],
	] as const)("limit %s, %s working, %s reserved → %s", (limit, working, reserved, kind) => {
		const d = decideSpawnRequest({ limit, working, reserved });
		expect(d.kind).toBe(kind);
		if (d.kind === "reject") expect(d.count).toBe(working + reserved);
	});
});

describe("T16: the limit on working helpers", () => {
	it("at the limit, a create_session request is rejected before Auto-allow and a row is added to the asking tab", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		await workingHelper(h, "H2", "c2");
		const res = await h.handler.requestPermission(spawnAsk("P", "c3"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
		expect(notes(h.received)).toEqual([{ sessionId: "P", note: "limit_rejected", count: 2 }]);
		// No approval row was shown for it, and no spawn was reserved.
		expect(h.received.some((u) => u.type === "tool_call" && u.toolCallId === "c3")).toBe(false);
		expect(openSpawnCount(h.handler.getHelperRegistry())).toBe(0);
	});

	it("below the limit, a request follows Auto-allow and reserves a spawn", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		const res = await h.handler.requestPermission(spawnAsk("P", "c2"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(openSpawnCount(h.handler.getHelperRegistry())).toBe(1);
		expect(notes(h.received)).toEqual([]);
	});

	it("an open idle helper doesn't count", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 1 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		await h.handler.sessionUpdate(upd("H1", tend("H1-t")));
		const res = await h.handler.requestPermission(spawnAsk("P", "c2"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
	});

	it("a helper waiting on an approval counts as working", async () => {
		const h = makeHandler("P", { autoAllow: false, limit: 1 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await h.handler.sessionUpdate(upd("P", linkOutput("c1", "H1")));
		// H1 has no open turn, but its request waits in P's manager.
		void h.handler.requestPermission({
			sessionId: "H1",
			toolCall: { toolCallId: "r1", title: "Run ls" },
			options: [{ optionId: "y", name: "Yes", kind: "allow_once" }],
		} as unknown as acp.RequestPermissionRequest);
		const res = await h.handler.requestPermission(spawnAsk("P", "c2"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
	});

	it("Unlimited never rejects", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: null });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		for (let i = 1; i <= 21; i++) await workingHelper(h, `H${i}`, `c${i}`);
		const res = await h.handler.requestPermission(spawnAsk("P", "c99"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(notes(h.received)).toEqual([]);
	});

	it("two spawns at limit − 1: the second is rejected, and no 'without asking' row appears when the first links", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		const [a, b] = await Promise.all([
			h.handler.requestPermission(spawnAsk("P", "c2")),
			h.handler.requestPermission(spawnAsk("P", "c3")),
		]);
		expect(a).toEqual({ outcome: { outcome: "selected", optionId: "accept" } });
		expect(b).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
		await workingHelper(h, "H2", "c2");
		expect(notes(h.received)).toEqual([{ sessionId: "P", note: "limit_rejected", count: 2 }]);
	});

	it.each([
		["the link releases it (the tool call completes with the link)", linkOutput("c2", "H2")],
		["the tool call failing releases it", failed("c2")],
		["the asking turn's turn_end releases it", tend("pt")],
	])("%s", async (_name, release) => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await h.handler.requestPermission(spawnAsk("P", "c2"));
		expect(openSpawnCount(h.handler.getHelperRegistry())).toBe(1);
		await h.handler.sessionUpdate(upd("P", release));
		expect(openSpawnCount(h.handler.getHelperRegistry())).toBe(0);
	});

	it("a reservation counts until it is released", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		await h.handler.requestPermission(spawnAsk("P", "c2"));
		expect(await h.handler.requestPermission(spawnAsk("P", "c3"))).toEqual({
			outcome: { outcome: "selected", optionId: "reject" },
		});
		await h.handler.sessionUpdate(upd("P", failed("c2")));
		expect(await h.handler.requestPermission(spawnAsk("P", "c4"))).toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
	});

	it("a spawn the user denies reserves nothing", async () => {
		const h = makeHandler("P", { autoAllow: false, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		const p = h.handler.requestPermission(spawnAsk("P", "c2"));
		await flush();
		const row = h.received.find(
			(u) => u.type === "tool_call" && u.toolCallId === "c2" && u.permissionRequest,
		) as Extract<SessionUpdate, { type: "tool_call" }>;
		h.perm.respond(row.permissionRequest!.requestId, "reject");
		await p;
		expect(openSpawnCount(h.handler.getHelperRegistry())).toBe(0);
	});

	it("a helper that links at the limit with no reservation still links, and the parent gets the 'without asking' row", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		await workingHelper(h, "H2", "c2");
		await h.handler.sessionUpdate(upd("P", linkOutput("c9", "H3")));
		expect(h.handler.getHelperRegistry().sessions.H3?.parentSessionId).toBe("P");
		expect(notes(h.received).filter((n) => n.note === "unasked")).toEqual([
			{ sessionId: "P", note: "unasked", count: 3 },
		]);
	});

	it("a helper that links with no reservation under the limit adds no row", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 8 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await h.handler.sessionUpdate(upd("P", linkOutput("c9", "H3")));
		expect(notes(h.received)).toEqual([]);
	});

	it("an existing helper loaded again (its first roster row named the parent) adds no row", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 1 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		await h.handler.sessionsChanged({
			upserted: [{ sessionId: "H0", parentSessionId: "P" }],
		});
		expect(notes(h.received)).toEqual([]);
	});

	it("a nested spawn from a helper with a tab is checked against the parent connection's count, and its row goes to the helper's tab", async () => {
		const parent = makeHandler("P", { autoAllow: true, limit: 1 });
		const helper = makeHandler("H1", { autoAllow: true, limit: 1 });
		parent.handler.onHelperEvent((ev) => {
			if (ev.kind !== "linked" || ev.helperId !== "H1") return;
			helper.handler.beginAdoptQueue("H1", { attaching: false });
			parent.handler.addRoute("H1", helper.handler);
		});
		await parent.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(parent, "H1", "c1");
		helper.handler.deliverAdoptQueue();
		const res = await parent.handler.requestPermission(spawnAsk("H1", "n1"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
		expect(notes(helper.received)).toEqual([{ sessionId: "H1", note: "limit_rejected", count: 1 }]);
		expect(notes(parent.received)).toEqual([]);
	});

	it("a nested spawn from a tab-less helper puts its row in the parent's tab", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 1 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		const res = await h.handler.requestPermission(spawnAsk("H1", "n1"));
		expect(res).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
		expect(notes(h.received)).toEqual([{ sessionId: "P", note: "limit_rejected", count: 1 }]);
	});

	it("a nested spawn below the limit reserves on the parent connection, counting toward the next check", async () => {
		const h = makeHandler("P", { autoAllow: true, limit: 2 });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		await workingHelper(h, "H1", "c1");
		expect(await h.handler.requestPermission(spawnAsk("H1", "n1"))).toEqual({
			outcome: { outcome: "selected", optionId: "accept" },
		});
		expect(await h.handler.requestPermission(spawnAsk("P", "c2"))).toEqual({
			outcome: { outcome: "selected", optionId: "reject" },
		});
	});
});

describe("the spawn approval row's task (§6 Spawn approval row)", () => {
	it.each([
		["prompt only", { kiro: { createSession: { location: "local", prompt: "Lint the docs" } } }, { prompt: "Lint the docs" }],
		[
			"prompt with agent and model",
			{ kiro: { createSession: { prompt: "Lint", agent: "reviewer", model: "claude-x" } } },
			{ prompt: "Lint", agent: "reviewer", model: "claude-x" },
		],
		["an empty prompt", { kiro: { createSession: { prompt: "  " } } }, null],
		["no createSession", { kiro: { toolId: "create_session" } }, null],
		["a non-string prompt", { kiro: { createSession: { prompt: 7 } } }, null],
		["no meta", undefined, null],
	])("readSpawnTask: %s", (_n, meta, expected) => {
		expect(readSpawnTask(meta)).toEqual(expected);
	});

	it("the request row carries the task, and it survives the merge onto the engine's tool call", async () => {
		const h = makeHandler("P", { autoAllow: false, limit: null });
		await h.handler.sessionUpdate(upd("P", tstart("pt")));
		void h.handler.requestPermission(spawnAsk("P", "c2", { prompt: "Lint the docs", agent: "reviewer" }));
		await flush();
		const row = h.received.find(
			(u) => u.type === "tool_call" && u.toolCallId === "c2" && u.permissionRequest,
		) as Extract<SessionUpdate, { type: "tool_call" }>;
		expect(row.spawnTask).toEqual({ prompt: "Lint the docs", agent: "reviewer" });

		const engineRow: ToolCall = {
			type: "tool_call",
			toolCallId: "c2",
			title: "Create Session",
			status: "pending",
			kind: "other",
		};
		const merged = mergeToolCallContent(engineRow, {
			type: "tool_call",
			toolCallId: "c2",
			spawnTask: row.spawnTask,
			permissionRequest: row.permissionRequest,
		});
		const later = mergeToolCallContent(merged, {
			type: "tool_call",
			toolCallId: "c2",
			status: "completed",
		});
		expect(later.spawnTask).toEqual({ prompt: "Lint the docs", agent: "reviewer" });
	});

	it("a request that isn't a spawn carries no task", async () => {
		const h = makeHandler("P", { autoAllow: false, limit: null });
		void h.handler.requestPermission({
			sessionId: "P",
			toolCall: { toolCallId: "r1", title: "Run ls" },
			options: [{ optionId: "y", name: "Yes", kind: "allow_once" }],
			_meta: { kiro: { createSession: { prompt: "not a spawn" } } },
		} as unknown as acp.RequestPermissionRequest);
		await flush();
		const row = h.received.find((u) => u.type === "tool_call") as Extract<SessionUpdate, { type: "tool_call" }>;
		expect(row.spawnTask).toBeUndefined();
	});
});
