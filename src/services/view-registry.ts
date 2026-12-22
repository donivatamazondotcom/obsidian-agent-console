/**
 * Registry for managing all chat view containers.
 *
 * Provides unified access to views for:
 * - Focus tracking (replacing _lastActiveChatViewId)
 * - Broadcast commands (extending to all view types)
 * - Multi-view operations (focusNext, toAll, etc.)
 *
 * Design notes:
 * - Views register themselves on mount, unregister on close
 * - Focus is tracked via focusedViewId
 * - Registry does not own view lifecycle, only tracks references
 * - clear() is called during plugin unload for cleanup
 * - focusNext/Previous order is based on registration order, not workspace leaf order
 *   (this is acceptable as users don't have strong expectations about the order)
 */

import type { ChatInputState } from "../types/chat";
import type { QuickPrompt } from "../types/quick-prompt";
import type { QuickPromptGesture } from "./quick-prompts-logic";
import { getLogger } from "../utils/logger";
import type { AcpClient } from "../acp/acp-client";
import type { SpawnedBy } from "../types/tab";
import { pickSessionKeeper, type KeptFacts } from "../resolvers/reopen-join";

/**
 * A tab that holds a session ID: open, restored, released or detached
 * ([[Agent-Spawned Sessions]] §1 holder lookup). Read on click; the notify
 * sender link also reads it at render through `subscribeHolders` (I433).
 */
export interface SessionHolder {
	readonly viewId: string;
	readonly tabId: string;
	readonly label: string;
	/** Switch to this tab (and focus its view). */
	reveal(): void;
	/**
	 * Attach this tab's existing client to `parent` as `helperId`'s tab, in
	 * place. `spawnedBy` marks a tab that had no mark yet (§2 Marking).
	 */
	attachHelper(
		parent: AcpClient,
		helperId: string,
		spawnedBy: SpawnedBy | null,
		opts?: {
			/** The parent's process generation read at the link (§1 recheck). */
			parentGeneration?: number;
			/** The helper record's rename, applied as a custom label with the mark. */
			renamedTitle?: string | null;
			/**
			 * [[Claude Code sub-agent tabs]] §2: `load` for a mirror helper,
			 * whose holder replays the parent's kept history; `adopt` otherwise.
			 */
			mode?: "adopt" | "load";
		},
	): void;
	/** b3 §2: this tab's client is attached as `helperId`'s tab. */
	isAttachedHelper?(helperId: string): boolean;
	/**
	 * b3 §2: run the helper's load again (`adoptNow`) after a failed one; a
	 * tab already bound to the helper does nothing.
	 */
	retryHelperLoad?(): void;
	/**
	 * b3 §12 Review, run in this (process-owning) tab: go to `helperId`'s
	 * held request. Doesn't switch tabs; call `reveal()` for that.
	 */
	reviewHelperRequest?(helperId: string): void;
}

/**
 * b3 §2 `findHelperParent`: the tab whose Kiro process runs a live linked
 * helper, and the way to open the helper's tab in that tab's view.
 */
export interface HelperParent {
	readonly viewId: string;
	/** The parent's tab (the process-owning tab). */
	readonly tabId: string;
	readonly label: string;
	/** The parent tab's session ID (the helper tab's `spawnedBy`). */
	readonly sessionId: string;
	/** The parent's process generation when found (§1 recheck). */
	readonly generation: number;
	/** The parent's client, which runs the helper. */
	readonly client: AcpClient;
	/**
	 * Open the helper's tab in this view: after the parent and its helper
	 * tabs, active, the view revealed, attached for a load before its
	 * panel mounts (b3 §2 steps 2–4).
	 */
	openHelper(helperId: string): void;
}

/**
 * I420 part 1 §1: a tab whose own Kiro process keeps a closed chat's woken
 * turn (a §8 working entry or queued items), which a reopened tab joins.
 */
export interface SessionKeeper {
	readonly viewId: string;
	/** The keeper's tab (the process-owning tab). */
	readonly tabId: string;
	readonly label: string;
	/** The keeper tab's own session ID. */
	readonly sessionId: string;
	/** The keeper's process generation when found (§1 recheck). */
	readonly generation: number;
	/** The keeper's client, whose process holds the chat. */
	readonly client: AcpClient;
}

// ============================================================================
// Port Types (from chat-view-container.port.ts)
// ============================================================================

/**
 * Type of chat view container.
 * Used for filtering and type-specific behavior.
 */
export type ChatViewType = "sidebar";

/**
 * Broadcast handle for a single tab within a view. Lets broadcast
 * commands fan out across every tab, not just each view's active tab.
 */
export interface IChatTabHandle {
	/** Stable identifier for this tab (ChatPanel viewId === tab.tabId). */
	readonly tabId: string;
	getInputState(): ChatInputState | null;
	setInputState(state: ChatInputState): void;
	canSend(): boolean;
	sendMessage(): Promise<boolean>;
	cancelOperation(): Promise<void>;
	/** True when this tab holds a pending queued message (#82 broadcast skip-guard). */
	hasPendingQueue(): boolean;
}

/**
 * Interface that all chat view containers must implement.
 * Enables the plugin to manage views uniformly regardless of their implementation.
 */
export interface IChatViewContainer {
	// ============================================================
	// Identification
	// ============================================================

	/** Unique identifier for this view instance */
	readonly viewId: string;

	/** Type of this view */
	readonly viewType: ChatViewType;

	/** Human-readable display name for this view (e.g. active agent label). */
	getDisplayName(): string;

	// ============================================================
	// Lifecycle
	// ============================================================

	/**
	 * Called when this view becomes the active/focused view.
	 * Triggered by ChatViewRegistry.setFocused().
	 */
	onActivate(): void;

	/**
	 * Called when this view loses active/focused status.
	 * Triggered by ChatViewRegistry.setFocused() or unregister().
	 */
	onDeactivate(): void;

	// ============================================================
	// Focus Management
	// ============================================================

	/**
	 * Programmatically focus this view's input.
	 * Should focus the chat input textarea.
	 * For floating views, this also expands the window if collapsed.
	 */
	focus(): void;

	/**
	 * Check if this view currently has focus.
	 * Returns true if any element within this view's container is focused.
	 */
	hasFocus(): boolean;

	/**
	 * Expand the view if it's in a collapsed state.
	 * For sidebar views, this is a no-op.
	 * For floating views, this expands the window.
	 *
	 * Note: This method is provided for explicit expand operations (e.g., from UI).
	 * When focus() is called, it internally handles expansion before focusing.
	 * ChatViewRegistry uses focus() which implicitly expands, so expand() is not
	 * directly called by the registry.
	 */
	expand(): void;

	/**
	 * Collapse the view if it's in an expanded state.
	 * For sidebar views, this is a no-op.
	 * For floating views, this hides the window without destroying the instance.
	 */
	collapse(): void;

	// ============================================================
	// Broadcast Commands
	// ============================================================

	/**
	 * Get current input state (text + images) for broadcast.
	 * Returns null if input state is not available.
	 */
	getInputState(): ChatInputState | null;

	/**
	 * Set input state (text + images) from broadcast.
	 * Used to copy prompt from one view to another.
	 */
	setInputState(state: ChatInputState): void;

	/**
	 * Check if this view is ready to send a message.
	 * Returns true if:
	 * - Session is ready
	 * - Not currently sending
	 * - Not loading session history
	 * - Has content (text or images)
	 */
	canSend(): boolean;

	/**
	 * Trigger send message with full support for images.
	 * @returns Promise<boolean> - true if message was sent, false otherwise
	 */
	sendMessage(): Promise<boolean>;

	/**
	 * Cancel current operation.
	 * Stops ongoing message generation.
	 */
	cancelOperation(): Promise<void>;

	// ============================================================
	// Tab Enumeration (tab-aware broadcast — F11)
	// ============================================================

	/**
	 * Broadcast handles for ALL tabs in this view, not just the active
	 * one. Powers tab-aware broadcast commands.
	 */
	getTabHandles(): IChatTabHandle[];

	/**
	 * ID of this view's currently active tab (the broadcast source).
	 */
	getActiveTabId(): string;

	/** §1 holder lookup: the tab of this view that holds `sessionId`, if any. */
	findSessionHolder?(sessionId: string): SessionHolder | null;
	/** The tab with this ID, if this view has it (§2 Marking: the banner's parent). */
	findTab?(tabId: string): SessionHolder | null;
	/** b3 §2: the tab of this view whose process runs the live helper `sessionId`. */
	findHelperParent?(sessionId: string): HelperParent | null;
	/** I420 part 1 §1: this view's tabs whose process keeps `sessionId`. */
	findSessionKeepers?(sessionId: string): Array<{ keeper: SessionKeeper; kept: KeptFacts }>;

	// ============================================================
	// Quick Prompts
	// ============================================================

	/**
	 * Fire / insert a quick prompt in this view's active tab. The fire vs
	 * insert vs queue vs disabled vs new-tab outcome is decided by the engine
	 * against the active tab's live composer/queue/selection state; `gesture`
	 * is the browser-true 2×2 (⌘ new tab · ⇧ foreground · ⌥ insert). See
	 * [[Agent Console Quick Prompts UX Refinement]].
	 */
	runQuickPrompt(prompt: QuickPrompt, gesture: QuickPromptGesture): void;
	startQuickPromptSearch(): void;
	saveComposerAsQuickPrompt(): void;

	// ============================================================
	// Container Access
	// ============================================================

	/**
	 * Get the DOM container element for this view.
	 * Used for focus detection and DOM queries.
	 */
	getContainerEl(): HTMLElement;
}

export class ChatViewRegistry {
	private views = new Map<string, IChatViewContainer>();
	private focusedViewId: string | null = null;
	private logger = getLogger();

	// ============================================================
	// Registration
	// ============================================================

	/**
	 * Register a view container.
	 * The first registered view automatically becomes focused.
	 */
	register(view: IChatViewContainer): void {
		this.logger.log(
			`Registering view: ${view.viewId} (${view.viewType})`,
		);
		this.views.set(view.viewId, view);

		// First view becomes focused by default
		if (this.views.size === 1) {
			this.setFocused(view.viewId);
		}
		this.notifyHoldersChanged();
	}

	private holderListeners = new Set<() => void>();

	/**
	 * I433: subscribe to "which tabs hold which sessions may have changed".
	 * An arrow property so its identity is stable for `useSyncExternalStore`.
	 */
	subscribeHolders = (listener: () => void): (() => void) => {
		this.holderListeners.add(listener);
		return () => {
			this.holderListeners.delete(listener);
		};
	};

	/** I433: a view's holders may have changed; listeners re-read. */
	notifyHoldersChanged(): void {
		for (const listener of Array.from(this.holderListeners)) listener();
	}

	/**
	 * Unregister a view container.
	 * If the focused view is unregistered, focus moves to another view.
	 */
	unregister(viewId: string): void {
		this.logger.log(`Unregistering view: ${viewId}`);
		const view = this.views.get(viewId);
		if (view) {
			view.onDeactivate();
		}
		this.views.delete(viewId);

		// Move focus if this was the focused view
		if (this.focusedViewId === viewId) {
			const remaining = Array.from(this.views.keys());
			this.focusedViewId = remaining.length > 0 ? remaining[0] : null;
			if (this.focusedViewId) {
				this.views.get(this.focusedViewId)?.onActivate();
			}
		}
		this.notifyHoldersChanged();
	}

	/**
	 * Clear all views from the registry.
	 * Called during plugin unload to clean up resources.
	 * Note: This does NOT call unmount() on views - that should be done separately.
	 */
	clear(): void {
		this.logger.log("Clearing all views");
		for (const view of this.views.values()) {
			view.onDeactivate();
		}
		this.views.clear();
		this.focusedViewId = null;
	}

	// ============================================================
	// Focus Management
	// ============================================================

	/**
	 * Get the currently focused view.
	 */
	getFocused(): IChatViewContainer | null {
		return this.focusedViewId
			? (this.views.get(this.focusedViewId) ?? null)
			: null;
	}

	/**
	 * Get the focused view ID.
	 */
	getFocusedId(): string | null {
		return this.focusedViewId;
	}

	/**
	 * Set a view as focused.
	 */
	setFocused(viewId: string): void {
		if (this.focusedViewId === viewId) return;
		if (!this.views.has(viewId)) return;

		// Deactivate previous
		if (this.focusedViewId) {
			this.views.get(this.focusedViewId)?.onDeactivate();
		}

		// Activate new
		this.focusedViewId = viewId;
		this.views.get(viewId)?.onActivate();
		this.logger.log(`Focus changed to: ${viewId}`);
	}

	/**
	 * Focus the next view in the list (cyclic).
	 * Order is based on registration order (Map insertion order).
	 */
	focusNext(): void {
		const ids = Array.from(this.views.keys());
		if (ids.length === 0) return;

		const currentIndex = this.focusedViewId
			? ids.indexOf(this.focusedViewId)
			: -1;
		const nextIndex = (currentIndex + 1) % ids.length;
		this.setFocused(ids[nextIndex]);
		this.views.get(ids[nextIndex])?.focus();
	}

	/**
	 * Focus the previous view in the list (cyclic).
	 * Order is based on registration order (Map insertion order).
	 */
	focusPrevious(): void {
		const ids = Array.from(this.views.keys());
		if (ids.length === 0) return;

		const currentIndex = this.focusedViewId
			? ids.indexOf(this.focusedViewId)
			: 0;
		const prevIndex = (currentIndex - 1 + ids.length) % ids.length;
		this.setFocused(ids[prevIndex]);
		this.views.get(ids[prevIndex])?.focus();
	}

	// ============================================================
	// Broadcast Operations
	// ============================================================

	/**
	 * Execute action on the focused view only.
	 */
	toFocused<T>(action: (view: IChatViewContainer) => T): T | null {
		const focused = this.getFocused();
		return focused ? action(focused) : null;
	}

	/**
	 * Execute action on all views.
	 */
	toAll(action: (view: IChatViewContainer) => void): void {
		this.views.forEach(action);
	}

	/**
	 * Execute action on views of a specific type.
	 */
	toType(
		type: ChatViewType,
		action: (view: IChatViewContainer) => void,
	): void {
		this.views.forEach((view) => {
			if (view.viewType === type) action(view);
		});
	}

	// ============================================================
	// Query
	// ============================================================

	/**
	 * Get all registered views.
	 */
	getAll(): IChatViewContainer[] {
		return Array.from(this.views.values());
	}

	/**
	 * Broadcast handles for every tab across all registered views.
	 * Flattens per-view tabs into one list for broadcast commands.
	 */
	getAllTabHandles(): IChatTabHandle[] {
		return this.getAll().flatMap((v) => v.getTabHandles());
	}

	/**
	 * The tab with `tabId` in any view ([[Agent-Spawned Sessions]] §2
	 * Marking): read when a helper banner renders and again on its click.
	 */
	findTab(tabId: string): SessionHolder | null {
		for (const view of this.views.values()) {
			const found = view.findTab?.(tabId) ?? null;
			if (found) return found;
		}
		return null;
	}

	/**
	 * §1 holder lookup across all chat views: the first tab, in any view,
	 * that holds `sessionId`. Null when none does.
	 */
	findSessionHolder(sessionId: string): SessionHolder | null {
		for (const view of this.views.values()) {
			const holder = view.findSessionHolder?.(sessionId) ?? null;
			if (holder) return holder;
		}
		return null;
	}

	/**
	 * b3 §2: the tab, in any view, whose Kiro process runs `sessionId` as a
	 * live linked helper. Null when none does (the helper isn't live).
	 */
	findHelperParent(sessionId: string): HelperParent | null {
		for (const view of this.views.values()) {
			const found = view.findHelperParent?.(sessionId) ?? null;
			if (found) return found;
		}
		return null;
	}

	/**
	 * I420 part 1 §1: the tab, in any view, whose Kiro process keeps
	 * `sessionId` for a closed chat; with several, one with an open turn,
	 * then the latest arrival. Null when none does.
	 */
	findSessionKeeper(sessionId: string): SessionKeeper | null {
		const all: Array<{ keeper: SessionKeeper; kept: KeptFacts }> = [];
		for (const view of this.views.values()) {
			all.push(...(view.findSessionKeepers?.(sessionId) ?? []));
		}
		return pickSessionKeeper(all)?.keeper ?? null;
	}

	/**
	 * Get views of a specific type.
	 */
	getByType(type: ChatViewType): IChatViewContainer[] {
		return Array.from(this.views.values()).filter(
			(v) => v.viewType === type,
		);
	}

	/**
	 * Get a view by ID.
	 */
	get(viewId: string): IChatViewContainer | null {
		return this.views.get(viewId) ?? null;
	}

	/**
	 * Get count of registered views.
	 */
	get size(): number {
		return this.views.size;
	}
}
