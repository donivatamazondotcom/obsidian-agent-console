/**
 * I459 Part B at the hook edge: useAgentSession composes the briefing for
 * session/new, saves it at bind, sets the B3 flags with the sessionId, and
 * hands `needsInPromptInstruction` to exactly one send.
 *
 * Entered at the public hook API with only the ACP client port and the
 * settings port faked (R2, R4); asserts session state and port calls (R3).
 *
 * Spec: I459 spec delta § B1–B4, B7, tests T06, T07, T08, T08e, T10, T12f.
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { SystemPromptText } from "../../services/system-prompt-store";
import type { SessionResult } from "../../types/session";

const AGENT = "claude-code-acp";

function makeSettings(saved?: Record<string, SystemPromptText>) {
	const settings: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: AGENT, displayName: "Claude Code", command: "x", args: [], env: [], apiKeySecretId: "" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {}, lastUsedModes: {}, lastUsedThoughtLevels: {},
	};
	const bindSystemPrompt = vi.fn(async () => {});
	const access = {
		getSnapshot: () => settings,
		updateSettings: vi.fn(async () => {}),
		sessionStore: {
			bindSystemPrompt,
			getSystemPrompt: (id: string) => saved?.[id],
		},
	} as unknown as ISettingsAccess;
	return { access, bindSystemPrompt };
}

function makeClient(capable: boolean, sent = capable) {
	const newSession = vi.fn(
		async (_cwd: string, _p?: unknown, _t?: unknown, opts?: { systemPrompt?: string }) =>
			({ sessionId: "s1", systemPromptSent: sent && !!opts?.systemPrompt }) as SessionResult,
	);
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(),
		acceptsInitialConfigPicks: () => false,
		takesSystemPrompt: () => capable,
		newSession,
		getInitializeResult: () => null,
		setSessionConfigOption: vi.fn(async () => []),
		setSessionMode: vi.fn(async () => {}),
		setSessionModel: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return { client, newSession };
}

function mount(capable: boolean, saved?: Record<string, SystemPromptText>, sent = capable) {
	const { client, newSession } = makeClient(capable, sent);
	const { access, bindSystemPrompt } = makeSettings(saved);
	const hook = renderHook(() =>
		useAgentSession(client, access, "/v", () => {}, AGENT, undefined, undefined, "/v"),
	);
	return { hook, newSession, bindSystemPrompt };
}

describe("I459 B1–B3 at session/new", () => {
	it("T06: a capable agent gets the composed briefing; the session is marked delivered and the text saved at bind", async () => {
		const { hook, newSession, bindSystemPrompt } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		const opts = newSession.mock.calls[0][3];
		expect(opts?.systemPrompt).toEqual(expect.stringContaining("/v"));
		expect(opts?.systemPrompt).not.toContain("<obsidian_system_instruction>");
		expect(hook.result.current.session.systemPromptDelivered).toBe(true);
		expect(hook.result.current.session.needsInPromptInstruction).toBe(false);
		expect(bindSystemPrompt).toHaveBeenCalledWith({
			sessionId: "s1",
			agentId: AGENT,
			value: { text: opts?.systemPrompt, cwd: "/v", vaultRoot: "/v" },
		});
	});

	it("T07: a non-capable agent: no field, not delivered, nothing saved", async () => {
		const { hook, newSession, bindSystemPrompt } = mount(false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/v");
		expect(hook.result.current.session.systemPromptDelivered).toBe(false);
		expect(bindSystemPrompt).not.toHaveBeenCalled();
	});

	it("T11: a refused field on new: not delivered, nothing saved (the first send carries the briefing)", async () => {
		const { hook, bindSystemPrompt } = mount(true, undefined, false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(hook.result.current.session.systemPromptDelivered).toBe(false);
		expect(bindSystemPrompt).not.toHaveBeenCalled();
	});
});

describe("I459 B3, B4, B7 on load, resume and fork", () => {
	const saved = { sess_old: { text: "saved brief", cwd: "/v", vaultRoot: "/v" } };

	it("T08: a reconnect offers the saved text byte for byte and doesn't rewrite it", () => {
		const { hook, bindSystemPrompt } = mount(true, saved);
		const offered = hook.result.current.systemPromptForReconnect("sess_old", "/v");
		expect(offered).toEqual({ kind: "saved", value: saved.sess_old });
		hook.result.current.settleSystemPrompt({
			kind: "resume",
			offered,
			result: { sessionId: "sess_old", systemPromptSent: true },
			hasAnyUserMessage: true,
		});
		expect(bindSystemPrompt).not.toHaveBeenCalled();
	});

	it("T08e: another device's paths → a fresh compose for this device, saved in place", () => {
		const { hook, bindSystemPrompt } = mount(true, {
			sess_old: { text: "brief", cwd: "/elsewhere", vaultRoot: "/elsewhere" },
		});
		const offered = hook.result.current.systemPromptForReconnect("sess_old", "/v");
		expect(offered.kind).toBe("recomposed");
		hook.result.current.settleSystemPrompt({
			kind: "load",
			offered,
			result: { sessionId: "sess_old", systemPromptSent: true },
			hasAnyUserMessage: true,
		});
		expect(bindSystemPrompt).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "sess_old" }),
		);
	});

	it("T10: a server fork saves the source's text under the new id", () => {
		const { hook, bindSystemPrompt } = mount(true, saved);
		const offered = hook.result.current.systemPromptForReconnect("sess_old", "/v");
		const flags = hook.result.current.settleSystemPrompt({
			kind: "fork",
			offered,
			result: { sessionId: "sess_fork", systemPromptSent: true },
			hasAnyUserMessage: true,
		});
		expect(flags.systemPromptDelivered).toBe(true);
		expect(bindSystemPrompt).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "sess_fork", value: saved.sess_old }),
		);
	});

	it("T12f: a load that was retried without the field arms the in-prompt briefing for one send only", async () => {
		const { hook } = mount(true, saved);
		const offered = hook.result.current.systemPromptForReconnect("sess_old", "/v");
		const flags = hook.result.current.settleSystemPrompt({
			kind: "load",
			offered,
			result: { sessionId: "sess_old", systemPromptSent: false },
			hasAnyUserMessage: true,
		});
		await act(async () => {
			await hook.result.current.updateSessionFromLoad(
				"sess_old",
				undefined,
				undefined,
				undefined,
				flags,
			);
		});
		expect(hook.result.current.session.needsInPromptInstruction).toBe(true);
		expect(hook.result.current.session.systemPromptDelivered).toBe(false);
		// The first send takes it; a steer before the re-render doesn't.
		let first = false;
		let steer = true;
		act(() => {
			first = hook.result.current.takeInPromptInstruction();
			steer = hook.result.current.takeInPromptInstruction();
		});
		expect([first, steer]).toEqual([true, false]);
		expect(hook.result.current.session.needsInPromptInstruction).toBe(false);
	});

	it("a later load without flags clears both, like helperSessionsOn", async () => {
		const { hook } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(hook.result.current.session.systemPromptDelivered).toBe(true);
		await act(async () => {
			await hook.result.current.updateSessionFromLoad("s2");
		});
		expect(hook.result.current.session.systemPromptDelivered).toBe(false);
		expect(hook.result.current.session.needsInPromptInstruction).toBe(false);
	});
});
