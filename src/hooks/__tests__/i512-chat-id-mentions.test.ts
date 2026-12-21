/**
 * I512: a chat named by its Agent Console chat ID (or chat link) in a prompt
 * gets its Kiro session ID stated to the agent, and a refused send_message
 * to a chat ID says so on its row.
 *
 * Seams (R2): the pure resolvers; `useAgentMessages.sendMessage` on the live
 * send shape (`contextNotes: []`) with the panel's port shape; replay
 * stripping. R3: the prompt content handed to `sendPrompt`.
 * Spec: [[I512 fix plan – spec]].
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAgentMessages } from "../useAgentMessages";
import {
	CHAT_ID_MENTION_MAX,
	deriveSendTargetHint,
	findChatIdMentions,
	readSendRefusalTarget,
} from "../../resolvers/chat-id-mentions";
import {
	buildChatIdBlock,
	buildHelperStatusBlock,
	stripInjectedPromptText,
	withHelperStatus,
} from "../../services/message-sender";
import { buildChatUri } from "../../utils/chat-uri";
import type { MessageContent, PromptContent } from "../../types/chat";
import type { SavedSessionInfo } from "../../types/session";

type AMParams = Parameters<typeof useAgentMessages>;
type ToolCallContent = Extract<MessageContent, { type: "tool_call" }>;

const CHAT_B = "e32cce45-64b0-4cdd-b444-1fdc167de3e5";
const SESS_B = "sess_0f42ef5b-1111-2222-3333-444455556666";

const rec = (over: Partial<SavedSessionInfo>): SavedSessionInfo => ({
	recordId: "r",
	sessionId: "sess_x",
	agentId: "kiro",
	cwd: "/vault",
	title: "T",
	createdAt: "2026-12-20T10:00:00.000Z",
	updatedAt: "2026-12-20T10:00:00.000Z",
	...over,
});

const B = rec({ recordId: CHAT_B, sessionId: SESS_B, title: "Probe tab B" });

describe("findChatIdMentions (§1)", () => {
	it("maps a bare chat ID to its Kiro session", () => {
		expect(findChatIdMentions(`Message the tab ${CHAT_B} and say hi`, [B])).toEqual([
			{ chatId: CHAT_B, sessionId: SESS_B, title: "Probe tab B" },
		]);
	});

	it("maps a chat link, with an encoded vault and the id param", () => {
		const link = buildChatUri("My Vault", CHAT_B);
		expect(findChatIdMentions(`See [B](${link}).`, [B])).toEqual([
			{ chatId: CHAT_B, sessionId: SESS_B, title: "Probe tab B" },
		]);
	});

	it("needs a whole token", () => {
		expect(findChatIdMentions(`x${CHAT_B}`, [B])).toEqual([]);
		expect(findChatIdMentions(`${CHAT_B}-2`, [B])).toEqual([]);
	});

	it("skips legacy records and non-Kiro-V3 sessions", () => {
		const legacy = rec({ recordId: "sess_old", sessionId: "sess_old" });
		const claude = rec({ recordId: "c1", sessionId: "abc-123" });
		expect(findChatIdMentions("sess_old c1", [legacy, claude])).toEqual([]);
	});

	it("dedupes, keeps mention order and caps the list", () => {
		const recs = Array.from({ length: CHAT_ID_MENTION_MAX + 3 }, (_, i) =>
			rec({ recordId: `chat-${i}`, sessionId: `sess_${i}`, title: `C${i}` }),
		);
		const text = `chat-1 chat-0 chat-1 ${recs.map((r) => r.recordId).join(" ")}`;
		const out = findChatIdMentions(text, recs);
		expect(out).toHaveLength(CHAT_ID_MENTION_MAX);
		expect(out.slice(0, 2).map((m) => m.chatId)).toEqual(["chat-1", "chat-0"]);
	});

	it("ignores a malformed chat link and text with no IDs", () => {
		expect(findChatIdMentions("obsidian://agent-console-chat?id=%E0%A4%A", [B])).toEqual([]);
		expect(findChatIdMentions("hello", [B])).toEqual([]);
	});
});

describe("buildChatIdBlock (§1)", () => {
	it("states each chat's session ID", () => {
		expect(
			buildChatIdBlock([{ chatId: CHAT_B, sessionId: SESS_B, title: "Probe <b>" }]),
		).toBe(
			"<obsidian_chat_ids>\n" +
				`Chat IDs in this message and the Kiro session each chat runs as: Probe b (chat ID ${CHAT_B}) is session ${SESS_B}. ` +
				"Kiro's session tools, such as send_message, take the session ID.\n" +
				"</obsidian_chat_ids>",
		);
	});

	it("prints an untitled chat by its chat ID and returns null for none", () => {
		expect(
			buildChatIdBlock([
				{ chatId: "a", sessionId: "sess_a", title: "" },
				{ chatId: "b", sessionId: "sess_b", title: "Bee" },
			]),
		).toContain("chat ID a is session sess_a; Bee (chat ID b) is session sess_b.");
		expect(buildChatIdBlock([])).toBeNull();
	});

	it("is stripped from replayed text with the helper status block", () => {
		const prepared = {
			agentContent: [{ type: "text" as const, text: "hi there" }],
			displayContent: [],
		} as unknown as Parameters<typeof withHelperStatus>[0];
		const withIds = withHelperStatus(
			prepared,
			buildChatIdBlock([{ chatId: CHAT_B, sessionId: SESS_B, title: "B" }]),
		);
		const both = withHelperStatus(
			withIds,
			buildHelperStatusBlock([{ sessionId: "sess_h", title: "H" }]),
		);
		const text = both.agentContent
			.map((b) => (b.type === "text" ? b.text : ""))
			.join("\n\n");
		expect(stripInjectedPromptText(text).text).toBe("hi there");
	});
});

const failedSend = (over: Partial<ToolCallContent> = {}): ToolCallContent =>
	({
		type: "tool_call",
		toolCallId: "t1",
		title: "Send Message",
		status: "failed",
		kind: "other",
		content: [
			{
				type: "content",
				content: {
					type: "text",
					text: `Failed to send message: Not authorized to target session '${CHAT_B}'. send_message can only target the parent session ('parent'), …`,
				},
			},
		],
		rawInput: { sessionId: CHAT_B, message: "Hello!" },
		rawOutput: {
			message: `Failed to send message: Not authorized to target session '${CHAT_B}'. send_message can only target …`,
		},
		...over,
	}) as unknown as ToolCallContent;

const notHeld = () => false;

describe("readSendRefusalTarget / deriveSendTargetHint (§2)", () => {
	it("names the chat's session ID for the I504 tool call", () => {
		expect(readSendRefusalTarget(failedSend())).toBe(CHAT_B);
		expect(deriveSendTargetHint(failedSend(), [B], notHeld)).toEqual({
			kind: "chat-id",
			chatId: CHAT_B,
			sessionId: SESS_B,
			title: "Probe tab B",
		});
	});

	it("says no saved chat has an unknown ID", () => {
		expect(deriveSendTargetHint(failedSend(), [], notHeld)).toEqual({
			kind: "unknown",
			id: CHAT_B,
		});
	});

	it("shows nothing for a known session (a real refusal)", () => {
		const current = rec({ recordId: "c", sessionId: CHAT_B });
		const prior = rec({ recordId: "c", sessionId: "sess_new", priorSessionIds: [CHAT_B] });
		expect(deriveSendTargetHint(failedSend(), [current], notHeld)).toEqual({ kind: "none" });
		expect(deriveSendTargetHint(failedSend(), [prior], notHeld)).toEqual({ kind: "none" });
		expect(deriveSendTargetHint(failedSend(), [], (id) => id === CHAT_B)).toEqual({
			kind: "none",
		});
	});

	it("handles a legacy record by whether its old ID is a prior session", () => {
		const call = failedSend({
			rawInput: { sessionId: "sess_A", message: "x" },
			content: [
				{
					type: "content",
					content: {
						type: "text",
						text: "Failed to send message: Not authorized to target session 'sess_A'. …",
					},
				},
			],
		} as Partial<ToolCallContent>);
		const known = rec({ recordId: "sess_A", sessionId: "sess_B", priorSessionIds: ["sess_A"] });
		const unknownPrior = rec({ recordId: "sess_A", sessionId: "sess_B", title: "Old" });
		expect(deriveSendTargetHint(call, [known], notHeld)).toEqual({ kind: "none" });
		expect(deriveSendTargetHint(call, [unknownPrior], notHeld)).toEqual({
			kind: "chat-id",
			chatId: "sess_A",
			sessionId: "sess_B",
			title: "Old",
		});
	});

	it("shows nothing for a non-Kiro chat's ID", () => {
		const claude = rec({ recordId: CHAT_B, sessionId: "abc-claude" });
		expect(deriveSendTargetHint(failedSend(), [claude], notHeld)).toEqual({ kind: "none" });
	});

	it("needs a failed call, a single named target and the refusal text", () => {
		expect(readSendRefusalTarget(failedSend({ status: "completed" }))).toBeNull();
		expect(
			readSendRefusalTarget(failedSend({ rawInput: { sessionId: "parent", message: "x" } })),
		).toBeNull();
		expect(
			readSendRefusalTarget(
				failedSend({
					rawInput: { sessionIds: [CHAT_B], message: "x" },
				} as Partial<ToolCallContent>),
			),
		).toBeNull();
		expect(
			readSendRefusalTarget(
				failedSend({
					content: [{ type: "content", content: { type: "text", text: "held elsewhere" } }],
					rawOutput: { message: "held elsewhere" },
				} as Partial<ToolCallContent>),
			),
		).toBeNull();
	});

	it("matches Kiro's 80-character echo of a long ID", () => {
		const long = "z".repeat(90);
		const echo = `${"z".repeat(80)}\u2026`;
		const call = failedSend({
			rawInput: { sessionId: long, message: "x" },
			content: [],
			rawOutput: {
				message: `Failed to send message: Not authorized to target session '${echo}'. …`,
			},
		} as Partial<ToolCallContent>);
		expect(readSendRefusalTarget(call)).toBe(long);
	});
});

describe("the prompt the agent receives (§1, real send shape)", () => {
	function mount(opts: { tools?: "on" | "off"; records?: SavedSessionInfo[] }) {
		const records = opts.records ?? [B];
		const sent: PromptContent[][] = [];
		const agentClient = {
			sendPrompt: vi.fn(async (_sid: string, content: PromptContent[]) => {
				sent.push(content);
			}),
		} as unknown as AMParams[0];
		const settingsAccess = {
			getSnapshot: () => ({ titleStrategy: "off", windowsWslMode: false }),
		} as unknown as AMParams[1];
		const vaultAccess = { getAllFiles: () => [], readNote: async () => "" } as unknown as AMParams[2];
		const value = opts.tools ?? "on";
		const session = {
			sessionId: "sess_A",
			promptCapabilities: { embeddedContext: false },
			authMethods: [],
			configOptions: [
				{ id: "sessionToolsMessaging", currentValue: value },
				{ id: "sessionToolsLocal", currentValue: value },
				{ id: "sessionToolsAwareness", currentValue: value },
			],
		} as unknown as AMParams[3];
		const hook = renderHook(() =>
			useAgentMessages(agentClient, settingsAccess, vaultAccess, session, vi.fn()),
		);
		const send = async (text: string) => {
			await act(async () => {
				await hook.result.current.sendMessage(text, {
					vaultBasePath: "/vault",
					contextNotes: [],
					chatIdMentions: { find: (t: string) => findChatIdMentions(t, records) },
				});
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 0));
			});
		};
		return { sent, send, hook };
	}

	const texts = (c: PromptContent[] | undefined) =>
		(c ?? []).map((b) => (b.type === "text" ? b.text : ""));

	it("carries the block before the user's words", async () => {
		const m = mount({});
		await m.send(`Message ${CHAT_B} and ask for a status`);
		const t = texts(m.sent[0]);
		const at = t.findIndex((x) => x.startsWith("<obsidian_chat_ids>"));
		const words = t.findIndex((x) => x.includes("ask for a status"));
		expect(at).toBeGreaterThanOrEqual(0);
		expect(t[at]).toContain(`is session ${SESS_B}`);
		expect(at).toBeLessThan(words);
	});

	it("is left out when no Kiro session tool is on", async () => {
		const m = mount({ tools: "off" });
		await m.send(`Message ${CHAT_B}`);
		expect(texts(m.sent[0]).some((x) => x.startsWith("<obsidian_chat_ids>"))).toBe(false);
	});

	it("is left out of a slash command", async () => {
		const m = mount({});
		await m.send(`/compact ${CHAT_B}`);
		expect(texts(m.sent[0]).some((x) => x.startsWith("<obsidian_chat_ids>"))).toBe(false);
	});

	it("leaves the displayed message unchanged", async () => {
		const m = mount({});
		await m.send(`Message ${CHAT_B}`);
		const shown = m.hook.result.current.messages.find((x) => x.role === "user");
		expect(JSON.stringify(shown?.content)).not.toContain("obsidian_chat_ids");
	});
});
