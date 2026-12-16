/**
 * Kiro V3 session tools at the hook boundary ([[Agent-Spawned Sessions]]
 * § Slice (a), cut tests T2 and T3a): `createSession` reads the live setting
 * at call time and states the saved `awareness`, `local` and `messaging`
 * (b3 commit 14). Entered at the public hook API with only the ACP client port
 * mocked.
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

const KIRO = "kiro";

function makeSettings(kiroExtra: Record<string, unknown>) {
	let settings: Record<string, unknown> = {
		defaultAgentId: KIRO,
		claude: { id: "claude", displayName: "Claude" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: {
			id: KIRO,
			displayName: "Kiro",
			command: "kiro-cli",
			args: ["acp"],
			env: [],
			engine: "v3",
			...kiroExtra,
		},
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {},
		lastUsedModes: {},
		lastUsedThoughtLevels: {},
	};
	return {
		access: {
			getSnapshot: () => settings,
			updateSettings: vi.fn(async (patch: Record<string, unknown>) => {
				settings = { ...settings, ...patch };
			}),
		} as unknown as ISettingsAccess,
		setKiro: (extra: Record<string, unknown>) => {
			settings = {
				...settings,
				kiro: { ...(settings.kiro as Record<string, unknown>), ...extra },
			};
		},
	};
}

function makeClient() {
	const newSession = vi.fn(async () => ({ sessionId: "s-new", configOptions: [] }));
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => KIRO,
		initialize: vi.fn(),
		acceptsInitialConfigPicks: () => true,
		storesSessionConfig: () => true,
		newSession,
		getInitializeResult: () => null,
		setSessionConfigOption: vi.fn(async () => []),
		setSessionModel: vi.fn(async () => {}),
		setSessionMode: vi.fn(async () => {}),
		cancel: vi.fn(async () => {}),
		disconnect: vi.fn(async () => {}),
		whenTornDown: vi.fn(async () => {}),
		whenDeletesSettled: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return { client, newSession };
}

describe("createSession states Kiro session tools from live settings", () => {
	it("off: newSession gets no tools argument (call unchanged)", async () => {
		const c = makeClient();
		// I419: off is an explicit false; nothing stored means helpers on.
		const s = makeSettings({ kiroSessionTools: { local: false } });
		const { result } = renderHook(() =>
			useAgentSession(c.client, s.access, "/cwd", () => {}, KIRO),
		);
		await act(async () => {
			await result.current.createSession(KIRO);
		});
		expect(c.newSession).toHaveBeenCalledTimes(1);
		expect((c.newSession.mock.calls[0] as unknown[]).length).toBe(2);
	});

	it("on: awareness is passed; a change before the next New chat is read live", async () => {
		const c = makeClient();
		const s = makeSettings({});
		const { result } = renderHook(() =>
			useAgentSession(c.client, s.access, "/cwd", () => {}, KIRO),
		);
		s.setKiro({ kiroSessionTools: { awareness: true } });
		await act(async () => {
			await result.current.createSession(KIRO);
		});
		// Start helper sessions is on by default (I419), so it joins awareness.
		expect((c.newSession.mock.calls[0] as unknown[])[2]).toEqual({ awareness: true, local: true });
	});

	it("I419: with nothing stored, local is passed", async () => {
		const c = makeClient();
		const s = makeSettings({});
		const { result } = renderHook(() =>
			useAgentSession(c.client, s.access, "/cwd", () => {}, KIRO),
		);
		await act(async () => {
			await result.current.createSession(KIRO);
		});
		expect((c.newSession.mock.calls[0] as unknown[])[2]).toEqual({ local: true });
	});

	// b3 commit 14: all three saved switches now reach newSession.
	it("T3a: stored local and messaging reach newSession with awareness", async () => {
		const c = makeClient();
		const s = makeSettings({
			kiroSessionTools: { awareness: true, local: true, messaging: true },
		});
		const { result } = renderHook(() =>
			useAgentSession(c.client, s.access, "/cwd", () => {}, KIRO),
		);
		await act(async () => {
			await result.current.createSession(KIRO);
		});
		expect((c.newSession.mock.calls[0] as unknown[])[2]).toEqual({
			awareness: true,
			local: true,
			messaging: true,
		});
	});
});
