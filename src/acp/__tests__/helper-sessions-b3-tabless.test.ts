/**
 * Agent-Spawned Sessions b3, commit 3: tab-less routing at the `acp/` edge.
 *
 * A linked helper no tab holds (no route, no attach in progress) is
 * tab-less: its approvals go to the parent's manager at once, labelled with
 * the helper's name; its markers update the registry with their times; its
 * `tool_call` and approval titles set `lastActivity`; its conversation
 * items and notifies reach no tab and wait nowhere. At link, the pending
 * queue is discarded apart from approvals, which move to the parent in
 * order. Each linked helper's terminals live in its own manager (T27,
 * handler halves of T27b and T28b, T5's one-row rule).
 *
 * Spec: [[Agent-Spawned Sessions – b3 delta, helper tabs on demand]] §1.
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler, type HelperEvent } from "../acp-handler";
import { linkedHelperIds } from "../helper-sessions";
import { PermissionManager } from "../permission-handler";
import type { SessionUpdate } from "../../types/session";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];

const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function fakeTerminals(id = "term-own") {
	let live = 0;
	return {
		createTerminal: vi.fn(() => {
			live++;
			return id;
		}),
		getOutput: vi.fn(() => ({ output: "", truncated: false })),
		waitForExit: vi.fn(() => Promise.resolve({ exitCode: 0 })),
		killTerminal: vi.fn(() => true),
		releaseTerminal: vi.fn(() => true),
		hasLiveTerminals: vi.fn(() => live > 0),
		killAllTerminals: vi.fn(() => {
			live = 0;
		}),
	};
}

function makeParent() {
	const received: SessionUpdate[] = [];
	const own = fakeTerminals();
	const helperManagers: ReturnType<typeof fakeTerminals>[] = [];
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager(
		{ onSessionUpdate: (u) => handler.emitSessionUpdate(u) },
		() => false,
	);
	handler = new AcpHandler(
		perm,
		own as unknown as Terminals,
		() => "/w",
		() => "P",
		logger,
		() => "posix",
		() => true,
		() => true,
		() => {
			const m = fakeTerminals(`term-h${helperManagers.length + 1}`);
			helperManagers.push(m);
			return m as unknown as Terminals;
		},
	);
	handler.onSessionUpdate((u) => received.push(u));
	return { handler, perm, received, own, helperManagers };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string, stopReason = "end_turn") =>
	marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason } });
const chunk = (text = "hi") => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const toolCall = (toolCallId: string, title: string) => ({
	sessionUpdate: "tool_call",
	toolCallId,
	title,
	status: "in_progress",
});
const ask = (sessionId: string, toolCallId: string, title = "Run ls") =>
	({
		sessionId,
		toolCall: { toolCallId, title },
		options: [
			{ optionId: "allow", name: "Yes", kind: "allow_once" },
			{ optionId: "reject", name: "No", kind: "reject_once" },
		],
	}) as unknown as acp.RequestPermissionRequest;
const linkOutput = (toolCallId: string, helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const notify = (sessionId: string) =>
	({ sessionId, message: "done", callerSessionId: "P" }) as unknown as Parameters<AcpHandler["sessionNotify"]>[0];
const flush = () => new Promise((r) => setTimeout(r, 0));

const helperRows = (received: SessionUpdate[]) =>
	received.filter(
		(u) =>
			(u.type === "tool_call" || u.type === "tool_call_update") &&
			(u as { askedBy?: string }).askedBy === "H",
	) as (SessionUpdate & { title?: string; permissionRequest?: { isActive?: boolean; isCancelled?: boolean } })[];

async function tablessHelper() {
	const p = makeParent();
	await p.handler.sessionUpdate(upd("P", tstart("pt")));
	await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
	return p;
}

describe("b3 acp/ edge: a linked helper with no tab (§1)", () => {
	it("T27: its request lands in the parent's manager labelled with the helper's title, and is answerable there", async () => {
		const p = await tablessHelper();
		await p.handler.sessionsChanged({
			upserted: [{ sessionId: "H", title: "Review tests", parentSessionId: "P" }],
		} as unknown as Parameters<AcpHandler["sessionsChanged"]>[0]);
		const answer = p.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(p.perm.hasPendingFor("H")).toBe(true);
		const rows = helperRows(p.received);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ sessionId: "P", title: "Helper Review tests wants to: Run ls" });
		const requestId = (rows[0].permissionRequest as { requestId: string }).requestId;
		p.perm.respond(requestId, "allow");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});

	it("before a roster title arrives, the label uses the short ID", async () => {
		const p = makeParent();
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "HELPER-1234567890")));
		void p.handler.requestPermission(ask("HELPER-1234567890", "t1"));
		await flush();
		const row = p.received.find((u) => (u as { askedBy?: string }).askedBy === "HELPER-1234567890") as
			| { title?: string }
			| undefined;
		expect(row?.title).toBe("Helper HELPER-1 wants to: Run ls");
	});

	it("T36e (b3 delta-2): a title resolver set by the panel names the helper by its rename; without one, the registry title", async () => {
		const p = await tablessHelper();
		await p.handler.sessionsChanged({
			upserted: [{ sessionId: "H", title: "Review tests", parentSessionId: "P" }],
		} as unknown as Parameters<AcpHandler["sessionsChanged"]>[0]);
		const seen: (string | null)[] = [];
		p.handler.setHelperTitleResolver((id, engineTitle) => {
			seen.push(engineTitle);
			return id === "H" ? "My helper" : (engineTitle ?? id);
		});
		void p.handler.requestPermission(ask("H", "t1"));
		await flush();
		expect(helperRows(p.received).at(-1)?.title).toBe("Helper My helper wants to: Run ls");
		expect(seen).toEqual(["Review tests"]);

		p.handler.setHelperTitleResolver(null);
		void p.handler.requestPermission(ask("H", "t2"));
		await flush();
		expect(helperRows(p.received).at(-1)?.title).toBe("Helper Review tests wants to: Run ls");
	});

	it("T27: the helper's turn_end settles it; parent Stop (cancelExcept linked helpers) doesn't, while an unknown ID's request is cancelled", async () => {
		const p = await tablessHelper();
		await p.handler.sessionUpdate(upd("H", tstart("ht")));
		const helperAnswer = p.handler.requestPermission(ask("H", "t1"));
		const unknownAnswer = p.handler.requestPermission(ask("X", "t2"));
		await flush();
		p.perm.cancelExcept(linkedHelperIds(p.handler.getHelperRegistry()));
		await expect(unknownAnswer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(p.perm.hasPendingFor("H")).toBe(true);
		await p.handler.sessionUpdate(upd("H", tend("ht")));
		await expect(helperAnswer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});

	it("T27: requests queued while an attach was expected move to the parent's manager in order when none comes; a settled one shows without buttons", async () => {
		const p = makeParent();
		p.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") p.handler.expectRoute(ev.helperId);
		});
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await p.handler.sessionUpdate(upd("H", tstart("old")));
		void p.handler.requestPermission(ask("H", "a0"));
		await p.handler.sessionUpdate(upd("H", tend("old")));
		await p.handler.sessionUpdate(upd("H", tstart("ht")));
		void p.handler.requestPermission(ask("H", "a1"));
		await p.handler.sessionUpdate(upd("H", chunk("dropped")));
		void p.handler.requestPermission(ask("H", "a2"));
		await flush();
		expect(p.received.filter((u) => (u as { askedBy?: string }).askedBy === "H")).toHaveLength(0);

		p.handler.cancelExpectedRoute("H");
		await flush();
		expect(p.handler.getPendingQueue().items.H).toBeUndefined();
		const rows = helperRows(p.received);
		expect(rows.map((r) => (r as { toolCallId: string }).toolCallId)).toEqual(["H:a0", "H:a1", "H:a2"]);
		expect(rows[0].permissionRequest).toMatchObject({ isCancelled: true, isActive: false });
		expect(rows[1].title).toBe("Helper H wants to: Run ls");
		expect(p.perm.hasPendingFor("H")).toBe(true);
		// Conversation items were discarded: nothing of the helper's reached the tab.
		expect(p.received.some((u) => u.type === "agent_message_chunk")).toBe(false);
	});

	it("after the link its conversation items and notifies reach no tab and wait nowhere; markers record their times", async () => {
		const p = await tablessHelper();
		const now = vi.spyOn(Date, "now");
		now.mockReturnValue(5000);
		await p.handler.sessionUpdate(upd("H", tstart("ht")));
		await p.handler.sessionUpdate(upd("H", chunk("x")));
		await p.handler.sessionNotify(notify("H"));
		expect(p.handler.getHelperRegistry().sessions.H).toMatchObject({ currentTurnId: "ht", turnStartedAt: 5000 });
		now.mockReturnValue(9000);
		await p.handler.sessionUpdate(upd("H", tend("ht", "cancelled")));
		now.mockRestore();
		expect(p.handler.getPendingQueue().items.H).toBeUndefined();
		expect(p.received.filter((u) => u.sessionId === "H")).toHaveLength(0);
		expect(p.received.some((u) => u.type === "session_notification")).toBe(false);
		expect(p.handler.getHelperRegistry().sessions.H?.lastTurnEnd).toEqual({ reason: "cancelled", at: 9000 });
	});

	it("its tool_call and approval titles set lastActivity", async () => {
		const p = await tablessHelper();
		await p.handler.sessionUpdate(upd("H", toolCall("tc1", "Reading src/a.ts")));
		expect(p.handler.getHelperRegistry().sessions.H?.lastActivity).toBe("Reading src/a.ts");
		void p.handler.requestPermission(ask("H", "t9", "Write src/b.ts"));
		await flush();
		expect(p.handler.getHelperRegistry().sessions.H?.lastActivity).toBe("Write src/b.ts");
	});

	it("the rows-change event fires on a fact a row reads, and not on a streaming chunk", async () => {
		const p = makeParent();
		const fired = vi.fn();
		p.handler.onHelperRowsChange(fired);
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		expect(fired).toHaveBeenCalledTimes(1);
		await p.handler.sessionUpdate(upd("H", tstart("ht")));
		expect(fired).toHaveBeenCalledTimes(2);
		await p.handler.sessionUpdate(upd("H", chunk("a")));
		await p.handler.sessionUpdate(upd("H", chunk("b")));
		expect(fired).toHaveBeenCalledTimes(2);
		await p.handler.sessionUpdate(upd("H", toolCall("tc1", "Reading")));
		expect(fired).toHaveBeenCalledTimes(3);
		await p.handler.sessionUpdate(upd("H", toolCall("tc2", "Reading")));
		expect(fired).toHaveBeenCalledTimes(3);
		void p.handler.requestPermission(ask("H", "t1", "Reading"));
		await flush();
		// The held request opened in the parent's manager.
		expect(fired).toHaveBeenCalledTimes(4);
		await p.handler.sessionsChanged({
			upserted: [{ sessionId: "H", title: "New title" }],
		} as unknown as Parameters<AcpHandler["sessionsChanged"]>[0]);
		expect(fired).toHaveBeenCalledTimes(5);
	});

	it("T5: both link signals for one helper make one link event", async () => {
		const p = makeParent();
		const events: HelperEvent[] = [];
		p.handler.onHelperEvent((e) => events.push(e));
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await p.handler.sessionsChanged({
			upserted: [{ sessionId: "H", parentSessionId: "P" }],
		} as unknown as Parameters<AcpHandler["sessionsChanged"]>[0]);
		expect(events.filter((e) => e.kind === "linked")).toHaveLength(1);
	});
});

describe("b3 acp/ edge: a helper whose tab attaches (b2 path kept)", () => {
	it("while an attach in place is in progress, items keep waiting in the pending queue; a route added later takes them", async () => {
		const p = makeParent();
		const helper = makeParent();
		p.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") p.handler.expectRoute(ev.helperId);
		});
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await p.handler.sessionUpdate(upd("H", chunk("kept")));
		void p.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(p.handler.getPendingQueue().items.H).toHaveLength(2);
		expect(p.perm.hasPendingFor("H")).toBe(false);
		helper.handler.beginAdoptQueue("H", { attaching: true });
		p.handler.addRoute("H", helper.handler);
		p.handler.cancelExpectedRoute("H");
		expect(p.handler.getPendingQueue().items.H).toBeUndefined();
		expect(p.perm.hasPendingFor("H")).toBe(false);
	});

	it("an attach that stops without a route leaves the helper tab-less: its queued approval moves to the parent", async () => {
		const p = makeParent();
		p.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") p.handler.expectRoute(ev.helperId);
		});
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		await p.handler.sessionUpdate(upd("H", chunk("gone")));
		void p.handler.requestPermission(ask("H", "a1"));
		await flush();
		p.handler.cancelExpectedRoute("H");
		await flush();
		expect(p.handler.getPendingQueue().items.H).toBeUndefined();
		expect(p.perm.hasPendingFor("H")).toBe(true);
		expect(p.received.some((u) => u.type === "agent_message_chunk")).toBe(false);
	});

	it("after a route is removed, the helper is tab-less", async () => {
		const p = makeParent();
		const helper = makeParent();
		p.handler.onHelperEvent((ev) => {
			if (ev.kind === "linked") p.handler.addRoute(ev.helperId, helper.handler);
		});
		await p.handler.sessionUpdate(upd("P", linkOutput("c1", "H")));
		p.handler.removeRoute("H", helper.handler);
		await p.handler.sessionUpdate(upd("H", chunk("x")));
		void p.handler.requestPermission(ask("H", "a1"));
		await flush();
		expect(p.handler.getPendingQueue().items.H).toBeUndefined();
		expect(p.perm.hasPendingFor("H")).toBe(true);
	});
});

describe("b3 acp/ edge: a helper's terminals (§1 Terminals)", () => {
	it("a tab-less helper's terminals go to its own manager, created at link; the parent's stay in the parent's", async () => {
		const p = await tablessHelper();
		expect(p.helperManagers).toHaveLength(1);
		const h = await p.handler.createTerminal({ sessionId: "H", command: "sleep" } as acp.CreateTerminalRequest);
		const own = await p.handler.createTerminal({ sessionId: "P", command: "ls" } as acp.CreateTerminalRequest);
		expect(h.terminalId).toBe("term-h1");
		expect(own.terminalId).toBe("term-own");
		await p.handler.terminalOutput({ sessionId: "H", terminalId: "term-h1" } as acp.TerminalOutputRequest);
		expect(p.helperManagers[0].getOutput).toHaveBeenCalledWith("term-h1");
		expect(p.own.getOutput).not.toHaveBeenCalled();
	});

	it("T28b handler half: a helper's command outliving its turn keeps hasLiveHelperTerminals true; turn_end kills nothing", async () => {
		const p = await tablessHelper();
		await p.handler.sessionUpdate(upd("H", tstart("ht")));
		await p.handler.createTerminal({ sessionId: "H", command: "sleep" } as acp.CreateTerminalRequest);
		await p.handler.sessionUpdate(upd("H", tend("ht")));
		expect(p.handler.hasLiveHelperTerminals()).toBe(true);
		expect(p.helperManagers[0].killAllTerminals).not.toHaveBeenCalled();
	});

	it("T27b handler half: killHelperTerminals kills only that helper's; a process reset kills every helper's", async () => {
		const p = await tablessHelper();
		await p.handler.sessionUpdate(upd("P", linkOutput("c2", "H2")));
		expect(p.helperManagers).toHaveLength(2);
		p.handler.killHelperTerminals("H");
		expect(p.helperManagers[0].killAllTerminals).toHaveBeenCalledTimes(1);
		expect(p.helperManagers[1].killAllTerminals).not.toHaveBeenCalled();
		expect(p.own.killAllTerminals).not.toHaveBeenCalled();
		p.handler.resetProcessTracking();
		expect(p.helperManagers[1].killAllTerminals).toHaveBeenCalled();
		expect(p.handler.hasLiveHelperTerminals()).toBe(false);
	});
});
