/**
 * [[Agent-Spawned Sessions]] b2 step 4d, §2 Actions in an attached helper
 * tab, through the public `useChatActions.handleReload` (T11b, T9c):
 * soft reload re-adopts on the same route and nothing else, hard reload is
 * refused, an epoch change mid-action stops it with the row, the soft
 * reload's run gets the guard, and the first user send in a helper tab
 * carries the system instruction.
 *
 * Seam: the hook with the agent, lazy owner and helper-tab ports faked at
 * their boundaries (R2, R4). Assertions are on what the ports were asked
 * to do and what the hook returned (R3).
 */
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
	useChatActions,
	type HelperTabActionPorts,
} from "../useChatActions";
import type { ChatMessage } from "../../types/chat";

const { noticeMessages } = vi.hoisted(() => ({
	noticeMessages: [] as string[],
}));
vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		Notice: class {
			constructor(message: string) {
				noticeMessages.push(message);
			}
		},
	};
});

type Params = Parameters<typeof useChatActions>;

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

function msg(partial: Partial<ChatMessage> = {}): ChatMessage {
	return {
		id: Math.random().toString(36).slice(2),
		role: "user",
		content: [{ type: "text", text: "hi" }],
		timestamp: new Date(),
		...partial,
	};
}

function helperPorts(over: Partial<HelperTabActionPorts> = {}) {
	let epoch = 1;
	let attached = false;
	const ports = {
		isAttached: vi.fn(() => attached),
		getEpoch: vi.fn(() => epoch),
		helperId: vi.fn(() => "helper-1"),
		isHelperTab: vi.fn(() => false),
		adoptNow: vi.fn(),
		refuseHardReload: vi.fn(),
		stopAction: vi.fn(),
		...over,
	};
	return {
		ports,
		attach: () => {
			attached = true;
			epoch++;
		},
		setAttached: (v: boolean) => {
			attached = v;
		},
	};
}

function setup(
	agentOverrides: Record<string, unknown>,
	messages: ChatMessage[],
	helper: HelperTabActionPorts,
	reloadNowImpl?: (run: (stillCurrent?: () => boolean) => Promise<unknown>) => Promise<unknown>,
) {
	const plugin = deepMock() as Params[0];
	const agent = deepMock({
		isSending: false,
		cancelOperation: vi.fn().mockResolvedValue(undefined),
		clearMessages: vi.fn(),
		closeSession: vi.fn().mockResolvedValue(undefined),
		closeLiveSession: vi.fn().mockResolvedValue(undefined),
		reloadSession: vi.fn().mockResolvedValue({ resumed: true, sessionId: "s1" }),
		restartForReload: vi.fn().mockResolvedValue(undefined),
		sendMessage: vi.fn().mockResolvedValue(undefined),
		...agentOverrides,
	}) as Params[1];
	const sessionHistory = deepMock() as Params[2];
	const suggestions = deepMock() as Params[3];
	const session = { sessionId: "s1", agentId: "test-agent" } as unknown as Params[4];
	const settings = deepMock() as Params[6];
	const contextNotes = { notes: [], add: vi.fn() } as unknown as Params[8];
	const acquireNow = vi.fn().mockResolvedValue(undefined);
	const reloadNow = vi.fn(
		reloadNowImpl ??
			(async (run: () => Promise<unknown>) => {
				await run();
				return { kind: "reloaded" as const, superseded: false };
			}),
	);
	const { result } = renderHook(() =>
		useChatActions(
			plugin,
			agent,
			sessionHistory,
			suggestions,
			session,
			messages,
			settings,
			"",
			contextNotes,
			null,
			null,
			false,
			{ current: acquireNow },
			"",
			"",
			{ current: reloadNow } as unknown as Params[15],
			{ current: () => true },
			undefined,
			{ current: helper },
		),
	);
	return { result, agent, acquireNow, reloadNow };
}

describe("handleReload in an attached helper tab (§2 Actions)", () => {
	it("soft reload re-adopts and does nothing else", async () => {
		const h = helperPorts();
		h.setAttached(true);
		const { result, agent, reloadNow } = setup({ isSending: true }, [msg()], h.ports);
		await result.current.handleReload(false);
		expect(h.ports.adoptNow).toHaveBeenCalledWith("helper-1");
		expect(reloadNow).not.toHaveBeenCalled();
		expect(agent.cancelOperation).not.toHaveBeenCalled();
		expect(agent.restartForReload).not.toHaveBeenCalled();
	});

	it("hard reload is refused before anything runs", async () => {
		const h = helperPorts();
		h.setAttached(true);
		const { result, agent, acquireNow } = setup({}, [msg()], h.ports);
		await result.current.handleReload(true);
		expect(h.ports.refuseHardReload).toHaveBeenCalledTimes(1);
		expect(agent.clearMessages).not.toHaveBeenCalled();
		expect(agent.closeSession).not.toHaveBeenCalled();
		expect(acquireNow).not.toHaveBeenCalled();
	});
});

describe("handleReload in a detached helper tab (b4, Decision 27)", () => {
	it("a hard reload returns before anything runs (the wrapper opens the new tab)", async () => {
		const h = helperPorts({ isHelperTab: vi.fn(() => true) });
		const { result, agent, acquireNow, reloadNow } = setup({}, [msg()], h.ports);
		await result.current.handleReload(true);
		expect(agent.clearMessages).not.toHaveBeenCalled();
		expect(agent.closeSession).not.toHaveBeenCalled();
		expect(agent.restartForReload).not.toHaveBeenCalled();
		expect(acquireNow).not.toHaveBeenCalled();
		expect(reloadNow).not.toHaveBeenCalled();
		expect(h.ports.refuseHardReload).not.toHaveBeenCalled();
	});

	it("a soft reload still runs", async () => {
		const h = helperPorts({ isHelperTab: vi.fn(() => true) });
		const { result, reloadNow } = setup({}, [msg()], h.ports);
		await result.current.handleReload(false);
		expect(reloadNow).toHaveBeenCalledTimes(1);
	});
});

describe("handleReload's epoch guard (§2, T9c)", () => {
	it("a soft reload attached during its cancel stops with the started row", async () => {
		const h = helperPorts();
		const cancelOperation = vi.fn(async () => h.attach());
		const { result, reloadNow } = setup({ isSending: true, cancelOperation }, [msg()], h.ports);
		await result.current.handleReload(false);
		expect(reloadNow).not.toHaveBeenCalled();
		expect(h.ports.stopAction).toHaveBeenCalledWith("started", "reload");
	});

	it("passes the guard into the soft reload's run", async () => {
		const h = helperPorts();
		const reloadSession = vi.fn(async (stillCurrent?: () => boolean) => {
			expect(stillCurrent?.()).toBe(true);
			h.attach();
			expect(stillCurrent?.()).toBe(false);
			return { resumed: false, reason: "superseded", sessionId: null };
		});
		const { result } = setup({ reloadSession }, [msg()], h.ports);
		await result.current.handleReload(false);
		expect(reloadSession).toHaveBeenCalledTimes(1);
		expect(h.ports.stopAction).toHaveBeenCalledWith("started", "reload");
	});

	it("a hard reload whose confirm-free run gets attached during export stops before clearing", async () => {
		const h = helperPorts();
		const cancelOperation = vi.fn(async () => h.attach());
		const { result, agent, acquireNow } = setup(
			{ isSending: true, cancelOperation },
			[],
			h.ports,
		);
		await result.current.handleReload(true);
		expect(agent.clearMessages).not.toHaveBeenCalled();
		expect(agent.closeSession).not.toHaveBeenCalled();
		expect(acquireNow).not.toHaveBeenCalled();
		expect(h.ports.stopAction).toHaveBeenCalledWith("started", "hardReload");
	});

	it("an unchanged epoch runs the reload as before", async () => {
		const h = helperPorts();
		const { result, agent } = setup({}, [msg()], h.ports);
		await result.current.handleReload(false);
		expect(agent.reloadSession).toHaveBeenCalledTimes(1);
		expect(h.ports.stopAction).not.toHaveBeenCalled();
	});
});

describe("the first user send in a helper tab (§2 First send by the user)", () => {
	function sentOptions(agent: Params[1]): Record<string, unknown> {
		const send = agent.sendMessage as unknown as ReturnType<typeof vi.fn>;
		expect(send).toHaveBeenCalledTimes(1);
		return send.mock.calls[0][1] as Record<string, unknown>;
	}

	it("sends the system instruction once, with no first-message extras", async () => {
		const h = helperPorts({ isHelperTab: vi.fn(() => true) });
		h.setAttached(true);
		// A replayed task (no sentAt) and the helper's reply.
		const { result, agent } = setup({}, [msg(), msg({ role: "assistant" })], h.ports);
		await result.current.handleSendMessage("next");
		const opts = sentOptions(agent);
		expect(opts.sendsSystemInstruction).toBe(true);
		expect(opts.isFirstMessage).toBe(false);
	});

	it("doesn't send it again once the user has sent", async () => {
		const h = helperPorts({ isHelperTab: vi.fn(() => true) });
		h.setAttached(true);
		const { result, agent } = setup({}, [msg({ sentAt: 1000 })], h.ports);
		await result.current.handleSendMessage("again");
		expect(sentOptions(agent).sendsSystemInstruction).toBe(false);
	});

	it("doesn't send it in an ordinary tab that continues a session", async () => {
		const h = helperPorts();
		const { result, agent } = setup({}, [msg()], h.ports);
		await result.current.handleSendMessage("hi");
		expect(sentOptions(agent).sendsSystemInstruction).toBe(false);
	});
});
