/**
 * Electron edit actions for the composer's right-click menu
 * ([[Agent Console Paste and Go]]).
 *
 * Obsidian's own editor menu runs Cut / Copy / Paste / Paste as plain text
 * through the window's webContents, so a paste is a real `paste` event
 * (attachments and undo keep working). Each Obsidian window carries its own
 * `electron` handle, so a popout composer acts on the popout's webContents.
 * Callers fall back to `navigator.clipboard` when these return false/null.
 */

export type EditRole =
	| "cut"
	| "copy"
	| "paste"
	| "pasteAndMatchStyle"
	| "showDefinitionForSelection";

type WebContentsLike = Partial<Record<EditRole, () => void>>;

type WindowWithElectron = Window & {
	electron?: { remote?: { getCurrentWebContents(): WebContentsLike } };
};

/**
 * Run `role` on the webContents of the window that holds the composer.
 * Returns false when that window has no Electron handle or the call fails.
 */
export function runEditRole(win: Window, role: EditRole): boolean {
	try {
		const wc = (win as WindowWithElectron).electron?.remote?.getCurrentWebContents();
		const fn = wc?.[role];
		if (typeof fn !== "function") return false;
		fn.call(wc);
		return true;
	} catch {
		return false;
	}
}

interface ElectronClipboardModule {
	remote?: { clipboard?: { readText(): string } };
}

/**
 * The system clipboard's text through Electron, which needs no document
 * focus (so it works right after a native menu). Null when Electron or its
 * `remote` module is unavailable, or the read throws.
 */
export function readSystemClipboardText(
	load: () => ElectronClipboardModule = loadElectron,
): string | null {
	try {
		const clipboard = load().remote?.clipboard;
		if (typeof clipboard?.readText !== "function") return null;
		const text = clipboard.readText();
		return typeof text === "string" ? text : null;
	} catch {
		return null;
	}
}

function loadElectron(): ElectronClipboardModule {
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is a runtime-only module provided by Obsidian's host environment
	return require("electron") as ElectronClipboardModule;
}
