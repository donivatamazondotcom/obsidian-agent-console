/**
 * I400 — restore chat panels after a Settings plugin toggle.
 *
 * A user disable in Settings makes Obsidian detach every chat leaf; a re-enable
 * opens none, so the saved tab states match no panel. This service:
 * - `snapshot()` (registered via `this.register` right after the view, so it
 *   runs before Obsidian detaches the leaves): records the open chat leaf ids.
 * - `restore()` (from `onUserEnable`): reopens those panels, one new leaf each,
 *   pairing leaf and saved entry through `pendingRestores` keyed by leaf id.
 * - `takePendingRestore(leafId)` (ChatView mount): hands a new leaf its entry.
 *
 * No Obsidian imports: plugin.ts injects the workspace and storage calls.
 * See [[I400 Turning the plugin off and on in Settings loses chat panels]].
 */
import {
	mergeSnapshot,
	parseOpenPanelsRecord,
	planToggleRestore,
	withoutRetryId,
	type OpenPanelsRecord,
} from "../resolvers/toggle-restore";
import type { PerLeafTabState } from "../types/tab";

/** Device-local (per vault, not synced) localStorage key. */
export const OPEN_CHAT_PANELS_KEY = "agent-console-open-chat-panels";

export interface RestoreLeaf {
	id: string;
	setViewState(state: { type: string; active: boolean }): Promise<void>;
	/** Close the leaf (used when opening its view failed). */
	detach(): void;
}

export interface ToggleRestoreDeps {
	viewType: string;
	loadLocalStorage(key: string): unknown;
	saveLocalStorage(key: string, value: unknown): void;
	/** Ids of chat leaves in the workspace, in workspace order. */
	openChatLeafIds(): string[];
	savedLeafStates(): readonly PerLeafTabState[] | undefined;
	/** The "Restore tabs on startup" setting. */
	restoreEnabled(): boolean;
	whenLayoutReady(callback: () => void): void;
	/** A new chat leaf (first one in place, later ones as sibling tabs), or null. */
	createLeaf(index: number): RestoreLeaf | null;
	/** Remove an adopted entry's old leafId from saved tab state. */
	pruneSavedLeaf(leafId: string): void;
	log(message: string, error?: unknown): void;
	now(): number;
}

export interface ToggleRestore {
	snapshot(): void;
	restore(): Promise<void>;
	takePendingRestore(leafId: string): PerLeafTabState | null;
	clear(): void;
}

export function createToggleRestore(deps: ToggleRestoreDeps): ToggleRestore {
	const pending = new Map<string, PerLeafTabState>();
	let aborted = false;

	const read = (): OpenPanelsRecord =>
		parseOpenPanelsRecord(deps.loadLocalStorage(OPEN_CHAT_PANELS_KEY));
	const write = (record: OpenPanelsRecord): void => {
		deps.saveLocalStorage(OPEN_CHAT_PANELS_KEY, { ...record, savedAt: deps.now() });
	};

	return {
		snapshot() {
			aborted = true;
			try {
				write(
					mergeSnapshot(
						deps.openChatLeafIds(),
						deps.loadLocalStorage(OPEN_CHAT_PANELS_KEY),
					),
				);
			} catch (error) {
				deps.log("[I400] open chat panels snapshot failed", error);
			}
		},

		async restore() {
			if (!deps.restoreEnabled()) return;
			const plan = planToggleRestore(read(), deps.savedLeafStates(), deps.openChatLeafIds());
			if (plan.length === 0) return;
			write({ leafIds: [], retryLeafIds: plan.map((e) => e.leafId) });
			await new Promise<void>((resolve) => deps.whenLayoutReady(resolve));

			for (let index = 0; index < plan.length; index++) {
				if (aborted) return;
				const entry = plan[index];
				const leaf = deps.createLeaf(index);
				if (!leaf) {
					deps.log("[I400] no chat leaf available; leaving the rest for retry");
					return;
				}
				pending.set(leaf.id, entry);
				try {
					// active:false — an active leaf takes focus, which closes Settings.
					// No icon/title: they would make Obsidian defer the view.
					await leaf.setViewState({ type: deps.viewType, active: false });
				} catch (error) {
					deps.log("[I400] reopening a chat panel failed", error);
					// Close the leaf only when its view never took the entry. A mount
					// that already took it holds the tabs; closing it would drop them
					// from the next toggle's retry.
					if (pending.delete(leaf.id)) {
						try {
							leaf.detach();
						} catch (detachError) {
							deps.log("[I400] closing a failed chat panel failed", detachError);
						}
					}
					continue;
				}
				if (aborted) return;
				write(withoutRetryId(read(), entry.leafId));
			}
		},

		takePendingRestore(leafId) {
			const entry = pending.get(leafId);
			if (!entry) return null;
			pending.delete(leafId);
			deps.pruneSavedLeaf(entry.leafId);
			return entry;
		},

		clear() {
			pending.clear();
		},
	};
}
