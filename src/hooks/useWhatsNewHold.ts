/**
 * The What's new hold for one chat view (design C § 7). Held while the agent
 * the user would talk to (the active tab's, or the default at zero tabs) is
 * a built-in the facts didn't find, until that tab's session reaches ready
 * for it (a measured start).
 *
 * The measured start comes from ChatPanel's `onSessionStarted`, not from the
 * tab's icon state, because a fresh lazy tab reports `ready` before it has a
 * session. A tab's start is forgotten when its agent changes, as the tab's
 * own first-run gate forgets it, so the two readers agree.
 *
 * Spec: 04-initiatives/Agent Console/Spec – First-run card (design C).
 */
import { useCallback, useState } from "react";
import type { AgentClientPluginSettings } from "../plugin";
import type { FirstRunSnapshot } from "../services/first-run-store";
import { shouldHoldWhatsNew } from "../services/first-run-gate";

export interface WhatsNewHoldArgs {
	snapshot: FirstRunSnapshot;
	settings: AgentClientPluginSettings;
	defaultAgentId: string;
	tabs: ReadonlyArray<{ tabId: string; agentId: string }>;
	activeTabId: string | null;
}

export interface WhatsNewHold {
	held: boolean;
	/** ChatPanel's `onSessionStarted` for a tab. */
	onSessionStarted: (tabId: string, agentId: string) => void;
	/** ChatPanel's `onAgentIdChanged` for a tab. */
	onAgentChanged: (tabId: string, agentId: string) => void;
}

export function useWhatsNewHold(args: WhatsNewHoldArgs): WhatsNewHold {
	const [startedAgentByTab, setStartedAgentByTab] = useState<
		ReadonlyMap<string, string>
	>(() => new Map());

	const onSessionStarted = useCallback((tabId: string, agentId: string) => {
		setStartedAgentByTab((prev) =>
			prev.get(tabId) === agentId ? prev : new Map(prev).set(tabId, agentId),
		);
	}, []);

	const onAgentChanged = useCallback((tabId: string, agentId: string) => {
		setStartedAgentByTab((prev) => {
			const started = prev.get(tabId);
			if (started === undefined || started === agentId) return prev;
			const next = new Map(prev);
			next.delete(tabId);
			return next;
		});
	}, []);

	const activeTab =
		args.tabs.length === 0
			? undefined
			: args.tabs.find((t) => t.tabId === args.activeTabId);
	const targetAgentId = activeTab?.agentId ?? args.defaultAgentId;
	const held = shouldHoldWhatsNew(args.snapshot, args.settings, {
		targetAgentId,
		sessionReachedReady:
			activeTab !== undefined &&
			startedAgentByTab.get(activeTab.tabId) === targetAgentId,
	});

	return { held, onSessionStarted, onAgentChanged };
}
