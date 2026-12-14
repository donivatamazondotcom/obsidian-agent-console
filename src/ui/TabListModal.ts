/**
 * The searchable tab list: the chevron (˅) panel in the tab strip and the
 * vertical rail. A `SuggestModal` anchored under the chevron, with a search
 * box, a sort menu, last-activity times and a close button per row.
 *
 * Spec: [[Agent Console Type to Filter Tab List]]. Pure decisions (fields,
 * ranking, sorting, time, placement) live in `resolvers/tab-search.ts`.
 */

import {
	Menu,
	SuggestModal,
	prepareFuzzySearch,
	renderMatches,
	setIcon,
	setTooltip,
	type App,
} from "obsidian";
import { t, type TranslationKey } from "../i18n";
import {
	buildTabSearchCandidates,
	clipMatchValue,
	decideAnchorWait,
	deriveTabListAnchor,
	deriveTabListRows,
	findTabRecord,
	formatShortAgo,
	indexSessionRecords,
	lastActivityOf,
	rowSideField,
	type AnchorRect,
	type ShortAgo,
} from "../resolvers/tab-search";
import type { SavedSessionInfo } from "../types/session";
import type { TabInfo } from "../types/tab";
import type {
	FieldMatch,
	FieldScorer,
	MatchRange,
	RankedTabSearchResult,
	TabListSort,
	TabSnapshot,
} from "../types/tab-search";
import { registerOpenMenu, showMenuBelowElement } from "../utils/menu-registry";
import { holdNextActivationRefocus } from "./composer-focus";
import {
	HELPER_MARK_ICON,
	helperMarkLabel,
	stateIcon,
	stateIconClass,
} from "./tab-state-icon";

/** Unique id suffix for each panel's hidden search-box label. */
let labelSeq = 0;

/** Panel width, px (also in styles.css). */
const PANEL_WIDTH = 340;
/** Longest matched title or folder shown in place of the time. */
const MATCH_VALUE_MAX = 24;
/** Longest a Shift+Delete close stays pending if the tab never leaves. */
const CLOSE_PENDING_MS = 2000;

const SORT_LABEL: Record<TabListSort, TranslationKey> = {
	"activity-desc": "chat.tabList.sort.activityDesc",
	"activity-asc": "chat.tabList.sort.activityAsc",
	"tab-order": "chat.tabList.sort.tabOrder",
	status: "chat.tabList.sort.status",
	"title-asc": "chat.tabList.sort.titleAsc",
	"title-desc": "chat.tabList.sort.titleDesc",
};

const SORT_TOOLTIP: Record<TabListSort, TranslationKey> = {
	"activity-desc": "chat.tabList.sortTooltip.activityDesc",
	"activity-asc": "chat.tabList.sortTooltip.activityAsc",
	"tab-order": "chat.tabList.sortTooltip.tabOrder",
	status: "chat.tabList.sortTooltip.status",
	"title-asc": "chat.tabList.sortTooltip.titleAsc",
	"title-desc": "chat.tabList.sortTooltip.titleDesc",
};

/** Sort menu groups; a separator between groups (file explorer style). */
const SORT_GROUPS: TabListSort[][] = [
	["activity-desc", "activity-asc"],
	["tab-order"],
	["status"],
	["title-asc", "title-desc"],
];

const AGO_KEY: Record<"m" | "h" | "d" | "w" | "mo", TranslationKey> = {
	m: "chat.tabList.ago.m",
	h: "chat.tabList.ago.h",
	d: "chat.tabList.ago.d",
	w: "chat.tabList.ago.w",
	mo: "chat.tabList.ago.mo",
};

function agoText(ago: ShortAgo | null): string {
	if (!ago) return "";
	if (ago.kind === "now") return t("chat.tabList.ago.now");
	return t(AGO_KEY[ago.unit], { n: ago.n });
}

/** Adapt Obsidian's fuzzy search to the resolver's scorer type. */
function fuzzyScorer(query: string): FieldScorer {
	const search = prepareFuzzySearch(query);
	return (text: string): FieldMatch | null => {
		const r = search(text);
		if (!r) return null;
		return {
			score: r.score,
			matches: (r.matches ?? []).map(([s, e]): MatchRange => [s, e]),
		};
	};
}

// --------------------------------------------------------- snapshot source

/**
 * What the opener knows about each tab from saved records and working
 * directories. Reads `getSavedSessions()` once, when created (one panel
 * open); each tab and each agent's default folder is resolved once and
 * reused, including for tabs added while the panel is open.
 */
export function createTabSnapshotSource(input: {
	getSavedSessions: () => SavedSessionInfo[];
	getRecordId: (tabId: string) => string | null | undefined;
	getSessionId: (tabId: string) => string | null | undefined;
	getCwd: (tabId: string) => string;
	agentName: (agentId: string) => string;
	/** The agent's default working directory, or null if unknown. */
	defaultCwdFor: (agentId: string) => string | null;
	isSameDirectory: (a: string, b: string) => boolean;
	/** A helper tab's parent label for its mark (§2 Marking). */
	helperParentLabel?: (tab: TabInfo) => string | null;
}): (tab: TabInfo) => TabSnapshot {
	const index = indexSessionRecords(input.getSavedSessions());
	const byTab = new Map<string, TabSnapshot>();
	const defaults = new Map<string, string | null>();
	return (tab) => {
		const cached = byTab.get(tab.tabId);
		if (cached) return cached;
		const record = findTabRecord(index, {
			recordId: input.getRecordId(tab.tabId),
			sessionId: input.getSessionId(tab.tabId),
		});
		const cwd = input.getCwd(tab.tabId) ?? "";
		if (!defaults.has(tab.agentId)) {
			defaults.set(tab.agentId, input.defaultCwdFor(tab.agentId));
		}
		const def = defaults.get(tab.agentId) ?? null;
		const snap: TabSnapshot = {
			savedTitle: record?.title ?? null,
			lastActivityMs: lastActivityOf(record),
			cwd,
			isDefaultCwd: !!cwd && !!def && input.isSameDirectory(cwd, def),
			agentName: input.agentName(tab.agentId),
			helperParentLabel: input.helperParentLabel?.(tab) ?? null,
		};
		byTab.set(tab.tabId, snap);
		return snap;
	};
}

// ------------------------------------------------------------ anchor wait

/**
 * Command path: wait until the chevron's rect is non-zero and unchanged
 * across two frames (a sidebar expand animates its width), then call
 * `onReady(chevron)`; past `timeoutMs`, call `onReady(null)` (centered).
 * Frames come from the view's own window, and a timer guarantees the
 * timeout even when that window paints no frames (minimized, hidden).
 * `isCurrent` false (superseded, view gone) stops it without calling back.
 */
export function waitForTabListAnchor(input: {
	getAnchor: () => HTMLElement | null;
	isCurrent: () => boolean;
	win: Window;
	onReady: (anchorEl: HTMLElement | null) => void;
	timeoutMs?: number;
	now?: () => number;
}): void {
	const timeoutMs = input.timeoutMs ?? 300;
	const now = input.now ?? Date.now;
	const start = now();
	let previous: AnchorRect | null = null;
	let done = false;
	const finish = (el: HTMLElement | null) => {
		if (done) return;
		done = true;
		input.win.clearTimeout(timer);
		if (input.isCurrent()) input.onReady(el);
	};
	const timer = input.win.setTimeout(() => finish(null), timeoutMs);
	const tick = () => {
		if (done) return;
		if (!input.isCurrent()) {
			done = true;
			input.win.clearTimeout(timer);
			return;
		}
		const el = input.getAnchor();
		const current = el ? el.getBoundingClientRect() : null;
		const decision = decideAnchorWait({
			previous,
			current,
			elapsedMs: now() - start,
			timeoutMs,
		});
		if (decision === "anchored") return finish(el);
		if (decision === "centered") return finish(null);
		previous = current;
		input.win.requestAnimationFrame(tick);
	};
	input.win.requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ modal

export interface TabListModalDeps {
	/** The chevron to anchor under; null opens the centered layout. */
	anchorEl: HTMLElement | null;
	tabs: TabInfo[];
	activeTabId: string;
	describeTab: (tab: TabInfo) => TabSnapshot;
	sort: TabListSort;
	onSortChange: (sort: TabListSort) => void;
	/** Closes a chat tab through the view's live close path. */
	closeTab: (tabId: string) => void;
	/** Switches to a tab (and focuses its composer). */
	chooseTab: (tabId: string) => void;
	/** The chat view's document, for the activation-refocus hold (I301). */
	viewDoc: Document;
	/** Focus the view after the last tab closed. */
	focusView: () => void;
	/** Called once when the panel closes, however it closes. */
	onClosed: () => void;
	now?: () => number;
}

/**
 * The private chooser `SuggestModal` uses for its rows. It has no public
 * selection API, so this typed shim reads and sets it, and every use checks
 * the members exist (probed on Obsidian 1.15.1).
 */
interface ChooserShim {
	selectedItem?: unknown;
	setSelectedItem?: unknown;
}

interface PendingClose {
	tabId: string;
	rowIndex: number;
	timer: number;
}

export class TabListModal extends SuggestModal<RankedTabSearchResult> {
	private tabs: TabInfo[];
	private activeTabId: string;
	private sort: TabListSort;
	private rows: RankedTabSearchResult[] = [];
	private pendingClose: PendingClose | null = null;
	private sortBtn: HTMLButtonElement | null = null;
	private closeBtn: HTMLButtonElement | null = null;
	private sortMenu: Menu | null = null;
	private closed = false;

	constructor(
		app: App,
		private readonly deps: TabListModalDeps,
	) {
		super(app);
		this.tabs = deps.tabs;
		this.activeTabId = deps.activeTabId;
		this.sort = deps.sort;
		this.limit = Math.max(1, this.tabs.length);
		this.emptyStateText = t("chat.tabList.empty");
		this.setPlaceholder(t("chat.tabList.searchPlaceholder"));
		this.modalEl.classList.add("agent-client-tab-list");

		// Shift+Delete closes the selected tab (Chrome's "remove this
		// suggestion"). Default prevented so Windows/Linux don't cut text.
		this.scope.register(["Shift"], "Delete", (evt: KeyboardEvent) => {
			evt.preventDefault();
			this.closeSelectedFromKeyboard(evt);
			return false;
		});
	}

	// ------------------------------------------------------------ lifecycle

	onOpen(): void {
		// SuggestModal's onOpen renders the first rows synchronously.
		void super.onOpen();
		this.buildTopRow();
		this.anchor();
	}

	onClose(): void {
		super.onClose();
		if (this.closed) return;
		this.closed = true;
		this.clearPending();
		this.sortMenu?.hide();
		this.deps.onClosed();
	}

	private buildTopRow(): void {
		const row = this.inputEl.parentElement;
		if (!row) return;
		row.classList.add("agent-client-tab-list-top");
		const icon = row.ownerDocument.createElement("span");
		icon.className = "agent-client-tab-list-search-icon";
		icon.setAttribute("aria-hidden", "true");
		setIcon(icon, "search");
		row.prepend(icon);

		// Name the search box without aria-label, which Obsidian shows as a
		// hover tooltip; the placeholder alone is not a label.
		const labelId = `agent-client-tab-list-label-${++labelSeq}`;
		const label = row.ownerDocument.createElement("span");
		label.id = labelId;
		label.className = "agent-client-visually-hidden";
		label.textContent = t("chat.tabList.searchPlaceholder");
		row.appendChild(label);
		this.inputEl.setAttribute("aria-labelledby", labelId);

		const sortBtn = row.ownerDocument.createElement("button");
		sortBtn.type = "button";
		sortBtn.className = "clickable-icon agent-client-tab-list-sort";
		setIcon(sortBtn, "arrow-up-narrow-wide");
		sortBtn.addEventListener("click", (e) => {
			e.preventDefault();
			this.openSortMenu();
		});
		row.appendChild(sortBtn);
		this.sortBtn = sortBtn;
		this.updateSortTooltip();

		const closeBtn = row.ownerDocument.createElement("button");
		closeBtn.type = "button";
		closeBtn.className = "clickable-icon agent-client-tab-list-close";
		setIcon(closeBtn, "x");
		setTooltip(closeBtn, t("chat.tabList.close"));
		closeBtn.addEventListener("click", (e) => {
			e.preventDefault();
			this.close();
		});
		row.appendChild(closeBtn);
		this.closeBtn = closeBtn;
	}

	/** Anchor under the chevron when it is in this window and has a size. */
	private anchor(): void {
		const el = this.deps.anchorEl;
		if (!el || el.ownerDocument !== this.containerEl.ownerDocument) return;
		const win = el.ownerDocument.defaultView;
		if (!win) return;
		const pos = deriveTabListAnchor({
			rect: el.getBoundingClientRect(),
			viewportWidth: win.innerWidth,
			viewportHeight: win.innerHeight,
			panelWidth: PANEL_WIDTH,
		});
		if (!pos) return;
		this.containerEl.classList.add("agent-client-tab-list-anchored");
		this.modalEl.setCssProps({
			"--ac-tab-list-left": `${pos.left}px`,
			"--ac-tab-list-top": `${pos.top}px`,
		});
	}

	/**
	 * True once the panel closed, or when something removed it from the DOM
	 * without closing it (the screenshot runner's stray-modal cleanup).
	 */
	isGone(): boolean {
		return this.closed || !this.containerEl.isConnected;
	}

	// ----------------------------------------------------------- live data

	/**
	 * Push the live tab list. Rows rebuild only when the tab ids or their
	 * order change, so a state or label change never moves the selection;
	 * those show on the next keystroke.
	 */
	setTabs(tabs: TabInfo[], activeTabId: string): void {
		if (this.closed) return;
		const before = this.tabs.map((x) => x.tabId).join("\n");
		this.tabs = tabs;
		this.activeTabId = activeTabId;
		const pending = this.pendingClose;
		const closedPending =
			!!pending && !tabs.some((x) => x.tabId === pending.tabId);
		if (tabs.length === 0) {
			this.close();
			this.deps.focusView();
			return;
		}
		if (tabs.map((x) => x.tabId).join("\n") !== before) {
			this.rebuild(closedPending ? pending : null);
		}
		if (closedPending) this.clearPending();
	}

	private chooserShim(): ChooserShim | null {
		const c = (this as unknown as { chooser?: ChooserShim }).chooser;
		return c ?? null;
	}

	private selectedIndex(): number | null {
		const v = this.chooserShim()?.selectedItem;
		return typeof v === "number" ? v : null;
	}

	private hasSelectionShim(): boolean {
		const c = this.chooserShim();
		return (
			!!c &&
			typeof c.selectedItem === "number" &&
			typeof c.setSelectedItem === "function"
		);
	}

	private setSelected(index: number): void {
		const c = this.chooserShim();
		if (!c || typeof c.setSelectedItem !== "function") return;
		(c.setSelectedItem as (i: number, evt?: unknown) => void).call(c, index);
	}

	/**
	 * Re-run the search with the typed query kept, then restore the
	 * selection by tab id (the row at the old index, clamped, when the
	 * selected tab was the one closed).
	 */
	private rebuild(pending: PendingClose | null): void {
		const oldIndex = this.selectedIndex() ?? 0;
		const selectedTabId = this.rows[oldIndex]?.candidate.tabId ?? null;
		this.limit = Math.max(1, this.tabs.length);
		this.inputEl.dispatchEvent(new Event("input"));
		if (this.hasSelectionShim() && this.rows.length > 0) {
			let index = selectedTabId
				? this.rows.findIndex((r) => r.candidate.tabId === selectedTabId)
				: -1;
			if (index < 0) {
				const at = pending?.rowIndex ?? oldIndex;
				index = Math.min(Math.max(at, 0), this.rows.length - 1);
			}
			this.setSelected(index);
		}
		if (pending) this.inputEl.focus();
	}

	// ------------------------------------------------------------- closing

	private closeSelectedFromKeyboard(evt: KeyboardEvent): void {
		if (evt.repeat || this.pendingClose || !this.hasSelectionShim()) return;
		const index = this.selectedIndex();
		if (index === null) return;
		const row = this.rows[index];
		if (!row) return;
		this.closeFromPanel(row.candidate.tabId, index);
	}

	private closeFromPanel(tabId: string, rowIndex: number): void {
		this.clearPending();
		const win = this.modalEl.ownerDocument.defaultView ?? window;
		this.pendingClose = {
			tabId,
			rowIndex,
			timer: win.setTimeout(() => {
				this.pendingClose = null;
			}, CLOSE_PENDING_MS),
		};
		// The neighbor tab's composer would take focus on activation (I19);
		// hold it so focus stays in this panel.
		holdNextActivationRefocus(this.deps.viewDoc);
		this.deps.closeTab(tabId);
	}

	private clearPending(): void {
		if (!this.pendingClose) return;
		const win = this.modalEl.ownerDocument.defaultView ?? window;
		win.clearTimeout(this.pendingClose.timer);
		this.pendingClose = null;
	}

	// ---------------------------------------------------------------- sort

	private updateSortTooltip(): void {
		if (this.sortBtn) setTooltip(this.sortBtn, t(SORT_TOOLTIP[this.sort]));
	}

	private openSortMenu(): void {
		const btn = this.sortBtn;
		if (!btn) return;
		const menu = new Menu();
		SORT_GROUPS.forEach((group, gi) => {
			if (gi > 0) menu.addSeparator();
			for (const sort of group) {
				menu.addItem((item) => {
					item
						.setTitle(t(SORT_LABEL[sort]))
						.setChecked(sort === this.sort)
						.onClick(() => this.applySort(sort));
				});
			}
		});
		this.sortMenu = menu;
		registerOpenMenu(menu, () => {
			if (this.sortMenu === menu) this.sortMenu = null;
			if (!this.closed) this.inputEl.focus();
		});
		showMenuBelowElement(menu, btn);
	}

	private applySort(sort: TabListSort): void {
		this.sort = sort;
		this.deps.onSortChange(sort);
		this.updateSortTooltip();
		this.inputEl.dispatchEvent(new Event("input"));
	}

	// ----------------------------------------------------------- suggestions

	getSuggestions(query: string): RankedTabSearchResult[] {
		const candidates = buildTabSearchCandidates(
			this.tabs,
			this.activeTabId,
			this.deps.describeTab,
		);
		this.rows = deriveTabListRows({
			candidates,
			query,
			sort: this.sort,
			makeScorer: fuzzyScorer,
		}).slice(0, this.limit);
		return this.rows;
	}

	renderSuggestion(result: RankedTabSearchResult, el: HTMLElement): void {
		const { candidate } = result;
		const doc = el.ownerDocument;
		el.classList.add("agent-client-tab-list-row");
		el.dataset.tabId = candidate.tabId;

		const icon = doc.createElement("span");
		icon.className = stateIconClass(candidate.state);
		icon.setAttribute("aria-hidden", "true");
		setIcon(icon, stateIcon(candidate.state));
		el.appendChild(icon);

		// [[Agent-Spawned Sessions]] §2 Marking: a helper tab's mark.
		if (candidate.helperParentLabel !== null) {
			const mark = doc.createElement("span");
			mark.className = "agent-client-helper-mark";
			mark.setAttribute("role", "img");
			mark.setAttribute("aria-label", helperMarkLabel(candidate.helperParentLabel));
			setIcon(mark, HELPER_MARK_ICON);
			el.appendChild(mark);
		}

		const title = doc.createElement(candidate.isActive ? "strong" : "span");
		title.className = "agent-client-tab-list-row-title";
		renderMatches(title, candidate.label, result.hits.label?.matches ?? null);
		el.appendChild(title);

		const side = doc.createElement("span");
		side.className = "agent-client-tab-list-row-side";
		const field = rowSideField(result);
		const value = field ? candidate.fields[field] : undefined;
		const hit = field ? result.hits[field] : undefined;
		if (field && value && hit) {
			const clipped = clipMatchValue(value, hit.matches, MATCH_VALUE_MAX);
			side.classList.add("agent-client-tab-list-row-match");
			renderMatches(side, clipped.text, clipped.matches);
		} else {
			side.textContent = agoText(
				formatShortAgo(
					candidate.lastActivityMs,
					(this.deps.now ?? Date.now)(),
				),
			);
		}
		el.appendChild(side);

		const x = doc.createElement("button");
		x.type = "button";
		x.tabIndex = -1;
		x.className = "clickable-icon agent-client-tab-list-row-close";
		setIcon(x, "x");
		setTooltip(x, t("chat.tabList.closeTab"));
		x.addEventListener("mousedown", (e) => {
			e.preventDefault();
			e.stopPropagation();
		});
		x.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const rowIndex = this.rows.findIndex(
				(r) => r.candidate.tabId === candidate.tabId,
			);
			this.closeFromPanel(candidate.tabId, Math.max(rowIndex, 0));
		});
		el.appendChild(x);
	}

	/**
	 * The chooser's Enter handler sits on the modal's key scope and fires
	 * wherever focus is. With focus on the sort button or the ✕, Enter runs
	 * that button instead of choosing a row.
	 */
	selectSuggestion(
		value: RankedTabSearchResult,
		evt: MouseEvent | KeyboardEvent,
	): void {
		if ("key" in evt) {
			const focused = this.modalEl.ownerDocument.activeElement;
			if (focused && focused === this.sortBtn) {
				this.openSortMenu();
				return;
			}
			if (focused && focused === this.closeBtn) {
				this.close();
				return;
			}
		}
		super.selectSuggestion(value, evt);
	}

	onChooseSuggestion(result: RankedTabSearchResult): void {
		this.deps.chooseTab(result.candidate.tabId);
	}
}
