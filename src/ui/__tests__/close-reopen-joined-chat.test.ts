/**
 * Closing and reopening a chat that joined another chat's Kiro process (§8).
 *
 * - I488: closing a joined tab and reopening it at once must not let the old
 *   tab's release clear the reopened tab's entry in the parent's helper
 *   registry. The close's release finishes in the close's own task, and
 *   every reopen joins later, so the race can't happen; the test pins that
 *   order (it goes red if the close route waits one task before releasing).
 * - I489: the one Recently closed capture ChatView's single close, bulk
 *   close and reopenable count run (`closedRecordFor`, through the
 *   `closingPortsFor` builder ChatView uses), with real clients, and its
 *   record reopening into the keeper's process.
 * - I491 review L2: a reopened joined tab shows the running turn through the
 *   real acquisition path (`useLazySession.adoptNow` → `reconnectExistingSession`
 *   → `deliverAdoptQueue`), and the client contract that makes the hook's
 *   order matter (delivering before the load shows nothing and uses up the
 *   queue).
 *
 * Seams: real AcpClients whose agent wire is faked (as in
 * helper-sessions-section8-close-terminals.test.ts), the real close route
 * `retireClosedTabClient`, the real reopen pipeline (`createGroupReopener` →
 * `seedReopenedTabs` → `runReopenJoin` → `AcpClient.attach`), and the real
 * `useLazySession` hook. No ChatView or ChatPanel mount (I404 item 6), so
 * which ChatView callback feeds which closing port stays untested (R2, R4).
 * Assertions are on the parent's registry, the clients' attachment, the
 * captured records and the engine-turn effects a tab receives (R3).
 * Literals (R5).
 *
 * Issues: [[I488 Close then quick reopen can clear the reopened tab's registry entry]],
 * [[I489 No test covers ChatView's Recently closed capture sites]].
 */
import type { ChildProcess } from "child_process";
import type * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ProcessOps } from "../../acp/process-teardown";
import type { SessionUpdate } from "../../types/session";
import { retireClosedTabClient } from "../../services/retire-live-session";
import {
	closedRecordFor,
	closingPortsFor,
	type ClosedTabRecord,
	type ClosingTabPorts,
} from "../../services/recently-closed-stack";
import { createGroupReopener } from "../../services/group-reopen";
import type { SessionKeeper } from "../../services/view-registry";
import type { UnsentDiscardDecision } from "../../resolvers/unsent-discard";
import { useLazySession } from "../../hooks/useLazySession";
import { reconnectExistingSession } from "../../hooks/loadExistingSessionFlow";
import { runReopenJoin, seedReopenedTabs } from "../ChatView";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: ProcessOps;
	handler: {
		sessionUpdate: (p: acp.SessionNotification) => Promise<void>;
		getHelperRegistry: () => {
			sessions: Record<
				string,
				{ tabId?: string | null; turnStartedAt?: number } | undefined
			>;
		};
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
const INIT = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };

function pluginStub() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false, nodePath: "" },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(pluginStub());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	c.connection = {
		agent: {
			request: vi.fn(() => Promise.resolve({})),
			notify: vi.fn(() => Promise.resolve()),
		},
	};
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const tstart = (id: string) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: id } },
});
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

const KEEP = { kind: "keep", reason: "no-session" } as const;
const registryOf = (parent: ReturnType<typeof running>) => parent.c.handler.getHelperRegistry();

/** A tab's client, recording the engine-turn effects its listeners get. */
function listened() {
	const client = new AcpClient(pluginStub());
	const received: SessionUpdate[] = [];
	client.onSessionUpdate((u) => received.push(u));
	const starts = () =>
		(
			received.filter((u) => u.type === "engine_turn_effect") as Array<
				SessionUpdate & { effect: string; turnId: string; startedAt?: number }
			>
		).filter((e) => e.effect === "start");
	return { client, starts };
}

/**
 * P runs U, a chat whose turn t1 started on P's process (so P's registry
 * tracks U), and tab-A has joined U there (§8).
 */
async function joinedTab() {
	const parent = running("P");
	await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
	const tabA = new AcpClient(pluginStub());
	await tabA.attach(parent.client, "U", { tabId: "tab-A" });
	return { parent, tabA };
}

/** P links helper H, whose tab-H is attached as its helper tab. */
async function helperTab() {
	const parent = running("P");
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
	const tab = new AcpClient(pluginStub());
	await tab.attach(parent.client, "H", { mode: "load", tabId: "tab-H" });
	await tab.loadSession("H", "/vault");
	return { parent, tab };
}

const keeperFor = (parent: ReturnType<typeof running>): SessionKeeper => ({
	viewId: "v1",
	tabId: "tab-P",
	label: "P",
	sessionId: "P",
	generation: parent.client.getProcessGeneration(),
	client: parent.client,
});

/** ChatView's closing ports for these tabs, built the way ChatView builds them. */
function portsFor(
	clients: Map<string, AcpClient>,
	sessions: Record<string, string>,
	decisions: Record<string, UnsentDiscardDecision> = {},
): ClosingTabPorts {
	return closingPortsFor({
		snapshotUnsentDiscard: (id) => decisions[id] ?? KEEP,
		getSessionId: (id) => sessions[id] ?? null,
		getRecordId: (id) => `rec-${id}`,
		clientsRef: { current: clients },
	});
}

/** The reopen command for one closed group, joining `keeper` in tab-B. */
function reopenInto(
	records: ClosedTabRecord[],
	keeper: SessionKeeper,
	tabB: AcpClient,
	notifyEmpty: () => void = () => {},
) {
	const stack = records.length > 0 ? [records] : [];
	return createGroupReopener<string>(() => ({
		pop: () => stack.pop() ?? null,
		pushBack: () => {},
		// closeTabNow removes the closed tab from the tab list in the same block.
		isHeld: () => false,
		openLive: () => false,
		reveal: () => {},
		load: async () => "loaded",
		isAlive: () => true,
		insert: (inserted) =>
			seedReopenedTabs(
				inserted.map((r) => ({
					tabId: "tab-B",
					sessionId: r.sessionId,
					recordId: r.recordId,
					messages: [],
					contextNotes: [],
					record: {},
				})),
				{
					setPayload: () => {},
					persistIds: () => {},
					join: (tabId, sessionId, payloadHasHelperLoad) =>
						runReopenJoin(sessionId, payloadHasHelperLoad, {
							findSessionHolder: () => null,
							findSessionKeeper: () => keeper,
							attach: (k) => {
								void tabB.attach(k.client, sessionId, {
									tabId,
									parentGeneration: k.generation,
								});
							},
						}),
				},
			),
		notifyEmpty,
	}))();
}

const TAB_A = { tabId: "tab-A", label: "U", labelIsCustom: false, agentId: "kiro-cli" };

beforeEach(() => vi.spyOn(process, "kill").mockImplementation(() => true));
afterEach(() => vi.restoreAllMocks());

describe("I488: close then immediate reopen of a §8-joined tab", () => {
	it("the reopened tab keeps its registry entry when the reopen starts in the same block as the close", async () => {
		const { parent, tabA } = await joinedTab();
		expect(registryOf(parent).sessions.U?.tabId).toBe("tab-A");
		const { record } = closedRecordFor(
			{ tab: TAB_A, position: 0 },
			portsFor(new Map([["tab-A", tabA]]), { "tab-A": "U" }),
		);
		expect(record).not.toBeNull();
		const tabB = new AcpClient(pluginStub());

		// One synchronous block: the close route, then the reopen command,
		// whose transcript load resolves at once (faster than a disk read).
		const closing = retireClosedTabClient(tabA, KEEP, () => {});
		const reopening = reopenInto([record as ClosedTabRecord], keeperFor(parent), tabB);
		await Promise.all([closing, reopening]);
		await Promise.resolve();

		expect(tabA.isAttached()).toBe(false);
		expect(tabB.isAttached()).toBe(true);
		expect(registryOf(parent).sessions.U?.tabId).toBe("tab-B");
	});
});

describe("I489: one Recently closed capture for close, bulk close and the count", () => {
	it("captures a §8-joined tab, with its session, record and position", async () => {
		const { tabA } = await joinedTab();
		const { unsentDiscard, record } = closedRecordFor(
			{ tab: TAB_A, position: 2 },
			portsFor(new Map([["tab-A", tabA]]), { "tab-A": "U" }),
		);
		expect(unsentDiscard).toEqual({ kind: "keep", reason: "no-session" });
		expect(record).toEqual({
			sessionId: "U",
			recordId: "rec-tab-A",
			label: "U",
			labelIsCustom: false,
			agentId: "kiro-cli",
			position: 2,
		});
	});

	it("keeps a bulk close's anchor on the record", async () => {
		const { tabA } = await joinedTab();
		const { record } = closedRecordFor(
			{ tab: TAB_A, position: 1, afterTabId: "tab-K" },
			portsFor(new Map([["tab-A", tabA]]), { "tab-A": "U" }),
		);
		expect(record).toMatchObject({ sessionId: "U", position: 1, afterTabId: "tab-K" });
	});

	it("skips an attached helper tab", async () => {
		const { tab } = await helperTab();
		const { record } = closedRecordFor(
			{ tab: { ...TAB_A, tabId: "tab-H", label: "H" }, position: 0 },
			portsFor(new Map([["tab-H", tab]]), { "tab-H": "H" }),
		);
		expect(record).toBeNull();
	});

	it("skips a tab whose never-sent session is deleted, and hands the close that decision", () => {
		const del = { kind: "delete", sessionId: "N" } as const;
		const { unsentDiscard, record } = closedRecordFor(
			{ tab: { ...TAB_A, tabId: "tab-N", label: "N" }, position: 0 },
			portsFor(new Map(), { "tab-N": "N" }, { "tab-N": del }),
		);
		expect(unsentDiscard).toEqual({ kind: "delete", sessionId: "N" });
		expect(record).toBeNull();
	});

	it("reads the live client map, so a map replaced after the ports were built counts", async () => {
		const clientsRef = { current: new Map<string, AcpClient>() };
		const ports = closingPortsFor({
			snapshotUnsentDiscard: () => KEEP,
			getSessionId: () => "H",
			getRecordId: () => "rec-tab-H",
			clientsRef,
		});
		const { tab } = await helperTab();
		clientsRef.current = new Map([["tab-H", tab]]);
		expect(
			closedRecordFor({ tab: { ...TAB_A, tabId: "tab-H", label: "H" }, position: 0 }, ports)
				.record,
		).toBeNull();
	});

	it("the captured §8 record reopens into the keeper's process", async () => {
		const { parent, tabA } = await joinedTab();
		const { record } = closedRecordFor(
			{ tab: TAB_A, position: 0 },
			portsFor(new Map([["tab-A", tabA]]), { "tab-A": "U" }),
		);
		await retireClosedTabClient(tabA, KEEP, () => {});
		const tabB = new AcpClient(pluginStub());
		const notifyEmpty = vi.fn();

		await reopenInto(record ? [record] : [], keeperFor(parent), tabB, notifyEmpty);
		await Promise.resolve();

		expect(notifyEmpty).not.toHaveBeenCalled();
		expect(tabB.isAttached()).toBe(true);
		expect(tabB.getAttachedHelperId()).toBe("U");
		expect(registryOf(parent).sessions.U?.tabId).toBe("tab-B");
	});
});

describe("I491 L2: a reopened joined tab shows the running turn", () => {
	/** U joined P in tab-1, t1 started there, tab-1 closed; tab-2 joins U. */
	async function reopenedMidTurn() {
		const parent = running("P");
		const tab1 = new AcpClient(pluginStub());
		await tab1.attach(parent.client, "U", { tabId: "tab-1" });
		await tab1.loadSession("U", "/vault");
		await tab1.deliverAdoptQueue(tab1.getAttachEpoch());
		await parent.c.handler.sessionUpdate(upd("U", tstart("t1")));
		tab1.releaseView();
		const tab2 = listened();
		await tab2.client.attach(parent.client, "U", { tabId: "tab-2" });
		return { parent, tab2 };
	}

	it("through useLazySession's adopt: one start for t1, clocked from the keeper's record", async () => {
		const { parent, tab2 } = await reopenedMidTurn();
		const startedAt = registryOf(parent).sessions.U?.turnStartedAt;
		expect(startedAt).toEqual(expect.any(Number));
		const client = tab2.client;
		// ChatPanel's helperAdoptPort and its kept-ID load seam.
		const attached = {
			isAttached: () => client.isAttached(),
			getEpoch: () => client.getAttachEpoch(),
			deliverAdoptQueue: (epoch: number) => client.deliverAdoptQueue(epoch),
		};
		const { result } = renderHook(() =>
			useLazySession({
				acquireNewSession: () => Promise.resolve({ ok: true, sessionId: "own" }),
				loadExistingSession: (sessionId, stillCurrent) =>
					reconnectExistingSession({
						sessionId,
						cwd: "/vault",
						client,
						initialize: () => Promise.reject(new Error("no launch in a joined tab")),
						haveLocalHistory: () => false,
						onLoaded: () => {},
						setIgnoreUpdates: () => {},
						stillCurrent,
					}),
				sendPrompt: () => Promise.resolve(),
				attached,
			}),
		);

		let outcome = "";
		await act(async () => {
			outcome = await result.current.adoptNow("U");
		});

		expect(outcome).toBe("bound");
		expect(result.current.sessionId).toBe("U");
		const starts = tab2.starts();
		expect(starts).toHaveLength(1);
		expect(starts[0]).toMatchObject({ sessionId: "U", turnId: "t1", startedAt });
	});

	it("client contract: delivering before the load shows no start and uses up the queue", async () => {
		const { tab2 } = await reopenedMidTurn();
		const client = tab2.client;

		await expect(client.deliverAdoptQueue(client.getAttachEpoch())).resolves.toEqual({
			delivered: true,
			dropped: 0,
		});
		expect(tab2.starts()).toHaveLength(0);

		await client.loadSession("U", "/vault");
		await client.deliverAdoptQueue(client.getAttachEpoch());
		expect(tab2.starts()).toHaveLength(0);
	});
});
