/**
 * Attached panels' hold state, per parent connection ([[Agent-Spawned
 * Sessions]] §7 Busy signal).
 *
 * A tab attached to a parent's process (a helper tab, or a tab attached by
 * §8) has no process of its own, so its activity must hold its parent's:
 * while it is the active tab, has a draft, or has a queued send, the
 * parent's `decideProcessHold` gets the `helpers` busy signal. Each attached
 * ChatPanel publishes its state here, keyed by its tab and by the session of
 * the tab that owns the process; the parent's ChatPanel reads `isHolding`
 * for its own session.
 *
 * One serialized owner: only `publish` and `remove` write. Listeners fire
 * only when a stored value changes, so the parent re-renders on a change of
 * fact, not on every keystroke.
 */

/** What an attached tab publishes. */
export interface AttachedTabHold {
	/** The attached tab is its view's visible tab. */
	active: boolean;
	/** Its composer holds text. */
	draft: boolean;
	/** A send is queued in it. */
	queued: boolean;
}

interface Entry extends AttachedTabHold {
	parentSessionId: string;
}

export class HelperConnectionStore {
	private readonly entries = new Map<string, Entry>();
	private readonly listeners = new Set<() => void>();

	/** Record `tabId`'s state under the process owner's session. */
	publish(tabId: string, parentSessionId: string, hold: AttachedTabHold): void {
		const prev = this.entries.get(tabId);
		if (
			prev &&
			prev.parentSessionId === parentSessionId &&
			prev.active === hold.active &&
			prev.draft === hold.draft &&
			prev.queued === hold.queued
		) {
			return;
		}
		this.entries.set(tabId, { parentSessionId, ...hold });
		this.emit();
	}

	/** Drop `tabId` (detached, closed or unmounted). */
	remove(tabId: string): void {
		if (!this.entries.delete(tabId)) return;
		this.emit();
	}

	/** Any tab attached to `parentSessionId`'s process holds it. */
	isHolding(parentSessionId: string | null): boolean {
		if (!parentSessionId) return false;
		for (const entry of this.entries.values()) {
			if (
				entry.parentSessionId === parentSessionId &&
				(entry.active || entry.draft || entry.queued)
			) {
				return true;
			}
		}
		return false;
	}

	/** Returns an unsubscribe function. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(): void {
		for (const listener of [...this.listeners]) listener();
	}
}
