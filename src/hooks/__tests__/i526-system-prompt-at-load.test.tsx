/**
 * I526 T11: a reader that runs right after `await loadSession` sees the held
 * replay. On an agent that takes `systemPrompt`, a load of a chat with no
 * saved briefing whose replay holds a user message must not arm the
 * in-prompt briefing (the history already has one, I459 B3).
 *
 * Driven as ChatPanel's kept-id reconnect wires it: the real useAgentSession
 * (settleSystemPrompt), the real useAgentMessages (the hold and its facts),
 * the real reconnectExistingSession, and `seenAtLoad`, the composition
 * ChatPanel's `onLoaded` passes as `hasAnyUserMessage`. Only the ACP port and
 * the settings port are faked. The fake load streams the replay into the
 * hook before it answers, as an agent does.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentSession } from "../useAgentSession";
import { useAgentMessages } from "../useAgentMessages";
import { reconnectExistingSession } from "../loadExistingSessionFlow";
import { seenAtLoad } from "../../resolvers/replay-hold";
import { NO_AGENT_CAPABILITIES, type SessionResult, type SessionUpdate } from "../../types/session";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { SystemPromptFlags } from "../../resolvers/system-prompt-delivery";

const AGENT = "claude-code-acp";

function settings(): ISettingsAccess {
	const base: Record<string, unknown> = {
		defaultAgentId: AGENT,
		claude: { id: AGENT, displayName: "Claude Code", command: "x", args: [], env: [], apiKeySecretId: "" },
		codex: { id: "codex", displayName: "Codex" },
		gemini: { id: "gemini", displayName: "Gemini" },
		kiro: { id: "kiro", displayName: "Kiro" },
		opencode: { id: "opencode-acp", displayName: "OpenCode" },
		antigravity: { id: "antigravity-acp", displayName: "Antigravity CLI", command: "agy", args: ["acp"], env: [], apiKeySecretId: "" },
		customAgents: [],
		lastUsedModels: {},
		lastUsedModes: {},
		lastUsedThoughtLevels: {},
		titleStrategy: "agent-suggested",
		windowsWslMode: false,
	};
	return {
		getSnapshot: () => ({ ...base, savedSessions: [] }),
		updateSettings: vi.fn(async () => {}),
	} as unknown as ISettingsAccess;
}

type AMParams = Parameters<typeof useAgentMessages>;

function mount() {
	let enqueue: ((u: SessionUpdate) => void) | null = null;
	const client = {
		isInitialized: () => true,
		getCurrentAgentId: () => AGENT,
		takesSystemPrompt: () => true,
		getInitializeResult: () => ({
			capabilities: { ...NO_AGENT_CAPABILITIES, restoresViaLoad: true, restoresViaResume: false },
			promptCapabilities: { image: false, audio: false, embeddedContext: false },
		}),
		loadSession: vi.fn(async (sid: string) => {
			enqueue!({ type: "user_message_chunk", sessionId: sid, text: "Remember 7.", replayed: true } as SessionUpdate);
			enqueue!({ type: "agent_message_chunk", sessionId: sid, text: "Got it.", replayed: true } as SessionUpdate);
			return { sessionId: sid, replayedConversationUpdates: 2, systemPromptSent: false } as SessionResult;
		}),
		sendPrompt: vi.fn(),
		beginRetire: vi.fn(),
		holdsRequest: () => false,
	} as unknown as AcpClient;
	const st = settings();
	const hook = renderHook(() => {
		const s = useAgentSession(client, st, "/v", () => {}, AGENT, undefined, undefined, "/v");
		const m = useAgentMessages(
			client as unknown as AMParams[0],
			st as unknown as AMParams[1],
			{ getAllFiles: () => [], readNote: vi.fn() } as unknown as AMParams[2],
			s.session as unknown as AMParams[3],
			vi.fn(),
		);
		return { s, m };
	});
	enqueue = (u) => hook.result.current.m.enqueueUpdate(u);
	return { hook, client };
}

describe("I526 T11: the load's settle sees the held replay", () => {
	it("a held replayed user message keeps the in-prompt briefing off", async () => {
		const { hook, client } = mount();
		let flags: SystemPromptFlags | null = null;
		let renderedUserAtLoad: boolean | null = null;
		const release = hook.result.current.m.beginReplayHold();
		try {
			await act(async () => {
				await reconnectExistingSession({
					sessionId: "old",
					cwd: "/v",
					client,
					initialize: async () => {},
					haveLocalHistory: () => false,
					onLoaded: (r) => {
						const cur = hook.result.current;
						renderedUserAtLoad = cur.m.messages.some((x) => x.role === "user");
						flags = cur.s.settleSystemPrompt({
							kind: "load",
							offered: { kind: "none" },
							result: r,
							hasAnyUserMessage: seenAtLoad(
								{ hasConversation: false, hasUserMessage: renderedUserAtLoad },
								cur.m.replayFacts(),
							).hasUserMessage,
						});
					},
					setIgnoreUpdates: hook.result.current.m.setIgnoreUpdates,
				});
			});
		} finally {
			act(() => release());
		}
		// The rendered transcript alone reads empty at that moment.
		expect(renderedUserAtLoad).toBe(false);
		expect(flags).not.toBeNull();
		expect(flags!.needsInPromptInstruction).toBe(false);
		// And the history is on screen after the release.
		expect(hook.result.current.m.messages.map((x) => x.role)).toEqual(["user", "assistant"]);
	});
});
