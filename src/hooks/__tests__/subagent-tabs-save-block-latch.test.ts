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
import { useEagerInitialize } from "../useEagerInitialize";
import { applyMirrorOpen } from "../../ui/ChatPanel";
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

	it("a restored, active subagentOf tab never initializes (the latch and useEagerInitialize as ChatPanel wires them)", () => {
		const c = client({ value: false, readOnly: false });
		const initialize = vi.fn(async () => {});
		renderHook(() => {
			const { latched } = useReadOnlyLatch(c.api, "C", () => [record]);
			useEagerInitialize({
				decision: decideProcessHold({
					isActive: true,
					origin: "restored",
					hasForkSource: false,
					liveSession: false,
					idleMs: 0,
					busy: [],
					readOnlyDetached: latched && !c.api.isAttached(),
				}),
				isInitialized: () => false,
				initialize,
			});
		});
		expect(initialize).not.toHaveBeenCalled();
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

describe("code review r2 N2: applyMirrorOpen", () => {
	function ports(over: Partial<Parameters<typeof applyMirrorOpen>[0]> = {}) {
		const calls: string[] = [];
		const saveBlocked: { current: false | "continued" | "trimmed" } = { current: false };
		const p = {
			mirror: true,
			record: { createdAt: "2026-12-21T10:00:01Z", updatedAt: "2026-12-21T10:01:00Z" },
			facts: { startedAt: Date.parse("2026-12-21T10:00:00Z"), fromReplay: false, dropped: 3, savedTakeDropped: null },
			saveBlocked,
			setOpenSaves: vi.fn(),
			flush: vi.fn(() => calls.push(`flush blocked=${saveBlocked.current}`)),
			clearMessages: vi.fn(() => calls.push(`clear blocked=${saveBlocked.current}`)),
			appendNote: vi.fn((t: string) => calls.push(`note ${t}`)),
			...over,
		};
		return { p, calls };
	}

	it("trimmed: flushes once, blocks before the clear, writes the trimmed row, and the open doesn't save", () => {
		const { p, calls } = ports();
		expect(applyMirrorOpen(p)).toBe("blocked");
		expect(calls[0]).toBe("flush blocked=false");
		expect(calls[1]).toBe("clear blocked=trimmed");
		expect(calls[2]).toBe("note This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was.");
		expect(p.setOpenSaves).toHaveBeenCalledWith(false);
	});

	it("spec delta r1 L4: a trimmed latch that loads a fresh history writes the trimmed row again, not the continuation row", () => {
		const first = ports();
		expect(applyMirrorOpen(first.p)).toBe("blocked");
		const again = ports({ facts: { startedAt: Date.parse("2026-12-21T11:00:00Z"), fromReplay: true, dropped: 0, savedTakeDropped: null } });
		again.p.saveBlocked.current = first.p.saveBlocked.current;
		expect(applyMirrorOpen(again.p)).toBe("blocked");
		expect(again.calls).toEqual(["clear blocked=trimmed", "note This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was."]);
	});

	it("spec delta r2 M1: a trimmed latch that loads a continued history writes the continuation row, and a fresh load after it too", () => {
		const first = ports();
		expect(applyMirrorOpen(first.p)).toBe("blocked");
		const cont = ports({ record: { createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T01:00:00Z" }, facts: { startedAt: Date.parse("2026-12-21T12:00:00Z"), fromReplay: false, dropped: 0, savedTakeDropped: null } });
		cont.p.saveBlocked.current = first.p.saveBlocked.current;
		expect(applyMirrorOpen(cont.p)).toBe("blocked");
		expect(cont.p.flush).not.toHaveBeenCalled();
		expect(cont.calls[1]).toContain("Work from before the agent restarted");
		const fresh = ports({ facts: { startedAt: Date.parse("2026-12-21T13:00:00Z"), fromReplay: true, dropped: 0, savedTakeDropped: null } });
		fresh.p.saveBlocked.current = cont.p.saveBlocked.current;
		expect(applyMirrorOpen(fresh.p)).toBe("blocked");
		expect(fresh.calls[1]).toContain("Work from before the agent restarted");
	});

	it("spec delta r3 L1: a continued latch that loads a trimmed history writes the trimmed row, and a fresh load after it too", () => {
		const cont = ports({ record: { createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T01:00:00Z" } });
		expect(applyMirrorOpen(cont.p)).toBe("blocked");
		const trim = ports({ facts: { startedAt: Date.parse("2026-12-21T12:00:00Z"), fromReplay: true, dropped: 3, savedTakeDropped: null } });
		trim.p.saveBlocked.current = cont.p.saveBlocked.current;
		expect(applyMirrorOpen(trim.p)).toBe("blocked");
		expect(trim.p.flush).not.toHaveBeenCalled();
		expect(trim.calls[1]).toBe("note This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was.");
		const fresh = ports({ facts: { startedAt: Date.parse("2026-12-21T13:00:00Z"), fromReplay: true, dropped: 0, savedTakeDropped: null } });
		fresh.p.saveBlocked.current = trim.p.saveBlocked.current;
		expect(applyMirrorOpen(fresh.p)).toBe("blocked");
		expect(fresh.calls[1]).toBe("note This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was.");
	});

	it("continued: the same, with its row", () => {
		const { p, calls } = ports({ record: { createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T01:00:00Z" } });
		expect(applyMirrorOpen(p)).toBe("blocked");
		expect(calls[2]).toContain("Work from before the agent restarted");
	});

	it("fresh doesn't block and marks the open as saving; an already blocked tab doesn't flush again", () => {
		const { p } = ports({ facts: { startedAt: Date.parse("2026-12-21T10:00:00Z"), fromReplay: false, dropped: 0, savedTakeDropped: null } });
		expect(applyMirrorOpen(p)).toBe("fresh");
		expect(p.saveBlocked.current).toBe(false);
		expect(p.setOpenSaves).toHaveBeenCalledWith(true);
		const again = ports({ facts: p.facts });
		again.p.saveBlocked.current = "continued";
		expect(applyMirrorOpen(again.p)).toBe("blocked");
		expect(again.p.flush).not.toHaveBeenCalled();
	});

	it("not a mirror: fresh and nothing else", () => {
		const { p } = ports({ mirror: false });
		expect(applyMirrorOpen(p)).toBe("fresh");
		expect(p.clearMessages).not.toHaveBeenCalled();
		expect(p.setOpenSaves).not.toHaveBeenCalled();
	});
});
