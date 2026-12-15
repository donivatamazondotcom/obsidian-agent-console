import { App, Modal } from "obsidian";
import { t } from "../i18n";
import type { BulkCloseKind } from "../resolvers/bulk-close-targets";

/** What the bulk-close confirmation shows, computed at click time. */
export interface BulkCloseSummary {
	/** Tabs the action closes (never-used tabs included). */
	count: number;
	/** Label of the tab the user right-clicked (the one kept). */
	label: string;
	kind: BulkCloseKind;
	/** The rail reads "below" where the strip reads "to the right". */
	orientation: "horizontal" | "vertical";
	/** How many can come back with one Reopen closed session tab. */
	reopenable: number;
}

/**
 * Confirmation shown before Close others / Close to the right (Close below)
 * closes 2 or more chats, so one mis-click can't close a whole panel.
 *
 * Same layout and classes as ConfirmCloseModal: h2 title, message, muted
 * hint, right-aligned buttons, destructive action `mod-warning`, Cancel
 * focused so Enter and Escape both back out.
 *
 * See [[Confirm Bulk Tab Close and Group Reopen]] §1.
 */
export class ConfirmBulkCloseModal extends Modal {
	private gone = false;

	constructor(
		app: App,
		private readonly summary: BulkCloseSummary,
		private readonly onConfirm: () => void,
	) {
		super(app);
	}

	/** True once the modal has closed (by any path). */
	isGone(): boolean {
		return this.gone;
	}

	onOpen() {
		const { contentEl } = this;
		const { count, label, kind, orientation, reopenable } = this.summary;
		contentEl.empty();

		contentEl.createEl("h2", {
			text: t("modals.confirmBulkClose.title", { count }),
		});

		const bodyKey =
			kind === "others"
				? "modals.confirmBulkClose.bodyOthers"
				: orientation === "vertical"
					? "modals.confirmBulkClose.bodyBelow"
					: "modals.confirmBulkClose.bodyRight";
		contentEl.createEl("p", {
			text: t(bodyKey, { count, label }),
			cls: "agent-client-confirm-close-message",
		});

		contentEl.createEl("p", {
			text:
				reopenable > 0
					? t("modals.confirmBulkClose.hintReopenable", { reopenable })
					: t("modals.confirmBulkClose.hintHistoryOnly"),
			cls: "agent-client-confirm-close-warning",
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
			text: t("modals.confirmBulkClose.confirm", { count }),
			cls: "mod-warning",
		});
		closeButton.addEventListener("click", () => {
			this.close();
			this.onConfirm();
		});

		// Cancel is the safe default — focus it so Enter/Escape both back out.
		cancelButton.focus();
	}

	onClose() {
		this.gone = true;
		this.contentEl.empty();
	}
}
