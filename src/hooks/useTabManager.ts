/**
 * Hook for managing tabbed sessions within a single ChatView.
 *
 * Each tab represents an independent agent session. The hook manages
 * the tab list, active tab, and tab metadata (label, state).
 * Tab creation/destruction of AcpClient instances is handled by the
 * parent ChatView via plugin.getOrCreateAcpClient(tabId).
 */

import { useState, useCallback, useMemo, useRef } from "react";
import type { SpawnedBy, TabInfo, TabOrigin, TabState } from "../types/tab";
import { decideGroupReopenActivation } from "../resolvers/group-reopen-activation";

// ============================================================================
// Types
// ============================================================================

export interface UseTabManagerReturn {
	/** All tabs in order */
	tabs: TabInfo[];
	/** Currently active tab ID */
	activeTabId: string;
	/** Currently active tab info, or null when no tabs are open (zero-tab landing). */
	activeTab: TabInfo | null;
	/** Add a new tab. Activates it unless `activate` is false (background open). */
	addTab: (
		agentId: string,
		label?: string,
		activate?: boolean,
		origin?: TabOrigin,
		/** Restore a default-named tab with its saved label (reopen closed tab). */
		labelIsDefault?: boolean,
		/** Helper tabs: open after the parent and its helpers, marked (§2 Opening). */
		placement?: AddTabPlacement,
	) => string;
	/** Mark or unmark a helper tab ([[Agent-Spawned Sessions]] §2 Marking). */
	setSpawnedBy: (tabId: string, spawnedBy: SpawnedBy | null) => void;
	/** Remove a tab by ID. Returns the new active tab ID. */
	removeTab: (tabId: string) => string | null;
	/**
	 * Remove exactly these tab ids (a bulk close's targets, frozen at click).
	 * When the active tab is removed, `keepActiveId` becomes active; when that
	 * is gone too, the nearest remaining tab, or "" when none remain. The live
	 * active id is read inside the updater, never from a closure.
	 */
	removeTabs: (ids: readonly string[], keepActiveId: string) => void;
	/**
	 * Reopen a closed group: insert every tab at its original bar position in
	 * one update (ascending position, clamped to the end) and set the active
	 * tab via decideGroupReopenActivation. Returns the new ids in ascending
	 * original position.
	 */
	insertRestoredTabs: (specs: readonly RestoredTabSpec[]) => string[];
	/** Switch to a tab */
	setActiveTab: (tabId: string) => void;
	/** Update a tab's label */
	setTabLabel: (tabId: string, label: string, custom?: boolean) => void;
	/** Update a tab's visual state */
	setTabState: (tabId: string, state: TabState) => void;
	/** Update a tab's bound agent — the single source of truth, persisted (TP-I05). */
	setTabAgent: (tabId: string, agentId: string) => void;
	/** Reset a tab's label to the default name for its current agent and its state to disconnected (New chat, agent switch, error boundary retry) */
	resetTab: (tabId: string) => void;
	/** Reorder: move tab from one index to another */
	moveTab: (fromIndex: number, toIndex: number) => void;
	/** Switch to next tab (cyclic) */
	nextTab: () => void;
	/** Switch to previous tab (cyclic) */
	prevTab: () => void;
}

/** One tab to recreate on reopen ([[Confirm Bulk Tab Close and Group Reopen]] §2). */
export interface RestoredTabSpec {
	agentId: string;
	label: string;
	/** A manual rename, kept on reopen (I56). */
	labelIsCustom: boolean;
	/** The label was still the default name (kept on reopen). */
	labelIsDefault?: boolean;
	/** Tab-bar index at close time. */
	position: number;
	/**
	 * Insert after this tab (null = at the start). Absent = insert at
	 * `position`. A gone anchor falls back to `position`.
	 */
	afterTabId?: string | null;
}

/** Where a new tab goes and what it carries ([[Agent-Spawned Sessions]] §2). */
export interface AddTabPlacement {
	/** Insert after this tab and its existing helper tabs; unknown → append. */
	insertAfter?: string;
	spawnedBy?: SpawnedBy;
}

// ============================================================================
// Helpers
// ============================================================================

/**
 * Index a helper of `parentTabId` is inserted at: right after the parent
 * and the run of its own helper tabs that follows it. Null when the parent
 * isn't in the list (the caller appends).
 */
export function helperInsertIndex(
	tabs: ReadonlyArray<Pick<TabInfo, "tabId" | "spawnedBy">>,
	parentTabId: string,
): number | null {
	const idx = tabs.findIndex((t) => t.tabId === parentTabId);
	if (idx === -1) return null;
	let at = idx + 1;
	while (at < tabs.length && tabs[at].spawnedBy?.tabId === parentTabId) at++;
	return at;
}

function generateTabId(): string {
	return `tab-${crypto.randomUUID().slice(0, 8)}`;
}

/** Maps an agent id to the name users see. Falls back to the id. */
export type DisplayNameFor = (agentId: string) => string;

const idAsName: DisplayNameFor = (agentId) => agentId;

/** The default tab name: "<agent display name> <time>". */
function defaultLabel(agentId: string, displayNameFor: DisplayNameFor): string {
	const name = displayNameFor(agentId) || agentId;
	return `${name} ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function createTab(
	agentId: string,
	displayNameFor: DisplayNameFor,
	label?: string,
	origin: TabOrigin = "fresh",
	labelIsDefault?: boolean,
): TabInfo {
	return {
		tabId: generateTabId(),
		agentId,
		origin,
		label: label || defaultLabel(agentId, displayNameFor),
		labelIsCustom: false,
		labelIsDefault: !label || labelIsDefault === true,
		state: "disconnected",
		createdAt: new Date(),
	};
}

import { truncateLabel } from "../utils/tab-label";
export { truncateLabel, suffixOnCollision } from "../utils/tab-label";

// ============================================================================
// Hook
// ============================================================================

/**
 * Manages tab state for a single ChatView.
 *
 * @param initialAgentId - Agent ID for the first tab (created on mount)
 * @param initialTabs - Optional pre-built tabs (used for restoration from persistence)
 * @param initialActiveTabId - Optional active tab ID (used with initialTabs)
 * @param displayNameFor - Optional agent-id → display-name lookup for default
 *   tab names. Read at call time through a ref, so a renamed agent's new name
 *   is used and the returned callbacks stay stable. Falls back to the id.
 */
export function useTabManager(
	initialAgentId: string,
	initialTabs?: TabInfo[],
	initialActiveTabId?: string,
	displayNameFor?: DisplayNameFor,
): UseTabManagerReturn {
	const displayNameRef = useRef<DisplayNameFor>(displayNameFor ?? idAsName);
	displayNameRef.current = displayNameFor ?? idAsName;
	const nameFor: DisplayNameFor = (id) => displayNameRef.current(id);

	const [tabs, setTabs] = useState<TabInfo[]>(() => {
		// `undefined` = no persisted state → fresh mount, create one tab.
		// `[]` = a restored, intentional zero-tab landing (Decision 5) → honor
		// it so a restart lands on the landing screen instead of auto-spawning.
		if (initialTabs !== undefined) {
			return initialTabs;
		}
		const first = createTab(initialAgentId, nameFor);
		return [first];
	});
	const [activeTabId, setActiveTabId] = useState<string>(
		() => initialActiveTabId ?? tabs[0]?.tabId ?? "",
	);
	// Latest tabs for the setActiveTab guard, read through a ref so the
	// returned setter keeps a stable identity and adds no state update to the
	// synchronous tab-click path.
	const tabsRef = useRef(tabs);
	tabsRef.current = tabs;

	/**
	 * Activate an open tab. Ignores ids that are not in `tabs`: a closed tab's
	 * notification handler (I52 round 9) or a stale tab-list menu can hold an
	 * id that no longer exists, and activating it hides every panel.
	 */
	const setActiveTab = useCallback((tabId: string) => {
		if (tabsRef.current.some((t) => t.tabId === tabId)) {
			setActiveTabId(tabId);
		}
	}, []);

	const addTab = useCallback(
		(
			agentId: string,
			label?: string,
			activate = true,
			origin: TabOrigin = "fresh",
			labelIsDefault?: boolean,
			placement?: AddTabPlacement,
		): string => {
			const created = createTab(
				agentId,
				(id) => displayNameRef.current(id),
				label,
				origin,
				labelIsDefault,
			);
			const tab: TabInfo = placement?.spawnedBy
				? { ...created, spawnedBy: placement.spawnedBy }
				: created;
			const after = placement?.insertAfter;
			setTabs((prev) => {
				const at = after ? helperInsertIndex(prev, after) : null;
				if (at === null) return [...prev, tab];
				return [...prev.slice(0, at), tab, ...prev.slice(at)];
			});
			// Background open (activate:false) appends without switching — the
			// new tab still mounts (all tabs render) and consumes its
			// initialPrompt, so a background quick-prompt fire sends without
			// stealing focus from the user's current tab.
			if (activate) setActiveTabId(tab.tabId);
			return tab.tabId;
		},
		[],
	);

	const setSpawnedBy = useCallback(
		(tabId: string, spawnedBy: SpawnedBy | null) => {
			setTabs((prev) =>
				prev.map((t) => {
					if (t.tabId !== tabId) return t;
					if (spawnedBy) return { ...t, spawnedBy };
					if (!t.spawnedBy) return t;
					const rest = { ...t };
					delete rest.spawnedBy;
					return rest;
				}),
			);
		},
		[],
	);

	const removeTab = useCallback(
		(tabId: string): string | null => {
			let newActiveId: string | null = null;
			setTabs((prev) => {
				const idx = prev.findIndex((t) => t.tabId === tabId);
				if (idx === -1) return prev;
				const next = prev.filter((t) => t.tabId !== tabId);
				// Closing the last tab is allowed: fall back to a zero-tab
				// landing state with no active tab (Decision 1). removeTab
				// returns null so callers know nothing is active.
				if (next.length === 0) {
					newActiveId = null;
					setActiveTabId("");
					return next;
				}
				// If removing the active tab, activate the nearest neighbor
				if (tabId === activeTabId) {
					const newIdx = Math.min(idx, next.length - 1);
					newActiveId = next[newIdx].tabId;
					setActiveTabId(newActiveId);
				} else {
					newActiveId = activeTabId;
				}
				return next;
			});
			return newActiveId;
		},
		[activeTabId],
	);

	const removeTabs = useCallback(
		(ids: readonly string[], keepActiveId: string) => {
			const drop = new Set(ids);
			setTabs((prev) => {
				const next = prev.filter((t) => !drop.has(t.tabId));
				if (next.length === prev.length) return prev;
				const open = new Set(next.map((t) => t.tabId));
				setActiveTabId((cur) => {
					if (open.has(cur)) return cur;
					if (open.has(keepActiveId)) return keepActiveId;
					if (next.length === 0) return "";
					// Nearest remaining tab to the old active position:
					// the first survivor at or after it, else the last one.
					const from = Math.max(
						0,
						prev.findIndex((t) => t.tabId === cur),
					);
					const after = prev.slice(from).find((t) => open.has(t.tabId));
					return (after ?? next[next.length - 1]).tabId;
				});
				return next;
			});
		},
		[],
	);

	const insertRestoredTabs = useCallback(
		(specs: readonly RestoredTabSpec[]): string[] => {
			const ordered = [...specs].sort((a, b) => a.position - b.position);
			// Build every tab (and its id) before the updater runs, as addTab
			// does: React may run an updater later or twice.
			const built = ordered.map((spec) => {
				const tab = createTab(
					spec.agentId,
					(id) => displayNameRef.current(id),
					spec.label,
					"restored",
					spec.labelIsDefault,
				);
				return {
					position: spec.position,
					afterTabId: spec.afterTabId,
					tab: spec.labelIsCustom
						? { ...tab, labelIsCustom: true, labelIsDefault: false }
						: tab,
				};
			});
			const restoredIds = built.map((b) => b.tab.tabId);
			if (built.length === 0) return restoredIds;
			setTabs((prev) => {
				const next = [...prev];
				const clamp = (p: number) => Math.min(Math.max(p, 0), next.length);
				// Last tab inserted per anchor, so a run of restored tabs that
				// shared an anchor comes back in order after it.
				const lastAfter = new Map<string | null, string>();
				for (const { position, afterTabId, tab } of built) {
					let at: number;
					if (afterTabId === undefined) {
						at = clamp(position);
					} else {
						const prevInserted = lastAfter.get(afterTabId);
						const anchorIdx =
							afterTabId === null
								? -1
								: next.findIndex((t) => t.tabId === afterTabId);
						if (prevInserted !== undefined) {
							at = next.findIndex((t) => t.tabId === prevInserted) + 1;
						} else if (afterTabId === null) {
							at = 0;
						} else {
							at = anchorIdx === -1 ? clamp(position) : anchorIdx + 1;
						}
						lastAfter.set(afterTabId, tab.tabId);
					}
					next.splice(at, 0, tab);
				}
				const openIds = next.map((t) => t.tabId);
				setActiveTabId((cur) =>
					decideGroupReopenActivation({
						groupSize: built.length,
						activeTabId: cur,
						openIds,
						restoredIds,
					}),
				);
				return next;
			});
			return restoredIds;
		},
		[],
	);

	const setTabLabel = useCallback(
		(tabId: string, label: string, custom = false) => {
			const truncated = truncateLabel(label);
			setTabs((prev) => {
				const tab = prev.find((t) => t.tabId === tabId);
				if (!tab) return prev;
				// Auto-derived labels (custom=false) must not overwrite a
				// manual rename (I56).
				if (!custom && tab.labelIsCustom) return prev;
				const nextCustom = custom || tab.labelIsCustom === true;
				if (
					tab.label === truncated &&
					tab.labelIsCustom === nextCustom &&
					tab.labelIsDefault !== true
				)
					return prev;
				return prev.map((t) =>
					t.tabId === tabId
						? {
								...t,
								label: truncated,
								labelIsCustom: nextCustom,
								labelIsDefault: false,
							}
						: t,
				);
			});
		},
		[],
	);

	const setTabState = useCallback((tabId: string, state: TabState) => {
		setTabs((prev) => {
			const tab = prev.find((t) => t.tabId === tabId);
			if (!tab || tab.state === state) return prev;
			return prev.map((t) => (t.tabId === tabId ? { ...t, state } : t));
		});
	}, []);

	const setTabAgent = useCallback((tabId: string, agentId: string) => {
		setTabs((prev) => {
			const tab = prev.find((t) => t.tabId === tabId);
			if (!tab || tab.agentId === agentId) return prev;
			return prev.map((t) => (t.tabId === tabId ? { ...t, agentId } : t));
		});
	}, []);

	const resetTab = useCallback((tabId: string) => {
		setTabs((prev) =>
			prev.map((t) =>
				t.tabId === tabId
					? {
							...t,
							label: defaultLabel(t.agentId, displayNameRef.current),
							labelIsCustom: false,
							labelIsDefault: true,
							state: "disconnected",
						}
					: t,
			),
		);
	}, []);

	const moveTab = useCallback((fromIndex: number, toIndex: number) => {
		setTabs((prev) => {
			if (
				fromIndex < 0 ||
				fromIndex >= prev.length ||
				toIndex < 0 ||
				toIndex >= prev.length
			)
				return prev;
			const next = [...prev];
			const [moved] = next.splice(fromIndex, 1);
			next.splice(toIndex, 0, moved);
			return next;
		});
	}, []);

	const nextTab = useCallback(() => {
		setTabs((prev) => {
			if (prev.length === 0) return prev; // No tabs → nothing to cycle.
			const idx = prev.findIndex((t) => t.tabId === activeTabId);
			const nextIdx = (idx + 1) % prev.length;
			setActiveTabId(prev[nextIdx].tabId);
			return prev;
		});
	}, [activeTabId]);

	const prevTab = useCallback(() => {
		setTabs((prev) => {
			if (prev.length === 0) return prev; // No tabs → nothing to cycle.
			const idx = prev.findIndex((t) => t.tabId === activeTabId);
			const prevIdx = (idx - 1 + prev.length) % prev.length;
			setActiveTabId(prev[prevIdx].tabId);
			return prev;
		});
	}, [activeTabId]);

	const activeTab = useMemo(
		() => tabs.find((t) => t.tabId === activeTabId) ?? tabs[0] ?? null,
		[tabs, activeTabId],
	);

	return useMemo(
		() => ({
			tabs,
			activeTabId,
			activeTab,
			addTab,
			setSpawnedBy,
			removeTab,
			removeTabs,
			insertRestoredTabs,
			setActiveTab,
			setTabLabel,
			setTabState,
			setTabAgent,
			resetTab,
			moveTab,
			nextTab,
			prevTab,
		}),
		[
			tabs,
			activeTabId,
			activeTab,
			addTab,
			setSpawnedBy,
			removeTab,
			removeTabs,
			insertRestoredTabs,
			setActiveTab,
			setTabLabel,
			setTabState,
			setTabAgent,
			resetTab,
			moveTab,
			nextTab,
			prevTab,
		],
	);
}
