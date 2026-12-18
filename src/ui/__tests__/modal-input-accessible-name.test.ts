/**
 * Modal text inputs must have an accessible name (I468).
 *
 * Four modals put a bare text input under a title. Without a label a screen
 * reader announces it as "edit text" with no name. The input's name must be
 * the modal's visible title, so what is heard matches what is seen. It is
 * tied with aria-labelledby, because Obsidian shows an aria-label as a hover
 * tooltip. The path and folder inputs also turn off spellcheck and
 * autocomplete, because a path is not prose.
 *
 * Reproduce-first: on 628c204d no input has a name.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("obsidian", () => {
	type El = HTMLElement & {
		empty: () => void;
		addClass: (c: string) => void;
		setText: (t: string) => void;
	};
	function el(): El {
		const e = document.createElement("div") as El;
		e.empty = function (this: HTMLElement) {
			this.replaceChildren();
		};
		e.addClass = function (this: HTMLElement, c: string) {
			this.classList.add(c);
		};
		e.setText = function (this: HTMLElement, t: string) {
			this.textContent = t;
		};
		return e;
	}
	class Modal {
		app: unknown;
		contentEl = el();
		modalEl = el();
		titleEl = el();
		isOpen = false;
		constructor(app: unknown) {
			this.app = app;
		}
		open() {
			this.isOpen = true;
			(this as unknown as { onOpen: () => void }).onOpen();
		}
		close() {
			this.isOpen = false;
			(this as unknown as { onClose: () => void }).onClose();
		}
	}
	class AbstractInputSuggest {
		constructor(_app: unknown, _input: HTMLInputElement) {}
	}
	class Notice {}
	return {
		Modal,
		AbstractInputSuggest,
		Notice,
		App: class {},
		setIcon: vi.fn(),
		setTooltip: vi.fn(),
	};
});

import type { App } from "obsidian";
import { ChangeDirectoryModal } from "../ChangeDirectoryModal";
import { RenamePromptModal } from "../RenamePromptModal";
import { ChooseQuickPromptFolderModal } from "../ChooseQuickPromptFolderModal";
import { EditTitleModal } from "../SessionHistoryModal";

type OpenedModal = {
	contentEl: HTMLElement;
	titleEl: HTMLElement;
};

/** [name, open, takes a path (no spellcheck/autocomplete)] */
const cases: Array<[string, () => OpenedModal, boolean]> = [
	[
		"ChangeDirectoryModal (New chat in directory)",
		() => {
			const m = new ChangeDirectoryModal({} as App, "/tmp", vi.fn());
			m.open();
			return m as unknown as OpenedModal;
		},
		true,
	],
	[
		"RenamePromptModal (rename a quick prompt)",
		() => {
			const m = new RenamePromptModal({} as App, "Old", vi.fn());
			m.open();
			return m as unknown as OpenedModal;
		},
		false,
	],
	[
		"ChooseQuickPromptFolderModal (quick prompt folder)",
		() => {
			const m = new ChooseQuickPromptFolderModal({} as App, "Prompts", vi.fn());
			m.open();
			return m as unknown as OpenedModal;
		},
		true,
	],
	[
		"EditTitleModal (rename tab / session title)",
		() => {
			const m = new EditTitleModal({} as App, "Old", vi.fn());
			m.open();
			return m as unknown as OpenedModal;
		},
		false,
	],
];

/** Resolve an id inside the modal (the fakes are not attached to document). */
function findById(modal: OpenedModal, id: string): HTMLElement | null {
	if (modal.titleEl.id === id) return modal.titleEl;
	return modal.contentEl.querySelector<HTMLElement>(`[id="${id}"]`);
}

/** The title the user sees: the modal's titleEl, or the h2 in its content. */
function visibleTitle(modal: OpenedModal): HTMLElement | null {
	if (modal.titleEl.textContent?.trim()) return modal.titleEl;
	return modal.contentEl.querySelector("h2");
}

describe.each(cases)("%s – accessible name (I468)", (_name, open, isPath) => {
	it("names the text input by the modal's visible title", () => {
		const modal = open();
		const input = modal.contentEl.querySelector("input")!;
		const title = visibleTitle(modal);
		expect(title?.textContent?.trim()).toBeTruthy();
		const id = input.getAttribute("aria-labelledby");
		expect(id).toBeTruthy();
		// The name a screen reader reads is the title the user sees.
		expect(findById(modal, id!)).toBe(title);
	});

	it("does not use aria-label, which Obsidian shows as a hover tooltip", () => {
		const input = open().contentEl.querySelector("input")!;
		expect(input.hasAttribute("aria-label")).toBe(false);
	});

	it(
		isPath
			? "turns off spellcheck and autocomplete on the path input"
			: "leaves spellcheck alone on the prose input",
		() => {
			const input = open().contentEl.querySelector("input")!;
			if (isPath) {
				expect(input.getAttribute("spellcheck")).toBe("false");
				expect(input.getAttribute("autocomplete")).toBe("off");
			} else {
				expect(input.hasAttribute("spellcheck")).toBe(false);
			}
		},
	);
});

describe("heading ids (I468)", () => {
	it("are unique across modals opened in one session", () => {
		const ids = cases.flatMap(([, open]) => [open(), open()]).map((m) =>
			m.contentEl.querySelector("input")!.getAttribute("aria-labelledby"),
		);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
