/**
 * I512 §1 wiring: useChatActions hands the panel's chat-ID mention port to
 * sendMessage, read at call time (the positional `chatIdMentionsRef`).
 * Entered at the hook's public API; the options handed to sendMessage are
 * where useAgentMessages reads the port. Spec: [[I512 fix plan – spec]].
 */
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useChatActions } from "../useChatActions";
import type { ChatIdMentionPort } from "../../resolvers/chat-id-mentions";

type Params = Parameters<typeof useChatActions>;

/** Recursive proxy: any property read returns a callable mock. */
function deepMock(overrides: Record<string, unknown> = {}): unknown {
	const cache: Record<string, unknown> = { ...overrides };
	return new Proxy(function () {}, {
		get(_t, p: string | symbol) {
			if (typeof p === "symbol") return undefined;
			if (!(p in cache)) cache[p] = deepMock();
			return cache[p];
		},
		apply: () => undefined,
	});
}

describe("I512: the chat-ID port reaches sendMessage", () => {
	it("passes the ref's current port, read at send time", async () => {
		const sendMessage = vi.fn(() => new Promise<void>(() => {}));
		const plugin = deepMock({
			app: deepMock({ metadataCache: deepMock({ getFirstLinkpathDest: () => null }) }),
		}) as Params[0];
		const agent = deepMock({ clearError: vi.fn(), sendMessage }) as Params[1];
		const sessionHistory = deepMock({ saveSessionLocally: vi.fn() }) as Params[2];
		const session = { sessionId: "s1" } as unknown as Params[4];
		const settings = { activeNoteAsDefaultContext: false } as unknown as Params[6];
		const contextNotes = { notes: [], add: vi.fn() } as unknown as Params[8];
		const ref: { current: ChatIdMentionPort | null } = { current: null };
		const { result } = renderHook(() =>
			useChatActions(
				plugin, agent, sessionHistory, deepMock() as Params[3], session,
				[], settings, "/vault", contextNotes, null, null, false,
				{ current: null } as Params[12],
				"/vault", "/vault",
				undefined, undefined, undefined, undefined, undefined, undefined,
				ref,
			),
		);
		const port: ChatIdMentionPort = { find: () => [] };
		ref.current = port;
		await act(async () => {
			void result.current.handleSendMessage("message the chat abc");
			await Promise.resolve();
		});
		expect(sendMessage).toHaveBeenCalledTimes(1);
		const opts = (sendMessage.mock.calls[0] as unknown[])[1] as { chatIdMentions?: unknown };
		expect(opts.chatIdMentions).toBe(port);
	});
});
