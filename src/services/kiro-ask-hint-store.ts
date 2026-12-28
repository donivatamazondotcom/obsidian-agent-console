/**
 * I544 P3: whether the user has dismissed the "why Kiro asks" line on Kiro
 * approval cards. One plugin-level store: read once at load from the
 * vault's local storage (the `App#loadLocalStorage` mechanism the Auto-allow
 * carry-over marker uses), written once by Got it, and subscribed to by every
 * banner with `useSyncExternalStore`, so Got it hides the line on every card
 * in every window of the vault at once. Local storage doesn't sync, so a new
 * device shows the line again (by design).
 */

/** The key under the vault's local storage (Obsidian prefixes it with the app id). */
export const KIRO_ASK_HINT_KEY = "agent-console-kiro-ask-hint-dismissed";

/** The docs section the line's "How to stop prompts" link opens. */
export const KIRO_PERMISSION_DOCS_PATH = "agent-setup/kiro-cli#permission-prompts";

export interface LocalStoragePort {
	loadLocalStorage(key: string): unknown;
	saveLocalStorage(key: string, value: unknown): void;
}

export interface KiroAskHintStore {
	subscribe: (listener: () => void) => () => void;
	/** The snapshot banners read on render; no storage read. */
	isDismissed: () => boolean;
	/** Got it: hide the line everywhere and remember it on this device. */
	dismiss: () => void;
	/** A `storage` event from another document of the same origin. */
	onStorage: (key: string | null) => void;
}

export function createKiroAskHintStore(port: LocalStoragePort): KiroAskHintStore {
	let dismissed = port.loadLocalStorage(KIRO_ASK_HINT_KEY) === true;
	const listeners = new Set<() => void>();
	const set = (next: boolean) => {
		if (next === dismissed) return;
		dismissed = next;
		for (const listener of [...listeners]) listener();
	};
	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		isDismissed: () => dismissed,
		dismiss: () => {
			if (dismissed) return;
			port.saveLocalStorage(KIRO_ASK_HINT_KEY, true);
			set(true);
		},
		onStorage: (key) => {
			if (key !== null && !key.endsWith(KIRO_ASK_HINT_KEY)) return;
			set(port.loadLocalStorage(KIRO_ASK_HINT_KEY) === true);
		},
	};
}
