/**
 * The helper-sessions session fact ([[Obsidian System Prompt – helper sessions block]] T3):
 * `ChatSession.helperSessionsOn` is true only for a session Agent Console
 * created with "Start helper sessions" stated on its session/new. It is
 * written with the sessionId, and cleared by a load and by an agent switch.
 *
 * Entered at the public hook API with only the ACP client port and the
 * settings port faked (R2, R4); asserts session state (R3).
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

const AGENT = "kiro-v3-custom";

function makeSettings(local: boolean | undefined) {
	let settings: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: "claude", displayName: "Claude" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [
			{
				id: AGENT, displayName: "Kiro V3", command: "kiro-cli", args: ["acp"], env: [], engine: "v3",
				// undefined: nothing stored, the I419 default (on).
				...(local === undefined ? {} : { kiroSessionTools: { local } }),
			},
		],
		lastUsedModels: {}, lastUsedModes: {}, lastUsedThoughtLevels: {},
	};
	return {
		getSnapshot: () => settings,
		updateSettings: vi.fn(async (patch: Record<string, unknown>) => {
			settings = { ...settings, ...patch };
		}),
	} as unknown as ISettingsAccess;
}

function makeClient(picksAsInputs: boolean) {
	const newSession = vi.fn(async () => ({ sessionId: "s1", configOptions: undefined }));
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(),
		acceptsInitialConfigPicks: () => picksAsInputs,
		newSession,
		getInitializeResult: () => null,
		setSessionConfigOption: vi.fn(async () => []),
		setSessionMode: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return { client, newSession };
}

function mount(local: boolean | undefined, picksAsInputs = true) {
	const { client, newSession } = makeClient(picksAsInputs);
	const hook = renderHook(() =>
		useAgentSession(client, makeSettings(local), "/cwd", () => {}, AGENT),
	);
	return { hook, newSession };
}

describe("helperSessionsOn session fact (T3)", () => {
	it("is true for a V3 session created with Start helper sessions stated", async () => {
		const { hook, newSession } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd", expect.anything(), { local: true });
		expect(hook.result.current.session.sessionId).toBe("s1");
		expect(hook.result.current.session.helperSessionsOn).toBe(true);
	});

	it("I419 T7: is true with no session tools stored (the default), so the first prompt carries the block", async () => {
		const { hook, newSession } = mount(undefined);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd", expect.anything(), { local: true });
		expect(hook.result.current.session.helperSessionsOn).toBe(true);
	});

	it("is false when the setting is off", async () => {
		const { hook } = mount(false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(hook.result.current.session.helperSessionsOn).toBe(false);
	});

	it("is false when the agent doesn't take picks as inputs (nothing is stated)", async () => {
		const { hook, newSession } = mount(true, false);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(newSession).toHaveBeenCalledWith("/cwd");
		expect(hook.result.current.session.helperSessionsOn).toBe(false);
	});

	it("a load clears it, even after a session that had it", async () => {
		const { hook } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		expect(hook.result.current.session.helperSessionsOn).toBe(true);
		await act(async () => {
			await hook.result.current.updateSessionFromLoad("s2");
		});
		expect(hook.result.current.session.sessionId).toBe("s2");
		expect(hook.result.current.session.helperSessionsOn).toBe(false);
	});

	it("an agent switch clears it", async () => {
		const { hook } = mount(true);
		await act(async () => {
			await hook.result.current.createSession();
		});
		act(() => {
			hook.result.current.setAgentWithoutSession(AGENT);
		});
		expect(hook.result.current.session.helperSessionsOn).toBe(false);
	});
});
