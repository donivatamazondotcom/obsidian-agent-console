/**
 * The composer's right-click menu ([[Agent Console Paste and Go]]).
 *
 * Replaces Obsidian's built-in text-field menu on the composer, built the way
 * Obsidian's editor menu is: an Obsidian `Menu` (so it follows the user's
 * "Use native menus" setting), a macOS "Look up" item, then Cut / Copy /
 * Paste / Paste as plain text in a `clipboard` section, plus Paste and send
 * in its own section. Enabled states come from `deriveComposerMenuState`;
 * the actions are the caller's.
 */

import { Menu } from "obsidian";
import { t } from "../i18n";
import { registerOpenMenu, showMenuAtEvent } from "../utils/menu-registry";
import type { ComposerMenuState } from "../resolvers/composer-menu";

export interface ComposerMenuHandlers {
	lookUp: () => void;
	cut: () => void;
	copy: () => void;
	paste: () => void;
	pasteAsPlainText: () => void;
	pasteAndSend: () => void;
}

/** The event shape `showMenuAtEvent` reads (a React mouse event fits). */
type MenuEvent = Parameters<typeof showMenuAtEvent>[1];

export function showComposerContextMenu(
	e: MenuEvent,
	state: ComposerMenuState,
	handlers: ComposerMenuHandlers,
): Menu {
	const menu = new Menu();
	registerOpenMenu(menu);
	if (state.lookUpSelection !== null) {
		const selection = state.lookUpSelection;
		menu.addItem((item) =>
			item
				.setSection("title")
				.setTitle(t("chat.composer.menu.lookUp", { selection }))
				.setIcon("lucide-library")
				.onClick(handlers.lookUp),
		);
	}
	menu.addItem((item) =>
		item
			.setSection("clipboard")
			.setTitle(t("chat.composer.menu.cut"))
			.setIcon("lucide-scissors")
			.setDisabled(!state.canCut)
			.onClick(handlers.cut),
	);
	menu.addItem((item) =>
		item
			.setSection("clipboard")
			.setTitle(t("chat.composer.menu.copy"))
			.setIcon("lucide-copy")
			.setDisabled(!state.canCopy)
			.onClick(handlers.copy),
	);
	menu.addItem((item) =>
		item
			.setSection("clipboard")
			.setTitle(t("chat.composer.menu.paste"))
			.setIcon("lucide-clipboard-check")
			.setDisabled(!state.canPaste)
			.onClick(handlers.paste),
	);
	menu.addItem((item) =>
		item
			.setSection("clipboard")
			.setTitle(t("chat.composer.menu.pasteAsPlainText"))
			.setIcon("lucide-clipboard-type")
			.setDisabled(!state.canPaste)
			.onClick(handlers.pasteAsPlainText),
	);
	menu.addItem((item) =>
		item
			.setSection("send")
			.setTitle(t("chat.composer.menu.pasteAndSend"))
			.setIcon("lucide-send")
			.setDisabled(!state.canPasteAndSend)
			.onClick(handlers.pasteAndSend),
	);
	showMenuAtEvent(menu, e);
	return menu;
}
