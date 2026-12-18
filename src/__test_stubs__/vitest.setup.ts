/**
 * Vitest global setup — shims the Obsidian-provided browser globals that
 * jsdom does not supply.
 *
 * Obsidian augments the runtime environment with:
 *  - `activeDocument` / `activeWindow`: the document/window of the currently
 *    active (possibly popped-out) window. In the single-window jsdom test
 *    environment they alias the test document/window.
 *  - `HTMLElement.prototype.setCssProps`: an inline-style writer jsdom lacks.
 *    Shimmed to `setProperty` so `el.style.<prop>` reads stay consistent with
 *    the write, matching Obsidian's behavior.
 *
 * Production resolves all of these via Obsidian itself; only tests need them.
 * Uses `window` (not `globalThis`) per obsidianmd/no-global-this — under the
 * jsdom environment `window` is the global object.
 */

type ObsidianTestGlobals = {
	activeDocument: Document;
	activeWindow: Window;
};

const testGlobals = window as unknown as ObsidianTestGlobals;
testGlobals.activeDocument = window.document;
testGlobals.activeWindow = window;

// `Node.prototype.instanceOf`: Obsidian's cross-window `instanceof`. A node
// from a popout window belongs to that window's realm, so a plain
// `instanceof` against this window's constructor is false. Mirror Obsidian:
// check the node's own window's constructor of the same name too.
type InstanceOfType<T> = { new (...data: never[]): T };
if (typeof Node !== "undefined" && typeof Node.prototype.instanceOf !== "function") {
	Node.prototype.instanceOf = function <T>(this: Node, type: InstanceOfType<T>): this is T {
		if (this instanceof type) return true;
		const view = (this.ownerDocument ?? (this as unknown as Document)).defaultView as
			| (Window & Record<string, unknown>)
			| null;
		const local = view?.[type.name];
		return typeof local === "function" && this instanceof (local as InstanceOfType<T>);
	};
}

if (
	typeof HTMLElement !== "undefined" &&
	typeof HTMLElement.prototype.setCssProps !== "function"
) {
	HTMLElement.prototype.setCssProps = function (
		this: HTMLElement,
		props: Record<string, string>,
	): void {
		for (const key of Object.keys(props)) {
			this.style.setProperty(key, props[key]);
		}
	};
}

/**
 * Obsidian's DOM-creation helpers (`createDiv`, `createEl`, `createFragment`
 * globals plus `HTMLElement.prototype.createDiv`/`createEl`). Minimal shims
 * matching the DomElementInfo subset the plugin uses (cls, text, attr).
 */
type DomInfo =
	| {
			cls?: string | string[];
			text?: string;
			attr?: Record<string, string | number | boolean | null>;
	  }
	| string;

function applyDomInfo(el: HTMLElement, o?: DomInfo): void {
	if (typeof o === "string") {
		el.className = o;
		return;
	}
	if (!o) return;
	if (o.cls) {
		el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
	}
	if (o.text !== undefined) el.textContent = o.text;
	// I468: Obsidian's createEl sets `attr` entries as HTML attributes.
	if (o.attr) {
		for (const [name, value] of Object.entries(o.attr)) {
			if (value !== null) el.setAttribute(name, String(value));
		}
	}
}

type DomCreationGlobals = {
	createEl: (tag: string, o?: DomInfo) => HTMLElement;
	createDiv: (o?: DomInfo) => HTMLDivElement;
	createFragment: (
		callback?: (el: DocumentFragment) => void,
	) => DocumentFragment;
};

const domGlobals = window as unknown as DomCreationGlobals;
if (typeof domGlobals.createEl !== "function") {
	domGlobals.createEl = (tag, o) => {
		const el = window.document.createElement(tag);
		applyDomInfo(el, o);
		return el;
	};
	domGlobals.createDiv = (o) =>
		domGlobals.createEl("div", o) as HTMLDivElement;
	domGlobals.createFragment = (callback) => {
		const fragment = window.document.createDocumentFragment();
		callback?.(fragment);
		return fragment;
	};
}

type ElementCreators = {
	createEl?: (tag: string, o?: DomInfo) => HTMLElement;
	createDiv?: (o?: DomInfo) => HTMLDivElement;
};

// Obsidian declares createEl on every Node, so fragments have it too.
const fragmentProto = DocumentFragment.prototype as unknown as ElementCreators;
if (typeof fragmentProto.createEl !== "function") {
	fragmentProto.createEl = function (
		this: DocumentFragment,
		tag: string,
		o?: DomInfo,
	): HTMLElement {
		const el = domGlobals.createEl(tag, o);
		this.appendChild(el);
		return el;
	};
}

const elementProto = HTMLElement.prototype as unknown as ElementCreators;
if (typeof elementProto.createEl !== "function") {
	elementProto.createEl = function (
		this: HTMLElement,
		tag: string,
		o?: DomInfo,
	): HTMLElement {
		const el = domGlobals.createEl(tag, o);
		this.appendChild(el);
		return el;
	};
	elementProto.createDiv = function (
		this: HTMLElement,
		o?: DomInfo,
	): HTMLDivElement {
		const el = domGlobals.createDiv(o);
		this.appendChild(el);
		return el;
	};
}

// I278: `createSpan` on fragments and elements, as Obsidian declares it on
// every Node (same shape as createDiv above).
type SpanCreator = { createSpan?: (o?: DomInfo) => HTMLSpanElement };
for (const proto of [
	DocumentFragment.prototype,
	HTMLElement.prototype,
] as unknown as SpanCreator[]) {
	if (typeof proto.createSpan !== "function") {
		proto.createSpan = function (this: Node, o?: DomInfo): HTMLSpanElement {
			const el: HTMLSpanElement = domGlobals.createEl("span", o);
			this.appendChild(el);
			return el;
		};
	}
}

// Jump to start of latest reply: an idle, active MessageList observes its
// reply target with an IntersectionObserver, which jsdom lacks. A no-op
// global stub; tests that need entries install their own fake. Production
// code does not guard on `typeof IntersectionObserver`.
type IntersectionObserverGlobal = { IntersectionObserver?: unknown };
const ioGlobal = window as unknown as IntersectionObserverGlobal;
if (typeof ioGlobal.IntersectionObserver !== "function") {
	ioGlobal.IntersectionObserver = class {
		readonly root = null;
		readonly rootMargin = "0px";
		readonly thresholds: number[] = [0];
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
		takeRecords(): unknown[] {
			return [];
		}
	};
}
