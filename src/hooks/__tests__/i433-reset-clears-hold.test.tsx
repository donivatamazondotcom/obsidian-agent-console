/**
 * I433 T10, T11, T13, T14: every path that starts a new chat in a tab ends
 * the tab's claim on its old session, so the §1 holder lookup no longer
 * finds it there.
 *
 * Seams (R2): the real `useLazySession` (the reset owner: agent switch and
 * same-agent pick call `reset()`, New chat and hard reload reach it through
 * `acquireNow`), calling the same `onReset` steps ChatPanel wires
 * (`releaseSessionHoldOnReset`), which call the same tab-side clearing
 * ChatView runs (`clearTabSessionEntries`). The holder lookup is the real
 * `findSessionHolderTab` ChatView uses, and the session a restart or rename
 * would write is the real `resolveSessionIdForSave`. The client is a real
 * `AcpClient` (I433 changes its kept ID); its process isn't run. ChatPanel
 * itself isn't unit-mountable (precedent: i296-late-flush-new-chat).
 *
 * Assertions (R3): which tab, if any, holds the old session afterwards, and
 * the session ID the tab would save across a restart or use for a rename.
 *
 * Spec: [[I433 change spec – sender name is the link]] T10, T11, T13, T14.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useLazySession } from "../useLazySession";
import { AcpClient } from "../../acp/acp-client";
import {
	clearTabSessionEntries,
	releaseSessionHoldOnReset,
	resolveSessionIdForSave,
} from "../../services/session-helpers";
import { findSessionHolderTab } from "../../resolvers/chat-target";
import type AgentClientPlugin from "../../plugin";

const OLD = "sess_old-0000";
const TAB = "tab-b";

function client(sessionId: string | null, attached = false): AcpClient {
	const c = new AcpClient({
		settings: { windowsWslMode: false },
		manifest: { version: "0.0.0-test" },
		isAutoAllowOn: () => false,
	} as unknown as AgentClientPlugin);
	(c as unknown as { currentSessionId: string | null }).currentSessionId = sessionId;
	if (attached) (c as unknown as { attachedTo: unknown }).attachedTo = { parent: "p" };
	return c;
}

/** The view's three holder sources for one tab, as ChatView keeps them. */
function tabSide(opts: { live: string | null; persisted: string | null; acp: AcpClient }) {
	const live = new Map<string, string | null>([[TAB, opts.live]]);
	const persisted = new Map<string, string | null>();
	if (opts.persisted !== null) persisted.set(TAB, opts.persisted);
	const holder = (id: string) =>
		findSessionHolderTab(id, [TAB], live, persisted, () => opts.acp.getSessionId());
	return { live, persisted, holder };
}

function mount(side: ReturnType<typeof tabSide>, acp: AcpClient) {
	const onSessionReset = vi.fn(() => clearTabSessionEntries(side.live, side.persisted, TAB));
	const { result } = renderHook(() =>
		useLazySession({
			acquireNewSession: vi.fn(async () => ({ ok: true as const, sessionId: "sess_new-1111" })),
			loadExistingSession: vi.fn(async () => ({ ok: true as const, sessionId: OLD })),
			sendPrompt: vi.fn(async () => {}),
			debounceMs: 0,
			onReset: () => releaseSessionHoldOnReset({ client: acp, onSessionReset }),
		}),
	);
	return { result, onSessionReset };
}

describe("I433 T10 a restored tab running New chat or an agent switch stops holding its old session", () => {
	it("agent switch (reset): the tab's report drops the old session", () => {
		const acp = client(null);
		const side = tabSide({ live: OLD, persisted: OLD, acp });
		expect(side.holder(OLD)).toBe(TAB);
		const { result } = mount(side, acp);
		act(() => result.current.reset());
		expect(side.holder(OLD)).toBeNull();
	});

	it("New chat (acquireNow): the tab's report drops the old session", async () => {
		const acp = client(null);
		const side = tabSide({ live: OLD, persisted: OLD, acp });
		const { result } = mount(side, acp);
		await act(async () => {
			await result.current.acquireNow();
		});
		expect(side.holder(OLD)).toBeNull();
	});

	it("idle release keeps the hold, so an asleep tab still links", () => {
		const acp = client(OLD);
		const side = tabSide({ live: OLD, persisted: OLD, acp });
		const { result, onSessionReset } = mount(side, acp);
		act(() => result.current.release());
		expect(onSessionReset).not.toHaveBeenCalled();
		expect(side.holder(OLD)).toBe(TAB);
	});
});

describe("I433 T11 an agent switch on a live tab (retire none) drops the client's claim", () => {
	it("the client still reports the old session before the reset, and nothing holds it after", () => {
		const acp = client(OLD);
		const side = tabSide({ live: OLD, persisted: null, acp });
		const { result } = mount(side, acp);
		act(() => result.current.reset());
		expect(acp.getSessionId()).toBeNull();
		expect(side.holder(OLD)).toBeNull();
	});

	it("an attached client keeps its session (its own branch handles the departure)", () => {
		const acp = client(OLD, true);
		const side = tabSide({ live: null, persisted: null, acp });
		const { result } = mount(side, acp);
		act(() => result.current.reset());
		expect(acp.getSessionId()).toBe(OLD);
	});
});

describe("I433 T13, T14 restart and rename after a reset, before the first message", () => {
	it("the tab would save no session ID, so a restart restores a fresh chat and a rename writes no history", () => {
		const acp = client(null);
		const side = tabSide({ live: OLD, persisted: OLD, acp });
		expect(
			resolveSessionIdForSave(side.live.get(TAB) ?? null, side.persisted.get(TAB) ?? null),
		).toBe(OLD);
		const { result } = mount(side, acp);
		act(() => result.current.reset());
		expect(
			resolveSessionIdForSave(side.live.get(TAB) ?? null, side.persisted.get(TAB) ?? null),
		).toBeNull();
	});
});
