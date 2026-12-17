/**
 * IME Enter must not submit a modal's text input (I455).
 *
 * With a Japanese, Chinese or Korean IME, Enter confirms the conversion.
 * Chromium (Obsidian's Electron) fires that keydown with `isComposing: true`
 * and `keyCode: 229`. A modal that submits on every Enter closes before the
 * user has finished typing. The composer (`InputArea`) already ignores Enter
 * while composing; these four modal inputs must do the same. Plain Enter must
 * still submit, so the guard can't pass by disabling Enter altogether.
 *
 * Reproduce-first: on `7eabe70a` every modal submits on the composing Enter.
 * Port of Agent Client `c733eba` (0.13.3), widened to every modal with an
 * Enter-to-submit text input.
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

type Opened = {
	modal: { isOpen: boolean; contentEl: HTMLElement };
	submitted: ReturnType<typeof vi.fn>;
};

const cases: Array<[string, () => Opened]> = [
	[
		"ChangeDirectoryModal (New chat in directory)",
		() => {
			const submitted = vi.fn();
			const modal = new ChangeDirectoryModal({} as App, "/tmp", submitted);
			modal.open();
			return { modal: modal as unknown as Opened["modal"], submitted };
		},
	],
	[
		"RenamePromptModal (rename a quick prompt)",
		() => {
			const submitted = vi.fn();
			const modal = new RenamePromptModal({} as App, "Old", submitted);
			modal.open();
			return { modal: modal as unknown as Opened["modal"], submitted };
		},
	],
	[
		"ChooseQuickPromptFolderModal (quick prompt folder)",
		() => {
			const onResult = vi.fn();
			const modal = new ChooseQuickPromptFolderModal(
				{} as App,
				"Prompts",
				onResult,
			);
			modal.open();
			// onResult(null) means cancel; only a string result is a submit.
			const submitted = vi.fn();
			onResult.mockImplementation((v: string | null) => {
				if (v !== null) submitted(v);
			});
			return { modal: modal as unknown as Opened["modal"], submitted };
		},
	],
	[
		"EditTitleModal (rename tab / session title)",
		() => {
			const submitted = vi.fn();
			const modal = new EditTitleModal({} as App, "Old", submitted);
			modal.open();
			return { modal: modal as unknown as Opened["modal"], submitted };
		},
	],
];

function typeAndPress(
	modal: Opened["modal"],
	value: string,
	init: KeyboardEventInit,
): KeyboardEvent {
	const input = modal.contentEl.querySelector("input")!;
	input.value = value;
	const ev = new KeyboardEvent("keydown", {
		key: "Enter",
		bubbles: true,
		cancelable: true,
		...init,
	});
	input.dispatchEvent(ev);
	return ev;
}

describe.each(cases)("%s – IME Enter (I455)", (_name, openModal) => {
	it("does not submit or close on the Enter that confirms an IME conversion", () => {
		const { modal, submitted } = openModal();
		const ev = typeAndPress(modal, "日本語", {
			isComposing: true,
			keyCode: 229,
		});
		expect(submitted).not.toHaveBeenCalled();
		expect(modal.isOpen).toBe(true);
		// The IME owns this Enter; the modal must not swallow it.
		expect(ev.defaultPrevented).toBe(false);
	});

	it("still submits on a plain Enter after composition ends", () => {
		const { modal, submitted } = openModal();
		typeAndPress(modal, "日本語", { isComposing: false });
		expect(submitted).toHaveBeenCalledWith("日本語");
		expect(modal.isOpen).toBe(false);
	});
});
