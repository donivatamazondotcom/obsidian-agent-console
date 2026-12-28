/**
 * I504: a helper started by a chat that joined another chat's Kiro process
 * (§8) asks for approval in the chat that started it, not in the keeper's
 * tab. The request moves back to the keeper when the joined chat closes or
 * leaves the process, and is never answered by the move.
 *
 * Seams (R2): the real AcpClient pair (keeper A owns the process, B joins
 * it by `attach(A, "B")`), requests entering through A's handler protocol
 * entry (`requestPermission`), rows read from each client's
 * `onSessionUpdate` channel (what each tab's message list renders), and the
 * tray through `ChatHelperTray`, which ChatPanel renders. Only the wire is
 * faked (R4). R3: the request's row, its tab, its label and its answer.
 *
 * Issue: [[I504 A joined chat's helper approvals show in the keeper's tab]].
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { SessionUpdate } from "../../types/session";
import { ChatHelperTray, runHelperReview, type HelperReviewPorts } from "../ChatHelperTray";
import { openSpawnCount } from "../../acp/helper-sessions";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	handler: {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
		isTabless: (id: string) => boolean;
		expectRoute: (id: string) => void;
		cancelExpectedRoute: (id: string) => void;
		getHelperRegistry: () => Parameters<typeof openSpawnCount>[0];
	};
	permissionManager: {
		hasPendingFor: (id: string) => boolean;
		respond: (requestId: string, optionId: string) => void;
	};
};

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};

/**
 * I536: Auto-allow is set per agent, so every client of this Kiro agent
 * (A, the joined chat B, helper tabs) reads one flag.
 */
const agentAutoAllow = { on: false };
beforeEach(() => {
	agentAutoAllow.on = false;
});

function plugin() {
	return {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: (config: unknown) => agentAutoAllow.on && config !== null,
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(plugin());
	const c = client as unknown as Internals;
	const request = vi.fn(() => Promise.resolve({}));
	const notify = vi.fn(() => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	return { client, c, notify };
}

const internals = (client: AcpClient) => client as unknown as Internals;
const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
let spawnSeq = 0;
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: `spawn-${++spawnSeq}`,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const ask = (sessionId: string, toolCallId: string) =>
	({
		sessionId,
		toolCall: { toolCallId, title: "Run ls" },
		options: [
			{ optionId: "allow", name: "Yes", kind: "allow_once" },
			{ optionId: "reject", name: "No", kind: "reject_once" },
		],
	}) as unknown as acp.RequestPermissionRequest;
const flush = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Every row a client's message list is sent, as `[sessionId, toolCallId, text]`. */
function rowsOf(client: AcpClient) {
	const rows: SessionUpdate[] = [];
	client.onSessionUpdate((u) => rows.push(u));
	return {
		rows,
		/** Permission rows whose row ID ends with the helper's tool call ID. */
		permissionRows: (toolCallId: string) =>
			rows.filter((u) => {
				const r = u as unknown as { toolCallId?: string; permissionRequest?: unknown };
				return typeof r.toolCallId === "string" && r.toolCallId.endsWith(toolCallId) && r.permissionRequest !== undefined;
			}),
	};
}

/** The request ID of a client's pending row for `toolCallId` (to answer it). */
function requestIdOf(rows: SessionUpdate[], toolCallId: string): string {
	for (const u of rows) {
		const r = u as unknown as { toolCallId?: string; permissionRequest?: { requestId?: string } };
		if (r.toolCallId?.endsWith(toolCallId) && r.permissionRequest?.requestId) {
			return r.permissionRequest.requestId;
		}
	}
	throw new Error(`no row for ${toolCallId}`);
}

/** Join `id` to A's process and adopt it as the panel does (loadSession, then the queue). */
async function join(a: ReturnType<typeof running>, id: string, opts: { adopt?: boolean } = {}) {
	const client = new AcpClient(plugin());
	await client.attach(a.client, id, { tabId: `t${id}`, parentGeneration: a.client.getProcessGeneration() });
	expect(client.isAttached()).toBe(true);
	expect(client.isAttachedAsHelper()).toBe(false);
	if (opts.adopt !== false) await adopt(client, id);
	return client;
}
async function adopt(client: AcpClient, id: string) {
	await client.loadSession(id, "/vault");
	await client.deliverAdoptQueue(client.getAttachEpoch());
}

/** Keeper A runs the process; B joined it (§8), not as a helper, and adopted. */
async function joinedPair() {
	const a = running("A");
	const b = await join(a, "B");
	return { a, b };
}

function ChatTray({ client, chatSessionId, onReview = () => {} }: { client: AcpClient; chatSessionId: string; onReview?: (id: string) => void }) {
	return (
		<ChatHelperTray
			client={client}
			trayChatSessionId={chatSessionId}
			recordId={`r-${chatSessionId}`}
			savedSessions={[]}
			getSnapshotSessions={() => []}
			isActive={false}
			onOpenHelper={() => {}}
			onReview={onReview}
			onClear={() => {}}
			now={() => 0}
		/>
	);
}
function trayTitles(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll(".agent-client-helper-tray-title")).map((b) => b.textContent ?? "");
}

let killSpy: MockInstance<typeof process.kill>;
beforeEach(() => {
	killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	void killSpy;
});

describe("I504 T1: a joined chat's helper asks in the joined chat", () => {
	it("the request is held and shown in B under B's session, labelled as the helper's; A shows nothing", async () => {
		const { a, b } = await joinedPair();
		const seenA = rowsOf(a.client);
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		expect(a.c.handler.isTabless("H")).toBe(true);

		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();

		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(false);
		const rowsB = seenB.permissionRows("h1");
		expect(rowsB.length).toBeGreaterThan(0);
		expect(rowsB.every((u) => u.sessionId === "B")).toBe(true);
		expect(JSON.stringify(rowsB[0])).toContain("Helper H wants to: Run ls");
		expect(seenA.permissionRows("h1")).toEqual([]);
	});

	it("answering in B resolves the helper's request on the wire", async () => {
		const { a, b } = await joinedPair();
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const answer = a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		internals(b).permissionManager.respond(requestIdOf(seenB.rows, "h1"), "allow");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});

	it("a nested helper's request (N started by H, started by B) also shows in B", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("H", linkOutput("N")));
		void a.c.handler.requestPermission(ask("N", "n1"));
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("N")).toBe(true);
		expect(a.c.permissionManager.hasPendingFor("N")).toBe(false);
	});

	it("T1c: a request that arrives before B adopts renders in B only after its queue, in order", async () => {
		const a = running("A");
		const b = await join(a, "B", { adopt: false });
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "earlier" } }));
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(seenB.permissionRows("h1")).toEqual([]);
		await adopt(b, "B");
		await flush();
		const firstRow = seenB.rows.findIndex((u) => (u as { toolCallId?: string }).toolCallId === "H:h1");
		const firstText = seenB.rows.findIndex((u) => u.type === "agent_message_chunk");
		expect(firstRow).toBeGreaterThan(-1);
		expect(firstText).toBeGreaterThan(-1);
		expect(firstText).toBeLessThan(firstRow);
	});

	it("the keeper's own helper still asks in the keeper's tab", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("A", linkOutput("K")));
		void a.c.handler.requestPermission(ask("K", "k1"));
		await flush();
		expect(a.c.permissionManager.hasPendingFor("K")).toBe(true);
		expect(internals(b).permissionManager.hasPendingFor("K")).toBe(false);
	});
});

describe("I504 T2 (I536): Auto-allow follows the agent, whichever chat the request shows in", () => {
	it("with the agent's Auto-allow on, B's helper is answered at once", async () => {
		const { a } = await joinedPair();
		agentAutoAllow.on = true;
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const answer = a.c.handler.requestPermission(ask("H", "h1"));
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});
});

describe("I504 T3: the joined chat closes while the request waits", () => {
	it("close (releaseView) moves the request to A's tab unanswered; answering there resolves it", async () => {
		const { a, b } = await joinedPair();
		const seenA = rowsOf(a.client);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		let settled = false;
		const answer = a.c.handler.requestPermission(ask("H", "h1")).then((r) => {
			settled = true;
			return r;
		});
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);

		b.releaseView();
		await flush();
		expect(settled).toBe(false);
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(false);
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(true);
		const rowsA = seenA.permissionRows("h1");
		expect(rowsA.length).toBeGreaterThan(0);
		expect(rowsA.every((u) => u.sessionId === "A")).toBe(true);
		expect(JSON.stringify(rowsA[0])).toContain("Helper H wants to: Run ls");

		a.c.permissionManager.respond(requestIdOf(seenA.rows, "h1"), "reject");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
	});

	it("New chat or sleep (disconnect drops the attachment) moves it to A too, not cancelled", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		let settled = false;
		void a.c.handler.requestPermission(ask("H", "h1")).then(() => {
			settled = true;
		});
		await flush();
		await b.disconnect();
		await flush();
		expect(settled).toBe(false);
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(true);
	});

	it("T3d: after the drop, B's own row for the moved request is no longer active and says where it went", async () => {
		const { a, b } = await joinedPair();
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		await b.disconnect();
		await flush();
		const last = seenB.permissionRows("h1").at(-1) as unknown as { permissionRequest: { isActive?: boolean }; title?: string; status?: string };
		expect(last.permissionRequest.isActive).toBe(false);
		expect(last.status).toBe("completed");
		expect(last.title).toBe("Helper H asked to: Run ls. This request moved to another chat's tab.");
	});

	it("a request that arrives while B isn't on the process waits in A, and B rejoining leaves it there", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await b.disconnect();
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(true);
		await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
		await adopt(b, "B");
		await flush();
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(true);
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(false);
	});
});

describe("I504 T4: the request held in B counts as the helper working on A's process", () => {
	it("A counts H working (close confirm, hold) and the turn end settles the request in B", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const answer = a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(a.client.countWorkingHelpers()).toBe(1);
		expect(a.client.getHelperRows().find((r) => r.sessionId === "H")?.pending).toBe(true);

		await a.c.handler.sessionUpdate(upd("H", marker({ kind: "turn_end", turnId: "x", turnEnd: { stopReason: "cancelled" } })));
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(false);
	});
});

describe("I504 T5: Helpers lists and Review", () => {
	it("B lists H as Needs approval and its Review scrolls in B; A's list no longer has H", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();

		const viewA = render(<ChatTray client={a.client} chatSessionId="A" />);
		expect(trayTitles(viewA.container)).toEqual([]);
		viewA.unmount();

		const scrollTo = vi.fn();
		const findOwnerTab = vi.fn(() => null);
		const ports: HelperReviewPorts = {
			locate: (id) => b.locateProcessHelperRequest(id),
			joined: () => b.isAttached() && !b.isAttachedAsHelper(),
			isOwnChat: (id) => id === "B",
			findChatTab: () => null,
			findOwnerTab,
			notify: vi.fn(),
			scrollTo,
			openTab: vi.fn(),
		};
		render(<ChatTray client={b} chatSessionId="B" onReview={(id) => runHelperReview(id, ports)} />);
		expect(trayTitles(document.body)).toEqual(["H"]);
		await act(async () => {
			screen.getByRole("button", { name: "Review H" }).click();
		});
		expect(scrollTo).toHaveBeenCalledWith("H:h1");
		expect(findOwnerTab).not.toHaveBeenCalled();
	});

	it("A's Review of a request held in B reveals B's tab and reviews there", async () => {
		const { a } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(a.client.locateHelperRequest("H")).toEqual({ kind: "chat", chatSessionId: "B", toolCallId: "H:h1" });
		const holder = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const ports: HelperReviewPorts = {
			locate: (id) => a.client.locateProcessHelperRequest(id),
			joined: () => false,
			isOwnChat: (id) => id === "A",
			findChatTab: (id) => (id === "B" ? holder : null),
			findOwnerTab: () => null,
			notify: vi.fn(),
			scrollTo: vi.fn(),
			openTab: vi.fn(),
		};
		runHelperReview("H", ports);
		expect(holder.reveal).toHaveBeenCalled();
		expect(holder.reviewHelperRequest).toHaveBeenCalledWith("H");
		expect(ports.scrollTo).not.toHaveBeenCalled();
	});
});

describe("I504 T5c: B's list follows the request as it arrives and is answered", () => {
	it("mounted first, B's tray shows Review H when the request arrives and drops it after the answer", async () => {
		const { a, b } = await joinedPair();
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		render(<ChatTray client={b} chatSessionId="B" />);
		expect(screen.queryByRole("button", { name: "Review H" })).toBeNull();
		await act(async () => {
			void a.c.handler.requestPermission(ask("H", "h1"));
			await flush();
		});
		expect(screen.getByRole("button", { name: "Review H" })).not.toBeNull();
		await act(async () => {
			internals(b).permissionManager.respond(requestIdOf(seenB.rows, "h1"), "allow");
			await flush();
		});
		expect(screen.queryByRole("button", { name: "Review H" })).toBeNull();
	});
});

describe("I504 T7: Stop in the joined chat keeps its helper's request", () => {
	it("b.cancel(B) cancels B's own request, not H's", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		let settled = false;
		void a.c.handler.requestPermission(ask("H", "h1")).then(() => {
			settled = true;
		});
		const own = a.c.handler.requestPermission(ask("B", "b1"));
		await flush();
		const seenB = rowsOf(b);
		await b.cancel("B");
		await flush();
		await expect(own).resolves.toEqual({ outcome: { outcome: "cancelled" } });
		expect(settled).toBe(false);
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		// B's Stop wrote no settle for H's row: it stays active and uncancelled.
		const touchedH = seenB.permissionRows("h1") as unknown as Array<{ permissionRequest: { isCancelled?: boolean; isActive?: boolean } }>;
		expect(touchedH.some((u) => u.permissionRequest.isCancelled === true || u.permissionRequest.isActive === false)).toBe(false);
	});
});

describe("I504 T10: a request queued during H's attach, then the attach ends with no route", () => {
	it("goes to B (drainToTabless), shown under B, and answering in B resolves the wire", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		a.c.handler.expectRoute("H");
		const seenB = rowsOf(b);
		const answer = a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(false);
		a.c.handler.cancelExpectedRoute("H");
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(false);
		expect(seenB.permissionRows("h1").every((u) => u.sessionId === "B")).toBe(true);
		internals(b).permissionManager.respond(requestIdOf(seenB.rows, "h1"), "allow");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});
});

describe("I504 T11 (I536): the spawn reservation reads the agent's Auto-allow", () => {
	it("Auto-allow off: H's spawn request waits in B and reserves nothing yet", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		// No helper limit, so the request reaches the reservation step.
		(a.c.handler as unknown as { helperLimit: () => { limit: null; pendingFor: (id: string) => boolean } }).helperLimit = () => ({
			limit: null,
			pendingFor: () => false,
		});
		const res = a.c.handler.requestPermission({
			sessionId: "H",
			toolCall: { toolCallId: "sp2", title: "Start a helper" },
			options: [
				{ optionId: "allow", name: "Yes", kind: "allow_once" },
				{ optionId: "reject", name: "No", kind: "reject_once" },
			],
			_meta: { kiro: { toolId: "create_session" } },
		} as unknown as acp.RequestPermissionRequest);
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(openSpawnCount(a.c.handler.getHelperRegistry())).toBe(0);
		void res;
	});
});

describe("I504 T7b: a helper tab's own Stop still cancels its own request", () => {
	it("h.cancel(H) answers H's request cancelled", async () => {
		const { a } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const h = new AcpClient(plugin());
		await h.attach(a.client, "H", { tabId: "tH", parentGeneration: a.client.getProcessGeneration() });
		expect(h.isAttachedAsHelper()).toBe(true);
		await adopt(h, "H");
		const answer = a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		expect(internals(h).permissionManager.hasPendingFor("H")).toBe(true);
		await h.cancel("H");
		await expect(answer).resolves.toEqual({ outcome: { outcome: "cancelled" } });
	});
});

describe("I504 T9: a joined chat's helper's spawn note shows in that chat", () => {
	it("H's spawn over the limit writes the note into B under session B; A gets none", async () => {
		const { a, b } = await joinedPair();
		const seenA = rowsOf(a.client);
		const seenB = rowsOf(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("H", marker({ kind: "turn_start", turnStart: true, turnId: "w1" })));
		(a.c.handler as unknown as { helperLimit: () => { limit: number; pendingFor: (id: string) => boolean } }).helperLimit = () => ({
			limit: 1,
			pendingFor: () => false,
		});
		const spawnAsk = {
			sessionId: "H",
			toolCall: { toolCallId: "sp1", title: "Start a helper" },
			options: [
				{ optionId: "allow", name: "Yes", kind: "allow_once" },
				{ optionId: "reject", name: "No", kind: "reject_once" },
			],
			_meta: { kiro: { toolId: "create_session" } },
		} as unknown as acp.RequestPermissionRequest;
		await a.c.handler.requestPermission(spawnAsk);
		await flush();
		const notesB = seenB.rows.filter((u) => u.type === "helper_spawn_note");
		expect(notesB.map((u) => (u as unknown as { note: string }).note)).toContain("limit_rejected");
		expect(notesB.every((u) => u.sessionId === "B")).toBe(true);
		expect(seenA.rows.filter((u) => u.type === "helper_spawn_note")).toEqual([]);
	});
});

describe("I504 T8: two joined chats", () => {
	it("each joined chat's helper asks in its own chat", async () => {
		const { a, b } = await joinedPair();
		const c = await join(a, "C");
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("C", linkOutput("J")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		void a.c.handler.requestPermission(ask("J", "j1"));
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(internals(b).permissionManager.hasPendingFor("J")).toBe(false);
		expect(internals(c).permissionManager.hasPendingFor("J")).toBe(true);
		expect(internals(c).permissionManager.hasPendingFor("H")).toBe(false);
		expect(a.c.permissionManager.hasPendingFor("H") || a.c.permissionManager.hasPendingFor("J")).toBe(false);
	});
});

describe("I504 T6: a helper tab that closes with a request moves it to the chat that started it", () => {
	it("H's own tab closes with a request waiting: it moves to B, not A", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const h = new AcpClient(plugin());
		await h.attach(a.client, "H", { tabId: "tH", parentGeneration: a.client.getProcessGeneration() });
		expect(h.isAttachedAsHelper()).toBe(true);
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		const seenB = rowsOf(b);
		h.releaseView();
		await flush();
		expect(internals(b).permissionManager.hasPendingFor("H")).toBe(true);
		expect(a.c.permissionManager.hasPendingFor("H")).toBe(false);
		const rowsB = seenB.permissionRows("h1");
		expect(rowsB.length).toBeGreaterThan(0);
		expect(rowsB.every((u) => u.sessionId === "B")).toBe(true);
		expect(JSON.stringify(rowsB[0])).toContain("Helper H wants to: Run ls");
	});
});

describe("I546: Review in a joined chat points at the helper's own card", () => {
	it("with an earlier request waiting in B, H2's Review scrolls to H2's card with no notice", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H2")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		void a.c.handler.requestPermission(ask("H2", "h2"));
		await flush();
		const scrollTo = vi.fn();
		const notify = vi.fn();
		const ports: HelperReviewPorts = {
			locate: (id) => b.locateProcessHelperRequest(id),
			joined: () => b.isAttached() && !b.isAttachedAsHelper(),
			isOwnChat: (id) => id === "B",
			findChatTab: () => null,
			findOwnerTab: () => null,
			notify,
			scrollTo,
			openTab: vi.fn(),
		};
		runHelperReview("H2", ports);
		expect(scrollTo).toHaveBeenCalledWith("H2:h2");
		expect(notify).not.toHaveBeenCalled();
	});
});

void acp;
