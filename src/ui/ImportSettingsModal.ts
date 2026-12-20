/**
 * Modal for importing settings from another agent plugin (e.g. Agent Client).
 *
 * Detects the first available import source, previews what would be imported
 * (agent definitions, default agent, custom-agent count, per-key status), and
 * — on confirm — applies the importable slice via the injected onImport
 * callback. Side-effect free until the user clicks Import. Fail-soft: any
 * detection/preview error renders the empty state rather than throwing.
 *
 * See [[Agent Console Settings Migration]].
 */

import { Modal, App, Notice } from "obsidian";
import type { AgentClientPluginSettings } from "../plugin";
import type {
	ImportAgentPreview,
	ImportPreview,
	ImportSource,
} from "../services/import/ImportSource";
import { firstDetectedSource } from "../services/import/registry";
import { t } from "../i18n";

export class ImportSettingsModal extends Modal {
	private sources: ImportSource[];
	private onImport: (
		slice: Partial<AgentClientPluginSettings>,
	) => Promise<void>;

	constructor(
		app: App,
		sources: ImportSource[],
		onImport: (slice: Partial<AgentClientPluginSettings>) => Promise<void>,
	) {
		super(app);
		this.sources = sources;
		this.onImport = onImport;
	}

	onOpen() {
		this.renderHeading();
		this.contentEl.createEl("p", {
			text: t("modals.importSettings.searching"),
		});
		void this.load();
	}

	private renderHeading() {
		this.contentEl.empty();
		this.contentEl.createEl("h2", { text: t("modals.importSettings.title") });
	}

	private async load() {
		let source: ImportSource | null = null;
		let preview: ImportPreview | null = null;
		try {
			source = await firstDetectedSource(this.sources);
			preview = source ? await source.preview() : null;
		} catch {
			// Fail soft — render the empty state below.
			source = null;
			preview = null;
		}
		this.renderHeading();
		if (!source || !preview) {
			this.renderEmpty();
			return;
		}
		this.renderPreview(source, preview);
	}

	private renderEmpty() {
		this.contentEl.createEl("p", {
			text: t("modals.importSettings.noneFound"),
		});
		const buttons = this.contentEl.createDiv({
			cls: "agent-client-import-buttons",
		});
		buttons
			.createEl("button", { text: t("modals.common.close") })
			.addEventListener("click", () => this.close());
	}

	private renderPreview(source: ImportSource, preview: ImportPreview) {
		this.contentEl.createEl("p", {
			text: t("modals.importSettings.found", { source: source.displayName }),
		});

		// I495: only agents the source set something for are listed; with none,
		// render no list rather than an empty one.
		let relinkCount = 0;
		const list =
			preview.agents.length > 0
				? this.contentEl.createEl("ul", {
						cls: "agent-client-import-agents",
					})
				: null;
		for (const agent of preview.agents) {
			if (agent.keyStatus === "needs-relink") relinkCount += 1;
			if (!list) continue;
			const li = list.createEl("li");
			li.createSpan({
				text: agent.displayName,
				cls: "agent-client-import-agent-name",
			});
			li.createSpan({
				text: ` — ${agent.command || t("modals.importSettings.defaultCommand")}`,
			});
			const statusLabel = this.keyStatusLabel(agent.keyStatus);
			if (statusLabel) {
				li.createSpan({
					text: ` · ${statusLabel}`,
					cls: "agent-client-import-key-status",
				});
			}
		}

		const meta =
			preview.customAgentCount > 0
				? t("modals.importSettings.defaultAgentWithCustom", { agent: preview.defaultAgentId, count: preview.customAgentCount })
				: t("modals.importSettings.defaultAgent", { agent: preview.defaultAgentId });
		this.contentEl.createEl("p", { text: meta });

		if (relinkCount > 0) {
			this.contentEl.createEl("p", {
				cls: "agent-client-import-relink",
				text: t("modals.importSettings.relinkWarning", { count: relinkCount }),
			});
		}

		const buttons = this.contentEl.createDiv({
			cls: "agent-client-import-buttons",
		});
		buttons
			.createEl("button", { text: t("modals.common.cancel") })
			.addEventListener("click", () => this.close());
		const importBtn = buttons.createEl("button", {
			text: t("modals.importSettings.confirm"),
			cls: "mod-cta",
		});
		importBtn.addEventListener("click", () => {
			void this.doImport(source, preview, importBtn, relinkCount);
		});
	}

	private async doImport(
		source: ImportSource,
		preview: ImportPreview,
		importBtn: HTMLButtonElement,
		relinkCount: number,
	) {
		importBtn.disabled = true;
		try {
			const slice = await source.apply(preview);
			await this.onImport(slice);
			const relinkMsg =
				relinkCount > 0
					? t("notices.settingsImportedRelink", { count: relinkCount })
					: "";
			new Notice(
				t("notices.settingsImported", { source: source.displayName, relinkMsg }),
			);
			this.close();
		} catch (error) {
			new Notice(
				t("notices.settingsImportFailed", { error: error instanceof Error ? error.message : t("notices.unknownError") }),
			);
			importBtn.disabled = false;
		}
	}

	private keyStatusLabel(status: ImportAgentPreview["keyStatus"]): string {
		switch (status) {
			case "by-reference":
				return t("modals.importSettings.keyPorted");
			case "will-migrate-plaintext":
				return t("modals.importSettings.keyMigrated");
			case "needs-relink":
				return t("modals.importSettings.needsRelink");
			default:
				return "";
		}
	}

	onClose() {
		this.contentEl.empty();
	}
}
