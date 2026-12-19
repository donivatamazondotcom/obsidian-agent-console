/**
 * I420 part 1 §5 (review L4): the "weren't kept" row a tab writes after it
 * adopts a queue that dropped items says "helper" only for a helper tab; a
 * reopened chat that joined another chat's process (or a §8 asleep tab) is
 * not a helper.
 * Seam (R2): `queueDroppedText`, the text ChatPanel's `onQueueDropped`
 * writes. R3: the row text. Spec: [[I420 closed-chat woken turn – spec]] §5.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ItemView: class ItemView {} };
});

import { queueDroppedText } from "../ChatPanel";

describe("queueDroppedText", () => {
	it("a helper tab says the updates came from this helper", () => {
		expect(queueDroppedText(true, 12)).toBe("12 earlier updates from this helper weren't kept.");
	});
	it("a joined chat says the updates came from this turn", () => {
		expect(queueDroppedText(false, 12)).toBe("12 earlier updates from this turn weren't kept.");
	});
});
