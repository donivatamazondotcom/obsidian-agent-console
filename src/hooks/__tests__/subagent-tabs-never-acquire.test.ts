/**
 * [[Claude Code sub-agent tabs]] R10 (a detached read-only tab never
 * acquires) and R14 (a sub-agent's fork is a local branch), through the
 * public hook API and the fork preparation (R2; the session callbacks are
 * the `acp/` boundary, R4).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useLazySession, type UseLazySessionOptions } from "../useLazySession";
import { prepareForkAcquisition } from "../forkSessionFlow";

function makeOptions(overrides: Partial<UseLazySessionOptions> = {}): UseLazySessionOptions {
	return {
		acquireNewSession: vi.fn().mockResolvedValue({ ok: true, sessionId: "s1" }),
		loadExistingSession: vi.fn().mockResolvedValue({ ok: true, sessionId: "r1" }),
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

describe("R10 a read-only tab that isn't attached never acquires", () => {
	const detached = { value: true };
	const readOnlyDetached = () => detached.value;

	it("eager, typing, send, acquireNow, recover, reconnect and an explicit wake start nothing", async () => {
		vi.useFakeTimers();
		const opts = makeOptions({ eagerAcquire: true, readOnlyDetached, restoredSessionId: "child-1" });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => {});
		act(() => result.current.onComposerChange("h"));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		await act(async () => result.current.onSendClick("hi"));
		let now: unknown;
		await act(async () => {
			now = await result.current.acquireNow();
		});
		await act(async () => result.current.recoverHistory());
		await act(async () => {
			await result.current.reconnectNow();
		});
		await act(async () => {
			await result.current.wakeNow(() => true, { explicit: true });
		});
		expect(now).toBe("skipped");
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(opts.loadExistingSession).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("attached (the port says false), the load runs", async () => {
		const opts = makeOptions({ readOnlyDetached: () => false, restoredSessionId: "child-1" });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => result.current.recoverHistory());
		expect(opts.loadExistingSession).toHaveBeenCalledTimes(1);
	});
});

describe("R14 fork of a sub-agent's record", () => {
	const client = {
		isInitialized: () => true,
		getInitializeResult: () => ({ capabilities: { forks: true } }),
	} as never;
	it("runs the local branch; an ordinary record still forks on the agent", async () => {
		const base = { client, initialize: async () => true, applyInitFailure: vi.fn(), knownCapabilities: null };
		expect(await prepareForkAcquisition({ ...base, sourceIsSubagent: true })).toEqual({ serverForks: false });
		expect(await prepareForkAcquisition(base)).toEqual({ serverForks: true });
	});
});
