/**
 * First-run card § 6 (T13, T15 hook part): nothing starts the agent under a
 * card. `useLazySession` takes a call-time `canStart` gate; every acquisition
 * path returns `"blocked"` while it is false, and only `wakeNow` with
 * `explicit` (Try starting <Target> anyway) bypasses it.
 *
 * Seam (R2): the public hook API. The session callbacks are the `acp/`
 * boundary (R4). Outcome (R3): the acquisition callbacks the agent would
 * receive, the hook's state, and the returned outcome.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C) § 6.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useLazySession, type UseLazySessionOptions } from "../useLazySession";

function makeOptions(
	overrides: Partial<UseLazySessionOptions> = {},
): UseLazySessionOptions {
	return {
		acquireNewSession: vi
			.fn()
			.mockResolvedValue({ ok: true, sessionId: "s1" }),
		loadExistingSession: vi
			.fn()
			.mockResolvedValue({ ok: true, sessionId: "r1" }),
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

/** A gate the test flips without a re-render (call-time read). */
function gate(initial: boolean) {
	const g = { allowed: initial, calls: [] as Array<{ clearedChat?: boolean }> };
	const canStart = (opts: { clearedChat?: boolean }) => {
		g.calls.push(opts);
		return g.allowed;
	};
	return { g, canStart };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("useLazySession canStart gate (first-run card T13)", () => {
	it("eager acquire under a card acquires nothing and is consumed, so a lifted card leaves the tab lazy", async () => {
		const { g, canStart } = gate(false);
		const opts = makeOptions({ eagerAcquire: true, canStart });
		const { result, rerender } = renderHook(
			(p: UseLazySessionOptions) => useLazySession(p),
			{ initialProps: opts },
		);
		await act(async () => {});
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("idle");

		g.allowed = true;
		rerender({ ...opts });
		await act(async () => {});
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("idle");
	});

	it("typing under a card acquires nothing", async () => {
		vi.useFakeTimers();
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		act(() => result.current.onComposerChange("h"));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
		});
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("idle");
	});

	it("a send under a card acquires nothing", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => result.current.onSendClick("hi"));
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("idle");
	});

	it("an attach under a card acquires nothing", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => result.current.onAttachIntent());
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
	});

	it("acquireNow under a card resolves blocked (not skipped) and acquires nothing", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		let outcome: unknown;
		await act(async () => {
			outcome = await result.current.acquireNow();
		});
		expect(outcome).toBe("blocked");
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("idle");
	});

	it("acquireNow({ clearedChat: true }) asks the gate about the cleared chat", async () => {
		// The gate models the card: a chat with messages gets no card, the same
		// chat after New chat clears it does.
		const opts = makeOptions({
			canStart: (o: { clearedChat?: boolean }) => o.clearedChat !== true,
		});
		const { result } = renderHook(() => useLazySession(opts));
		let first: unknown;
		let second: unknown;
		await act(async () => {
			first = await result.current.acquireNow();
		});
		await act(async () => {
			second = await result.current.acquireNow({ clearedChat: true });
		});
		expect(first).toBe("bound");
		expect(second).toBe("blocked");
		expect(opts.acquireNewSession).toHaveBeenCalledTimes(1);
	});

	it("recoverHistory under a card loads nothing", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart, restoredSessionId: "r1" });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => result.current.recoverHistory());
		expect(opts.loadExistingSession).not.toHaveBeenCalled();
	});

	it("reconnectNow on a released tab under a card acquires nothing", async () => {
		const { g, canStart } = gate(true);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		await act(async () => {
			await result.current.acquireNow();
		});
		act(() => {
			result.current.release();
		});
		expect(result.current.state).toBe("released");
		g.allowed = false;
		await act(async () => {
			await result.current.reconnectNow();
		});
		expect(opts.acquireNewSession).toHaveBeenCalledTimes(1);
		expect(opts.loadExistingSession).not.toHaveBeenCalled();
		expect(result.current.state).toBe("released");
	});

	it("wakeNow without explicit returns blocked and acquires nothing", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		let woke: unknown;
		await act(async () => {
			woke = await result.current.wakeNow(() => true);
		});
		expect(woke).toBe("blocked");
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
	});

	it("wakeNow({ explicit: true }) bypasses the gate and acquires exactly once (Try anyway)", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		let woke: unknown;
		await act(async () => {
			woke = await result.current.wakeNow(() => true, { explicit: true });
		});
		expect(woke).toBe("ready");
		expect(opts.acquireNewSession).toHaveBeenCalledTimes(1);
		expect(result.current.sessionId).toBe("s1");
	});

	it("the gate is read at call time: lifting it without a re-render lets the next acquisition run", async () => {
		const { g, canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		let before: unknown;
		let after: unknown;
		await act(async () => {
			before = await result.current.acquireNow();
		});
		g.allowed = true;
		await act(async () => {
			after = await result.current.acquireNow();
		});
		expect(before).toBe("blocked");
		expect(after).toBe("bound");
		expect(opts.acquireNewSession).toHaveBeenCalledTimes(1);
	});

	it("a soft reload with no bound session under a card returns blocked before onStart and teardown (T15)", async () => {
		const { canStart } = gate(false);
		const opts = makeOptions({ canStart });
		const { result } = renderHook(() => useLazySession(opts));
		const run = vi.fn(async () => ({ ok: true as const, sessionId: "x" }));
		const onStart = vi.fn();
		const teardown = vi.fn(async () => {});
		let outcome: unknown;
		await act(async () => {
			outcome = await result.current.reloadNow(run, { onStart, teardown });
		});
		expect(outcome).toEqual({ kind: "blocked" });
		expect(onStart).not.toHaveBeenCalled();
		expect(teardown).not.toHaveBeenCalled();
		expect(run).not.toHaveBeenCalled();
		expect(opts.acquireNewSession).not.toHaveBeenCalled();
	});

	it("with no gate the hook behaves as today", async () => {
		const opts = makeOptions();
		const { result } = renderHook(() => useLazySession(opts));
		let outcome: unknown;
		await act(async () => {
			outcome = await result.current.acquireNow();
		});
		expect(outcome).toBe("bound");
	});
});
