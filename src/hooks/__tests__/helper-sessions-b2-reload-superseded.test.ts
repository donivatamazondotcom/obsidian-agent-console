/**
 * [[Agent-Spawned Sessions]] b2 step 4d, §2 "Soft reload's run" (round 42
 * H1; T9c's soft-reload interleavings). A tab whose soft reload is in flight
 * gets attached in place. The attach tears the tab's own process down, so a
 * pending step either returns late or rejects. Either way the reload must
 * stop: no fresh session, and no `disconnect()`, because `disconnect()` on a
 * client that became attached drops the new attachment.
 *
 * Seam: the pure `reloadSessionFlow`, then the public `useAgentSession`
 * hook's `reloadSession` with only the ACP client port faked (R2, R4).
 * Assertions are on the reload result and the client calls (R3).
 */

import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAgentSession } from "../useAgentSession";
import {
	EngineChangedError,
	ReloadSupersededError,
	reloadResultToAcquisition,
	reloadSessionFlow,
} from "../reloadSessionFlow";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

const AGENT = "test-agent";

describe("reloadSessionFlow with stillCurrent", () => {
	it("returns superseded without a fresh session when the resume rejects after an attach", async () => {
		let current = true;
		const freshSession = vi.fn().mockResolvedValue("s-new");
		const onResumeError = vi.fn();
		const result = await reloadSessionFlow({
			sessionId: "s-1",
			canResume: true,
			stillCurrent: () => current,
			resumeSameSession: async () => {
				current = false;
				throw new Error("connection closed");
			},
			freshSession,
			onResumeError,
		});
		expect(result).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(freshSession).not.toHaveBeenCalled();
		expect(onResumeError).not.toHaveBeenCalled();
	});

	it("returns superseded when the resume throws ReloadSupersededError", async () => {
		const freshSession = vi.fn().mockResolvedValue("s-new");
		const result = await reloadSessionFlow({
			sessionId: "s-1",
			canResume: true,
			stillCurrent: () => true,
			resumeSameSession: async () => {
				throw new ReloadSupersededError();
			},
			freshSession,
		});
		expect(result).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(freshSession).not.toHaveBeenCalled();
	});

	it("checks before the engine-changed fallback too", async () => {
		let current = true;
		const freshSession = vi.fn().mockResolvedValue("s-new");
		const result = await reloadSessionFlow({
			sessionId: "s-1",
			canResume: true,
			stillCurrent: () => current,
			resumeSameSession: async () => {
				current = false;
				throw new EngineChangedError("v3", "v2");
			},
			freshSession,
		});
		expect(result).toMatchObject({ reason: "superseded" });
		expect(freshSession).not.toHaveBeenCalled();
	});

	it("doesn't start fresh on the no-session path once superseded", async () => {
		const freshSession = vi.fn().mockResolvedValue("s-new");
		const result = await reloadSessionFlow({
			sessionId: null,
			canResume: true,
			stillCurrent: () => false,
			resumeSameSession: vi.fn(),
			freshSession,
		});
		expect(result).toEqual({ resumed: false, reason: "superseded", sessionId: null });
		expect(freshSession).not.toHaveBeenCalled();
	});

	it("maps a freshSession that throws ReloadSupersededError to superseded", async () => {
		const result = await reloadSessionFlow({
			sessionId: null,
			canResume: false,
			stillCurrent: () => true,
			resumeSameSession: vi.fn(),
			freshSession: async () => {
				throw new ReloadSupersededError();
			},
		});
		expect(result).toMatchObject({ reason: "superseded" });
	});

	it("keeps the resume-failed fallback while still current", async () => {
		const freshSession = vi.fn().mockResolvedValue("s-new");
		const result = await reloadSessionFlow({
			sessionId: "s-1",
			canResume: true,
			stillCurrent: () => true,
			resumeSameSession: async () => {
				throw new Error("boom");
			},
			freshSession,
		});
		expect(result).toEqual({ resumed: false, reason: "resume-failed", sessionId: "s-new" });
	});

	it("maps superseded to a failed acquisition", () => {
		const mapped = reloadResultToAcquisition({
			resumed: false,
			reason: "superseded",
			sessionId: null,
		});
		expect(mapped.ok).toBe(false);
		// I502: as its own failure, so the lazy owner ends it silently.
		expect(mapped).toMatchObject({ ok: false, failure: "superseded" });
	});
});

// ---------------------------------------------------------------------------

type Step = "whenTornDown" | "initialize" | "loadSession";

/**
 * A client whose soft reload gets attached mid-step: at `attachAt` the
 * guard flips, and a `loadSession` in flight then rejects, as it does when
 * attach in place kills the process under it.
 */
function makeClient(attachAt: Step, guard: { current: boolean }) {
	const calls: string[] = [];
	const agentClient = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		initialize: vi.fn(async () => {
			calls.push("initialize");
			if (attachAt === "initialize") guard.current = false;
			return {};
		}),
		newSession: vi.fn(async () => {
			calls.push("newSession");
			return { sessionId: "s-new" };
		}),
		loadSession: vi.fn(async (sid: string) => {
			calls.push(`loadSession:${sid}`);
			if (attachAt === "loadSession") {
				guard.current = false;
				throw new Error("Connection closed");
			}
			return { sessionId: sid };
		}),
		disconnect: vi.fn(async () => {
			calls.push("disconnect");
		}),
		whenTornDown: vi.fn(async () => {
			calls.push("whenTornDown");
			if (attachAt === "whenTornDown") guard.current = false;
		}),
		getInitializeResult: () => ({
			capabilities: { restoresViaLoad: true, restoresViaResume: false },
		}),
		setSessionConfigOption: vi.fn(async () => []),
		setSessionModel: vi.fn(async () => {}),
		setSessionMode: vi.fn(async () => {}),
	} as unknown as AcpClient;
	return { agentClient, calls };
}

function makeSettingsAccess(): ISettingsAccess {
	const settings: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: "claude", displayName: "Claude" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [
			{ id: AGENT, displayName: "Test Agent", command: "kiro-cli", args: ["acp"], env: [] },
		],
		lastUsedModels: {},
		lastUsedModes: {},
		lastUsedThoughtLevels: {},
	};
	return {
		getSnapshot: () => settings,
		updateSettings: vi.fn(async () => {}),
	} as unknown as ISettingsAccess;
}

describe("useAgentSession.reloadSession: an attach mid-reload stops it", () => {
	for (const step of ["whenTornDown", "initialize", "loadSession"] as const) {
		it(`stops with no second disconnect and no new session when the attach lands during ${step}`, async () => {
			const guard = { current: true };
			const { agentClient, calls } = makeClient(step, guard);
			const { result } = renderHook(() =>
				useAgentSession(agentClient, makeSettingsAccess(), "/cwd", () => {}, AGENT),
			);
			await act(async () => {
				await result.current.createSession();
			});
			calls.length = 0;

			let reload: { resumed: boolean; reason?: string } | undefined;
			await act(async () => {
				reload = await result.current.reloadSession(
					undefined,
					undefined,
					() => guard.current,
				);
			});

			expect(reload).toEqual({ resumed: false, reason: "superseded", sessionId: null });
			// Only the resume's own disconnect, before the attach.
			expect(calls.filter((c) => c === "disconnect")).toHaveLength(1);
			expect(calls).not.toContain("newSession");
			if (step === "whenTornDown") expect(calls).not.toContain("initialize");
		});
	}
});
