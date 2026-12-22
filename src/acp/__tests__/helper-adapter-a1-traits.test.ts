/**
 * Helper adapter architecture, A1: a Kiro link writes `KIRO_V3_TRAITS`.
 *
 * - A link from `trackKiroUpdate` (spawn output) and from `sessionsChanged`
 *   (roster row) writes the Kiro trait set in the same registry write, so a
 *   `linked` listener already reads `revivable: true`.
 * - `getHelperTraits` returns null for an ID that isn't linked.
 * - On an attached client, `getHelperTraits` reads the parent's registry, and
 *   the attach keeps a snapshot of the helper's traits.
 * - The pure `linkHelper` takes a required trait set and stores it.
 *
 * Seam: the handler's protocol entries (`sessionUpdate`, `sessionsChanged`)
 * with a real PermissionManager; two real AcpClients for the attached case,
 * with the wire faked (R2, R4).
 *
 * Spec: [[Helper adapter architecture]] § Traits, § Reading traits, A1.
 */
import type { ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { AcpHandler, type HelperEvent } from "../acp-handler";
import { AcpClient, type AgentConfig } from "../acp-client";
import { PermissionManager } from "../permission-handler";
import {
	EMPTY_HELPER_REGISTRY,
	KIRO_V3_TRAITS,
	helperTraitsOf,
	linkHelper,
	type HelperTraits,
} from "../helper-sessions";
import type AgentClientPlugin from "../../plugin";

type Logger = ConstructorParameters<typeof AcpHandler>[4];
type Terminals = ConstructorParameters<typeof AcpHandler>[1];
const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const EXPECTED_KIRO: HelperTraits = {
	transcript: "load",
	acceptsPrompts: true,
	approvals: "tab-when-open",
	callsInParent: false,
	canCancel: true,
	revivable: true,
};

function kiroHandler() {
	// eslint-disable-next-line prefer-const
	let handler: AcpHandler;
	const perm = new PermissionManager({ onSessionUpdate: (u) => handler.emitSessionUpdate(u) }, false);
	handler = new AcpHandler(
		perm,
		{} as Terminals,
		() => "/w",
		() => "P",
		logger,
		() => "posix",
		() => true,
		() => true,
	);
	return handler;
}

const upd = (sessionId: string, update: Record<string, unknown>) =>
	({ sessionId, update }) as unknown as acp.SessionNotification;
const linkOutput = (helper: string) => ({
	sessionUpdate: "tool_call_update",
	toolCallId: "spawn-1",
	status: "completed",
	rawOutput: { sessionId: helper, relationshipRecorded: true },
});

describe("A1: a Kiro link writes KIRO_V3_TRAITS", () => {
	it("KIRO_V3_TRAITS is load, prompts, tab-when-open, not in parent, cancel, revivable", () => {
		expect(KIRO_V3_TRAITS).toEqual(EXPECTED_KIRO);
	});

	it("a spawn-output link (no roster row first) has the traits when `linked` fires", async () => {
		const handler = kiroHandler();
		const seen: Array<{ event: HelperEvent; traits: HelperTraits | null }> = [];
		handler.onHelperEvent((event) => {
			if (event.kind === "linked") seen.push({ event, traits: handler.getHelperTraits(event.helperId) });
		});
		await handler.sessionUpdate(upd("P", linkOutput("H")));
		expect(seen).toHaveLength(1);
		expect(seen[0]?.traits?.revivable).toBe(true);
		expect(handler.getHelperTraits("H")).toEqual(EXPECTED_KIRO);
	});

	it("a roster-row link from sessionsChanged writes the same traits", async () => {
		const handler = kiroHandler();
		await handler.sessionsChanged({
			upserted: [{ sessionId: "H2", parentSessionId: "P", title: "Review" }],
		} as unknown as Parameters<AcpHandler["sessionsChanged"]>[0]);
		expect(handler.getHelperTraits("H2")).toEqual(EXPECTED_KIRO);
	});

	it("an ID that isn't linked has no traits", async () => {
		const handler = kiroHandler();
		await handler.sessionUpdate(upd("X", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } }));
		expect(handler.getHelperTraits("X")).toBeNull();
		expect(handler.getHelperTraits("P")).toBeNull();
	});

	it("the pure linkHelper stores the trait set it is given", () => {
		const reg = linkHelper(EMPTY_HELPER_REGISTRY, "H", "P", 1, KIRO_V3_TRAITS);
		expect(helperTraitsOf(reg, "H")).toEqual(EXPECTED_KIRO);
		expect(helperTraitsOf(reg, "P")).toBeNull();
	});
});

const V3: AgentConfig = {
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	kiroEngine: "v3",
};

type Internals = {
	agentProcess: ChildProcess | null;
	connection: unknown;
	currentConfig: AgentConfig | null;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
	currentAgentId: string | null;
	currentSessionId: string | null;
	handler: { sessionUpdate: (p: acp.SessionNotification) => Promise<void> };
};

function plugin() {
	return {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
}

function running(sessionId: string, config: AgentConfig) {
	const client = new AcpClient(plugin());
	client.updateAutoAllow(false);
	const c = client as unknown as Internals;
	c.connection = { agent: { request: vi.fn(() => Promise.resolve({})), notify: vi.fn(() => Promise.resolve()) } };
	c.agentProcess = { pid: 5000, kill: vi.fn(), stdin: { end: vi.fn() } } as unknown as ChildProcess;
	c.currentConfig = config;
	c.cachedInitResult = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] };
	c.isInitializedFlag = true;
	c.currentAgentId = config.id;
	c.currentSessionId = sessionId;
	return { client, c };
}

describe("A1: traits on an attached client", () => {
	it("getHelperTraits reads the parent's registry, and the attach keeps a snapshot", async () => {
		const parent = running("P", V3);
		await parent.c.handler.sessionUpdate(upd("P", linkOutput("H")));
		const helper = new AcpClient(plugin());
		expect(helper.getHelperTraits("H")).toBeNull();
		await helper.attach(parent.client, "H", { mode: "load" });
		expect(helper.getHelperTraits("H")).toEqual(EXPECTED_KIRO);
		expect(helper.getAttachedTraits()).toEqual(EXPECTED_KIRO);
		expect(parent.client.getHelperTraits("H")).toEqual(EXPECTED_KIRO);
	});

	it("an attach to an unlinked session (a §8 attach) has no snapshot", async () => {
		const parent = running("P", V3);
		const helper = new AcpClient(plugin());
		await helper.attach(parent.client, "S8", { mode: "load" });
		expect(helper.getAttachedTraits()).toBeNull();
	});
});
