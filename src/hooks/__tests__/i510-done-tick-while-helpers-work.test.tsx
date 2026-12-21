/**
 * I510: an orchestrator chat with two working helpers showed the finished
 * tick as soon as one helper finished, while the other still worked.
 *
 * The chain under test is ChatPanel's: a real AcpClient fed engine markers at
 * the `acp/` edge (only the process and connection are faked, R4) →
 * `useWorkingHelperCount`; the woken parent turn's `TurnEnd` (engine-started,
 * `synthetic`) → the real `useTabUnseen` hook on a tab nobody is viewing →
 * `deriveTabState` → `TabStateIcon` (R2, R3).
 *
 * The woken turn's `TurnEnd` is a hand-built value: the client is not driven
 * through the parent's own `turn_start`/`turn_end` markers here, because the
 * change is in the resolver's order, and the order of H1's `turn_end` and the
 * parent's woken turn doesn't matter to a resolver that recomputes on every
 * render.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import type { ProcessOps } from "../../acp/process-teardown";
import type { TurnEnd } from "../../types/session";
import { useWorkingHelperCount } from "../useWorkingHelperCount";
import { useTabUnseen } from "../useTabUnseen";
import { deriveTabState } from "../../resolvers/tab-state";
import { TabStateIcon } from "../../ui/tab-state-icon";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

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

function running(sessionId: string) {
	const client = new AcpClient({
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin);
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
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: `spawn-${helper}`,
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

/** ChatPanel's composition for a live parent tab that is not being viewed. */
function ParentTab({
	client,
	lastTurnEnd,
	isActive = false,
}: {
	client: AcpClient;
	lastTurnEnd: TurnEnd | null;
	isActive?: boolean;
}) {
	const containerRef = React.useRef<HTMLDivElement>(null);
	const unseen = useTabUnseen({
		lastTurnEnd,
		isUserSending: false,
		isActive,
		containerRef,
	});
	const workingHelpers = useWorkingHelperCount(client);
	const state = deriveTabState({
		lifecycle: "ready",
		isSending: false,
		hasActivePermission: false,
		unseen,
		hasHeldSession: false,
		hasFailedTurnBanner: false,
		releaseCause: null,
		workingHelpers,
	});
	return (
		<div ref={containerRef}>
			<TabStateIcon state={state} />
		</div>
	);
}

const woken = (seq: number): TurnEnd => ({ seq, outcome: "endTurn", synthetic: true });

describe("I510: one helper finishing doesn't show the tick while another works", () => {
	it("helpersWorking through the woken turn; tick once the last helper stops", async () => {
		const { client, c } = running("P");
		const view = render(<ParentTab client={client} lastTurnEnd={null} />);
		const icon = () => view.container.querySelector(".agent-client-tab-state-icon");
		await act(async () => {
			await c.handler.sessionUpdate(upd("P", linkOutput("H1")));
			await c.handler.sessionUpdate(upd("P", linkOutput("H2")));
			await c.handler.sessionUpdate(upd("H1", tstart("t1")));
			await c.handler.sessionUpdate(upd("H2", tstart("t2")));
		});
		expect(client.countWorkingHelpers()).toBe(2);
		expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);

		// H1 reports in; its reply wakes the parent, whose engine-started turn
		// ends while nobody is looking at the tab.
		await act(async () => {
			await c.handler.sessionUpdate(upd("H1", tend("t1")));
		});
		view.rerender(<ParentTab client={client} lastTurnEnd={woken(1)} />);
		expect(client.countWorkingHelpers()).toBe(1);
		expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);
		expect(icon()?.getAttribute("aria-label")).toBe("Ready – helpers working");

		// H2 finishes without a further wake: the kept mark now shows the tick.
		await act(async () => {
			await c.handler.sessionUpdate(upd("H2", tend("t2")));
		});
		expect(client.countWorkingHelpers()).toBe(0);
		expect(icon()?.classList.contains("agent-client-tab-state-doneUnseen")).toBe(true);
		expect(icon()?.getAttribute("aria-label")).toBe("Finished – you haven't looked yet");
	});

	describe("the user looks at the parent while a helper still works", () => {
		// jsdom's document.hasFocus() is false with nothing focused, so a tab
		// switch would never count as viewed without this.
		beforeEach(() => {
			vi.spyOn(document, "hasFocus").mockReturnValue(true);
		});

		it("the mark clears, so the last helper finishing leaves Ready, not the tick", async () => {
			const { client, c } = running("P");
			const view = render(<ParentTab client={client} lastTurnEnd={null} />);
			const icon = () => view.container.querySelector(".agent-client-tab-state-icon");
			await act(async () => {
				await c.handler.sessionUpdate(upd("P", linkOutput("H1")));
				await c.handler.sessionUpdate(upd("P", linkOutput("H2")));
				await c.handler.sessionUpdate(upd("H1", tstart("t1")));
				await c.handler.sessionUpdate(upd("H2", tstart("t2")));
				await c.handler.sessionUpdate(upd("H1", tend("t1")));
			});
			view.rerender(<ParentTab client={client} lastTurnEnd={woken(1)} />);
			expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);

			// The user switches to the parent tab: it is viewed, the mark clears.
			view.rerender(<ParentTab client={client} lastTurnEnd={woken(1)} isActive />);
			expect(icon()?.classList.contains("agent-client-tab-state-helpersWorking")).toBe(true);

			await act(async () => {
				await c.handler.sessionUpdate(upd("H2", tend("t2")));
			});
			expect(client.countWorkingHelpers()).toBe(0);
			expect(icon()?.classList.contains("agent-client-tab-state-ready")).toBe(true);
		});
	});
});
