/**
 * First-run landing and What's new hold (design C § 2, § 7; T9, T9b).
 *
 * Seam (R2): `useFirstRunFacts`, the subscription ChatView uses at zero tabs
 * and for the What's new hold, over a REAL facts store with fake probes (R4).
 * Outcome (R3): which probes ran, the picker's options, and the hold.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFirstRunFacts } from "../FirstRunCard";
import { shouldHoldWhatsNew } from "../../services/first-run-gate";
import { deriveAgentPickerOptions } from "../../resolvers/agent-picker-options";
import { getAvailableAgentsFromSettings } from "../../services/session-helpers";
import {
	CLAUDE,
	CODEX,
	KIRO,
	answerReady,
	flush,
	makeFakeFirstRunStore,
} from "../../__test_stubs__/first-run-store-fake";

describe("useFirstRunFacts at zero tabs", () => {
	it("a cold store starts only the ready probe; the rest start once ready answers without the default", async () => {
		const s = makeFakeFirstRunStore();
		const hook = renderHook(() =>
			useFirstRunFacts(s.store, {
				targetAgentId: CLAUDE,
				getSettings: () => s.settings,
				enabled: true,
			}),
		);
		await flush();
		expect(s.readyCalls).toHaveLength(1);
		expect(hook.result.current.facts).toBeNull();
		await answerReady(s, [KIRO]);
		await flush();
		expect(hook.result.current.facts?.ready).toEqual(new Set([KIRO]));
		expect(hook.result.current.facts?.rest).not.toBeNull();
	});

	it("a working default starts nothing past ready (no CLI, Node or path probes)", async () => {
		const s = makeFakeFirstRunStore();
		const hook = renderHook(() =>
			useFirstRunFacts(s.store, {
				targetAgentId: CLAUDE,
				getSettings: () => s.settings,
				enabled: true,
			}),
		);
		await flush();
		await answerReady(s, [CLAUDE]);
		await flush();
		expect(hook.result.current.facts?.rest).toBeNull();
	});

	it("disabled (tabs open): subscribes but starts no probe", async () => {
		const s = makeFakeFirstRunStore();
		renderHook(() =>
			useFirstRunFacts(s.store, {
				targetAgentId: CLAUDE,
				getSettings: () => s.settings,
				enabled: false,
			}),
		);
		await flush();
		expect(s.readyCalls).toHaveLength(0);
	});

	it("T9b: a Settings fix re-detects and the landing picker's options follow without reopening", async () => {
		const s = makeFakeFirstRunStore();
		const hook = renderHook(() => {
			const snap = useFirstRunFacts(s.store, {
				targetAgentId: CLAUDE,
				getSettings: () => s.settings,
				enabled: true,
			});
			return deriveAgentPickerOptions({
				available: getAvailableAgentsFromSettings(s.settings),
				detected: snap.facts?.ready ?? null,
				defaultAgentId: s.settings.defaultAgentId,
			});
		});
		await flush();
		await answerReady(s, [KIRO]);
		expect(hook.result.current.options.map((o) => o.id)).toEqual([KIRO]);
		act(() => s.store.clear());
		await answerReady(s, [KIRO, CODEX]);
		expect(new Set(hook.result.current.options.map((o) => o.id))).toEqual(
			new Set([KIRO, CODEX]),
		);
	});
});

describe("shouldHoldWhatsNew (T9)", () => {
	it("holds while the agent the user would talk to is a built-in missing from the facts", async () => {
		const s = makeFakeFirstRunStore();
		act(() => {
			void s.store.detectAgents();
		});
		await answerReady(s, [KIRO]);
		const snap = s.store.getSnapshot();
		const hold = (targetAgentId: string, sessionReachedReady = false) =>
			shouldHoldWhatsNew(snap, s.settings, { targetAgentId, sessionReachedReady });
		expect(hold(CLAUDE)).toBe(true);
		expect(hold(KIRO)).toBe(false);
		// A measured start releases it whatever detection says.
		expect(hold(CLAUDE, true)).toBe(false);
		// Custom agents never hold it.
		expect(hold("my-custom")).toBe(false);
	});

	it("holds nothing before any facts exist; keeps holding across a clear until new facts answer", async () => {
		const s = makeFakeFirstRunStore();
		const args = { targetAgentId: CLAUDE, sessionReachedReady: false };
		expect(shouldHoldWhatsNew(s.store.getSnapshot(), s.settings, args)).toBe(false);
		act(() => {
			void s.store.detectAgents();
		});
		await answerReady(s, []);
		act(() => s.store.clear());
		expect(shouldHoldWhatsNew(s.store.getSnapshot(), s.settings, args)).toBe(true);
		act(() => {
			void s.store.detectAgents();
		});
		await answerReady(s, [CLAUDE]);
		expect(shouldHoldWhatsNew(s.store.getSnapshot(), s.settings, args)).toBe(false);
	});
});
