/**
 * I497: the Helpers tray flashed "Needs approval" for an engine interaction
 * that Kiro opened and resolved at once (a trusted tool or Auto-allow).
 * Maintainer decision (a), 2026-12-20: an engine-reported interaction shows
 * "Needs approval" only after it has stayed open APPROVAL_SHOW_DELAY_MS; a
 * request Agent Console holds (`pending`) shows at once.
 *
 * Enters at the runtime seam: Kiro V3 `session/update` markers through the
 * real AcpClient handler, and the real HelperTray reading that client as its
 * rows source. Mocks only the `acp/` connection and the process (R2, R4).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { act, cleanup, render } from "@testing-library/react";
import * as React from "react";
import { AcpClient, type AgentConfig } from "../../acp/acp-client";
import type AgentClientPlugin from "../../plugin";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";
import { isAutoAllowOn } from "../../resolvers/auto-allow";
import type { HelperRowFacts } from "../../types/session";
import { HelperTray, type HelperRowsSource } from "../HelperTray";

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

function parentClient(autoAllow = false) {
	// I536: the real per-agent rule over real settings, with Kiro's flag.
	const settings = {
		...DEFAULT_SETTINGS,
		kiro: { ...DEFAULT_SETTINGS.kiro, autoAllowPermissions: autoAllow },
		windowsWslMode: false,
	};
	const plugin = {
		settings,
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: (config: AgentConfig | null) => isAutoAllowOn(settings, config),
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const c = client as unknown as Internals;
	c.connection = {
		agent: {
			request: vi.fn(() => Promise.resolve({})),
			notify: vi.fn(() => Promise.resolve()),
		},
	};
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = V3;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = "kiro-cli";
	c.currentSessionId = "P";
	return { client, c };
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const marker = (kiro: Record<string, unknown>) => ({ sessionUpdate: "session_info_update", _meta: { kiro } });
const tstart = (id: string) => marker({ kind: "turn_start", turnStart: true, turnId: id });
const opened = (toolCallId: string) =>
	marker({ pendingInteraction: { toolCallId, interactionType: "tool_approval" } });
const resolved = (toolCallId: string) =>
	marker({ interactionResolved: { toolCallId, outcome: "approved" } });
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(1_000_000);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

/** P links helper H, H starts a turn, and the tray renders the client's rows. */
async function trayWithWorkingHelper(opts: { autoAllow?: boolean; isActive?: boolean } = {}) {
	const { client, c } = parentClient(opts.autoAllow === true);
	await c.handler.sessionUpdate(upd("P", linkOutput("H")));
	await c.handler.sessionUpdate(upd("H", tstart("t1")));
	const tray = (isActive: boolean) => (
		<HelperTray
			source={client}
			savedSessions={[]}
			chatSessionId={null}
			chatRecordId={null}
			onClear={vi.fn()}
			isActive={isActive}
			onOpenHelper={vi.fn()}
			onReview={vi.fn()}
			onStop={vi.fn()}
		/>
	);
	const view = render(tray(opts.isActive ?? true));
	const setActive = (isActive: boolean) => act(() => view.rerender(tray(isActive)));
	const send = async (u: Record<string, unknown>) => {
		await act(async () => {
			await c.handler.sessionUpdate(upd("H", u));
		});
	};
	const header = () =>
		view.container.querySelector(".agent-client-helper-tray-header")?.textContent ?? "";
	const rowState = () =>
		view.container.querySelector(".agent-client-helper-tray-state")?.textContent ?? "";
	return { send, header, rowState, view, setActive, client, c };
}

async function advance(ms: number) {
	await act(async () => {
		vi.advanceTimersByTime(ms);
	});
}

describe("I497: an engine interaction that resolves at once never shows Needs approval", () => {
	it("open then resolved 20 ms apart: the row and the header stay Working throughout", async () => {
		const { send, header, rowState } = await trayWithWorkingHelper();
		expect(header()).toBe("Helpers1 working");
		expect(rowState()).toBe("Working");

		await send(opened("c1"));
		expect(header()).toBe("Helpers1 working");
		expect(rowState()).toBe("Working");

		await advance(20);
		expect(rowState()).toBe("Working");
		await send(resolved("c1"));
		expect(header()).toBe("Helpers1 working");
		expect(rowState()).toBe("Working");

		// Nothing is left scheduled to turn it into an approval later.
		await advance(1_000);
		expect(header()).toBe("Helpers1 working");
		expect(rowState()).toBe("Working");
	});

	it("an interaction that stays open shows Needs approval once it has been open 500 ms, with no other update", async () => {
		const { send, header, rowState } = await trayWithWorkingHelper();
		await send(opened("c1"));
		await advance(499);
		expect(rowState()).toBe("Working");
		expect(header()).toBe("Helpers1 working");
		await advance(1);
		expect(rowState()).toBe("Needs approval");
		expect(header()).toBe("Helpers1 needs approval");

		await send(resolved("c1"));
		expect(rowState()).toBe("Working");
		expect(header()).toBe("Helpers1 working");
	});

	it("the 500 ms counts from each interaction's own open: a second one opened later waits its own time", async () => {
		const { send, rowState } = await trayWithWorkingHelper();
		await send(opened("c1"));
		await advance(300);
		await send(resolved("c1"));
		await send(opened("c2"));
		await advance(300);
		expect(rowState()).toBe("Working");
		await advance(200);
		expect(rowState()).toBe("Needs approval");
	});
});

describe("I497: a request Agent Console holds shows Needs approval at once", () => {
	function staticSource(rows: HelperRowFacts[]): HelperRowsSource {
		return { getHelperRows: () => rows, onHelperRowsChange: () => () => {} };
	}
	const base: HelperRowFacts = {
		sessionId: "H",
		parentSessionId: "P",
		title: "Helper",
		reportedStatus: null,
		currentTurnId: "t1",
		openInteractions: 1,
		oldestInteractionOpenedAt: 1_000_000,
		turnStartedAt: 1_000_000,
		lastTurnEnd: null,
		lastActivity: null,
		linkedAt: 0,
		pending: true,
		startedBy: null,
		tabless: true,
		heldByOwner: false,
	};

	it("pending with a fresh engine interaction: Needs approval on the first render", () => {
		const view = render(
			<HelperTray
				source={staticSource([base])}
				savedSessions={[]}
				chatSessionId={null}
				chatRecordId={null}
				onClear={vi.fn()}
				isActive={true}
				onOpenHelper={vi.fn()}
				onReview={vi.fn()}
				onStop={vi.fn()}
			/>,
		);
		expect(view.container.querySelector(".agent-client-helper-tray-state")?.textContent).toBe(
			"Needs approval",
		);
	});
});

describe("I497: side paths of the delayed engine approval", () => {
	const ask = (toolCallId: string) =>
		({
			sessionId: "H",
			toolCall: { toolCallId, title: "Run ls" },
			options: [
				{ optionId: "allow", name: "Yes", kind: "allow_once" },
				{ optionId: "reject", name: "No", kind: "reject_once" },
			],
		}) as unknown as acp.RequestPermissionRequest;

	it("collapsed: the row is absent for 499 ms and appears at 500 ms", async () => {
		const { send, view } = await trayWithWorkingHelper();
		const headerBtn = view.container.querySelector("button.agent-client-helper-tray-header") as HTMLButtonElement;
		act(() => headerBtn.click());
		expect(headerBtn.getAttribute("aria-expanded")).toBe("false");
		const rows = () => view.container.querySelectorAll(".agent-client-helper-tray-row").length;
		await send(opened("c1"));
		await advance(499);
		expect(rows()).toBe(0);
		await advance(1);
		expect(rows()).toBe(1);
	});

	it("a background tab schedules nothing; becoming active after 600 ms shows Needs approval on that render", async () => {
		const { send, rowState, setActive } = await trayWithWorkingHelper({ isActive: false });
		const before = vi.getTimerCount();
		await send(opened("c1"));
		expect(vi.getTimerCount()).toBe(before);
		vi.setSystemTime(Date.now() + 600);
		setActive(true);
		expect(rowState()).toBe("Needs approval");
	});

	it("unmounting while a timeout is armed clears it", async () => {
		const { send, view } = await trayWithWorkingHelper();
		const idle = vi.getTimerCount();
		await send(opened("c1"));
		expect(vi.getTimerCount()).toBe(idle + 1);
		view.unmount();
		// The 1 s time interval goes too, so fewer timers than before.
		expect(vi.getTimerCount()).toBeLessThan(idle + 1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("a turn end while the timeout is armed: no approval later, the timeout is cleared", async () => {
		const { send, rowState } = await trayWithWorkingHelper();
		const idle = vi.getTimerCount();
		await send(opened("c1"));
		expect(vi.getTimerCount()).toBe(idle + 1);
		await advance(200);
		await send(marker({ kind: "turn_end", turnId: "t1", turnEnd: { stopReason: "end_turn" } }));
		expect(vi.getTimerCount()).toBe(idle);
		expect(rowState()).toBe("Done");
		await advance(1_000);
		expect(rowState()).toBe("Done");
	});

	it("Auto-allow through the real handler: open, request answered at once, resolved 20 ms later: stays Working, never pending", async () => {
		const { send, rowState, header, client, c } = await trayWithWorkingHelper({ autoAllow: true });
		await send(opened("c1"));
		let response: acp.RequestPermissionResponse | undefined;
		await act(async () => {
			response = await c.handler.requestPermission(ask("c1"));
		});
		expect(response?.outcome).toMatchObject({ outcome: "selected", optionId: "allow" });
		expect(client.getHelperRows()[0].pending).toBe(false);
		expect(rowState()).toBe("Working");
		await advance(20);
		await send(resolved("c1"));
		expect(rowState()).toBe("Working");
		expect(header()).toBe("Helpers1 working");
		await advance(1_000);
		expect(rowState()).toBe("Working");
	});
});
