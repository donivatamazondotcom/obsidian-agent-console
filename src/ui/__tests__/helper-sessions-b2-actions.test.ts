/**
 * [[Agent-Spawned Sessions]] b2 step 4d, §2 "How these actions are built":
 * the panel steps behind New chat, New chat in directory and agent switch
 * in a helper tab, through ChatPanel's exported runners (no test mounts
 * ChatPanel), the view's map clearing and the session unbind (T11b, T9c).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
	runGuardedSteps,
	runHelperDeparture,
	writeActionStopped,
} from "../ChatPanel";
import { makeEpochGuard } from "../../resolvers/helper-tab";
import { clearHelperSessionEntries } from "../../services/session-helpers";
import { useAgentSession } from "../../hooks/useAgentSession";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";

function epochPort() {
	let epoch = 1;
	let attached = true;
	return {
		port: { getEpoch: () => epoch, isAttached: () => attached },
		attach: () => {
			attached = true;
			epoch++;
		},
		drop: () => {
			attached = false;
			epoch++;
		},
	};
}

describe("runGuardedSteps (§2 epoch guard)", () => {
	it("runs every step while the epoch holds", async () => {
		const e = epochPort();
		const guard = makeEpochGuard(e.port);
		const ran: string[] = [];
		const onStop = vi.fn();
		const ok = await runGuardedSteps(
			[() => void ran.push("first"), async () => void ran.push("second")],
			guard,
			onStop,
		);
		expect(ok).toBe(true);
		expect(ran).toEqual(["first", "second"]);
		expect(onStop).not.toHaveBeenCalled();
	});

	it("stops after the step during which the tab got attached", async () => {
		const e = epochPort();
		e.drop();
		const guard = makeEpochGuard(e.port);
		const ran: string[] = [];
		const onStop = vi.fn();
		const ok = await runGuardedSteps(
			[
				async () => {
					ran.push("confirm");
					e.attach();
				},
				() => void ran.push("clear"),
			],
			guard,
			onStop,
		);
		expect(ok).toBe(false);
		expect(ran).toEqual(["confirm"]);
		expect(onStop).toHaveBeenCalledWith("started");
	});

	it("a step that drops the attachment and rebases doesn't stop itself", async () => {
		const e = epochPort();
		const guard = makeEpochGuard(e.port);
		const ran: string[] = [];
		const ok = await runGuardedSteps(
			[
				() => {
					e.drop();
					guard.rebase();
				},
				() => void ran.push("after"),
			],
			guard,
			vi.fn(),
		);
		expect(ok).toBe(true);
		expect(ran).toEqual(["after"]);
	});

	it("a step returning false stops without a row (a confirm's Cancel)", async () => {
		const e = epochPort();
		const onStop = vi.fn();
		const later = vi.fn();
		const ok = await runGuardedSteps(
			[async () => false, later],
			makeEpochGuard(e.port),
			onStop,
		);
		expect(ok).toBe(false);
		expect(later).not.toHaveBeenCalled();
		expect(onStop).not.toHaveBeenCalled();
	});
});

describe("runHelperDeparture (§2 helper branch, detached rule)", () => {
	function ports() {
		const calls: string[] = [];
		return {
			calls,
			p: {
				lazyReset: () => calls.push("reset"),
				unbindSessionId: () => calls.push("unbind"),
				drop: () => calls.push("drop"),
				forgetSessionId: (id: string) => calls.push(`forget:${id}`),
				clearFromView: (id: string) => calls.push(`view:${id}`),
				clearStatus: () => calls.push("status"),
			},
		};
	}

	it("attached: drops the kept ID first, then the binding, the attachment and every lookup source", () => {
		const { calls, p } = ports();
		runHelperDeparture("H", { attached: true, ...p });
		expect(calls).toEqual(["reset", "unbind", "drop", "forget:H", "view:H", "status"]);
	});

	it("detached: skips the reset and the drop", () => {
		const { calls, p } = ports();
		runHelperDeparture("H", { attached: false, ...p });
		expect(calls).toEqual(["forget:H", "view:H", "status"]);
	});
});

describe("writeActionStopped (§2 stop row)", () => {
	it("writes one action_stopped row and clears the carry-over", () => {
		const appendRow = vi.fn();
		const clearCarryOver = vi.fn();
		writeActionStopped("started", "newChat", { appendRow, clearCarryOver });
		expect(appendRow).toHaveBeenCalledTimes(1);
		expect(appendRow.mock.calls[0][0]).toBe("action_stopped");
		expect(appendRow.mock.calls[0][1]).toMatch(/^New chat stopped: this tab started running a helper session\. Try it again\.$/);
		expect(clearCarryOver).toHaveBeenCalledTimes(1);
	});

	it("names the stopped direction", () => {
		const appendRow = vi.fn();
		writeActionStopped("stopped", "hardReload", { appendRow, clearCarryOver: vi.fn() });
		expect(appendRow.mock.calls[0][1]).toBe(
			"Hard reload stopped: this tab stopped running a helper session. Try it again.",
		);
	});
});

describe("clearHelperSessionEntries (§2 helper branch, the view's maps)", () => {
	it("removes entries that name the helper and keeps others", () => {
		const live = new Map<string, string | null>([["t1", "H"], ["t2", "H"]]);
		const persisted = new Map<string, string | null>([["t1", "H"], ["t3", "H"]]);
		clearHelperSessionEntries([live, persisted], "t1", "H");
		expect(live.get("t1")).toBeNull();
		expect(persisted.has("t1")).toBe(false);
		expect(live.get("t2")).toBe("H");
		expect(persisted.get("t3")).toBe("H");
	});

	it("keeps an entry that already names the new session", () => {
		const live = new Map<string, string | null>([["t1", "NEW"]]);
		clearHelperSessionEntries([live], "t1", "H");
		expect(live.get("t1")).toBe("NEW");
	});
});

describe("useAgentSession.unbindSessionId (r43 M1, r44 L1)", () => {
	it("clears the session ID in state and for callbacks before the next render", async () => {
		const agentClient = {
			isInitialized: () => true,
			getCurrentAgentId: () => "test-agent",
			newSession: vi.fn(async () => ({ sessionId: "H" })),
			cancel: vi.fn(async () => {}),
			getInitializeResult: () => ({ capabilities: {} }),
			setSessionConfigOption: vi.fn(async () => []),
		} as unknown as AcpClient;
		const settings: Record<string, unknown> = {
			defaultAgentId: "test-agent",
			claude: { id: "claude", displayName: "Claude" },
			codex: { id: "codex", displayName: "Codex" },
			gemini: { id: "gemini", displayName: "Gemini" },
			kiro: { id: "kiro", displayName: "Kiro" },
			opencode: { id: "opencode-acp", displayName: "OpenCode" },
			antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
			customAgents: [{ id: "test-agent", displayName: "Test Agent", command: "x", args: [], env: [] }],
			lastUsedModels: {},
			lastUsedModes: {},
			lastUsedThoughtLevels: {},
		};
		const access = {
			getSnapshot: () => settings,
			updateSettings: vi.fn(async () => {}),
		} as unknown as ISettingsAccess;
		const { result } = renderHook(() => useAgentSession(agentClient, access, "/cwd", () => {}, "test-agent"));
		await act(async () => {
			await result.current.createSession();
		});
		expect(result.current.session.sessionId).toBe("H");
		const { unbindSessionId, cancelOperation } = result.current;
		await act(async () => {
			unbindSessionId();
			// Same tick, no render between: the shared path's cancel sends nothing.
			await cancelOperation();
		});
		expect(agentClient.cancel).not.toHaveBeenCalled();
		expect(result.current.session.sessionId).toBeNull();
	});
});
