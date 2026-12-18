/**
 * I433: tell the registry a view's session holders may have changed, so
 * notify rows re-read whether a tab still holds their sender.
 *
 * Keyed on the tab IDs plus the view's session signature, not on the tab
 * array: tab icon state (busy, ready, permission) makes a new array on every
 * change but can't change who holds what, so it never fires during a turn.
 */
import { useEffect } from "react";

export interface HolderSignalTarget {
	notifyHoldersChanged(): void;
}

export function useHolderSignal(
	registry: HolderSignalTarget,
	tabIds: readonly string[],
	sessionSignature: string,
): void {
	const key = `${tabIds.join("\u0000")}\u0001${sessionSignature}`;
	useEffect(() => {
		registry.notifyHoldersChanged();
	}, [registry, key]);
}
