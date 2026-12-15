/**
 * Agent-Spawned Sessions b3, commit 11: the `helperTabLimit` setting (§6).
 * Default 8, `null` for Unlimited, whole numbers 1–20. A number out of
 * range or with a fraction is clamped and logged; anything else falls back
 * to the default and is logged, never coerced silently. Seam: the real
 * `normalizeRawSettings` (R2), outcome on the normalized settings (R3).
 */
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, normalizeRawSettings } from "../settings-normalizer";

const idKey = (_d: string, _f: string, current: string) => current;
const norm = (raw: Record<string, unknown>) =>
	normalizeRawSettings(raw, DEFAULT_SETTINGS, idKey);

describe("helperTabLimit (§6)", () => {
	it("defaults to 8, with no log for a missing key", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(DEFAULT_SETTINGS.helperTabLimit).toBe(8);
		expect(norm({}).helperTabLimit).toBe(8);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it.each([
		[1, 1],
		[8, 8],
		[20, 20],
		[null, null],
	])("keeps %s", (raw, expected) => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(norm({ helperTabLimit: raw }).helperTabLimit).toBe(expected);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it.each([
		[0, 1],
		[-3, 1],
		[25, 20],
		[3.6, 4],
	])("clamps %s to %s and logs it", (raw, expected) => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(norm({ helperTabLimit: raw }).helperTabLimit).toBe(expected);
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	it.each([["8"], [Number.NaN], [Number.POSITIVE_INFINITY], [{}], [true]])(
		"falls back to 8 for %s and logs it",
		(raw) => {
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			expect(norm({ helperTabLimit: raw }).helperTabLimit).toBe(8);
			expect(warn).toHaveBeenCalledTimes(1);
			warn.mockRestore();
		},
	);
});
