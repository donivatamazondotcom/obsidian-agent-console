import { App, Modal } from "obsidian";
import { t } from "../i18n";
import { labelInputByHeading } from "../utils/label-by-heading";

/**
 * Rename a quick prompt's display label (slice 5 chip context menu → Rename).
 *
 * Relabels the PILL only: the caller writes the note's `label:` frontmatter, so
 * the filename — and the prompt's filename-derived `id` — stay put (Obsidian
 * owns file renames). Prefilled with the current label; Enter or the Rename
 * button submits, Cancel (or Escape) dismisses. Whether the submission is a
 * real change (vs an empty / unchanged no-op) is decided by the caller via
 * `normalizeRenameLabel`.
 *
 * Layout (QP-I24): a narrower modal (`.agent-client-rename-prompt-modal`) with
 * a title, full-width input, then a standard `modal-button-container` row
 * (Cancel + Rename) — no right-aligned `Setting` rows leaving empty gutters.
 *
 * See [[Agent Console Quick Prompts UX Refinement]] § Slice 5 — Chip context menu.
 */
export class RenamePromptModal extends Modal {
	private inputEl!: HTMLInputElement;

	constructor(
		app: App,
		private currentLabel: string,
		private onSubmit: (raw: string) => void | Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		modalEl.addClass("agent-client-rename-prompt-modal");
		this.titleEl.setText(t("modals.renamePrompt.title"));

		this.inputEl = contentEl.createEl("input", {
			type: "text",
			cls: "agent-client-rename-prompt-input",
		});
		labelInputByHeading(this.inputEl, this.titleEl);
		this.inputEl.value = this.currentLabel;
		// Enter submits, except while an IME is composing: there Enter confirms
		// the conversion (I455, as InputArea and Agent Client c733eba do).
		this.inputEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.submit();
			}
		});

		const buttons = contentEl.createDiv({ cls: "modal-button-container" });
		const cancel = buttons.createEl("button", { text: t("modals.common.cancel") });
		cancel.addEventListener("click", () => {
			this.close();
		});
		const rename = buttons.createEl("button", {
			text: t("modals.renamePrompt.confirm"),
			cls: "mod-cta",
		});
		rename.addEventListener("click", () => {
			this.submit();
		});

		// Focus + select so the user can overtype immediately.
		window.setTimeout(() => {
			this.inputEl.focus();
			this.inputEl.select();
		}, 0);
	}

	private submit(): void {
		const raw = this.inputEl.value;
		this.close();
		void this.onSubmit(raw);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
