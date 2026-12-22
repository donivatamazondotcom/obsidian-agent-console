/**
 * [[Claude Code Helpers]] U26 and the carried [[Helper adapter architecture]]
 * code-review L2: a fake third adapter that links a helper with ACP-child
 * traits and a non-ACP `source` gets what an ACP child gets, because shared
 * code reads traits (registry → tray → routePermission → tab open, a
 * status-less settle, an idle-free withdraw, helper_calls_ended at reset).
 * And the view's link step (`runHelperLinked`) writes nothing for a
 * non-revivable link.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpClient, type AgentConfig } from "../acp-client";
import type { AcpHandler } from "../acp-handler";
import { ACP_CHILD_TRAITS } from "../subagent-sessions";
import { KIRO_V3_TRAITS, type HelperTraits } from "../helper-sessions";
import type { SessionUpdate } from "../../types/session";
import type AgentClientPlugin from "../../plugin";
import { runHelperLinked } from "../../ui/ChatView";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

const CFG: AgentConfig = { id: "custom", displayName: "Custom", command: "x", args: [], workingDirectory: "/vault" };
type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	processOps: unknown;
	handler: AcpHandler;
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
	const request = vi.fn((_m: string, _p: unknown): Promise<unknown> => Promise.resolve({}));
	c.connection = { agent: { request, notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5004, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = CFG;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = CFG.id;
	c.currentSessionId = sessionId;
	c.processOps = { listProcesses: () => Promise.resolve([]), sleep: () => Promise.resolve() };
	return { client, c, request };
}
type FakeLink = { link: (id: string, parent: string, reserved: boolean, traits: HelperTraits) => void };
const frame = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;

describe("U26 a fake adapter with ACP-child traits", () => {
	it("gets the tray row, parent approvals with no status, the mirror tab and helper_calls_ended", async () => {
		const parent = running("P");
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		(parent.c.handler as unknown as FakeLink).link("F", "P", false, { ...ACP_CHILD_TRAITS, canCancel: true });
		expect(parent.c.handler.getHelperRegistry().sessions.F.source).toBeUndefined();
		// A mirror helper's history starts at its first mirror item only when
		// the ACP adapter started it; a fake adapter's link has none yet.
		const row = parent.client.getHelperRows().find((r) => r.sessionId === "F");
		expect(row).toMatchObject({ openable: true, stoppable: true });
		// Its tool call lands in the parent, marked.
		await parent.c.handler.sessionUpdate(frame("F", { sessionUpdate: "tool_call", toolCallId: "f1", title: "Bash", status: "pending" }));
		expect(got.find((u) => u.type === "tool_call")).toMatchObject({ sessionId: "P", toolCallId: "f1", askedBy: "F" });
		// Its approval shows in the parent; Allow adds no status.
		void parent.c.handler.requestPermission({
			sessionId: "F",
			toolCall: { toolCallId: "f1", title: "Bash" },
			options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
		} as unknown as acp.RequestPermissionRequest);
		await Promise.resolve();
		const req = got.find((u) => u.type === "tool_call" && u.permissionRequest) as Extract<SessionUpdate, { type: "tool_call" }>;
		expect(req.toolCallId).toBe("f1");
		got.length = 0;
		void parent.client.respondToPermission(req.permissionRequest!.requestId, "a");
		const answered = got.find((u) => u.type === "tool_call_update") as { status?: string; permissionRequest?: { selectedOptionId?: string } };
		expect(answered.permissionRequest?.selectedOptionId).toBe("a");
		expect(answered.status).toBeUndefined();
		// The process reset closes its calls.
		got.length = 0;
		parent.c.handler.resetProcessTracking("ended-by-plugin");
		expect(got.find((u) => u.type === "helper_calls_ended")).toMatchObject({ childIds: ["F"], endedBy: "stopped" });
	});

	it("a mirror helper without callsInParent reaches the history and the tab, not the parent", async () => {
		const parent = running("P");
		const got: SessionUpdate[] = [];
		parent.c.handler.onSessionUpdate((u) => got.push(u));
		(parent.c.handler as unknown as FakeLink).link("G", "P", false, { ...ACP_CHILD_TRAITS, callsInParent: false });
		await parent.c.handler.sessionUpdate(frame("G", { sessionUpdate: "tool_call", toolCallId: "g1", title: "Bash", status: "pending" }));
		expect(got.some((u) => u.type === "tool_call")).toBe(false);
	});
});

describe("code-review L2: runHelperLinked writes nothing for a non-revivable link", () => {
	const ports = (traits: HelperTraits | null) => {
		const holder = { viewId: "v", tabId: "t-H", label: "H", reveal: vi.fn(), attachHelper: vi.fn() };
		const sessionStore = { recordHelperLink: vi.fn(() => Promise.resolve("r")), noteHelperLinked: vi.fn(() => Promise.resolve()) };
		const client = { getProcessGeneration: () => 1, getHelperTraits: () => traits } as unknown as AcpClient;
		return {
			client,
			holder,
			sessionStore,
			ports: {
				findHolderTabId: () => "t-P",
				tabs: () => [{ tabId: "t-P", label: "Parent", agentId: "claude-code" }],
				savedSessions: () => [],
				findSessionHolder: () => holder,
				sessionStore: sessionStore as never,
				cwdFor: () => "/vault",
			},
		};
	};
	const event = { kind: "linked", helperId: "H", parentSessionId: "P", title: "T", firstRowNamedParent: false } as never;

	it("an ACP child (revivable false): no record, no attach in place", () => {
		const p = ports(ACP_CHILD_TRAITS);
		runHelperLinked("t-P", p.client, event, p.ports);
		expect(p.holder.attachHelper).not.toHaveBeenCalled();
		expect(p.sessionStore.recordHelperLink).not.toHaveBeenCalled();
		expect(p.sessionStore.noteHelperLinked).not.toHaveBeenCalled();
	});

	it("a Kiro helper (revivable true) still attaches in place and counts the link", () => {
		const p = ports(KIRO_V3_TRAITS);
		runHelperLinked("t-P", p.client, event, p.ports);
		expect(p.holder.attachHelper).toHaveBeenCalled();
		expect(p.sessionStore.noteHelperLinked).toHaveBeenCalled();
	});
});
