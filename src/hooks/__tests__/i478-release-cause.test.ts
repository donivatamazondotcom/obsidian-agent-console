/**
 * I478 slice 1 §6: the lazy owner records why it last went `released`
 * (`idle` for an idle release, `ended` for a detach because the agent
 * process ended), so the tab strip can say "Not connected" instead of the
 * moon. A refused release changes nothing; START_CONNECT and reset clear the
 * cause. `isAcquiring()` reads the acquisition claim the exit step checks.
 *
 * Seam (R2): the public `useLazySession` API, with only the ACP ports faked
 * (R4). Assertions on state and `releaseCause` (R3). Literals (R5).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
	useLazySession,
	type SessionAcquisitionResult,
	type UseLazySessionOptions,
} from "../useLazySession";

function lazyOptions(overrides: Partial<UseLazySessionOptions> = {}): UseLazySessionOptions {
	return {
		acquireNewSession: vi.fn().mockResolvedValue({ ok: true, sessionId: "own" }),
		loadExistingSession: vi
			.fn()
			.mockImplementation(async (id: string) => ({ ok: true, sessionId: id })),
		sendPrompt: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

function mount(options: UseLazySessionOptions) {
	return renderHook((p: UseLazySessionOptions) => useLazySession(p), { initialProps: options });
}

async function toReady(result: ReturnType<typeof mount>["result"]) {
	await act(async () => {
		result.current.onSendClick("hi");
		await Promise.resolve();
	});
	expect(result.current.state).toBe("ready");
}

describe("I478 useLazySession.releaseCause (U9)", () => {
	it("starts null", () => {
		const { result } = mount(lazyOptions());
		expect(result.current.releaseCause).toBeNull();
	});

	it("release() from ready sets idle", async () => {
		const { result } = mount(lazyOptions());
		await toReady(result);
		act(() => {
			expect(result.current.release()).toBe(true);
		});
		expect(result.current.state).toBe("released");
		expect(result.current.releaseCause).toBe("idle");
	});

	it("detach('ended') sets ended and keeps the id", async () => {
		const { result } = mount(lazyOptions());
		await toReady(result);
		act(() => result.current.detach("ended"));
		expect(result.current.state).toBe("released");
		expect(result.current.releaseCause).toBe("ended");
		expect(result.current.keptSessionId).toBe("own");
	});

	it("a refused release() on an ended tab leaves ended", async () => {
		const { result } = mount(lazyOptions());
		await toReady(result);
		act(() => result.current.detach("ended"));
		act(() => {
			expect(result.current.release()).toBe(false);
		});
		expect(result.current.releaseCause).toBe("ended");
	});

	it("the next send's START_CONNECT clears it, and the reconnect loads the kept id", async () => {
		const options = lazyOptions();
		const { result } = mount(options);
		await toReady(result);
		act(() => result.current.detach("ended"));
		await act(async () => {
			result.current.onSendClick("again");
			await Promise.resolve();
		});
		expect(options.loadExistingSession).toHaveBeenLastCalledWith("own", expect.any(Function));
		expect(result.current.releaseCause).toBeNull();
		expect(result.current.state).toBe("ready");
	});

	it("reset clears it", async () => {
		const { result } = mount(lazyOptions());
		await toReady(result);
		act(() => result.current.detach("ended"));
		act(() => result.current.reset());
		expect(result.current.releaseCause).toBeNull();
	});

	it("isAcquiring() is true only while an acquisition is in flight", async () => {
		let resolve!: (r: SessionAcquisitionResult) => void;
		const options = lazyOptions({
			acquireNewSession: vi.fn(() => new Promise<SessionAcquisitionResult>((r) => (resolve = r))),
		});
		const { result } = mount(options);
		expect(result.current.isAcquiring()).toBe(false);
		act(() => result.current.onSendClick("hi"));
		expect(result.current.isAcquiring()).toBe(true);
		await act(async () => {
			resolve({ ok: true, sessionId: "own" });
			await Promise.resolve();
		});
		expect(result.current.isAcquiring()).toBe(false);
	});
});
