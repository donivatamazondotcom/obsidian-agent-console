/**
 * Agent-Spawned Sessions b3, commit 7: menu actions in a helper tab open a
 * new tab (D6), the §8-attached tab's drop raises `helperStale` (D4), and
 * Recently closed (T29b).
 *
 * - `openInNewTabIfHelperTab`, read at the entry of both in-place
 *   dispatchers: in a helper tab (attached as a helper, or carrying
 *   `spawnedBy`) the action calls `onOpenNewChat` once and nothing reaches
 *   the parent's connection; the tab stays attached. In a §8-attached tab
 *   without `spawnedBy` it lets the in-place branch run; with `spawnedBy`
 *   (a detached helper tab §8 attached again) it opens a new tab.
 * - `dropAttachmentRaisingStale`, the §8-attached tab's drop port: raises
 *   `helperStale` only when the read right before `disconnect()` named the
 *   session and its record has `helperOf`. A parent process end while the
 *   confirm is open stops the action with its row before the drop.
 * - `buildClosedTabRecord` captures nothing for an attached tab;
 *   `createGroupReopener`'s `openLive` port takes the §2 path for a helper
 *   that is live again, so it never loads it in a second process.
 *
 * Seams: the exported runners ChatPanel's dispatchers and ChatView's close
 * handlers call (no test mounts ChatPanel or ChatView, I404 item 6), with
 * real AcpClients whose wire is faked (R2, R4). Assertions are on the wire,
 * the client facts and the stored record (R3). Literals (R5).
 *
 * Spec: [[Agent-Spawned Sessions b3 – build plan]] D4, D6, commit 7.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ProcessOps } from "../../acp/process-teardown";
import {
	dropAttachmentRaisingStale,
	openInNewTabIfHelperTab,
	runGuardedSteps,
	runHelperDeparture,
} from "../ChatPanel";
import { createGroupReopener, type GroupReopenDeps } from "../../services/group-reopen";
import { makeEpochGuard } from "../../resolvers/helper-tab";
import {
	buildClosedTabRecord,
	skipsRecentlyClosed,
} from "../../services/recently-closed-stack";

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: ProcessOps;
	handler: { sessionUpdate: (p: acp.SessionNotification) => Promise<void> };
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
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(pluginStub());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	const request = vi.fn(() => Promise.resolve({}));
	const notify = vi.fn(() => Promise.resolve());
	c.connection = { agent: { request, notify } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = INIT;
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, request, notify };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
const tstart = (id: string) => ({
	sessionUpdate: "session_info_update",
	_meta: { kiro: { kind: "turn_start", turnStart: true, turnId: id } },
});

/** A working helper H on parent P, and H's tab attached for a load. */
async function helperTab() {
	const parent = running("P");
	await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
	await parent.c.handler.sessionUpdate(upd("H", tstart("t1")));
	const tab = new AcpClient(pluginStub());
	await tab.attach(parent.client, "H", { mode: "load", tabId: "tab-H" });
	await tab.loadSession("H", "/vault");
	return { parent, tab };
}

/** A tab §8 attached: the session is on P's process but not a linked helper. */
async function section8Tab() {
	const parent = running("P");
	const tab = new AcpClient(pluginStub());
	await tab.attach(parent.client, "U", { tabId: "tab-U" });
	return { parent, tab };
}

beforeEach(() => {
	vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => vi.restoreAllMocks());

function entryPorts(tab: AcpClient, spawnedBy: boolean) {
	const openNewChat = vi.fn();
	return {
		openNewChat,
		ports: {
			isAttachedAsHelper: () => tab.isAttachedAsHelper(),
			hasSpawnedBy: () => spawnedBy,
			openNewChat,
		},
	};
}

describe("isAttachedAsHelper (D6 Which tabs)", () => {
	it("true from the moment a helper's tab is attached, before any marking render", async () => {
		const { tab } = await helperTab();
		expect(tab.isAttached()).toBe(true);
		expect(tab.isAttachedAsHelper()).toBe(true);
	});

	it("false in a §8-attached tab, an ordinary tab, and a helper tab after release", async () => {
		const { tab: s8 } = await section8Tab();
		expect(s8.isAttached()).toBe(true);
		expect(s8.isAttachedAsHelper()).toBe(false);
		expect(running("S").client.isAttachedAsHelper()).toBe(false);
		const { tab } = await helperTab();
		tab.releaseView();
		expect(tab.isAttachedAsHelper()).toBe(false);
	});
});

describe("openInNewTabIfHelperTab (D6 dispatcher entry)", () => {
	for (const action of ["agentSwitch", "newChat", "newChatInDirectory"] as const) {
		it(`${action} in an attached helper tab opens a new tab and leaves the helper alone`, async () => {
			const { parent, tab } = await helperTab();
			// A click between the attach and the marking render: no spawnedBy.
			const { ports, openNewChat } = entryPorts(tab, false);
			expect(openInNewTabIfHelperTab(action, ports)).toBe(true);
			expect(openNewChat).toHaveBeenCalledTimes(1);
			expect(tab.isAttached()).toBe(true);
			expect(tab.getAttachedHelperId()).toBe("H");
			expect(parent.notify).not.toHaveBeenCalled();
			expect(parent.request).not.toHaveBeenCalledWith(
				acp.methods.agent.session.close,
				expect.anything(),
			);
		});
	}

	it("a detached marked helper tab opens a new tab and keeps holding the helper ID", async () => {
		const { parent, tab } = await helperTab();
		await parent.client.disconnect();
		expect(tab.isAttached()).toBe(false);
		const { ports, openNewChat } = entryPorts(tab, true);
		expect(openInNewTabIfHelperTab("newChat", ports)).toBe(true);
		expect(openNewChat).toHaveBeenCalledTimes(1);
		expect(tab.getSessionId()).toBe("H");
	});

	it("a §8-attached tab without spawnedBy keeps the in-place branch", async () => {
		const { tab } = await section8Tab();
		const { ports, openNewChat } = entryPorts(tab, false);
		expect(openInNewTabIfHelperTab("newChatInDirectory", ports)).toBe(false);
		expect(openNewChat).not.toHaveBeenCalled();
	});

	it("round-6 L1: a detached helper tab §8 attached again opens a new tab and sends no session/cancel", async () => {
		const { parent, tab } = await section8Tab();
		const { ports, openNewChat } = entryPorts(tab, true);
		expect(openInNewTabIfHelperTab("newChatInDirectory", ports)).toBe(true);
		expect(openNewChat).toHaveBeenCalledTimes(1);
		expect(tab.isAttached()).toBe(true);
		expect(parent.notify).not.toHaveBeenCalled();
	});

	it("an ordinary tab keeps the in-place branch", () => {
		const { client } = running("S");
		const { ports, openNewChat } = entryPorts(client, false);
		expect(openInNewTabIfHelperTab("agentSwitch", ports)).toBe(false);
		expect(openNewChat).not.toHaveBeenCalled();
	});
});

function staleStore(records: Record<string, { helperOf?: string }>) {
	const raised: string[] = [];
	return {
		raised,
		hasHelperOf: (id: string) => records[id]?.helperOf !== undefined,
		markHelperStale: (id: string) => {
			raised.push(id);
			return Promise.resolve();
		},
	};
}

describe("D4: the §8-attached tab's drop raises helperStale", () => {
	it("New chat in a §8-attached tab holding a helperOf record raises helperStale once", async () => {
		const { tab } = await section8Tab();
		const store = staleStore({ U: { helperOf: "P" } });
		const guard = makeEpochGuard({
			getEpoch: () => tab.getAttachEpoch(),
			isAttached: () => tab.isAttached(),
		});
		const onStop = vi.fn();
		const completed = await runGuardedSteps(
			[
				() => undefined, // the confirm, accepted
				() => {
					runHelperDeparture("U", {
						attached: true,
						lazyReset: vi.fn(),
						unbindSessionId: vi.fn(),
						drop: () =>
							dropAttachmentRaisingStale({
								getAttachedHelperId: () => tab.getAttachedHelperId(),
								disconnect: () => tab.disconnect(),
								...store,
								warn: vi.fn(),
							}),
						forgetSessionId: vi.fn(),
						clearFromView: vi.fn(),
						clearStatus: vi.fn(),
					});
					guard.rebase();
				},
			],
			guard,
			onStop,
		);
		expect(completed).toBe(true);
		expect(tab.isAttached()).toBe(false);
		expect(store.raised).toEqual(["U"]);
	});

	it("the parent's process ends while the confirm is open: the action stops with its row and nothing is raised", async () => {
		const { parent, tab } = await section8Tab();
		const store = staleStore({ U: { helperOf: "P" } });
		const guard = makeEpochGuard({
			getEpoch: () => tab.getAttachEpoch(),
			isAttached: () => tab.isAttached(),
		});
		const onStop = vi.fn();
		const drop = vi.fn(() =>
			dropAttachmentRaisingStale({
				getAttachedHelperId: () => tab.getAttachedHelperId(),
				disconnect: () => tab.disconnect(),
				...store,
				warn: vi.fn(),
			}),
		);
		const completed = await runGuardedSteps(
			[
				async () => {
					await parent.client.disconnect(); // while the confirm is open
				},
				() => drop(),
			],
			guard,
			onStop,
		);
		expect(completed).toBe(false);
		expect(onStop).toHaveBeenCalledWith("stopped");
		expect(drop).not.toHaveBeenCalled();
		expect(store.raised).toEqual([]);
	});

	it("the drop port alone raises nothing when the read names no session", () => {
		const store = staleStore({ U: { helperOf: "P" } });
		const disconnect = vi.fn(() => Promise.resolve());
		dropAttachmentRaisingStale({
			getAttachedHelperId: () => null,
			disconnect,
			...store,
			warn: vi.fn(),
		});
		expect(disconnect).toHaveBeenCalledTimes(1);
		expect(store.raised).toEqual([]);
	});

	it("the drop port alone raises nothing when the record has no helperOf", () => {
		const store = staleStore({ U: {} });
		const disconnect = vi.fn(() => Promise.resolve());
		dropAttachmentRaisingStale({
			getAttachedHelperId: () => "U",
			disconnect,
			...store,
			warn: vi.fn(),
		});
		expect(disconnect).toHaveBeenCalledTimes(1);
		expect(store.raised).toEqual([]);
	});

	it("reads the attached ID before disconnect clears it", async () => {
		const { tab } = await section8Tab();
		const store = staleStore({ U: { helperOf: "P" } });
		dropAttachmentRaisingStale({
			getAttachedHelperId: () => tab.getAttachedHelperId(),
			disconnect: () => tab.disconnect(),
			...store,
			warn: vi.fn(),
		});
		expect(tab.getAttachedHelperId()).toBeNull();
		await new Promise((r) => setTimeout(r, 0));
		expect(store.raised).toEqual(["U"]);
	});

	it("still raises helperStale when disconnect rejects (review r2 L1)", async () => {
		const store = staleStore({ U: { helperOf: "P" } });
		const warn = vi.fn();
		dropAttachmentRaisingStale({
			getAttachedHelperId: () => "U",
			disconnect: () => Promise.reject(new Error("boom")),
			...store,
			warn,
		});
		await new Promise((r) => setTimeout(r, 0));
		expect(store.raised).toEqual(["U"]);
		expect(warn).toHaveBeenCalledWith("[b3] disconnect failed:", expect.any(Error));
	});

	it("raises helperStale only after disconnect resolves (review L1)", async () => {
		const store = staleStore({ U: { helperOf: "P" } });
		let finish!: () => void;
		dropAttachmentRaisingStale({
			getAttachedHelperId: () => "U",
			disconnect: () => new Promise<void>((r) => (finish = r)),
			...store,
			warn: vi.fn(),
		});
		await Promise.resolve();
		expect(store.raised).toEqual([]);
		finish();
		await new Promise((r) => setTimeout(r, 0));
		expect(store.raised).toEqual(["U"]);
	});
});

describe("T29b: Recently closed", () => {
	const tab = { agentId: "kiro-cli", label: "Helper" };

	it("an attached helper tab is not captured", () => {
		expect(buildClosedTabRecord({ tab, sessionId: "H", position: 1, skipsCapture: true })).toBeNull();
	});

	it("I484: a real §8-joined tab is captured; a real attached helper tab is not", async () => {
		const { tab: s8 } = await section8Tab();
		expect(s8.isAttached()).toBe(true);
		expect(
			buildClosedTabRecord({
				tab,
				sessionId: "U",
				position: 0,
				skipsCapture: skipsRecentlyClosed(s8),
			}),
		).toMatchObject({ sessionId: "U" });
		const { tab: helper } = await helperTab();
		expect(helper.isAttached()).toBe(true);
		expect(
			buildClosedTabRecord({
				tab,
				sessionId: "H",
				position: 1,
				skipsCapture: skipsRecentlyClosed(helper),
			}),
		).toBeNull();
	});

	it("a detached helper tab is captured as today", () => {
		expect(buildClosedTabRecord({ tab, sessionId: "H", position: 1, skipsCapture: false })).toEqual({
			sessionId: "H",
			label: "Helper",
			labelIsCustom: false,
			agentId: "kiro-cli",
			position: 1,
		});
	});

	const groupDeps = (
		group: ReturnType<typeof buildClosedTabRecord>[],
		openLive: (id: string) => boolean,
	) => {
		const stack = [group.filter((r): r is NonNullable<typeof r> => r !== null)];
		const d: GroupReopenDeps<string> = {
			pop: () => stack.pop() ?? null,
			pushBack: vi.fn(),
			isHeld: () => false,
			openLive,
			reveal: vi.fn(),
			load: vi.fn(async (r) => `data-${r.sessionId}`),
			isAlive: () => true,
			insert: vi.fn(),
			notifyEmpty: vi.fn(),
		};
		return d;
	};

	it("a captured helper that is live again reopens through the §2 path, not a second process", async () => {
		const record = buildClosedTabRecord({ tab, sessionId: "H", position: 1 });
		const openLive = vi.fn((id: string) => id === "H");
		const d = groupDeps([record], openLive);
		await createGroupReopener(() => d)();
		expect(openLive).toHaveBeenCalledWith("H");
		expect(d.load).not.toHaveBeenCalled();
		expect(d.insert).not.toHaveBeenCalled();
		expect(d.reveal).not.toHaveBeenCalled();
	});

	it("in a reopened group, only the helper that is live again skips the load; the rest restore as today", async () => {
		const helper = buildClosedTabRecord({ tab, sessionId: "H", position: 1 });
		const chat = buildClosedTabRecord({ tab: { agentId: "kiro-cli", label: "Chat" }, sessionId: "S", position: 0 });
		const d = groupDeps([helper, chat], (id) => id === "H");
		await createGroupReopener(() => d)();
		expect(d.insert).toHaveBeenCalledWith([chat], ["data-S"]);
	});
});
