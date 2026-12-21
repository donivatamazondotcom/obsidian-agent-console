/**
 * I501: a chat that joined another chat's Kiro process (§8, I420) keeps its
 * own Helpers list, and the keeper's list shows only its own helpers.
 *
 * Seams (R2): the real AcpClient pair (keeper A owns the process, B joins
 * it by `attach(A, "B")`), updates entering through A's handler protocol
 * entries, and the tray rendered through `useChatHelperTray`, the hook
 * ChatPanel calls (mount decision + rows source). Only the wire is faked
 * (R4). R3: the rendered rows, their state words and tooltips.
 *
 * Issue: [[I501 A chat that joined another chat's process loses its
 * Helpers list]].
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { SavedSessionInfo } from "../../types/session";
import { HelperTray } from "../HelperTray";
import { useChatHelperTray } from "../../hooks/useChatHelperTray";
import {
	ChatHelperTray,
	createHelperReviewPorts,
	runHelperReview,
	type HelperReviewPorts,
} from "../ChatHelperTray";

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

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string) {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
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

function record(over: Partial<SavedSessionInfo> & { sessionId: string }): SavedSessionInfo {
	return {
		recordId: `r-${over.sessionId}`,
		agentId: "kiro-cli",
		title: over.sessionId,
		createdAt: "2026-12-20T10:00:00.000Z",
		updatedAt: "2026-12-20T10:00:00.000Z",
		cwd: "/vault",
		...over,
	} as SavedSessionInfo;
}

/** The tray ChatPanel renders (`ChatHelperTray`), with its props. */
function ChatTray({
	client,
	chatSessionId,
	records = [],
	onReview = () => {},
}: {
	client: AcpClient;
	chatSessionId: string | null;
	records?: SavedSessionInfo[];
	onReview?: (id: string) => void;
}) {
	const recordId = chatSessionId ? `r-${chatSessionId}` : null;
	return (
		<div data-testid="panel">
			<ChatHelperTray
				client={client}
				trayChatSessionId={chatSessionId}
				recordId={recordId}
				savedSessions={records}
				getSnapshotSessions={() => records}
				isActive={false}
				onOpenHelper={() => {}}
				onReview={onReview}
				onClear={() => {}}
				now={() => 0}
			/>
		</div>
	);
}

function trayTitles(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll(".agent-client-helper-tray-title")).map(
		(b) => b.textContent ?? "",
	);
}
function rowOf(container: HTMLElement, title: string): HTMLElement | null {
	const btn = Array.from(container.querySelectorAll(".agent-client-helper-tray-title")).find(
		(b) => b.textContent === title,
	);
	return (btn?.closest(".agent-client-helper-tray-row") as HTMLElement | null) ?? null;
}

/** I504: adopt a joined client as the panel does (its current session becomes its ID). */
async function adoptInI501(client: AcpClient) {
	const id = client.getAttachedHelperId() ?? "";
	await client.loadSession(id, "/vault");
	await client.deliverAdoptQueue(client.getAttachEpoch());
}

/** Keeper A runs the process; B joined it (§8), not as a helper. */
async function joinedPair() {
	const a = running("A");
	const b = new AcpClient(plugin());
	await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
	expect(b.isAttached()).toBe(true);
	expect(b.isAttachedAsHelper()).toBe(false);
	return { a, b };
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

describe("I501 T1: a joined chat's tray lists the helpers it started", () => {
	it("B renders a tray with H's row (no Started by); A's tray has no H row", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		expect(a.client.getHelperRows().map((r) => [r.sessionId, r.parentSessionId])).toEqual([["H", "B"]]);

		const viewB = render(<ChatTray client={b} chatSessionId="B" />);
		expect(viewB.container.querySelector(".agent-client-helper-tray")).not.toBeNull();
		expect(trayTitles(viewB.container)).toEqual(["H"]);
		expect(rowOf(viewB.container, "H")?.getAttribute("aria-label") ?? "").not.toMatch(/Started by/);
		viewB.unmount();

		const viewA = render(<ChatTray client={a.client} chatSessionId="A" />);
		expect(trayTitles(viewA.container)).not.toContain("H");
	});
});

describe("I501 T2: a joined chat keeps its earlier helpers", () => {
	it("with no live helpers, B's tray shows its saved helper as Not running here", async () => {
		const { b } = await joinedPair();
		const records = [
			record({ sessionId: "B", title: "Launch kickoff" }),
			record({ sessionId: "E", title: "Earlier helper", helperOf: "B", helperLinks: 1 }),
		];
		render(<ChatTray client={b} chatSessionId="B" records={records} />);
		const row = rowOf(document.body, "Earlier helper");
		expect(row).not.toBeNull();
		expect(row?.querySelector(".agent-client-helper-tray-state")?.textContent).toBe("Not running here");
	});
});

describe("I501 T3: a helper tab still renders no tray", () => {
	it("a tab attached as a linked helper gets no tray", async () => {
		const a = running("A");
		await a.c.handler.sessionUpdate(upd("A", linkOutput("H2")));
		const h = new AcpClient(plugin());
		await h.attach(a.client, "H2", { tabId: "tH2", parentGeneration: a.client.getProcessGeneration() });
		expect(h.isAttachedAsHelper()).toBe(true);
		const records = [
			record({ sessionId: "H2", title: "Helper two" }),
			record({ sessionId: "E2", title: "Earlier of H2", helperOf: "H2", helperLinks: 1 }),
		];
		render(<ChatTray client={h} chatSessionId="H2" records={records} />);
		expect(document.querySelector(".agent-client-helper-tray")).toBeNull();
	});
});

describe("I501 T6: a nested helper shows in the joined chat's tray, Started by its helper", () => {
	it("N (started by H, started by B) is in B's tray with Started by H, not in A's", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("H", linkOutput("N")));
		expect(a.client.getHelperRows().map((r) => r.sessionId)).toEqual(["H", "N"]);

		const viewB = render(<ChatTray client={b} chatSessionId="B" />);
		expect(trayTitles(viewB.container)).toEqual(["H", "N"]);
		expect(rowOf(viewB.container, "N")?.getAttribute("aria-label")).toMatch(/Started by H/);
		viewB.unmount();

		const viewA = render(<ChatTray client={a.client} chatSessionId="A" />);
		expect(trayTitles(viewA.container)).toEqual([]);
	});
});

describe("I501 T8: a joined tab whose session isn't bound yet still shows its helpers", () => {
	it("roots include the attached ID", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		render(<ChatTray client={b} chatSessionId={null} />);
		expect(trayTitles(document.body)).toEqual(["H"]);
	});
});

describe("I501 T4/T4b: leaving and rejoining the process", () => {
	it("B's close (disconnect) gives H back to A's tray; B rejoining takes it again", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const viewA = render(<ChatTray client={a.client} chatSessionId="A" />);
		expect(trayTitles(viewA.container)).toEqual([]);

		await act(async () => {
			await b.disconnect();
			await flush();
		});
		expect(b.isAttached()).toBe(false);
		expect(trayTitles(viewA.container)).toEqual(["H"]);

		await act(async () => {
			await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
			await flush();
		});
		expect(b.isAttachedAsHelper()).toBe(false);
		expect(trayTitles(viewA.container)).toEqual([]);
		const viewB = render(<ChatTray client={b} chatSessionId="B" />);
		expect(trayTitles(viewB.container)).toEqual(["H"]);
	});
});

/**
 * I504: a joined chat's helper asks in that chat. A request is held in A's
 * own area only when it arrived while B was off the process; B rejoining
 * leaves it there.
 */
async function requestHeldInA(a: ReturnType<typeof running>, b: AcpClient) {
	await b.disconnect();
	void a.c.handler.requestPermission(ask("H", "h1"));
	await flush();
	await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
	await flush();
}

describe("I501 T7: a joined chat's helper asking for approval", () => {
	it("both trays list it while the request is held in A's area (it arrived while B was off the process), A's with Review", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		expect(a.c.handler.isTabless("H")).toBe(true);
		await requestHeldInA(a, b);
		const answer = null;
		const viewA = render(<ChatTray client={a.client} chatSessionId="A" />);
		const viewB = render(<ChatTray client={b} chatSessionId="B" />);
		expect(trayTitles(viewA.container)).toEqual(["H"]);
		expect(viewA.container.querySelector(".agent-client-helper-tray-review")).not.toBeNull();
		expect(trayTitles(viewB.container)).toEqual(["H"]);
		void answer;
	});
});

describe("I501 T5: Stop in a joined tab stops the helper on the process that runs it", () => {
	it("the Stop button in B's tray sends session/cancel on A's connection and reports the stop on A's handler", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await a.c.handler.sessionUpdate(upd("H", marker({ kind: "turn_start", turnStart: true, turnId: "w1" })));
		const handlerA = (a.client as unknown as { handler: { reportHelperStop: (id: string) => void } }).handler;
		const report = vi.spyOn(handlerA, "reportHelperStop");
		render(<ChatTray client={b} chatSessionId="B" />);
		const stop = screen.getByRole("button", { name: "Stop H" });
		await act(async () => {
			stop.click();
			await flush();
		});
		expect(report).toHaveBeenCalledWith("H");
		expect(a.notify).toHaveBeenCalledWith(acp.methods.agent.session.cancel, { sessionId: "H" });
	});
});

/** A records array that counts `find` calls (the record scans). */
function countedRecords(items: SavedSessionInfo[]) {
	const arr = [...items];
	let finds = 0;
	const realFind = arr.find.bind(arr);
	Object.defineProperty(arr, "find", {
		value: (...args: Parameters<typeof realFind>) => {
			finds++;
			return realFind(...args);
		},
	});
	return { arr, finds: () => finds };
}

/** A turn start or end on a helper: each one is a row change. */
const turnEdge = (i: number) =>
	i % 2 === 0
		? marker({ kind: "turn_start", turnStart: true, turnId: `t${i}` })
		: marker({ kind: "turn_end", turnId: `t${i - 1}`, turnEnd: { stopReason: "end_turn" } });

describe("I501 T10/T10b: cost", () => {
	it("T10: a re-render with unchanged records does no record scan", async () => {
		const { b } = await joinedPair();
		const recs = countedRecords([record({ sessionId: "B" })]);
		const getSnapshot = vi.fn(() => recs.arr);
		function Harness({ n }: { n: number }) {
			useChatHelperTray({ client: b, trayChatSessionId: "B", recordId: "r-B", savedSessions: recs.arr, getSnapshotSessions: getSnapshot });
			return <span>{n}</span>;
		}
		const view = render(<Harness n={0} />);
		const after = recs.finds();
		for (let i = 1; i <= 20; i++) view.rerender(<Harness n={i} />);
		expect(recs.finds()).toBe(after);
	});

	it("T10b: row events read no records with no joined chat, and rebuild claims at most once with one", async () => {
		const a = running("A");
		await a.c.handler.sessionUpdate(upd("A", linkOutput("K")));
		const recs = countedRecords([record({ sessionId: "A" }), record({ sessionId: "B" })]);
		const getSnapshot = vi.fn(() => recs.arr);
		function OwnerTray() {
			const tray = useChatHelperTray({ client: a.client, trayChatSessionId: "A", recordId: "r-A", savedSessions: recs.arr, getSnapshotSessions: getSnapshot });
			return (
				<HelperTray source={tray.source} savedSessions={[]} chatSessionId={null} chatRecordId={null} isActive={false}
					onOpenHelper={() => {}} onReview={() => {}} onStop={() => {}} onClear={() => {}} now={() => 0} />
			);
		}
		const view = render(<OwnerTray />);
		const events = vi.fn();
		a.client.onHelperRowsChange(events);
		await act(async () => {
			for (let i = 0; i < 50; i++) await a.c.handler.sessionUpdate(upd("K", turnEdge(i)));
		});
		expect(events.mock.calls.length).toBeGreaterThan(0);
		expect(getSnapshot).not.toHaveBeenCalled();
		expect(trayTitles(view.container)).toEqual(["K"]);

		const b = new AcpClient(plugin());
		await act(async () => {
			await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
		});
		const findsBefore = recs.finds();
		await act(async () => {
			for (let i = 0; i < 50; i++) await a.c.handler.sessionUpdate(upd("K", turnEdge(i)));
		});
		expect(events.mock.calls.length).toBeGreaterThan(50);
		expect(getSnapshot).toHaveBeenCalled();
		// One rebuild at most: one record lookup for the joined chat.
		expect(recs.finds() - findsBefore).toBeLessThanOrEqual(1);
		expect(trayTitles(view.container)).toEqual(["K"]);
	});
});

describe("I501 T7b: Review in a joined tab goes to the tab whose process holds the request", () => {
	function ports(over: Partial<HelperReviewPorts>): HelperReviewPorts & { notify: ReturnType<typeof vi.fn>; scrollTo: ReturnType<typeof vi.fn>; openTab: ReturnType<typeof vi.fn> } {
		return {
			locate: () => ({ kind: "none" }),
			joined: () => false,
			findOwnerTab: () => null,
			isOwnChat: () => false,
			findChatTab: () => null,
			notify: vi.fn(),
			scrollTo: vi.fn(),
			openTab: vi.fn(),
			...over,
		} as never;
	}

	it("B's Review on a pending tab-less helper reveals A's tab and reviews there; no scroll or notice in B", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await requestHeldInA(a, b);
		const holder = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const onReview = vi.fn((id: string) =>
			runHelperReview(id, p),
		);
		const p = ports({
			locate: (id) => b.locateProcessHelperRequest(id),
			joined: () => b.isAttached() && !b.isAttachedAsHelper(),
			findOwnerTab: () => holder,
		});
		render(<ChatTray client={b} chatSessionId="B" onReview={onReview} />);
		await act(async () => {
			screen.getByRole("button", { name: "Review H" }).click();
		});
		expect(onReview).toHaveBeenCalledWith("H");
		expect(holder.reveal).toHaveBeenCalled();
		expect(holder.reviewHelperRequest).toHaveBeenCalledWith("H");
		expect(p.scrollTo).not.toHaveBeenCalled();
		expect(p.notify).not.toHaveBeenCalled();
	});

	it("no owner tab open: a notice, nothing revealed", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await requestHeldInA(a, b);
		const p = ports({
			locate: (id) => b.locateProcessHelperRequest(id),
			joined: () => true,
			findOwnerTab: () => null,
		});
		runHelperReview("H", p);
		expect(p.notify).toHaveBeenCalledWith("[Agent Console] That chat isn't open in a tab.");
		expect(p.scrollTo).not.toHaveBeenCalled();
	});

	it("the owner's own Review still scrolls in its tab", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await requestHeldInA(a, b);
		const p = ports({ locate: (id) => a.client.locateProcessHelperRequest(id), joined: () => false });
		runHelperReview("H", p);
		expect(p.scrollTo).toHaveBeenCalledTimes(1);
	});
});

/**
 * I506 (from the I501 review, r2-L2): the Review ports ChatPanel builds,
 * through the same `createHelperReviewPorts` ChatPanel calls, with a fake
 * view registry. [[I506 Helpers list wiring tests left from the I501 review]].
 */
describe("I506 T1: the Review ports ChatPanel builds", () => {
	function registryWith(
		holder: { reveal: () => void; reviewHelperRequest: (id: string) => void },
		chatHolder: { reveal: () => void; reviewHelperRequest: (id: string) => void } | null = null,
	) {
		return {
			findHelperParent: vi.fn((id: string) =>
				id === "H" ? { viewId: "v1", tabId: "tA", label: "A", sessionId: "A" } : null,
			) as never,
			findTab: vi.fn((tabId: string) => (tabId === "tA" ? holder : null)) as never,
			// I504: the tab of a chat, by session ID.
			findSessionHolder: vi.fn((id: string) => (id === "B" ? chatHolder : null)) as never,
		};
	}
	function portsFor(client: AcpClient, registry: ReturnType<typeof registryWith>) {
		const notify = vi.fn();
		const scrollTo = vi.fn();
		const openTab = vi.fn();
		const ports = createHelperReviewPorts({ client, registry, notify, scrollTo, openTab });
		return { ports, notify, scrollTo, openTab };
	}

	it("B's Review of a request held in A reveals the tab of H's parent through the registry and reviews there", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await requestHeldInA(a, b);
		const holder = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const registry = registryWith(holder);
		const { ports, notify, scrollTo } = portsFor(b, registry);
		render(<ChatTray client={b} chatSessionId="B" onReview={(id) => runHelperReview(id, ports)} />);
		await act(async () => {
			screen.getByRole("button", { name: "Review H" }).click();
		});
		expect(registry.findHelperParent).toHaveBeenCalledWith("H");
		expect(registry.findTab).toHaveBeenCalledWith("tA");
		expect(holder.reveal).toHaveBeenCalledTimes(1);
		expect(holder.reviewHelperRequest).toHaveBeenCalledWith("H");
		expect(scrollTo).not.toHaveBeenCalled();
		expect(notify).not.toHaveBeenCalled();
	});

	it("the owner's Review scrolls in its own tab and leaves the registry alone", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await requestHeldInA(a, b);
		const holder = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const registry = registryWith(holder);
		const { ports, scrollTo } = portsFor(a.client, registry);
		runHelperReview("H", ports);
		expect(scrollTo).toHaveBeenCalledTimes(1);
		expect(registry.findHelperParent).not.toHaveBeenCalled();
		expect(holder.reveal).not.toHaveBeenCalled();
	});

	it("I504: with the request held in B, B's Review scrolls in B and A's reveals B's tab", async () => {
		const { a, b } = await joinedPair();
		await adoptInI501(b);
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		void a.c.handler.requestPermission(ask("H", "h1"));
		await flush();
		const holderA = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const holderB = { reveal: vi.fn(), reviewHelperRequest: vi.fn() };
		const inB = portsFor(b, registryWith(holderA, holderB));
		runHelperReview("H", inB.ports);
		expect(inB.scrollTo).toHaveBeenCalledWith("H:h1");
		expect(holderA.reveal).not.toHaveBeenCalled();
		expect(holderB.reveal).not.toHaveBeenCalled();

		const registryA = registryWith(holderA, holderB);
		const inA = portsFor(a.client, registryA);
		runHelperReview("H", inA.ports);
		expect(registryA.findSessionHolder).toHaveBeenCalledWith("B");
		expect(holderB.reveal).toHaveBeenCalledTimes(1);
		expect(holderB.reviewHelperRequest).toHaveBeenCalledWith("H");
		expect(inA.scrollTo).not.toHaveBeenCalled();
	});

	it("joined is true for a joined chat and false for a helper tab and the owner", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("A", linkOutput("H2")));
		const h = new AcpClient(plugin());
		await h.attach(a.client, "H2", { tabId: "tH2", parentGeneration: a.client.getProcessGeneration() });
		expect(h.isAttachedAsHelper()).toBe(true);
		const registry = registryWith({ reveal: vi.fn(), reviewHelperRequest: vi.fn() });
		expect(portsFor(b, registry).ports.joined()).toBe(true);
		expect(portsFor(h, registry).ports.joined()).toBe(false);
		expect(portsFor(a.client, registry).ports.joined()).toBe(false);
	});
});

/**
 * I506 (from the I501 review, r2-L4): `useChatHelperTray` keys its roots on
 * their IDs and re-reads the attach facts on `onAttachChange`.
 */
describe("I506 T2: the tray hook's roots key and attach re-read", () => {
	it("a records write that keeps the same IDs keeps the same source and one subscription", async () => {
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		const subscribe = vi.spyOn(b, "onProcessHelperRowsChange");
		const sources: unknown[] = [];
		function Harness({ records }: { records: SavedSessionInfo[] }) {
			const tray = useChatHelperTray({
				client: b,
				trayChatSessionId: "B",
				recordId: "r-B",
				savedSessions: records,
				getSnapshotSessions: () => records,
			});
			sources.push(tray.source);
			return (
				<HelperTray source={tray.source} savedSessions={[]} chatSessionId={null} chatRecordId={null} isActive={false}
					onOpenHelper={() => {}} onReview={() => {}} onStop={() => {}} onClear={() => {}} now={() => 0} />
			);
		}
		const view = render(<Harness records={[record({ sessionId: "B", title: "Before" })]} />);
		expect(subscribe).toHaveBeenCalledTimes(1);
		// A new records array (a settings write) whose IDs for this chat are unchanged.
		view.rerender(<Harness records={[record({ sessionId: "B", title: "After" }), record({ sessionId: "Z" })]} />);
		expect(sources.length).toBeGreaterThan(1);
		expect(new Set(sources).size).toBe(1);
		expect(subscribe).toHaveBeenCalledTimes(1);
		expect(trayTitles(view.container)).toEqual(["H"]);
	});

	it("a join shows the helper's row with no parent re-render", async () => {
		// B joined, started H, then left: H stays on A's process with parent B.
		const { a, b } = await joinedPair();
		await a.c.handler.sessionUpdate(upd("B", linkOutput("H")));
		await act(async () => {
			await b.disconnect();
			await flush();
		});
		expect(a.client.getHelperRows().map((r) => [r.sessionId, r.parentSessionId])).toEqual([["H", "B"]]);
		let parentRenders = 0;
		function Parent() {
			parentRenders++;
			// Not bound yet: the attached ID is the tray's only root.
			return <ChatTray client={b} chatSessionId={null} />;
		}
		const view = render(<Parent />);
		expect(trayTitles(view.container)).toEqual([]);
		const rendersBefore = parentRenders;
		await act(async () => {
			await b.attach(a.client, "B", { tabId: "tB", parentGeneration: a.client.getProcessGeneration() });
			await flush();
		});
		expect(b.isAttachedAsHelper()).toBe(false);
		expect(parentRenders).toBe(rendersBefore);
		expect(trayTitles(view.container)).toEqual(["H"]);
	});
});
