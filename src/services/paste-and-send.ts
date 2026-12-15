/**
 * Paste and send — the clipboard step ([[Agent Console Paste and Go]]).
 *
 * Reads the clipboard and hands non-empty text to `deliver`; otherwise reports
 * the measured fact (no text, or the read was refused). The composer side
 * (insert at the paste point, then the Enter action) lives in InputArea.
 */

export type PasteAndSendNoticeKey =
	| "notices.pasteAndSend.noText"
	| "notices.pasteAndSend.readFailed";

export interface PasteAndSendDeps {
	readClipboard: () => Promise<string>;
	deliver: (text: string) => void;
	notify: (key: PasteAndSendNoticeKey) => void;
}

export async function runPasteAndSend(deps: PasteAndSendDeps): Promise<void> {
	let text: string;
	try {
		text = await deps.readClipboard();
	} catch {
		deps.notify("notices.pasteAndSend.readFailed");
		return;
	}
	if (typeof text !== "string" || text.trim() === "") {
		deps.notify("notices.pasteAndSend.noText");
		return;
	}
	deps.deliver(text);
}

/**
 * The clipboard read Paste and send uses: the system clipboard through
 * Electron (no document-focus requirement, so it works after a native menu),
 * else the window's `navigator.clipboard`, which rejects from an unfocused
 * document.
 */
export function createClipboardReader(deps: {
	readSystem: () => string | null;
	readNavigator: () => Promise<string>;
}): () => Promise<string> {
	return async () => {
		const text = deps.readSystem();
		if (text !== null) return text;
		return deps.readNavigator();
	};
}
