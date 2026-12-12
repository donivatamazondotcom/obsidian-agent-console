/**
 * I387 — documents the accepted outcome (spec option (a)): a background tab
 * woken by Rename with AI holds its agent for the normal idle hour after the
 * rename ends, the same as after a message, then releases.
 *
 * Seam: the real `useIdleRelease` hook driven through its props the way
 * ChatPanel drives them (live session false → true on the wake, the
 * `ai-rename` busy signal on and off). Only the release callback is faked
 * (R2, R4). Expected times are literals (R5).
 *
 * Spec: [[I387 Rename with AI fails on an asleep tab]].
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useIdleRelease, type UseIdleReleaseArgs } from "../useIdleRelease";

const MIN = 60_000;
const T0 = 1_000_000_000_000;

type Props = Omit<UseIdleReleaseArgs, "release" | "now">;

async function advance(ms: number) {
	await act(async () => {
		vi.advanceTimersByTime(ms);
		await Promise.resolve();
	});
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("I387 idle hold after a rename-only wake", () => {
	it("T11: the woken background tab releases one hour after the rename ends, not before", async () => {
		const release = vi.fn(async () => {});
		const props: Props = {
			isActive: false,
			origin: "restored",
			hasForkSource: false,
			liveSession: false, // asleep
			busy: ["ai-rename"], // the click sets the busy signal first
		};
		const hook = renderHook(
			(p: Props) => useIdleRelease({ ...p, release, now: () => Date.now() }),
			{ initialProps: props },
		);
		const rerender = (over: Partial<Props>) => {
			Object.assign(props, over);
			hook.rerender({ ...props });
		};

		await advance(1_000);
		rerender({ liveSession: true }); // the wake connected
		await advance(4_000);
		rerender({ busy: [] }); // the rename finished (t = 5 s)

		await advance(59 * MIN);
		expect(release).not.toHaveBeenCalled();
		await advance(1 * MIN);
		expect(release).toHaveBeenCalledTimes(1);
	});
});
