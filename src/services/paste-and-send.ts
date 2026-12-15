/**
 * Paste and send — the command's clipboard step ([[Agent Console Paste and Go]]).
 *
 * Reads the clipboard and hands non-empty text to `deliver`; otherwise reports
 * the measured fact (no text, or the read was refused). The composer side
 * (insert at the caret, then the Enter action) lives in InputArea.
 */

import { routePasteAndSend } from "../resolvers/paste-and-send";

export type PasteAndSendNoticeKey =
	| "notices.pasteAndSend.noText"
	| "notices.pasteAndSend.readFailed"
	| "notices.pasteAndSend.noView";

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
 * Deliver to the focused chat view. `toFocused` returns null when no view has
 * registered as focused yet (a chat leaf can exist before its view loads), so
 * the user is told the panel isn't loaded rather than nothing happening.
 */
export function deliverToFocusedView(
	toFocused: (action: (view: { pasteAndSend(text: string): void }) => true) => true | null,
	text: string,
	notify: (key: PasteAndSendNoticeKey) => void,
): void {
	const delivered = toFocused((view) => {
		view.pasteAndSend(text);
		return true;
	});
	if (delivered === null) notify("notices.pasteAndSend.noView");
}

/**
 * The chat view's Paste and send entry point. The view's callbacks are built
 * once, so every input is read through a getter at call time: the live tab
 * count, whether the landing shows the first-run card, and the active tab.
 * The zero-tab case never goes through the active-tab getter, because the
 * view keeps the last closed tab's callbacks there.
 */
export function createPasteAndSendRouter(deps: {
	getTabCount: () => number;
	isLandingCardShown: () => boolean;
	getActiveTab: () => { pasteAndSend(text: string): void } | null | undefined;
	requestLanding: (text: string) => void;
	notifySetup: () => void;
}): (text: string) => void {
	return (text) => {
		const route = routePasteAndSend({
			tabCount: deps.getTabCount(),
			landingCardShown: deps.isLandingCardShown(),
		});
		if (route === "tab") deps.getActiveTab()?.pasteAndSend(text);
		else if (route === "setup") deps.notifySetup();
		else deps.requestLanding(text);
	};
}
