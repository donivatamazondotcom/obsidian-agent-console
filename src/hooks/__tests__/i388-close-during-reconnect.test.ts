/**
 * I388 — closing a tab while its restored session is reconnecting must not
 * start a new agent for the closed tab.
 *
 * Seam: the real `useLazySession` (with the real `useTabSessionState`
 * machine). Faked: only the ACP boundary — `loadExistingSession` and
 * `acquireNewSession` (R2, R4). The assertion sits on that boundary:
 * whether `acquireNewSession` (the call that spawns a fresh agent) ran after
 * the tab unmounted (R3). Expected values are literals (R5).
 *
 * Spec: [[I388 Closing a tab while it reconnects leaves an agent running]].
 */
import { StrictMode, createElement, type ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
	useLazySession,
	type SessionAcquisitionResult,
	type UseLazySessionOptions,
} from "../useLazySession";
import type { RestoreFailureKind } from "../../resolvers/restore-failure";

/** A load the test settles by hand, as a close-torn connection would. */
function deferredLoad() {
	let settle!: (r: SessionAcquisitionResult) => void;
	const promise = new Promise<SessionAcquisitionResult>((resolve) => {
		settle = resolve;
	});
	return { promise, settle };
}

function closedLoad(failure: RestoreFailureKind): SessionAcquisitionResult {
	return {
		ok: false,
		error: new Error("ACP connection closed"),
		failure,
	};
}

function restoredOptions(load: Promise<SessionAcquisitionResult>) {
	const acquireNewSession = vi.fn(async () => ({
		ok: true as const,
		sessionId: "fresh-1",
	}));
	const loadExistingSession = vi.fn(() => load);
	const options: UseLazySessionOptions = {
		restoredSessionId: "kept-1",
		acquireNewSession,
		loadExistingSession,
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		hasLocalRecord: () => true,
		haveLocalHistory: () => true,
	};
	return { options, acquireNewSession, loadExistingSession };
}

describe("I388 closing a tab while it reconnects", () => {
	it.each<RestoreFailureKind>(["transport", "initialize"])(
		"T1: a restored load that fails (%s) after unmount never starts a new session",
		async (failure) => {
			const load = deferredLoad();
			const { options, acquireNewSession, loadExistingSession } =
				restoredOptions(load.promise);
			const hook = renderHook(() => useLazySession(options));

			// Wake with a send: the restored load is in flight.
			act(() => hook.result.current.onSendClick("hello"));
			expect(loadExistingSession).toHaveBeenCalledWith("kept-1", expect.any(Function));

			// The user closes the tab, then the torn-down connection rejects.
			hook.unmount();
			await act(async () => {
				load.settle(closedLoad(failure));
				await load.promise;
			});
			await new Promise((r) => setTimeout(r, 0));

			expect(acquireNewSession).toHaveBeenCalledTimes(0);
		},
	);

	it("T2 control: without the close, the same failed load falls back once", async () => {
		const load = deferredLoad();
		const { options, acquireNewSession } = restoredOptions(load.promise);
		const hook = renderHook(() => useLazySession(options));

		act(() => hook.result.current.onSendClick("hello"));
		await act(async () => {
			load.settle(closedLoad("transport"));
			await load.promise;
		});

		await waitFor(() => expect(hook.result.current.sessionId).toBe("fresh-1"));
		expect(acquireNewSession).toHaveBeenCalledTimes(1);
	});

	it("T6: a bound reload still running when the tab closes reports superseded", async () => {
		const options: UseLazySessionOptions = {
			acquireNewSession: vi.fn(async () => ({
				ok: true as const,
				sessionId: "s1",
			})),
			loadExistingSession: vi.fn(),
			sendPrompt: vi.fn().mockResolvedValue(undefined),
		};
		const hook = renderHook(() => useLazySession(options));
		await act(async () => {
			await hook.result.current.acquireNow();
		});
		expect(hook.result.current.sessionId).toBe("s1");

		const run = deferredLoad();
		let outcome: Promise<unknown> = Promise.resolve();
		act(() => {
			outcome = hook.result.current.reloadNow(() => run.promise);
		});
		hook.unmount();
		run.settle({ ok: false, error: new Error("ACP connection closed") });

		await expect(outcome).resolves.toEqual({
			kind: "reloaded",
			superseded: true,
		});
	});

	it("T2 control: under StrictMode an eager fresh tab still binds its session", async () => {
		const acquireNewSession = vi.fn(async () => ({
			ok: true as const,
			sessionId: "fresh-1",
		}));
		const options: UseLazySessionOptions = {
			acquireNewSession,
			loadExistingSession: vi.fn(),
			sendPrompt: vi.fn().mockResolvedValue(undefined),
			eagerAcquire: true,
		};
		const wrapper = ({ children }: { children: ReactNode }) =>
			createElement(StrictMode, null, children);
		const hook = renderHook(() => useLazySession(options), { wrapper });

		await waitFor(() => expect(hook.result.current.sessionId).toBe("fresh-1"));
		expect(hook.result.current.state).toBe("ready");
		expect(acquireNewSession).toHaveBeenCalledTimes(1);
	});
});
