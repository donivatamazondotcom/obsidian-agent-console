/**
 * I478 slice 1 §4–5: when a tab's own agent process ends mid-turn, the user
 * sees the turn failed and one row, not also a "Send failed" banner, in
 * either order of the prompt rejection and the exit signal. Only a rejection
 * the `acp/` edge classifies as connection-closed is cleared; a banner from
 * an earlier failure of the agent's own, or one that has since been
 * replaced, stays. The clear reads no render state, so it works when the
 * rejection and the exit land in one task before React commits. The
 * process_ended row names the agent.
 *
 * Seams (R2): the public `useAgentMessages` API (`sendMessage`,
 * `endTurnForDetach`, `clearTurnFailureBanner`, `enqueueUpdate`) with a
 * real `useState` banner, and the pure `classifyPromptError`. Only the ACP
 * port is faked (R4). Assertions on the banner state and persisted message
 * fields (R3). Literals (R5).
 *
 * Spec: [[I478 fix plan – slice 1 spec]] U13, U14, U19, U20.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";

import { useAgentMessages } from "../useAgentMessages";
import { PromptConnectionClosedError, classifyPromptError } from "../../acp/load-error";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate, TurnStopKind } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import type { ErrorInfo } from "../../types/errors";

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

type Prompt = { resolve: (r: { stopKind: TurnStopKind }) => void; reject: (e: unknown) => void };

function setup() {
	const prompts: Prompt[] = [];
	const sendPrompt = vi.fn(
		() => new Promise<{ stopKind: TurnStopKind }>((resolve, reject) => prompts.push({ resolve, reject })),
	);
	const agentClient = { sendPrompt, isAttached: () => false } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "s1",
		agentDisplayName: "Kiro CLI",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	const hook = renderHook(() => {
		const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);
		const m = useAgentMessages(agentClient, settingsAccess, vaultAccess, session, setErrorInfo);
		return { m, errorInfo, setErrorInfo };
	});
	return { ...hook, prompts };
}

type R = ReturnType<typeof setup>["result"];

async function flushBatch() {
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

async function sendAndStream(result: R) {
	act(() => {
		void result.current.m.sendMessage("go", { vaultBasePath: "/vault", contextNotes: [] } as never);
	});
	await flushBatch();
	expect(result.current.m.isSending).toBe(true);
}

const userOf = (ms: ChatMessage[]) => ms.filter((m) => m.role === "user");
const closed = () => new PromptConnectionClosedError(new Error("ACP connection closed"));

describe("I478 classifyPromptError (U20)", () => {
	it.each([
		[closed(), "connectionClosed"],
		[{ originalError: closed() }, "connectionClosed"],
		[new Error("ACP connection closed"), "other"],
		[new Error("quota exceeded"), "other"],
		[undefined, "other"],
		["x", "other"],
	] as const)("%s → %s", (error, kind) => {
		expect(classifyPromptError(error)).toBe(kind);
	});
});

describe("I478 U14: mid-turn exit, rejection first", () => {
	it("a connection-closed rejection's banner is cleared; the turn stays failed", async () => {
		const { result, prompts } = setup();
		await sendAndStream(result);
		await act(async () => {
			prompts[0].reject(closed());
			await Promise.resolve();
		});
		await flushBatch();
		expect(result.current.errorInfo).not.toBeNull();
		act(() => result.current.m.clearTurnFailureBanner());
		expect(result.current.errorInfo).toBeNull();
		expect(userOf(result.current.m.messages)[0].turnEndKind).toBe("failed");
	});

	it("same task: the rejection and the exit before React commits still clear it", async () => {
		const { result, prompts } = setup();
		await sendAndStream(result);
		const m = result.current.m;
		await act(async () => {
			prompts[0].reject(closed());
			// Let the rejection branch run, then the exit, without a commit.
			for (let i = 0; i < 20; i++) await Promise.resolve();
			m.clearTurnFailureBanner();
		});
		await flushBatch();
		expect(result.current.errorInfo).toBeNull();
		expect(userOf(result.current.m.messages)[0].turnEndKind).toBe("failed");
	});

	it("exit first: the late rejection raises no banner", async () => {
		const { result, prompts } = setup();
		await sendAndStream(result);
		act(() => {
			result.current.m.endTurnForDetach("exited");
			result.current.m.clearTurnFailureBanner();
		});
		await act(async () => {
			prompts[0].reject(closed());
			await Promise.resolve();
		});
		await flushBatch();
		expect(result.current.errorInfo).toBeNull();
		expect(userOf(result.current.m.messages)[0].turnEndKind).toBe("failed");
	});

	it("a banner that replaced the failed turn's is kept", async () => {
		const { result, prompts } = setup();
		await sendAndStream(result);
		await act(async () => {
			prompts[0].reject(closed());
			await Promise.resolve();
		});
		await flushBatch();
		const loss: ErrorInfo = { title: "Connection closed", message: "The connection to Kiro CLI closed: x." };
		act(() => result.current.setErrorInfo(loss));
		act(() => result.current.m.clearTurnFailureBanner());
		expect(result.current.errorInfo).toBe(loss);
	});
});

describe("I478 U19: an earlier failure of the agent's own keeps its banner", () => {
	it("a non-connection rejection, then an idle exit: the banner stays", async () => {
		const { result, prompts } = setup();
		await sendAndStream(result);
		await act(async () => {
			prompts[0].reject(new Error("quota exceeded"));
			await Promise.resolve();
		});
		await flushBatch();
		const banner = result.current.errorInfo;
		expect(banner).not.toBeNull();
		act(() => result.current.m.clearTurnFailureBanner());
		expect(result.current.errorInfo).toBe(banner);
	});
});

describe("I478 U13: the process_ended row names the agent", () => {
	it("a live engine-started turn ending with exited writes one row with the agent's name", async () => {
		const { result } = setup();
		const effect = (u: Record<string, unknown>) =>
			({ type: "engine_turn_effect", sessionId: "s1", ...u }) as SessionUpdate;
		act(() => result.current.m.enqueueUpdate(effect({ effect: "start", turnId: "t1" })));
		await flushBatch();
		act(() => {
			result.current.m.enqueueUpdate(
				effect({ effect: "end", turnId: "t1", cause: "teardown", teardownCause: "exited" }),
			);
			result.current.m.enqueueUpdate(effect({ effect: "settle", turnId: "t1" }));
		});
		await flushBatch();
		const rows = result.current.m.messages
			.filter((x) => x.role === "system")
			.map((x) => x.content[0] as { noteKind: string; text: string })
			.filter((c) => c.noteKind === "process_ended");
		expect(rows).toEqual([
			{
				type: "system_note",
				noteKind: "process_ended",
				text: "Kiro CLI stopped running in this chat. Send a message to restart it.",
			},
		]);
	});
});

describe("I478 U14 Kiro V3: an engine start held behind a live prompt at exit", () => {
	it("writes the one process_ended row the handler counted", async () => {
		const { result } = setup();
		await sendAndStream(result);
		const effect = (u: Record<string, unknown>) =>
			({ type: "engine_turn_effect", sessionId: "s1", ...u }) as SessionUpdate;
		// The engine starts a turn while the prompted one is live: held.
		act(() => result.current.m.enqueueUpdate(effect({ effect: "start", turnId: "t1" })));
		await flushBatch();
		act(() => {
			result.current.m.enqueueUpdate(
				effect({ effect: "end", turnId: "t1", cause: "teardown", teardownCause: "exited" }),
			);
			result.current.m.endTurnForDetach("exited");
		});
		await flushBatch();
		const rows = result.current.m.messages
			.filter((x) => x.role === "system")
			.map((x) => x.content[0] as { noteKind: string; text: string })
			.filter((c) => c.noteKind === "process_ended")
			.map((c) => c.text);
		expect(rows).toEqual(["Kiro CLI stopped running in this chat. Send a message to restart it."]);
		expect(userOf(result.current.m.messages)[0].turnEndKind).toBe("failed");
	});

	it("a held start ended by the plugin writes no row", async () => {
		const { result } = setup();
		await sendAndStream(result);
		const effect = (u: Record<string, unknown>) =>
			({ type: "engine_turn_effect", sessionId: "s1", ...u }) as SessionUpdate;
		act(() => result.current.m.enqueueUpdate(effect({ effect: "start", turnId: "t1" })));
		await flushBatch();
		act(() =>
			result.current.m.enqueueUpdate(
				effect({ effect: "end", turnId: "t1", cause: "teardown", teardownCause: "ended-by-plugin" }),
			),
		);
		await flushBatch();
		const rows = result.current.m.messages.filter(
			(x) => x.role === "system" && (x.content[0] as { noteKind: string }).noteKind === "process_ended",
		);
		expect(rows).toHaveLength(0);
	});
});
