/**
 * I478 slice 1 §3: what a tab does when its own agent process ended on its
 * own. A closed tab or unloading plugin only detaches; a tab acquiring
 * leaves it to that acquisition's own failure handling (today's behavior);
 * any other tab detaches with its row.
 *
 * Seam (R2): the pure resolver. Literals (R5).
 */
import { describe, expect, it } from "vitest";
import { decideOwnExitStep } from "../own-process-exit";

describe("I478 decideOwnExitStep (U6)", () => {
	it.each([
		{ retired: true, acquiring: true, step: "retiredDetach" },
		{ retired: true, acquiring: false, step: "retiredDetach" },
		{ retired: false, acquiring: true, step: "ignore" },
		{ retired: false, acquiring: false, step: "detach" },
	] as const)("retired=$retired acquiring=$acquiring → $step", ({ retired, acquiring, step }) => {
		expect(decideOwnExitStep({ retired, acquiring })).toBe(step);
	});
});
