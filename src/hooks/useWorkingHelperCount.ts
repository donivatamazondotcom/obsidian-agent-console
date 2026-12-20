/**
 * I496: how many helpers on this tab's Kiro process are working, kept
 * current for the tab state icon ([[Agent-Spawned Sessions]] §1 Working,
 * §7 Parent tab status).
 *
 * Reads `countWorkingHelpers()`, the one Working count the close confirm,
 * the `helpers` hold and the limit read, and re-renders on
 * `onHelperRowsChange`, the channel the Helpers tray reads. An attached
 * helper tab's client counts none. `useSyncExternalStore` also re-reads the
 * count on every render, so a change that emits no row event (an attach)
 * is picked up on the render it causes.
 */
import * as React from "react";

const { useCallback, useSyncExternalStore } = React;

/** The parent client's §1/§12 facts this hook reads (`AcpClient`). */
export interface WorkingHelperSource {
	countWorkingHelpers(): number;
	onHelperRowsChange(callback: () => void): () => void;
}

export function useWorkingHelperCount(source: WorkingHelperSource): number {
	// Bound per source, so React doesn't resubscribe on every render and the
	// client's method keeps its `this`.
	const subscribe = useCallback(
		(onChange: () => void) => source.onHelperRowsChange(onChange),
		[source],
	);
	const read = useCallback(() => source.countWorkingHelpers(), [source]);
	return useSyncExternalStore(subscribe, read);
}
