/**
 * First-run card § 6 gates in the pure resolvers (T6, T12, T15).
 *
 * - `deriveSendAffordance`: `setupNeeded` blocks send but keeps typing, ranked
 *   `sending > restoring > setup-needed > error`, so the I232 error retry
 *   can't spawn a missing agent.
 * - `decideProcessHold`: `setupNeeded` defers first, ahead of `isActive`, and
 *   never releases (a Try anyway process stays up under useIdleRelease).
 * - `decideReloadPath`: the gate is checked first and returns `blocked`.
 *
 * Literals only (R5). Spec: Spec – First-run card (design C) § 6.
 */
import { describe, expect, it } from "vitest";
import { deriveSendAffordance } from "../send-affordance";
import { decideProcessHold } from "../process-hold";
import { decideReloadPath } from "../reload-path";
import type { TabSessionState } from "../../types/tab";

describe("deriveSendAffordance — setupNeeded (T6)", () => {
	const base = {
		lazyState: "idle" as TabSessionState,
		isSending: false,
		isQueued: false,
		hasContent: true,
		isRestoringSession: false,
		setupNeeded: true,
	};

	it.each(["idle", "connecting", "ready", "error"] as const)(
		"lazyState=%s with content under a card: no send, button disabled, reason setup-needed",
		(lazyState) => {
			expect(deriveSendAffordance({ ...base, lazyState })).toEqual({
				canSend: false,
				buttonDisabled: true,
				reason: "setup-needed",
			});
		},
	);

	it("sending outranks setup-needed (the button stays Stop)", () => {
		expect(
			deriveSendAffordance({ ...base, lazyState: "busy", isSending: true }),
		).toEqual({ canSend: false, buttonDisabled: false, reason: "sending" });
	});

	it("restoring outranks setup-needed", () => {
		expect(
			deriveSendAffordance({ ...base, isRestoringSession: true }).reason,
		).toBe("restoring");
	});

	it("an empty composer under a card still reads setup-needed", () => {
		expect(
			deriveSendAffordance({ ...base, hasContent: false }).reason,
		).toBe("setup-needed");
	});

	it("without a card, the error retry stays enabled as today (I232)", () => {
		expect(
			deriveSendAffordance({ ...base, lazyState: "error", setupNeeded: false }),
		).toEqual({ canSend: false, buttonDisabled: false, reason: "error" });
	});
});

describe("decideProcessHold — setupNeeded (T12)", () => {
	const base = {
		origin: "fresh" as const,
		hasForkSource: false,
		liveSession: false,
		idleMs: 0,
		busy: [] as const,
	};

	it("an active fresh tab under a card defers instead of holding", () => {
		expect(
			decideProcessHold({ ...base, isActive: true, setupNeeded: true }),
		).toEqual({ kind: "defer", reason: "setup-needed" });
	});

	it("a background fresh tab under a card defers", () => {
		expect(
			decideProcessHold({ ...base, isActive: false, setupNeeded: true }),
		).toEqual({ kind: "defer", reason: "setup-needed" });
	});

	it("an idle live session under a card is never released", () => {
		expect(
			decideProcessHold({
				...base,
				isActive: false,
				liveSession: true,
				idleMs: 10 * 60 * 60_000,
				setupNeeded: true,
			}),
		).toEqual({ kind: "defer", reason: "setup-needed" });
	});

	it("without a card the active tab holds as today", () => {
		expect(
			decideProcessHold({ ...base, isActive: true, setupNeeded: false }),
		).toEqual({ kind: "hold", reason: "active" });
	});
});

describe("decideReloadPath — blocked (T15)", () => {
	it.each([
		[true, true],
		[true, false],
		[false, true],
		[false, false],
	] as const)(
		"blocked wins over bound=%s, in flight=%s",
		(hasBoundSession, acquisitionInFlight) => {
			expect(
				decideReloadPath({ hasBoundSession, acquisitionInFlight, blocked: true }),
			).toEqual({ kind: "blocked" });
		},
	);

	it("not blocked keeps today's connect path", () => {
		expect(
			decideReloadPath({
				hasBoundSession: false,
				acquisitionInFlight: false,
				blocked: false,
			}),
		).toEqual({ kind: "connect" });
	});
});
