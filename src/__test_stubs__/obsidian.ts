/**
 * Minimal `obsidian` module stub for unit tests.
 *
 * The real `obsidian` package on npm is types-only (`"main": ""`); the
 * runtime is provided by Obsidian itself. Tests that import from
 * `obsidian` get this stub via the alias in `vitest.config.ts`.
 *
 * Add new exports here as new test files require them. Each export should
 * be the smallest viable stub — just enough for the source file under test
 * to instantiate / render without throwing.
 *
 * Tests that exercise specific Obsidian API surfaces should `vi.mock("obsidian", ...)`
 * within the test file to override these defaults with assertions.
 */

import { vi } from "vitest";

export class TAbstractFile {
	path = "";
}

export class TFile extends TAbstractFile {
	basename = "";
	extension = "md";
	stat = { ctime: 0, mtime: 0, size: 0 };
}

export const setIcon = vi.fn();

// Minimal prepareFuzzySearch stub: substring match, score = -len (shorter
// labels rank higher), one match range over the substring (the real search
// returns the matched character ranges). Mirrors the real signature
// `(query) => (text) => SearchResult | null`.
export const prepareFuzzySearch = (query: string) => (text: string) => {
	const at = text.toLowerCase().indexOf(query.toLowerCase());
	return at >= 0
		? { score: -text.length, matches: [[at, at + query.length]] as Array<[number, number]> }
		: null;
};

/**
 * Mirrors the real `setTooltip`, which is implemented by setting **aria-label**
 * and nothing else (verified against the running app 2026-08-25). A no-op stub
 * here is what let the label-in-name regression class (A2UI-I08 / I199) pass
 * unit tests: tooltip text never reached the DOM, so no test could assert the
 * accessible name it produces. Still a vi.fn, so existing
 * `toHaveBeenCalledWith` assertions keep working.
 */
export const setTooltip = vi.fn((el: HTMLElement, tooltip: string) => {
	el.setAttribute("aria-label", tooltip);
});

/** Obsidian's linktext → linkpath: the file part before any `#` subpath. */
export const getLinkpath = (linktext: string): string => {
	const hash = linktext.indexOf("#");
	return hash === -1 ? linktext : linktext.slice(0, hash);
};

export const MarkdownRenderer = {
	render: vi.fn(),
	renderMarkdown: vi.fn(),
};

export class Component {
	load() {}
	unload() {}
	registerEvent() {}
	registerDomEvent() {}
	addChild() {}
	removeChild() {}
}

export class Modal {
	open() {}
	close() {}
}

export class App {
	scope = new Scope();
	keymap = {
		pushScope: vi.fn(),
		popScope: vi.fn(),
	};
}

type ScopeHandler = (evt: KeyboardEvent, ctx: unknown) => unknown;
interface ScopeEntry {
	modifiers: string[];
	key: string | null;
	func: ScopeHandler;
}

function modifiersOf(evt: KeyboardEvent): string[] {
	const m: string[] = [];
	if (evt.metaKey || evt.ctrlKey) m.push("Mod");
	if (evt.shiftKey) m.push("Shift");
	if (evt.altKey) m.push("Alt");
	return m;
}

export class Scope {
	keys: ScopeEntry[] = [];
	register(
		modifiers: string[],
		key: string | null,
		func: unknown,
	): unknown {
		const entry: ScopeEntry = {
			modifiers: modifiers ?? [],
			key,
			func: func as ScopeHandler,
		};
		this.keys.push(entry);
		return entry;
	}
	unregister(entry: unknown): void {
		this.keys = this.keys.filter((k) => k !== entry);
	}
	/**
	 * Test helper mirroring Obsidian's keymap: the FIRST handler whose
	 * modifiers and key match runs; returning false prevents the default.
	 */
	handleKey(evt: KeyboardEvent): boolean {
		const mods = modifiersOf(evt).sort().join(",");
		for (const k of this.keys) {
			if ([...k.modifiers].sort().join(",") !== mods) continue;
			if (k.key !== null && k.key.toLowerCase() !== evt.key.toLowerCase())
				continue;
			const r = k.func(evt, { modifiers: mods, key: evt.key });
			if (r === false) evt.preventDefault();
			return true;
		}
		return false;
	}
}

/**
 * Mirrors Obsidian's `renderMatches`: the text with each matched range in a
 * `span.suggestion-highlight`.
 */
export function renderMatches(
	el: HTMLElement | DocumentFragment,
	text: string,
	matches: Array<[number, number]> | null,
	offset = 0,
): void {
	const doc = (el as Node).ownerDocument ?? activeDocument;
	let pos = 0;
	for (const [rs, re] of matches ?? []) {
		const s = rs + offset;
		const e = re + offset;
		if (s > pos) el.appendChild(doc.createTextNode(text.slice(pos, s)));
		const span = doc.createElement("span");
		span.className = "suggestion-highlight";
		span.textContent = text.slice(s, e);
		el.appendChild(span);
		pos = e;
	}
	if (pos < text.length) el.appendChild(doc.createTextNode(text.slice(pos)));
}

/** Recorded menu item for {@link Menu}. */
export interface FakeMenuItem {
	title: string;
	icon?: string;
	checked?: boolean;
	disabled?: boolean;
	section?: string;
	click?: (evt: unknown) => void;
}

/**
 * Minimal `Menu`: records items and how it was shown. `hide()` runs the
 * single `onHide` callback, as Obsidian does.
 */
export class Menu {
	static instances: Menu[] = [];
	items: Array<FakeMenuItem | "separator"> = [];
	shownAt: { x: number; y: number } | null = null;
	shownDoc: Document | null = null;
	shown = false;
	private hideCb: (() => void) | null = null;
	constructor() {
		Menu.instances.push(this);
	}
	addItem(cb: (item: unknown) => void): this {
		const rec: FakeMenuItem = { title: "" };
		const api = {
			setTitle(t: string | DocumentFragment) {
				rec.title = typeof t === "string" ? t : (t.textContent ?? "");
				return api;
			},
			setIcon(i: string) {
				rec.icon = i;
				return api;
			},
			setChecked(c: boolean) {
				rec.checked = c;
				return api;
			},
			setDisabled(d: boolean) {
				rec.disabled = d;
				return api;
			},
			setSection(section: string) {
				rec.section = section;
				return api;
			},
			onClick(fn: (evt: unknown) => void) {
				rec.click = fn;
				return api;
			},
		};
		cb(api);
		this.items.push(rec);
		return this;
	}
	addSeparator(): this {
		this.items.push("separator");
		return this;
	}
	setUseNativeMenu(_v: boolean): this {
		return this;
	}
	setNoIcon(): this {
		return this;
	}
	onHide(cb: () => void): void {
		this.hideCb = cb;
	}
	showAtPosition(pos: { x: number; y: number }, doc?: Document): this {
		this.shown = true;
		this.shownAt = pos;
		this.shownDoc = doc ?? null;
		return this;
	}
	showAtMouseEvent(evt: MouseEvent): this {
		this.shown = true;
		this.shownAt = { x: evt.clientX, y: evt.clientY };
		return this;
	}
	hide(): this {
		if (!this.shown) return this;
		this.shown = false;
		this.hideCb?.();
		return this;
	}
}

interface FakeChooser<T> {
	selectedItem: number;
	values: T[] | null;
	suggestions: HTMLElement[];
	setSelectedItem(index: number, evt?: unknown): void;
}

/**
 * `SuggestModal` fake that copies the bundle behaviors the tab list relies on
 * (probed on Obsidian 1.15.1):
 *  - every rebuild (open, an `input` event) resets the selection to row 0;
 *  - Enter is handled on the modal's scope wherever focus is, calling
 *    `selectSuggestion` with the selected row, and is skipped (blocked) when
 *    there are no rows;
 *  - `limit` cuts the list;
 *  - `chooser.setSelectedItem` wraps an out-of-range index (n → row 0);
 *  - the default `selectSuggestion` closes, then calls `onChooseSuggestion`.
 * Key events reach the scope through a document keydown listener while open.
 */
export class SuggestModal<T> {
	app: App;
	scope = new Scope();
	limit = 100;
	emptyStateText = "No results found.";
	containerEl: HTMLElement;
	modalEl: HTMLElement;
	inputEl: HTMLInputElement;
	resultContainerEl: HTMLElement;
	chooser: FakeChooser<T>;
	isOpen = false;
	private keyListener = (evt: KeyboardEvent) => {
		if (!evt.defaultPrevented) this.scope.handleKey(evt);
	};

	constructor(app: App) {
		this.app = app;
		const doc = activeDocument;
		this.containerEl = createDiv();
		this.containerEl.className = "modal-container mod-dim";
		const bg = createDiv();
		bg.className = "modal-bg";
		this.containerEl.appendChild(bg);
		this.modalEl = createDiv();
		this.modalEl.className = "prompt";
		this.containerEl.appendChild(this.modalEl);
		const inputContainer = createDiv();
		inputContainer.className = "prompt-input-container";
		this.inputEl = doc.createElement("input");
		this.inputEl.className = "prompt-input";
		inputContainer.appendChild(this.inputEl);
		const clear = createDiv();
		clear.className = "search-input-clear-button";
		inputContainer.appendChild(clear);
		const cta = createDiv();
		cta.className = "prompt-input-cta";
		inputContainer.appendChild(cta);
		this.modalEl.appendChild(inputContainer);
		this.resultContainerEl = createDiv();
		this.resultContainerEl.className = "prompt-results";
		this.modalEl.appendChild(this.resultContainerEl);

		const chooser: FakeChooser<T> = {
			selectedItem: 0,
			values: null,
			suggestions: [],
			setSelectedItem: (index: number) => {
				const n = chooser.suggestions.length;
				if (n === 0) return;
				const i = ((index % n) + n) % n;
				chooser.suggestions[chooser.selectedItem]?.classList.remove(
					"is-selected",
				);
				chooser.selectedItem = i;
				chooser.suggestions[i]?.classList.add("is-selected");
			},
		};
		this.chooser = chooser;

		this.inputEl.addEventListener("input", () => this.updateSuggestions());
		this.scope.register([], "ArrowDown", () => {
			chooser.setSelectedItem(chooser.selectedItem + 1);
			return false;
		});
		this.scope.register([], "ArrowUp", () => {
			chooser.setSelectedItem(chooser.selectedItem - 1);
			return false;
		});
		this.scope.register([], "Enter", (evt: KeyboardEvent) => {
			const values = chooser.values;
			if (values && values.length > 0) {
				this.selectSuggestion(values[chooser.selectedItem], evt);
			}
			return false;
		});
		this.scope.register([], "Escape", () => {
			this.close();
			return false;
		});
	}

	setPlaceholder(placeholder: string): void {
		this.inputEl.placeholder = placeholder;
	}
	getSuggestions(_query: string): T[] | Promise<T[]> {
		return [];
	}
	renderSuggestion(_value: T, _el: HTMLElement): void {}
	onChooseSuggestion(_item: T, _evt: MouseEvent | KeyboardEvent): void {}
	onNoSuggestion(): void {}

	selectSuggestion(value: T, evt: MouseEvent | KeyboardEvent): void {
		this.close();
		this.onChooseSuggestion(value, evt);
	}

	/** Rebuild the rows from the current query; selection resets to row 0. */
	updateSuggestions(): void {
		const result = this.getSuggestions(this.inputEl.value);
		if (result instanceof Promise) {
			throw new Error("SuggestModal fake: async getSuggestions unsupported");
		}
		const values = result.slice(0, this.limit);
		this.resultContainerEl.replaceChildren();
		this.chooser.values = values;
		this.chooser.suggestions = [];
		this.chooser.selectedItem = 0;
		if (values.length === 0) {
			const empty = createDiv();
			empty.className = "suggestion-empty";
			empty.textContent = this.emptyStateText;
			this.resultContainerEl.appendChild(empty);
			this.onNoSuggestion();
			return;
		}
		values.forEach((value, i) => {
			const el = createDiv();
			el.className = "suggestion-item";
			this.renderSuggestion(value, el);
			el.addEventListener("click", (evt) => this.selectSuggestion(value, evt));
			el.addEventListener("mousemove", () => this.chooser.setSelectedItem(i));
			this.resultContainerEl.appendChild(el);
			this.chooser.suggestions.push(el);
		});
		this.chooser.setSelectedItem(0);
	}

	open(): void {
		activeDocument.body.appendChild(this.containerEl);
		this.isOpen = true;
		activeDocument.addEventListener("keydown", this.keyListener);
		this.onOpen();
		this.inputEl.focus();
	}
	close(): void {
		if (!this.isOpen) return;
		this.isOpen = false;
		activeDocument.removeEventListener("keydown", this.keyListener);
		this.containerEl.remove();
		this.onClose();
	}
	onOpen(): void {
		this.updateSuggestions();
	}
	onClose(): void {}
}

export class FuzzySuggestModal<T> {
	app: App;
	scope = new Scope();
	constructor(app: App) {
		this.app = app;
	}
	setPlaceholder(_placeholder: string): void {}
	getItems(): T[] {
		return [];
	}
	getItemText(_item: T): string {
		return "";
	}
	onChooseItem(_item: T, _evt?: MouseEvent | KeyboardEvent): void {}
	open() {}
	close() {}
}

function makeNoticeEl(): {
	classes: Set<string>;
	listeners: Array<() => void>;
	addClass: (cls: string) => void;
	addEventListener: (type: string, fn: () => void) => void;
} {
	const classes = new Set<string>();
	const listeners: Array<() => void> = [];
	return {
		classes,
		listeners,
		addClass: (cls) => {
			classes.add(cls);
		},
		addEventListener: (_type, fn) => {
			listeners.push(fn);
		},
	};
}

export class Notice {
	/** Messages/fragments passed to the constructor, for test assertions. */
	static instances: Notice[] = [];
	message: string | DocumentFragment;
	duration: number | undefined;
	hidden = false;
	/**
	 * Minimal stand-in for Obsidian's Notice element: records added classes
	 * and click listeners, which is all callers use.
	 */
	containerEl = makeNoticeEl();
	constructor(message: string | DocumentFragment, duration?: number) {
		this.message = message;
		this.duration = duration;
		Notice.instances.push(this);
	}
	hide(): void {
		this.hidden = true;
	}
}

export const Platform = {
	isMobile: false,
	isDesktop: true,
};

export const Keymap = {
	/** Mirrors Obsidian: ⌘/⌃ or a middle-click → a pane type ("tab"); else false. */
	isModEvent(evt?: MouseEvent | KeyboardEvent | null): string | boolean {
		if (!evt) return false;
		const middleClick = (evt as MouseEvent).button === 1;
		return evt.metaKey || evt.ctrlKey || middleClick ? "tab" : false;
	},
};

export class FileSystemAdapter {
	getBasePath() {
		return "";
	}
}

export function getLanguage(): string {
	return "en";
}

/**
 * Minimal `getFrontMatterInfo` (I494): a leading `---` line, then the block up
 * to the next line that is exactly `---`. Tests that pin the fence rule inject
 * their own.
 */
export function getFrontMatterInfo(content: string): {
	exists: boolean;
	frontmatter: string;
	from: number;
	to: number;
	contentStart: number;
} {
	const none = { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
	const open = /^---\r?\n/.exec(content);
	if (!open) return none;
	const from = open[0].length;
	const close = /(^|\r?\n)---(\r?\n|$)/.exec(content.slice(from));
	if (!close) return none;
	const to = from + close.index + close[1].length;
	return {
		exists: true,
		frontmatter: content.slice(from, to),
		from,
		to,
		contentStart: from + close.index + close[0].length,
	};
}

/**
 * Minimal `parseYaml` (I494): flat `key: value` lines, with `true`/`false` as
 * booleans, numbers as numbers and `[]` as an empty list. Enough for prompt
 * frontmatter in unit tests; not a YAML parser.
 */
export function parseYaml(text: string): unknown {
	const out: Record<string, unknown> = {};
	for (const line of text.split(/\r?\n/)) {
		const m = /^([^:#][^:]*):\s*(.*)$/.exec(line);
		if (!m) continue;
		const raw = m[2].trim();
		let value: unknown = raw;
		if (raw === "true") value = true;
		else if (raw === "false") value = false;
		else if (raw === "[]") value = [];
		else if (raw !== "" && !Number.isNaN(Number(raw))) value = Number(raw);
		out[m[1].trim()] = value;
	}
	return out;
}
