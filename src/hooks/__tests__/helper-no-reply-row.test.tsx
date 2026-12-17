/**
 * I415 fix (a) §2: a `helper_no_reply` update becomes one `system_note`
 * row naming the helper by the panel's title rule, with the helper's ID on
 * the item for its Open helper button. Written during a load's replay
 * suppression too (T12), saved and loaded with the chat (T7), and rendered
 * with Open helper (T8).
 *
 * Seams (R2): the public `useAgentMessages` API fed as `useAgent` feeds it;
 * `validateLoadedMessages`-style load edge through `SessionStorage`'s
 * checker; `MessageBubble` with the panel's `HelperLinkContext`. Only the
 * ACP and settings ports are faked (R4). Literals (R5).
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";

import { useAgentMessages, helperNoReplyText } from "../useAgentMessages";
import type { AcpClient } from "../../acp/acp-client";
import type { ISettingsAccess } from "../../services/settings-service";
import type { IVaultAccess } from "../../services/vault-service";
import type { IMentionService } from "../../utils/mention-parser";
import type { ChatSession, SessionUpdate } from "../../types/session";
import type { ChatMessage } from "../../types/chat";
import { HelperLinkContext, type HelperLinkPorts } from "../../ui/ToolCallBlock";
import { MessageBubble } from "../../ui/MessageBubble";
import { validateSystemMessage } from "../../services/session-storage";

afterEach(cleanup);

const vaultAccess = {
	readNote: async () => "",
	getAllFiles: () => [],
	getFileByPath: () => null,
} as unknown as IVaultAccess & IMentionService;

function setup() {
	const agentClient = { sendPrompt: vi.fn(), isAttached: () => false } as unknown as AcpClient;
	const settingsAccess = {
		getSnapshot: () => ({ titleStrategy: "agent-timestamp", windowsWslMode: false }),
	} as unknown as ISettingsAccess;
	const session = {
		sessionId: "P",
		authMethods: [],
		promptCapabilities: { embeddedContext: true, image: false, audio: false },
	} as unknown as ChatSession;
	return renderHook(() =>
		useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
	);
}

async function feed(result: { current: ReturnType<typeof useAgentMessages> }, u: SessionUpdate) {
	act(() => result.current.enqueueUpdate(u));
	await act(async () => {
		await new Promise((res) => requestAnimationFrame(() => res(null)));
		await new Promise((res) => setTimeout(res, 0));
	});
}

const rows = (result: { current: ReturnType<typeof useAgentMessages> }) =>
	result.current.messages.flatMap((m) =>
		m.role === "system" && m.content[0]?.type === "system_note"
			? [{ kind: m.content[0].noteKind, text: m.content[0].text, helper: m.content[0].helperSessionId }]
			: [],
	);

const noReply = (stopReason: string): SessionUpdate => ({
	type: "helper_no_reply",
	sessionId: "P",
	helperSessionId: "sess_aaaabbbb-1111",
	stopReason,
});

describe("helper_no_reply row (§2)", () => {
	it("names the helper by the panel's title rule", async () => {
		const { result } = setup();
		act(() => result.current.setHelperTitleResolver((id) => (id === "sess_aaaabbbb-1111" ? "Summarize Dune" : id)));
		await feed(result, noReply("end_turn"));
		expect(rows(result)).toEqual([
			{
				kind: "helper_no_reply",
				text: "Summarize Dune ended its turn without messaging you.",
				helper: "sess_aaaabbbb-1111",
			},
		]);
	});

	it("names each stop reason in words", () => {
		expect(helperNoReplyText("cancelled", "H")).toBe("H stopped without messaging you.");
		expect(helperNoReplyText("max_tokens", "H")).toBe("H hit its output limit without messaging you.");
		expect(helperNoReplyText("max_turn_requests", "H")).toBe("H hit its step limit without messaging you.");
		expect(helperNoReplyText("refusal", "H")).toBe("H refused and ended its turn without messaging you.");
		expect(helperNoReplyText("error", "H")).toBe("H ended its turn (error) without messaging you.");
		expect(helperNoReplyText("weird", "H")).toBe("H ended its turn without messaging you.");
	});

	it("T12: is written while a load's replay suppression is on", async () => {
		const { result } = setup();
		act(() => result.current.setIgnoreUpdates(true));
		act(() => result.current.setHelperTitleResolver(() => "Helper A"));
		await feed(result, noReply("end_turn"));
		expect(rows(result).map((r) => r.text)).toEqual(["Helper A ended its turn without messaging you."]);
	});
});

describe("Open helper on the row (T8)", () => {
	const msg = (helperSessionId?: unknown): ChatMessage =>
		({
			id: "m1",
			role: "system",
			content: [
				{
					type: "system_note",
					noteKind: "helper_no_reply",
					text: "Helper A ended its turn without messaging you.",
					...(helperSessionId !== undefined ? { helperSessionId } : {}),
				},
			],
			timestamp: new Date(0),
		}) as ChatMessage;

	function renderRow(m: ChatMessage) {
		const ports: HelperLinkPorts = {
			openHelper: vi.fn(),
			helperTitle: () => "Helper A",
			subscribe: () => () => {},
		};
		const plugin = { app: {}, settings: {} } as never;
		render(
			<HelperLinkContext.Provider value={ports}>
				<MessageBubble message={m} plugin={plugin} />
			</HelperLinkContext.Provider>,
		);
		return ports;
	}

	it("shows Open helper and opens that helper", () => {
		const ports = renderRow(msg("sess_aaaabbbb-1111"));
		const button = screen.getByRole("button", { name: "Open helper Helper A" });
		expect(button.textContent).toContain("Open helper");
		fireEvent.click(button);
		expect(ports.openHelper).toHaveBeenCalledWith("sess_aaaabbbb-1111");
	});

	it("T7: the row survives a save and load, and keeps its button", () => {
		const loaded = JSON.parse(JSON.stringify(msg("sess_aaaabbbb-1111"))) as ChatMessage;
		expect(validateSystemMessage(loaded)).toEqual({ ok: true });
		renderRow(loaded);
		expect(screen.getByRole("button", { name: "Open helper Helper A" })).toBeTruthy();
	});

	it("T7: a row with a bad or missing helper ID loads and shows no button", () => {
		expect(validateSystemMessage(msg(42))).toEqual({ ok: true });
		renderRow(msg(42));
		expect(screen.queryByRole("button", { name: /Open helper/ })).toBeNull();
		cleanup();
		renderRow(msg());
		expect(screen.queryByRole("button", { name: /Open helper/ })).toBeNull();
	});
});

// Keep React in scope for the JSX transform used by this project's tests.
void React;
