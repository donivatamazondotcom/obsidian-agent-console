import { App, Modal } from "obsidian";
import { t } from "../i18n";
import { helperStopLine } from "./ConfirmSessionIntentModal";

/**
 * [[Agent-Spawned Sessions]] §7 One close gate: the confirm shown before
 * closing tabs whose processes have working helpers, when no multi-tab or
 * bulk-close confirm shows (those carry the helper line instead).
 *
 * Same layout and classes as ConfirmCloseModal: h2 title, message, right-
 * aligned buttons, destructive action `mod-warning`, Cancel focused so Enter
 * and Escape both back out. Cancel leaves every tab in place.
 */
export class ConfirmHelperCloseModal extends Modal {
	constructor(
		app: App,
		private readonly workingHelpers: number,
		private readonly where: "tab" | "chats",
		private readonly onConfirm: () => void,
	) {
		super(app);
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("h2", {
			text:
				this.where === "tab"
					? t("modals.helperStop.closeTabTitle")
					: t("modals.helperStop.closeChatsTitle"),
		});

		contentEl.createEl("p", {
			text: helperStopLine(this.workingHelpers, this.where),
			cls: "agent-client-confirm-close-message",
		});

		const buttonContainer = contentEl.createDiv({
			cls: "agent-client-confirm-close-buttons",
		});

		const cancelButton = buttonContainer.createEl("button", {
			text: t("modals.common.cancel"),
		});
		cancelButton.addEventListener("click", () => {
			this.close();
		});

		const closeButton = buttonContainer.createEl("button", {
			text: t("modals.helperStop.closeTabConfirm"),
			cls: "mod-warning",
		});
		closeButton.addEventListener("click", () => {
			this.close();
			this.onConfirm();
		});

		cancelButton.focus();
	}

	onClose() {
		this.contentEl.empty();
	}
}
