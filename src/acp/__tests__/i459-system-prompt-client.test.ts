/**
 * I459 Part B, client edge (B1, B6): `systemPrompt` goes on session/new,
 * load, resume and fork only to an agent that advertises
 * `sessionCapabilities.systemPrompt`; a refusal is retried once without the
 * field inside the same method and marks the connection.
 *
 * Seam (R2): the real AcpClient public API; only the ACP connection (R4) is
 * faked, recording the method log and params. Literal ids (R5).
 *
 * Spec: I459 spec delta § Part B, tests T06, T07, T10, T11, T11b, T11c.
 */
import { describe, expect, it, vi } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import { AcpClient, isSystemPromptRejection } from "../acp-client";
import { reconnectExistingSession } from "../../hooks/loadExistingSessionFlow";
import { decideSystemPromptFlags } from "../../resolvers/system-prompt-delivery";
import type AgentClientPlugin from "../../plugin";

type Seams = {
	connection: unknown;
	cachedInitResult: unknown;
	isInitializedFlag: boolean;
};

interface Call {
	method: string;
	params: Record<string, unknown>;
}

function makeClient(opts: {
	capable: boolean;
	/** Methods that refuse the field once with this error. */
	refuse?: Partial<Record<string, { code?: number; message: string }>>;
}) {
	const plugin = {
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin;
	const client = new AcpClient(plugin);
	const seams = client as unknown as Seams;
	const calls: Call[] = [];
	const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
		calls.push({ method, params });
		const refusal = opts.refuse?.[method];
		if (refusal && params.systemPrompt) {
			throw Object.assign(new Error(refusal.message), { code: refusal.code });
		}
		switch (method) {
			case acp.methods.agent.session.new:
				return { sessionId: "sess_new" };
			case "session/fork":
				return { sessionId: "sess_fork" };
			default:
				return {};
		}
	});
	seams.connection = { agent: { request, notify: vi.fn(async () => undefined) } };
	seams.isInitializedFlag = true;
	seams.cachedInitResult = {
		agentCapabilities: {
			loadSession: true,
			sessionCapabilities: {
				resume: {},
				fork: {},
				...(opts.capable ? { systemPrompt: { mode: { override: {} } } } : {}),
			},
		},
		capabilities: {
			listsSessions: false,
			restoresViaLoad: true,
			restoresViaResume: true,
			forks: true,
			closesSessions: false,
			deletesSessions: false,
			reportsModels: false,
		},
	};
	return { client, calls };
}

const BRIEFING = "You are running inside Obsidian.";
const FIELD = { mode: "append", content: [{ type: "text", text: BRIEFING }] };

describe("I459 B1: systemPrompt on lifecycle requests", () => {
	it("T06: a capable agent's session/new carries systemPrompt append with the text", async () => {
		const { client, calls } = makeClient({ capable: true });
		const r = await client.newSession("/v", undefined, undefined, { systemPrompt: BRIEFING });
		expect(calls[0].method).toBe(acp.methods.agent.session.new);
		expect(calls[0].params.systemPrompt).toEqual(FIELD);
		expect(r.systemPromptSent).toBe(true);
		expect(client.takesSystemPrompt()).toBe(true);
	});

	it("T07: a non-capable agent gets no field", async () => {
		const { client, calls } = makeClient({ capable: false });
		const r = await client.newSession("/v", undefined, undefined, { systemPrompt: BRIEFING });
		expect(calls[0].params).not.toHaveProperty("systemPrompt");
		expect(r.systemPromptSent).toBe(false);
		expect(client.takesSystemPrompt()).toBe(false);
	});

	it("empty text sends no field", async () => {
		const { client, calls } = makeClient({ capable: true });
		await client.newSession("/v", undefined, undefined, { systemPrompt: "" });
		expect(calls[0].params).not.toHaveProperty("systemPrompt");
	});

	it("load, resume and fork carry the text byte for byte", async () => {
		const { client, calls } = makeClient({ capable: true });
		const l = await client.loadSession("sess_a", "/v", { systemPrompt: BRIEFING });
		const r = await client.resumeSession("sess_a", "/v", { systemPrompt: BRIEFING });
		const f = await client.forkSession("sess_a", "/v", { systemPrompt: BRIEFING });
		expect(calls.map((c) => c.method)).toEqual([
			acp.methods.agent.session.load,
			acp.methods.agent.session.resume,
			"session/fork",
		]);
		for (const c of calls) expect(c.params.systemPrompt).toEqual(FIELD);
		expect([l.systemPromptSent, r.systemPromptSent, f.systemPromptSent]).toEqual([
			true,
			true,
			true,
		]);
	});
});

describe("I459 B6: a refused systemPrompt", () => {
	it("T11: -32602 on session/new is retried once without the field and marks the connection", async () => {
		const { client, calls } = makeClient({
			capable: true,
			refuse: { [acp.methods.agent.session.new]: { code: -32602, message: "Invalid params" } },
		});
		const r = await client.newSession("/v", undefined, undefined, { systemPrompt: BRIEFING });
		expect(calls.map((c) => !!c.params.systemPrompt)).toEqual([true, false]);
		expect(r.systemPromptSent).toBe(false);
		expect(r.sessionId).toBe("sess_new");
		// The next request on this connection leaves it out.
		await client.newSession("/v", undefined, undefined, { systemPrompt: BRIEFING });
		expect(calls[2].params).not.toHaveProperty("systemPrompt");
	});

	it("T11b: a refusal on load is retried as a load", async () => {
		const { client, calls } = makeClient({
			capable: true,
			refuse: { [acp.methods.agent.session.load]: { message: "systemPrompt not supported" } },
		});
		const r = await client.loadSession("sess_a", "/v", { systemPrompt: BRIEFING });
		expect(calls.map((c) => c.method)).toEqual([
			acp.methods.agent.session.load,
			acp.methods.agent.session.load,
		]);
		expect(r.systemPromptSent).toBe(false);
	});

	it.each([
		["load", acp.methods.agent.session.load],
		["resume", acp.methods.agent.session.resume],
	] as const)("I470: a %s the client moved on from isn't retried after a refusal", async (kind, method) => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const { client, calls } = makeClient({
			capable: true,
			refuse: { [method]: { code: -32602, message: "Invalid params" } },
		});
		const seams = client as unknown as { connection: { agent: { request: (m: string, p: Record<string, unknown>) => Promise<unknown> } } };
		const inner = seams.connection.agent.request;
		seams.connection.agent.request = async (m, p) => {
			if (m === method) await gate;
			return inner(m, p);
		};
		const pending =
			kind === "load"
				? client.loadSession("sess_B", "/v", { systemPrompt: BRIEFING })
				: client.resumeSession("sess_B", "/v", { systemPrompt: BRIEFING });
		await new Promise((r) => setTimeout(r, 0));
		client.forgetSessionId("sess_B");
		release();
		await expect(pending).rejects.toThrow("Invalid params");
		expect(calls.filter((c) => c.method === method)).toHaveLength(1);
		expect(client.getSessionId()).toBeNull();
	});

	it("T11c: a refusal on resume is retried as a resume; the flow never falls back to load, and the first send gets the in-prompt briefing", async () => {
		const { client, calls } = makeClient({
			capable: true,
			refuse: { [acp.methods.agent.session.resume]: { code: -32602, message: "bad" } },
		});
		const loaded = vi.fn();
		const onResumeError = vi.fn();
		const result = await reconnectExistingSession({
			sessionId: "sess_a",
			cwd: "/v",
			client,
			initialize: async () => {},
			haveLocalHistory: () => true,
			onLoaded: loaded,
			onResumeError,
			setIgnoreUpdates: () => {},
			systemPrompt: BRIEFING,
		});
		expect(result.ok).toBe(true);
		expect(onResumeError).not.toHaveBeenCalled();
		expect(calls.map((c) => c.method)).toEqual([
			acp.methods.agent.session.resume,
			acp.methods.agent.session.resume,
		]);
		const flags = decideSystemPromptFlags({
			kind: "resume",
			takesSystemPrompt: client.takesSystemPrompt(),
			offered: true,
			sent: loaded.mock.calls[0][0].systemPromptSent === true,
			hasAnyUserMessage: true,
		});
		expect(flags).toEqual({ systemPromptDelivered: false, needsInPromptInstruction: true });
	});

	it("any other error propagates without a retry", async () => {
		const { client, calls } = makeClient({
			capable: true,
			refuse: { [acp.methods.agent.session.new]: { code: -32603, message: "Internal error" } },
		});
		await expect(
			client.newSession("/v", undefined, undefined, { systemPrompt: BRIEFING }),
		).rejects.toThrow("Internal error");
		expect(calls).toHaveLength(1);
	});

	it("isSystemPromptRejection: -32602 or a message naming systemPrompt", () => {
		expect(isSystemPromptRejection({ code: -32602, message: "x" })).toBe(true);
		expect(isSystemPromptRejection(new Error("unknown field systemPrompt"))).toBe(true);
		expect(isSystemPromptRejection(new Error("Internal error"))).toBe(false);
		expect(isSystemPromptRejection(null)).toBe(false);
	});
});
