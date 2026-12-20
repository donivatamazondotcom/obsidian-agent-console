/**
 * I496: a chat showed the Ready dot while its helpers were still working.
 *
 * - `useWorkingHelperCount` follows `AcpClient.countWorkingHelpers()` (the
 *   §1 Working predicate) and re-renders on each change, over a real
 *   AcpClient fed engine markers at the `acp/` edge (the b3 close-facts
 *   harness; only the process and connection are faked, R4).
 * - The rendered tab icon, composed as ChatPanel composes it (hook →
 *   `deriveTabState` → `TabStateIcon`), goes ready → helpersWorking → ready
 *   as a helper's turn starts and ends (R2, R3).
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ProcessOps } from "../../acp/process-teardown";
import { useWorkingHelperCount } from "../useWorkingHelperCount";
import { deriveTabState } from "../../resolvers/tab-state";
import { TabStateIcon } from "../../ui/tab-state-icon";

afterEach(() => cleanup());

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
		requestPermission: (p: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>;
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
	const request = vi.fn((method: string) =>
		Promise.resolve(method === acp.methods.agent.session.prompt ? { stopReason: "end_turn" } : {}),
	);
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const tend = (id: string) => marker({ kind: "turn_end", turnId: id, turnEnd: { stopReason: "end_turn" } });
const iopen = (id: string) => marker({ pendingInteraction: { toolCallId: id, interactionType: "tool_approval" } });
const iresolved = (id: string) => marker({ interactionResolved: { toolCallId: id, outcome: "approved" } });
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: `spawn-${helper}`,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});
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

/** Renders the hook and counts renders, so a re-render on change is observable. */
function probe(client: AcpClient) {
	const seen: number[] = [];
	function Probe() {
		const n = useWorkingHelperCount(client);
		seen.push(n);
		return <span data-testid="n">{n}</span>;
	}
	const view = render(<Probe />);
	const shown = () => Number(view.getByTestId("n").textContent);
	return { shown, seen };
}

/** ChatPanel's composition for a live parent whose own turn is over. */
function ParentIcon({ client }: { client: AcpClient }) {
	const workingHelpers = useWorkingHelperCount(client);
	const state = deriveTabState({
		lifecycle: "ready",
		isSending: false,
		hasActivePermission: false,
		unseen: null,
		hasHeldSession: false,
		hasFailedTurnBanner: false,
		releaseCause: null,
		workingHelpers,
	});
	return <TabStateIcon state={state} />;
}

describe("I496: useWorkingHelperCount follows the §1 Working count", () => {
	it("link → 0; turn_start → 1 with a re-render; turn_end → 0", async () => {
		const { client, c } = running("P");
		const p = probe(client);
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H")));
		});
		expect(p.shown()).toBe(0);
		await act(async () => {
			await c.handler.sessionUpdate(upd("H", tstart("t1")));
		});
		expect(p.shown()).toBe(1);
		await act(async () => {
			await c.handler.sessionUpdate(upd("H", tend("t1")));
		});
		expect(p.shown()).toBe(0);
	});

	it("an open interaction with no turn counts; its resolve clears it", async () => {
		const { client, c } = running("P");
		const p = probe(client);
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H")));
			await c.handler.sessionUpdate(upd("H", iopen("x1")));
		});
		expect(p.shown()).toBe(1);
		await act(async () => {
			await c.handler.sessionUpdate(upd("H", iresolved("x1")));
		});
		expect(p.shown()).toBe(0);
	});

	it("a tab-less helper's request waiting in the parent's area counts until its turn ends", async () => {
		const { client, c } = running("P");
		const p = probe(client);
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H")));
			void c.handler.requestPermission(ask("H", "a1"));
			await flush();
		});
		expect(p.shown()).toBe(1);
		// §1: a turn_end with no recorded turn settles the approval as cancelled.
		await act(async () => {
			await c.handler.sessionUpdate(upd("H", tend("t0")));
			await flush();
		});
		expect(p.shown()).toBe(0);
	});

	it("the parent's process ending drops the count without a turn_end", async () => {
		const { client, c } = running("P");
		const p = probe(client);
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H")));
			await c.handler.sessionUpdate(upd("H", tstart("t1")));
		});
		expect(p.shown()).toBe(1);
		await act(async () => {
			await client.disconnect();
		});
		expect(p.shown()).toBe(0);
	});

	it("an attached helper tab counts no helpers while its sibling works", async () => {
		const parent = running("P");
		const tab = new AcpClient(plugin());
		await act(async () => {
			await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
			await parent.c.handler.sessionUpdate(upd("P", linkOutput("H2")));
			await parent.c.handler.sessionUpdate(upd("H2", tstart("t2")));
		});
		await tab.attach(parent.client, "H");
		const p = probe(tab);
		expect(parent.client.countWorkingHelpers()).toBe(1);
		expect(p.shown()).toBe(0);
	});
	// Vinod, 2026-12-20: a helper waiting only on an approval also makes the
	// parent read "Ready – helpers working". The request here sits in the
	// helper's own open tab, so the parent's own approval area is empty.
	it("a helper's request held in its own open tab counts, with no turn open", async () => {
		const parent = running("P");
		const tab = new AcpClient(plugin());
		await act(async () => {
			await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		});
		await tab.attach(parent.client, "H");
		await tab.loadSession("H", "/vault");
		await tab.deliverAdoptQueue(tab.getAttachEpoch());
		const view = render(<ParentIcon client={parent.client} />);
		const icon = () => view.container.querySelector(".agent-client-tab-state-icon");
		expect(icon()?.classList.contains("agent-client-tab-state-ready")).toBe(true);
		await act(async () => {
			void parent.c.handler.requestPermission(ask("H", "a1"));
			await flush();
		});
		expect((tab as unknown as { permissionManager: { hasPendingFor(id: string): boolean } }).permissionManager.hasPendingFor("H")).toBe(true);
		expect(parent.client.countWorkingHelpers()).toBe(1);
		expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);
		expect(icon()?.getAttribute("aria-label")).toBe("Ready – helpers working");
		// §1: a turn_end with no recorded turn settles it; the parent goes back to Ready.
		await act(async () => {
			await parent.c.handler.sessionUpdate(upd("H", tend("t0")));
			await flush();
		});
		expect(icon()?.classList.contains("agent-client-tab-state-ready")).toBe(true);
	});
});

describe("I496: the parent's rendered tab icon", () => {
	it("ready → helpersWorking → ready as a helper's turn starts and ends", async () => {
		const { client, c } = running("P");
		const view = render(<ParentIcon client={client} />);
		const icon = () => view.container.querySelector(".agent-client-tab-state-icon");
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H")));
		});
		expect(icon()?.classList.contains("agent-client-tab-state-ready")).toBe(true);
		expect(icon()?.getAttribute("aria-label")).toBe("Ready");

		await act(async () => {
			await c.handler.sessionUpdate(upd("H", tstart("t1")));
		});
		expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);
		expect(icon()?.getAttribute("aria-label")).toBe("Ready – helpers working");

		await act(async () => {
			await c.handler.sessionUpdate(upd("H", tend("t1")));
		});
		expect(icon()?.classList.contains("agent-client-tab-state-ready")).toBe(true);
	});
});
