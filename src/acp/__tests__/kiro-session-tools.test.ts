/**
 * Kiro V3 session tools, slice (a) cut: the "Find other sessions" toggle
 * states `_meta.kiro.settings.sessionTools.awareness` on `session/new`.
 *
 * Spec: [[Agent-Spawned Sessions]] § Slice (a), cut tests T1, T2, T3, T3a.
 */
import { describe, it, expect, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import { kiroV3SessionMeta } from "../kiro-v3";
import { AcpClient, type AgentConfig } from "../acp-client";
import type AgentClientPlugin from "../../plugin";
import {
	normalizeRawSettings,
	DEFAULT_SETTINGS,
} from "../../services/settings-normalizer";
import { resolveAgentSessionTools } from "../../services/session-helpers";

const idKey = (_d: string, _f: string, current: string) => current;

const cfg = (kiroEngine?: "v3"): AgentConfig => ({
	id: "kiro-cli",
	displayName: "Kiro CLI",
	command: "kiro-cli",
	args: ["acp"],
	workingDirectory: "/vault",
	...(kiroEngine ? { kiroEngine } : {}),
});

function makeClient(config: AgentConfig) {
	const plugin = {
		settings: { autoAllowPermissions: false, windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const seams = client as unknown as { connection: unknown; currentConfig: AgentConfig };
	const request = vi.fn(async () => ({ sessionId: "S1" }));
	seams.connection = { agent: { request, notify: vi.fn() } };
	seams.currentConfig = config;
	return { client, request };
}

function sentParams(request: ReturnType<typeof vi.fn>): Record<string, unknown> {
	return (request.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
}

describe("T1: all toggles off", () => {
	it("session/new params are byte-identical to today's", async () => {
		const off = makeClient(cfg("v3"));
		await off.client.newSession("/vault", {}, {});
		const none = makeClient(cfg("v3"));
		await none.client.newSession("/vault");
		expect(JSON.stringify(sentParams(off.request))).toBe(
			JSON.stringify(sentParams(none.request)),
		);
		expect(sentParams(off.request)).not.toHaveProperty("_meta");
	});
});

describe("T2: awareness on", () => {
	it("is stated on session/new under _meta.kiro.settings.sessionTools", async () => {
		const { client, request } = makeClient(cfg("v3"));
		await client.newSession("/vault", {}, { awareness: true });
		expect(request).toHaveBeenCalledWith(
			acp.methods.agent.session.new,
			expect.objectContaining({
				_meta: {
					kiro: { settings: { sessionTools: { awareness: { enabled: true } } } },
				},
			}),
		);
	});

	it("rides along with saved picks", () => {
		expect(
			kiroV3SessionMeta(cfg("v3"), { modelId: "m" }, { awareness: true }),
		).toEqual({
			_meta: {
				kiro: {
					modelId: "m",
					settings: { sessionTools: { awareness: { enabled: true } } },
				},
			},
		});
	});

	it("V2 sends nothing", () => {
		expect(kiroV3SessionMeta(cfg(), {}, { awareness: true })).toEqual({});
	});

	it("the AI-rename side session sends no _meta", async () => {
		const { client, request } = makeClient(cfg("v3"));
		request.mockImplementation(async () => ({ sessionId: "SIDE" }));
		void client
			.requestSideTitle("prompt", "/vault", { timeoutMs: 1 })
			.catch(() => undefined);
		await vi.waitFor(() =>
			expect(
				request.mock.calls.some(
					(c) => (c as unknown[])[0] === acp.methods.agent.session.new,
				),
			).toBe(true),
		);
		const call = request.mock.calls.find(
			(c) => (c as unknown[])[0] === acp.methods.agent.session.new,
		) as unknown[];
		expect(call[1] as Record<string, unknown>).not.toHaveProperty("_meta");
	});
});

describe("T3: settings normalizer and resolver", () => {
	it("round-trips awareness for the built-in Kiro agent and custom agents", () => {
		const s = normalizeRawSettings(
			{
				kiro: { kiroSessionTools: { awareness: true } },
				customAgents: [
					{ id: "my-kiro", command: "kiro-cli", kiroSessionTools: { awareness: true } },
				],
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.kiro.kiroSessionTools).toEqual({ awareness: true });
		expect(s.customAgents[0].kiroSessionTools).toEqual({ awareness: true });
	});

	it("drops malformed values and stores nothing when off", () => {
		const s = normalizeRawSettings(
			{
				kiro: { kiroSessionTools: { awareness: "yes" } },
				customAgents: [{ id: "c", command: "kiro-cli", kiroSessionTools: 7 }],
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.kiro.kiroSessionTools).toBeUndefined();
		expect(s.customAgents[0].kiroSessionTools).toBeUndefined();
	});

	it("resolves live toggles for the built-in agent", () => {
		const s = normalizeRawSettings(
			{ kiro: { kiroSessionTools: { awareness: true } } },
			DEFAULT_SETTINGS,
			idKey,
		);
		// I419: Start helper sessions is on by default, so it joins the stored awareness.
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({ awareness: true, local: true });
	});

	it("resolves nothing when the engine is V2", () => {
		const s = normalizeRawSettings(
			{
				kiro: { engine: "v2", kiroSessionTools: { awareness: true } },
				kiroEngineDefaultMigrated: true,
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(resolveAgentSessionTools(s, s.kiro.id)).toEqual({});
	});

	it("a custom agent whose command isn't kiro-cli resolves nothing, even pinned to V3", () => {
		const s = normalizeRawSettings(
			{
				customAgents: [
					{ id: "c", command: "claude", engine: "v3", kiroSessionTools: { awareness: true } },
				],
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(resolveAgentSessionTools(s, "c")).toEqual({});
	});

	it("non-Kiro agents resolve nothing", () => {
		const s = normalizeRawSettings({}, DEFAULT_SETTINGS, idKey);
		expect(resolveAgentSessionTools(s, s.claude.id)).toEqual({});
	});
});

describe("T3a: all three switches (b3 commit 14 replaces the slice (a) cut)", () => {
	it("saved local and messaging values are kept and sent on session/new", async () => {
		const s = normalizeRawSettings(
			{
				kiro: { kiroSessionTools: { local: true, messaging: true } },
				customAgents: [
					{
						id: "c",
						command: "kiro-cli",
						kiroSessionTools: { local: true, messaging: true, awareness: true },
					},
				],
			},
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(s.kiro.kiroSessionTools).toEqual({ local: true, messaging: true });
		expect(s.customAgents[0].kiroSessionTools).toEqual({ awareness: true, local: true, messaging: true });
		// Kept after the next save: a second pass over the saved shape.
		const again = normalizeRawSettings(
			JSON.parse(JSON.stringify(s)) as Record<string, unknown>,
			DEFAULT_SETTINGS,
			idKey,
		);
		expect(again.customAgents[0].kiroSessionTools).toEqual({ awareness: true, local: true, messaging: true });
		const { client, request } = makeClient({ ...cfg("v3"), id: "c" });
		await client.newSession("/vault", {}, resolveAgentSessionTools(s, "c"));
		const kiro = (sentParams(request)._meta as { kiro: Record<string, unknown> }).kiro;
		expect(kiro.settings).toEqual({
			sessionTools: {
				awareness: { enabled: true },
				local: { enabled: true },
				messaging: { enabled: true },
			},
		});
	});

	it("load, resume and fork never carry session tools", async () => {
		const { client, request } = makeClient(cfg("v3"));
		request.mockImplementation(async () => ({ sessionId: "S1" }));
		await client.newSession("/vault", {}, { awareness: true });
		await client.loadSession("S1", "/vault").catch(() => undefined);
		await client.resumeSession("S1", "/vault").catch(() => undefined);
		await client.forkSession("S1", "/vault").catch(() => undefined);
		const others = request.mock.calls.filter(
			(c) => (c as unknown[])[0] !== acp.methods.agent.session.new,
		);
		expect(others.map((c) => (c as unknown[])[0])).toEqual([
			acp.methods.agent.session.load,
			acp.methods.agent.session.resume,
			acp.methods.agent.session.fork,
		]);
		for (const c of others) {
			expect(JSON.stringify((c as unknown[])[1])).not.toContain("sessionTools");
		}
	});
});
