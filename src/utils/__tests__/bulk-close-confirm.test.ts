/**
 * T1 / T8 — requestBulkClose gate and the reopenable count the hint shows.
 * See [[Confirm Bulk Tab Close and Group Reopen]] §1.
 */
import { describe, it, expect, vi } from "vitest";
import { requestBulkClose } from "../close-confirm";
import {
	RECENTLY_CLOSED_RECORD_CAP,
	reopenableCount,
} from "../../services/recently-closed-stack";

describe("requestBulkClose (T1)", () => {
	it("runs at once for one target", () => {
		const run = vi.fn();
		const confirm = vi.fn();
		requestBulkClose({ count: 1, enabled: true, confirm, run });
		expect(run).toHaveBeenCalledOnce();
		expect(confirm).not.toHaveBeenCalled();
	});

	it("asks for 2+ targets when enabled, and defers run to the confirm", () => {
		const run = vi.fn();
		const confirm = vi.fn();
		requestBulkClose({ count: 2, enabled: true, confirm, run });
		expect(run).not.toHaveBeenCalled();
		// b3 §7: the confirm also gets the working-helper count (none here).
		expect(confirm).toHaveBeenCalledWith(run, 0);
	});

	it("runs at once when the setting is off", () => {
		const run = vi.fn();
		const confirm = vi.fn();
		requestBulkClose({ count: 7, enabled: false, confirm, run });
		expect(run).toHaveBeenCalledOnce();
		expect(confirm).not.toHaveBeenCalled();
	});
});

describe("reopenableCount (T8)", () => {
	it("is the captured count, capped at the record cap", () => {
		expect(reopenableCount(0)).toBe(0);
		expect(reopenableCount(3)).toBe(3);
		expect(reopenableCount(60)).toBe(RECENTLY_CLOSED_RECORD_CAP);
		expect(RECENTLY_CLOSED_RECORD_CAP).toBe(50);
	});
});
