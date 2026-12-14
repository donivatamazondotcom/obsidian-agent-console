/**
 * What's new hold bookkeeping in ChatView (design C § 7; T9, L4, L6).
 *
 * Seam (R2): `useWhatsNewHold`, the hook ChatView calls with its tabs, the
 * active tab and the facts snapshot, fed by ChatPanel's `onSessionStarted`
 * and `onAgentIdChanged`, over a REAL facts store with fake probes (R4).
 * Outcome (R3): whether the What's new card is held.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { useWhatsNewHold } from "../../hooks/useWhatsNewHold";
import {
	CLAUDE,
	CODEX,
	KIRO,
	answerReady,
	makeFakeFirstRunStore,
} from "../../__test_stubs__/first-run-store-fake";

interface Tab {
	tabId: string;
	agentId: string;
}

async function setup(found: string[]) {
	const s = makeFakeFirstRunStore({ defaultAgentId: KIRO });
	act(() => {
		void s.store.detectAgents();
	});
	await answerReady(s, found);
	return s;
}

function mount(
	s: Awaited<ReturnType<typeof setup>>,
	initial: { tabs: Tab[]; activeTabId: string | null },
) {
	return renderHook(
		(p: { tabs: Tab[]; activeTabId: string | null }) => {
			const snapshot = useSyncExternalStore(s.store.subscribe, s.store.getSnapshot);
			return useWhatsNewHold({
				snapshot,
				settings: s.settings,
				defaultAgentId: s.settings.defaultAgentId,
				tabs: p.tabs,
				activeTabId: p.activeTabId,
			});
		},
		{ initialProps: initial },
	);
}

describe("useWhatsNewHold", () => {
	it("held while the active tab's built-in is missing; released by its measured start", async () => {
		const s = await setup([KIRO]);
		const tabs = [{ tabId: "t1", agentId: CLAUDE }];
		const hook = mount(s, { tabs, activeTabId: "t1" });
		expect(hook.result.current.held).toBe(true);
		act(() => hook.result.current.onSessionStarted("t1", CLAUDE));
		expect(hook.result.current.held).toBe(false);
	});

	it("re-held when the active tab switches to a tab whose built-in is missing", async () => {
		const s = await setup([KIRO]);
		const tabs = [
			{ tabId: "t1", agentId: KIRO },
			{ tabId: "t2", agentId: CODEX },
		];
		const hook = mount(s, { tabs, activeTabId: "t1" });
		expect(hook.result.current.held).toBe(false);
		hook.rerender({ tabs, activeTabId: "t2" });
		expect(hook.result.current.held).toBe(true);
	});

	it("an agent switch forgets the tab's earlier start, as the tab's own gate does (L4)", async () => {
		const s = await setup([KIRO]);
		const hook = mount(s, { tabs: [{ tabId: "t1", agentId: CLAUDE }], activeTabId: "t1" });
		act(() => hook.result.current.onSessionStarted("t1", CLAUDE));
		expect(hook.result.current.held).toBe(false);
		act(() => hook.result.current.onAgentChanged("t1", CODEX));
		hook.rerender({ tabs: [{ tabId: "t1", agentId: CODEX }], activeTabId: "t1" });
		hook.rerender({ tabs: [{ tabId: "t1", agentId: CLAUDE }], activeTabId: "t1" });
		expect(hook.result.current.held).toBe(true);
	});

	it("at zero tabs the default agent decides", async () => {
		const s = await setup([]);
		const hook = mount(s, { tabs: [], activeTabId: null });
		expect(hook.result.current.held).toBe(true);
	});
});
