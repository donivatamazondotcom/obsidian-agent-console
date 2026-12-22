/**
 * [[Claude Code sub-agent tabs]] R27 lifecycle half and R11 (code review r1
 * M1, M3): the save block holds on every save path that runs through the
 * single writer (the debounced save, the turn-end save, the unmount flush
 * and the reset flush), and the read-only latch is true from the first
 * render of a restored sub-agent tab, so that render's process hold already
 * defers. Real useSessionHistory, useDebouncedSessionSave and
 * decideProcessHold; the settings store is the faked port (R4).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { act, renderHook } from "@testing-library/react";
import { useSessionHistory } from "../useSessionHistory";
import { useDebouncedSessionSave } from "../useDebouncedSessionSave";
import { useReadOnlyLatch } from "../useReadOnlyLatch";
import { decideProcessHold } from "../../resolvers/process-hold";
import type { ISettingsAccess } from "../../services/settings-service";
import type { AcpClient } from "../../acp/acp-client";
import type { ChatSession, SavedSessionInfo } from "../../types/session";
import type { ChatMessage } from "../../types/chat";

function makeSettings(initial: SavedSessionInfo[]) {
	let savedSessions = initial;
	const api = {
		getSavedSessions: () => savedSessions,
		getSnapshot: () => ({ savedSessions }),
		saveSession: vi.fn(async (info: SavedSessionInfo) => {
			savedSessions = [...savedSessions.filter((s) => s.recordId !== info.recordId), info];
		}),
		saveSessionMessages: vi.fn(async () => true),
		loadSessionMessages: vi.fn(async () => null),
		loadSessionContextNotes: vi.fn(async () => null),
		subscribe: vi.fn(() => () => {}),
	};
	return api as unknown as ISettingsAccess & typeof api;
}

const session = {
	sessionId: "C",
	agentId: "claude-code",
	state: "ready",
	authMethods: [],
	capabilities: { listsSessions: false, restoresViaLoad: true, restoresViaResume: true, forks: false, closesSessions: true, reportsModels: false },
} as unknown as ChatSession;

const record: SavedSessionInfo = {
	recordId: "rec-C",
	sessionId: "C",
	agentId: "claude-code",
	cwd: "/vault",
	title: "Count files",
	createdAt: "2026-12-20T00:00:00Z",
	updatedAt: "2026-12-20T00:05:00Z",
	subagentOf: "P",
};

const msg = (id: string): ChatMessage => ({ id, role: "assistant", content: [{ type: "text", text: id }], timestamp: new Date() });

describe("R27 lifecycle: the save block holds on every save path", () => {
	function mount(blocked: { value: boolean }) {
		const settings = makeSettings([record]);
		const hook = renderHook(
			(p: { messages: ChatMessage[] }) => {
				const history = useSessionHistory({
					agentClient: { getLaunchKey: () => null } as unknown as AcpClient,
					session,
					settingsAccess: settings,
					agentCwd: "/vault",
					restoredSessionId: "C",
					restoredRecordId: "rec-C",
					isSaveBlocked: () => blocked.value,
				} as Parameters<typeof useSessionHistory>[0]);
				const save = useDebouncedSessionSave("C", p.messages, [], history.saveSessionMessages, history.registerPendingFlush, 20, 20);
				return { history, save };
			},
			{ initialProps: { messages: [] as ChatMessage[] } },
		);
		return { hook, settings };
	}

	it("the debounced save, the turn-end save, the reset flush and the unmount flush write nothing; the saved record is unchanged", async () => {
		vi.useFakeTimers();
		const blocked = { value: true };
		const { hook, settings } = mount(blocked);
		hook.rerender({ messages: [msg("a")] });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(50);
		});
		await act(async () => {
			await hook.result.current.history.saveSessionMessages("C", [msg("a"), msg("b")], [], null, { turnEnded: true });
		});
		hook.rerender({ messages: [msg("a"), msg("c")] });
		await act(async () => {
			hook.result.current.history.resetRecordBinding();
			await hook.result.current.save.flushPending();
		});
		hook.unmount();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(50);
		});
		expect(settings.saveSessionMessages).not.toHaveBeenCalled();
		expect(settings.saveSession).not.toHaveBeenCalled();
		expect(settings.getSavedSessions()[0]).toEqual(record);
		vi.useRealTimers();
	});

	it("a pending snapshot flushed before the block is set writes once, and nothing after", async () => {
		vi.useFakeTimers();
		const blocked = { value: false };
		const { hook, settings } = mount(blocked);
		hook.rerender({ messages: [msg("before")] });
		await act(async () => {
			await hook.result.current.save.flushPending();
		});
		blocked.value = true;
		hook.rerender({ messages: [msg("after")] });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(50);
		});
		hook.unmount();
		expect(settings.saveSessionMessages).toHaveBeenCalledTimes(1);
		vi.useRealTimers();
	});
});

describe("R11: the read-only latch from the first render", () => {
	const client = (attached: { value: boolean; readOnly: boolean }) => {
		const listeners = new Set<() => void>();
		return {
			api: {
				isAttached: () => attached.value,
				getAttachedTraits: () => (attached.value && attached.readOnly ? { acceptsPrompts: false } : null),
				onAttachChange: (cb: () => void) => {
					listeners.add(cb);
					return () => listeners.delete(cb);
				},
			} as unknown as AcpClient,
			fire: () => listeners.forEach((l) => l()),
		};
	};

	it("a restored subagentOf tab is latched on its first render, and that render's process hold defers even when active", () => {
		const c = client({ value: false, readOnly: false });
		const firstRenders: boolean[] = [];
		renderHook(() => {
			const { latched } = useReadOnlyLatch(c.api, "C", () => [record]);
			if (firstRenders.length === 0) firstRenders.push(latched);
			return latched;
		});
		expect(firstRenders).toEqual([true]);
		expect(
			decideProcessHold({
				isActive: true,
				origin: "restored",
				hasForkSource: false,
				liveSession: false,
				idleMs: 0,
				busy: [],
				readOnlyDetached: firstRenders[0] && !c.api.isAttached(),
			}),
		).toEqual({ kind: "defer", reason: "read-only" });
	});

	it("an attach with readOnly sets it; a detach keeps it; a new session ID re-reads the record", () => {
		const state = { value: false, readOnly: true };
		const c = client(state);
		const { result, rerender } = renderHook((p: { id: string }) => useReadOnlyLatch(c.api, p.id, () => []), {
			initialProps: { id: "fresh" },
		});
		expect(result.current.latched).toBe(false);
		state.value = true;
		act(() => c.fire());
		expect(result.current.latched).toBe(true);
		state.value = false;
		act(() => c.fire());
		expect(result.current.latched).toBe(true);
		rerender({ id: "other" });
		expect(result.current.latched).toBe(false);
	});
});
