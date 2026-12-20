import type { NewTabPromptOpts, QuickPromptGesture } from "../types/quick-prompt";
import {
	resolvePromptTarget,
	type PromptTarget,
} from "../resolvers/prompt-target";
import type { NamedItem } from "../resolvers/session-modes";
import {
	checkUriRateLimit,
	claimedSourceLabel,
	cutShortReason,
	formatExternalBlock,
	parseQuickPromptUri,
	releaseUriRepeatKey,
	sanitizeExternalText,
	toOneLine,
	uriFireKey,
	type ParseQuickPromptUriOptions,
	type QuickPromptUriParse,
	type UriCutShortReason,
	type UriRateLimitState,
} from "../utils/quick-prompt-uri";
// Moved to types/quick-prompt.ts (utils-leaf refactor, G2); re-exported so the
// existing ui/hooks/services consumers keep their import path.
export type { QuickPromptGesture } from "../types/quick-prompt";
/**
 * quick-prompts-logic — pure decision/parse helpers for the Quick Prompts
 * feature. Zero React, zero Obsidian: the load-bearing decisions (parse, label
 * fallback, stable id, folder scoping, placeholder resolution, and the
 * fire/insert/queue/disabled action) are unit-testable without mounting the
 * React tree or an Obsidian harness — the same pattern as `message-queue-logic`
 * and `command-palette`.
 *
 * See [[Agent Console Quick Prompts and Workflows]] § Interaction model.
 */

import type {
	ExternalPromptContext,
	PromptNoteSource,
	QuickPrompt,
	QuickPromptFileInput,
	ShowWhenCondition,
} from "../types/quick-prompt";
import { t } from "../i18n";

/** The selection placeholder (drives `usesSelection`). */
export const SELECTION_TOKEN = "{{selection}}";
/** Source-link and source-title placeholders. */
export const URL_TOKEN = "{{url}}";
export const TITLE_TOKEN = "{{title}}";

// ============================================================================
// Parsing — frontmatter → QuickPrompt
// ============================================================================

/**
 * Strip a leading YAML frontmatter block (`---\n…\n---`) from raw note text,
 * returning the body. Notes without frontmatter are returned unchanged. The
 * vault adapter uses `promptFrontmatter` instead (I494), which takes the
 * fields and the body from the note text with Obsidian's own fence rule; this
 * stays for callers that only need the body.
 */
export function stripFrontmatter(raw: string): string {
	// Frontmatter must start at the very first line.
	if (!raw.startsWith("---")) return raw;
	const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(raw);
	if (!match) return raw;
	return raw.slice(match[0].length);
}

/**
 * The two Obsidian functions `promptFrontmatter` needs, injected so this
 * module stays free of `obsidian` imports: `getFrontMatterInfo` and
 * `parseYaml`.
 */
export interface FrontmatterParse {
	info: (raw: string) => {
		exists: boolean;
		frontmatter: string;
		contentStart: number;
	};
	yaml: (text: string) => unknown;
}

/**
 * Frontmatter and body of a prompt note, both from its text (I494). The
 * metadata cache isn't used: at startup it hasn't re-indexed notes that are
 * new or changed since the vault last ran, so it can return missing or stale
 * fields (a removed `uri send: true`, a missing `uri override: false`). No
 * block, a YAML error, or anything but a non-array object gives `null`, the
 * same result Obsidian's cache gives once it has indexed the note. The body
 * starts where the same fence rule ends the block.
 */
export function promptFrontmatter(
	raw: string,
	parse: FrontmatterParse,
): { frontmatter: Record<string, unknown> | null; body: string } {
	const info = parse.info(raw);
	if (!info.exists) return { frontmatter: null, body: raw };
	const body = raw.slice(info.contentStart);
	let parsed: unknown;
	try {
		parsed = parse.yaml(info.frontmatter);
	} catch {
		return { frontmatter: null, body };
	}
	const frontmatter =
		parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	return { frontmatter, body };
}

/** First non-empty string value among the given keys, else null. */
function firstStringField(
	fm: Record<string, unknown> | null,
	keys: string[],
): string | null {
	if (!fm) return null;
	for (const key of keys) {
		const value = fm[key];
		if (typeof value === "string" && value.trim().length > 0) {
			return value;
		}
	}
	return null;
}

/**
 * Label fallback chain: `label` → `name` → `title` → filename basename.
 * (`description` is intentionally NOT used — it clashes with the common
 * note-summary frontmatter convention.)
 */
export function deriveLabel(
	fm: Record<string, unknown> | null,
	basename: string,
): string {
	return firstStringField(fm, ["label", "name", "title"]) ?? basename;
}

/**
 * Normalize a Rename submission (slice 5 chip context menu → Rename). Trims the
 * raw input and returns it as the new label, or `null` when the rename is a
 * no-op — empty / whitespace-only, or unchanged from the current label. The
 * `null` case lets the caller skip a pointless `label:` frontmatter write
 * (No-silent-data-loss: never touch the note for a no-op).
 *
 * Pure: keeps the Rename decision out of the React component and the Obsidian
 * `Modal`. See [[Agent Console Quick Prompts UX Refinement]] § Slice 5.
 */
export function normalizeRenameLabel(
	raw: string,
	current: string,
): string | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return null;
	if (trimmed === current) return null;
	return trimmed;
}

/**
 * The right-click chip context-menu contract (slice 5). A static set of action
 * descriptors: `action` is the dispatch tag, `title` the menu label, `icon` the
 * lucide id for `MenuItem.setIcon`. Pure (no Obsidian `Menu`), so the menu
 * contents are unit-testable; the adapter maps each descriptor to a
 * `menu.addItem` and dispatches on `action`. No Delete (maintainer call).
 */
export type QuickPromptMenuAction = "edit" | "copy" | "copy-link" | "rename";

export interface QuickPromptMenuItem {
	action: QuickPromptMenuAction;
	title: string;
	icon: string;
}

export function buildChipMenuItems(): QuickPromptMenuItem[] {
	return [
		{
			action: "edit",
			title: t("chat.quickPrompts.editPrompt"),
			icon: "file-pen",
		},
		{
			action: "copy",
			title: t("chat.quickPrompts.copyPrompt"),
			icon: "copy",
		},
		{
			// The prompt's base `obsidian://agent-console` link
			// ([[Agent Console Quick Prompt URIs]]).
			action: "copy-link",
			title: t("chat.quickPrompts.copyLink"),
			icon: "link",
		},
		{
			action: "rename",
			title: t("chat.quickPrompts.rename"),
			icon: "text-cursor-input",
		},
	];
}

/**
 * Stable, filename-derived slug id. Lowercased, non-alphanumeric runs collapse
 * to single hyphens, leading/trailing hyphens trimmed. Deterministic for a
 * given basename, so the id survives a folder re-scan (load-bearing for
 * per-prompt hotkeys, which are keyed by command id). Empty/symbol-only
 * basenames fall back to `untitled`.
 */
export function slugifyPromptId(basename: string): string {
	const slug = basename
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug.length > 0 ? slug : "untitled";
}

/**
 * Parse a `show when:` frontmatter value into conditions. Accepts a List (array
 * of strings) or a single string. Each item is one of:
 *
 * - `key=value` → an **equals** condition. Splits on the FIRST `=` (the value
 *   may itself contain `=` or `[[ ]]`). `key=` is equals-empty, not exists.
 * - bare `key` (no `=`) → an **exists** condition: the note has that property.
 *
 * Items with an empty key (`=novalue`) or that are blank/whitespace-only are
 * dropped. Returns [] when absent/empty (⇒ search-only).
 */
export function parseShowWhen(value: unknown): ShowWhenCondition[] {
	const items: string[] = Array.isArray(value)
		? value.filter((v): v is string => typeof v === "string")
		: typeof value === "string" && value.trim().length > 0
			? [value]
			: [];
	const out: ShowWhenCondition[] = [];
	for (const item of items) {
		const eq = item.indexOf("=");
		if (eq < 0) {
			// Bare key ⇒ existence condition (`- source-url`). Before
			// existence conditions these items were silently dropped, so this is
			// a pure extension of previously-inert input.
			const key = item.trim();
			if (key.length === 0) continue;
			out.push({ kind: "exists", key });
			continue;
		}
		const key = item.slice(0, eq).trim();
		if (key.length === 0) continue;
		out.push({ kind: "equals", key, value: item.slice(eq + 1).trim() });
	}
	return out;
}

/** Normalize an optional string frontmatter field. */
function normalizeString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0
		? value
		: undefined;
}

/**
 * Parse the `order:` frontmatter into a finite number, else undefined.
 *
 * Accepts a real number AND a numeric string: a number typed into an
 * Obsidian **Text-typed** property (which is what an empty seeded `order:`
 * infers to) arrives as a string like "0", so string coercion is required
 * for `order: 0` to pin regardless of the property's inferred type
 * (QPO-I01). Guards against the empty/whitespace string coercing to 0
 * (`Number("") === 0`) — a blank order is unset, not the pinning baseline.
 * `Number.isFinite` keeps `0` while rejecting NaN / Infinity / booleans /
 * non-numeric strings / null.
 */
export function parseOrder(value: unknown): number | undefined {
	if (typeof value === "number") {
		return Number.isFinite(value) ? value : undefined;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed === "") return undefined;
		const n = Number(trimmed);
		return Number.isFinite(n) ? n : undefined;
	}
	return undefined;
}

/**
 * Build a `QuickPrompt` from a parsed file. Pure — label fallback, stable id,
 * `usesSelection`, and the parsed-and-carried optional fields (`showWhen`,
 * `alwaysShow`, `agent`, `mode`, `newTab`). Core does not act on the carried
 * fields (firing is always current-tab); they ride through so the later slices
 * need no re-parse.
 */
/**
 * The prompt text that actually gets sent: everything ABOVE the first
 * thematic-break line (`---`, 3+ dashes). Content from the separator down is
 * ignored — persistent help, notes, or draft variations the author keeps in
 * the note. No separator → the whole body is the prompt (back-compat).
 */
export function extractPromptBody(body: string): string {
	const lines = body.split("\n");
	const sep = lines.findIndex((line) => /^-{3,}$/.test(line.trim()));
	return (sep < 0 ? body : lines.slice(0, sep).join("\n")).trim();
}

export function buildQuickPrompt(input: QuickPromptFileInput): QuickPrompt {
	const fm = input.frontmatter;
	// Prompt text = everything above the first `---`; content below it is
	// ignored (persistent help / notes / drafts).
	const promptBody = extractPromptBody(input.body);
	return {
		id: slugifyPromptId(input.basename),
		label: deriveLabel(fm, input.basename),
		body: promptBody,
		path: input.path,
		usesSelection: promptBody.includes(SELECTION_TOKEN),
		// Contextual-chip scope: `show when:` List property; each item a
		// `key=value` condition. Supersedes the tags-only `show on tags:` key —
		// matches on any frontmatter property (`tags` is one supported key).
		showWhen: parseShowWhen(fm?.["show when"]),
		// Global chip: show in the resting row on every note (slice 2, D6).
		alwaysShow: fm ? fm["always show"] === true : undefined,
		// How the conditions combine: absent/false ⇒ ALL must match (AND, the
		// default); true ⇒ ANY one is enough (OR). Prefixed key so the panel
		// shows it adjacent to `show when` and autocomplete groups the pair.
		matchAny: fm ? fm["show when any"] === true : undefined,
		agent: fm ? normalizeString(fm["agent"]) : undefined,
		mode: fm ? normalizeString(fm["mode"]) : undefined,
		// Default target = new tab, via the `open in new tab` checkbox (D5).
		// No `newTab` back-compat — that key was never in a released build.
		newTab: fm ? fm["open in new tab"] === true : undefined,
		// URI fires ([[Agent Console Quick Prompt URIs]]). Only a real boolean
		// counts, so a stray string can't turn on auto-send.
		uriSend: fm && fm["uri send"] === true ? true : undefined,
		uriOverride: fm && fm["uri override"] === false ? false : undefined,
		// Resting-row / launcher sort key (lower first; `order: 0` leftmost).
		// Number.isFinite keeps `0`; absent/non-numeric ⇒ undefined.
		order: parseOrder(fm?.["order"]),
	};
}

// ============================================================================
// Ordering — resting-row / launcher sort (single sort point)
// ============================================================================

/**
 * Sort prompts for the resting chip row AND the `!` launcher (one sort
 * point; both surfaces inherit it). Total and deterministic:
 *
 * 1. Prompts with a numeric `order` come first, ascending (`order: 0` first).
 * 2. Prompts without `order` come after, alphabetically by label.
 * 3. Equal `order` breaks alphabetically by label — stable, never dependent
 *    on file-scan order.
 *
 * Pure; returns a new array (does not mutate the input).
 */
export function sortQuickPrompts(prompts: QuickPrompt[]): QuickPrompt[] {
	const byLabel = (a: QuickPrompt, b: QuickPrompt) =>
		a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
	return [...prompts].sort((a, b) => {
		const ao = a.order;
		const bo = b.order;
		const aHas = ao !== undefined;
		const bHas = bo !== undefined;
		if (aHas && bHas) return ao !== bo ? ao - bo : byLabel(a, b);
		if (aHas) return -1;
		if (bHas) return 1;
		return byLabel(a, b);
	});
}

// ============================================================================
// Folder scoping
// ============================================================================

/**
 * Whether a vault path is a quick-prompt note: a `.md` file under the
 * configured folder (any depth). Boundary-safe — `Quick Prompts/x.md` matches
 * for folder `Quick Prompts`, but `Quick PromptsX/x.md` does not.
 */
export function isQuickPromptFile(path: string, folder: string): boolean {
	if (!path.toLowerCase().endsWith(".md")) return false;
	const normalized = folder.replace(/\/+$/, "");
	if (normalized.length === 0) return false;
	return path === `${normalized}` // (defensive; a folder is never a file)
		? false
		: path.startsWith(`${normalized}/`);
}

// ============================================================================
// Placeholder resolution
// ============================================================================

const PLACEHOLDER_RE = /\{\{(selection|url|title)\}\}/g;

/**
 * Resolve `{{selection}}`, `{{url}}` and `{{title}}` (all occurrences) in ONE
 * pass over the prompt body, so a placeholder that appears inside substituted
 * text (e.g. a hostile selection containing `{{url}}`) is never expanded. A
 * body with no token is returned verbatim; absent values resolve to "" (the
 * caller's decision logic handles the no-selection fallback separately — see
 * {@link decideQuickPromptAction}).
 */
export function resolvePromptText(
	body: string,
	selectionText: string | null,
	source?: PromptNoteSource,
): string {
	return body.replace(PLACEHOLDER_RE, (_m, name: string) => {
		if (name === "selection") return selectionText ?? "";
		if (name === "url") return source?.url ?? "";
		return source?.title ?? "";
	});
}

// ============================================================================
// Fire / insert / queue / disabled decision — the browser-true 2×2
// ============================================================================

export type QuickPromptAction =
	| "fire"
	| "queue"
	| "insert"
	| "disabled"
	| "new-tab";

export type QuickPromptReason =
	| "no-selection"
	| "unsent-draft"
	| "unknown-agent"
	| "unknown-mode";

/**
 * A quick-prompt activation gesture, decomposed into the two browser-true
 * axes (see [[Agent Console Quick Prompts UX Refinement]] § The action model):
 *
 * - **Where (Axis A):** `openElsewhere` — `Keymap.isModEvent` is truthy
 *   (⌘/⌃ or middle-click), clamped to a tab. With `foreground` (⇧) the new
 *   tab is switched to; without it, it opens in the background.
 * - **Commitment (Axis B):** `insert` — ⌥ is held → stage in the composer
 *   instead of sending (the browser's ⌥-click "capture, don't navigate").
 *
 * Bare ⇧ (no ⌘) is inert: `foreground` only modifies a new-tab open.
 */

export interface QuickPromptDecisionInput extends QuickPromptGesture {
	/** The prompt's `open in new tab` checkbox — default target is a new tab. */
	defaultNewTab: boolean;
	/** The composer holds unsent draft text. */
	composerHasText: boolean;
	/** A turn is in flight (queue slot empty). */
	isStreaming: boolean;
	/** A message is already queued (queue-of-one slot full → composer locked). */
	isQueued: boolean;
	/** The prompt body references `{{selection}}`. */
	usesSelection: boolean;
	/** A non-empty editor selection exists. */
	hasSelection: boolean;
}

export interface QuickPromptDecision {
	action: QuickPromptAction;
	reason?: QuickPromptReason;
	/** For `new-tab`: send into the fresh tab (true) vs only seed its composer. */
	send?: boolean;
	/** For `new-tab`: switch to it (true) vs open in the background (false). */
	foreground?: boolean;
}

/**
 * Decide what a quick-prompt activation does, browser-true (2×2).
 *
 * **Where** — the target is a new tab when the gesture escalates
 * (`openElsewhere`, ⌘/middle-click) OR the prompt declares `open in new tab`.
 * A new-tab target **bypasses the current-tab guard** (queue/draft/streaming).
 * Foreground/background is inherited from the browser: a declared-new-tab
 * prompt **foregrounds** on a plain click (the `target="_blank"` analogue);
 * ⌘ forces **background**; ⌘⇧ foregrounds.
 *
 * **Commitment** — ⌥ (`insert`) stages instead of sending; a `{{selection}}`
 * prompt with nothing selected also stages (never fires half-formed).
 *
 * Current-tab precedence (no new-tab target): queued → `disabled`; ⌥ →
 * `insert`; no-selection → `insert`; unsent draft → `insert`; streaming →
 * `queue`; else `fire`.
 */
export function decideQuickPromptAction(
	input: QuickPromptDecisionInput,
): QuickPromptDecision {
	const targetNewTab = input.openElsewhere || input.defaultNewTab;
	if (targetNewTab) {
		// Plain click on a declared-new-tab prompt foregrounds (target=_blank);
		// an explicit ⌘ opens in the background unless ⇧ is also held.
		const foreground = input.openElsewhere ? input.foreground : true;
		if (input.usesSelection && !input.hasSelection) {
			return {
				action: "new-tab",
				send: false,
				foreground,
				reason: "no-selection",
			};
		}
		if (input.insert) return { action: "new-tab", send: false, foreground };
		return { action: "new-tab", send: true, foreground };
	}
	if (input.isQueued) return { action: "disabled" };
	if (input.insert) return { action: "insert" };
	if (input.usesSelection && !input.hasSelection) {
		return { action: "insert", reason: "no-selection" };
	}
	if (input.composerHasText) {
		return { action: "insert", reason: "unsent-draft" };
	}
	if (input.isStreaming) return { action: "queue" };
	return { action: "fire" };
}

// ============================================================================
// Plan = decision + resolved text (the single entry the hook calls)
// ============================================================================

export interface QuickPromptPlanContext extends QuickPromptGesture {
	composerHasText: boolean;
	isStreaming: boolean;
	isQueued: boolean;
	/** Current editor selection text, or null when nothing is selected. */
	selectionText: string | null;
	/** Active note's `source-url` + title, for `{{url}}` / `{{title}}`. */
	noteSource?: PromptNoteSource;
	/**
	 * Where the prompt's agent/mode say it lands (`resolvePromptTarget`).
	 * Absent ⇒ the prompt's own `newTab` flag decides (pre-agent/mode callers).
	 */
	target?: PromptTarget;
}

export interface QuickPromptPlan {
	action: QuickPromptAction;
	/** Fully-resolved prompt text (placeholders substituted). */
	text: string;
	reason?: QuickPromptReason;
	/** For `new-tab`: send into the fresh tab vs only seed its composer. */
	send?: boolean;
	/** For `new-tab`: switch to it vs open in the background. */
	foreground?: boolean;
	/** For `new-tab`: the agent to open (absent ⇒ default agent). */
	agentId?: string;
	/** For `new-tab`: the mode for its first session (id or display name). */
	modeId?: string;
	/** For an unknown agent/mode: what the prompt asked for (for the notice). */
	requested?: string;
}

/**
 * Compose the decision and placeholder resolution into a single plan. The hook
 * calls this with the live composer/queue/selection state and then dispatches
 * per `action`.
 */
export function planQuickPromptFire(
	prompt: Pick<QuickPrompt, "body" | "usesSelection" | "newTab">,
	ctx: QuickPromptPlanContext,
): QuickPromptPlan {
	const target = ctx.target;
	const text = resolvePromptText(
		prompt.body,
		ctx.selectionText,
		ctx.noteSource,
	);
	if (target?.kind === "unknown-agent") {
		return { action: "disabled", reason: "unknown-agent", requested: target.agentId, text };
	}
	if (target?.kind === "unknown-mode") {
		return { action: "disabled", reason: "unknown-mode", requested: target.modeId, text };
	}
	const hasSelection =
		ctx.selectionText != null && ctx.selectionText.length > 0;
	const decision = decideQuickPromptAction({
		openElsewhere: ctx.openElsewhere,
		foreground: ctx.foreground,
		insert: ctx.insert,
		composerHasText: ctx.composerHasText,
		isStreaming: ctx.isStreaming,
		isQueued: ctx.isQueued,
		usesSelection: prompt.usesSelection,
		hasSelection,
		defaultNewTab: target
			? target.kind === "new-tab"
			: prompt.newTab === true,
	});
	const newTabTarget =
		decision.action === "new-tab" && target?.kind === "new-tab"
			? target
			: undefined;
	return {
		action: decision.action,
		reason: decision.reason,
		send: decision.send,
		foreground: decision.foreground,
		...(newTabTarget?.agentId ? { agentId: newTabTarget.agentId } : {}),
		...(newTabTarget?.modeId ? { modeId: newTabTarget.modeId } : {}),
		text,
	};
}

// ============================================================================
// Execution — dispatch a plan to side-effecting action callbacks
// ============================================================================

/** Notice copy for the insert fallbacks (spec § Interaction model / Screen mocks). */
export function unsentDraftNotice(): string {
	return t("chat.quickPrompts.addedToDraft");
}
export function noSelectionNotice(label: string): string {
	return t("chat.quickPrompts.needsSelection", { label });
}
/** The prompt's `agent:` matches no configured agent (id or display name). */
export function unknownAgentNotice(agent: string): string {
	return t("chat.quickPrompts.unknownAgent", { agent });
}
/** The prompt's `mode:` isn't offered by this tab's agent (id or display name). */
export function unknownModeNotice(mode: string): string {
	return t("chat.quickPrompts.unknownMode", { mode });
}
/** Toast shown when a prompt is sent into a new **background** tab. */
export function newTabStartedNotice(label: string): string {
	return t("chat.quickPrompts.startedInNewTab", { label });
}
/** Toast shown when a prompt seeds a new **background** tab's composer (no send). */
export function newTabSeedNotice(label: string): string {
	return t("chat.quickPrompts.openedInNewTab", { label });
}

/** Side-effecting actions the executor invokes per the planned action. */
export interface QuickPromptActions {
	/** Fire or queue: set the (empty) composer to `text` and dispatch through
	 *  the normal send path, which queues when a turn is streaming. */
	fireOrQueue(text: string): void;
	/** Insert `text` at the cursor, preserving any existing draft. */
	insert(text: string): void;
	/**
	 * Open a fresh tab/session and either send `text` there (`send: true`) or
	 * only seed its composer (`send: false`); `foreground` switches to the new
	 * tab vs opening it in the background. Bypasses the current-tab composer.
	 */
	openInNewTab(text: string, opts: NewTabPromptOpts): void;
	/** Show a transient notice. */
	notify(message: string): void;
}

/**
 * Run a quick prompt: compute the plan from the live composer/queue/selection
 * context, then invoke the matching action. `disabled` (slot full) is a no-op.
 * Returns the plan so callers/tests can assert the chosen branch.
 */
export function executeQuickPrompt(
	prompt: Pick<QuickPrompt, "body" | "usesSelection" | "label" | "newTab">,
	ctx: QuickPromptPlanContext,
	actions: QuickPromptActions,
): QuickPromptPlan {
	const plan = planQuickPromptFire(prompt, ctx);
	switch (plan.action) {
		case "disabled":
			if (plan.reason === "unknown-agent") {
				actions.notify(unknownAgentNotice(plan.requested ?? ""));
			} else if (plan.reason === "unknown-mode") {
				actions.notify(unknownModeNotice(plan.requested ?? ""));
			}
			break;
		case "fire":
		case "queue":
			actions.fireOrQueue(plan.text);
			break;
		case "insert":
			actions.insert(plan.text);
			if (plan.reason === "no-selection") {
				actions.notify(noSelectionNotice(prompt.label));
			} else if (plan.reason === "unsent-draft") {
				actions.notify(unsentDraftNotice());
			}
			break;
		case "new-tab": {
			const send = plan.send ?? true;
			const foreground = plan.foreground ?? false;
			actions.openInNewTab(plan.text, {
				send,
				foreground,
				...(plan.agentId ? { agentId: plan.agentId } : {}),
				...(plan.modeId ? { modeId: plan.modeId } : {}),
			});
			// Feedback only when the new tab is in the BACKGROUND (foreground
			// fires are self-evident — you land on the tab). A no-selection
			// seed explains itself with the no-selection notice instead.
			if (plan.reason === "no-selection") {
				actions.notify(noSelectionNotice(prompt.label));
			} else if (!foreground) {
				actions.notify(
					send
						? newTabStartedNotice(prompt.label)
						: newTabSeedNotice(prompt.label),
				);
			}
			break;
		}
	}
	return plan;
}

// ============================================================================
// URI fires — `obsidian://agent-console?prompt=…` ([[Agent Console Quick Prompt URIs]])
// ============================================================================

export interface UriFireContext {
	/** Configured agents (settings id + display name). */
	agents: readonly NamedItem[];
	/** The settings default agent, used when neither link nor note names one. */
	defaultAgentId: string;
}

export type UriFirePlan =
	| { kind: "unknown-agent"; requested: string }
	| {
			kind: "new-tab";
			/** Resolved text to stage (or send, for a bare `uri send` link). */
			text: string;
			/** True only for a bare link to a `uri send: true` prompt. */
			send: boolean;
			agentId: string;
			/** Raw mode request; resolved when the new tab's session starts. */
			modeId?: string;
			/** The link chose the agent or mode → show the origin banner. */
			linkOrigin: boolean;
			/** Invisible characters stripped from outside text. */
			removedChars: number;
			reason?: "no-selection";
	  };

/** Heading above quoted outside text: length + the link's *claimed* source. */
export function externalTextHeading(
	length: number,
	source: string | undefined,
): string {
	const count = length.toLocaleString("en-US");
	return source
		? t("chat.quickPrompts.externalTextHeadingWithSource", { count, source })
		: t("chat.quickPrompts.externalTextHeading", { count });
}

/**
 * Plan a URI fire (pure, total). The rules, all from the spec:
 *
 * - Always a new foreground tab; never the composer the user was typing in.
 * - Stage by default. Send only for a BARE link (nothing beyond `prompt`) to a
 *   `uri send: true` prompt — any outside value forces staging.
 * - Agent/mode precedence: link, then note, then the default agent. A note
 *   with `uri override: false` ignores the link's agent and mode. Resolution
 *   goes through `resolvePromptTarget` (no active tab, so it always yields a
 *   new tab; an unknown agent fails loud; a mode travels raw to the new tab).
 * - Outside text is stripped of invisible characters, and the selection is
 *   quoted under a heading. Decision (a): a selection on a prompt without
 *   `{{selection}}` is appended as that block, so nothing is silently lost.
 */
export function planUriFire(
	prompt: Pick<
		QuickPrompt,
		"body" | "usesSelection" | "agent" | "mode" | "uriSend" | "uriOverride"
	>,
	ext: ExternalPromptContext,
	ctx: UriFireContext,
): UriFirePlan {
	const honorLink = prompt.uriOverride !== false;
	const linkAgent = honorLink ? ext.agent : undefined;
	const linkMode = honorLink ? ext.mode : undefined;

	const target = resolvePromptTarget(
		{ agent: linkAgent ?? prompt.agent, mode: linkMode ?? prompt.mode },
		{ activeAgentId: null, activeModes: null, agents: ctx.agents },
	);
	if (target.kind === "unknown-agent") {
		return { kind: "unknown-agent", requested: target.agentId };
	}
	const agentId =
		(target.kind === "new-tab" ? target.agentId : undefined) ??
		ctx.defaultAgentId;
	const modeId = target.kind === "new-tab" ? target.modeId : undefined;

	let removedChars = 0;
	const clean = (v: string | undefined): string | undefined => {
		if (v === undefined) return undefined;
		const r = sanitizeExternalText(v);
		removedChars += r.removed;
		return r.text;
	};
	const selection = clean(ext.selection);
	const oneLine = (v: string | undefined) =>
		v === undefined ? undefined : toOneLine(v);
	const url = oneLine(clean(ext.url));
	const title = oneLine(clean(ext.title));

	const block =
		selection !== undefined
			? formatExternalBlock(
					selection,
					externalTextHeading(
						selection.length,
						claimedSourceLabel(url, title),
					),
				)
			: null;

	let text = resolvePromptText(prompt.body, block, { url, title });
	if (block !== null && !prompt.usesSelection) {
		text = text.length > 0 ? `${text}\n\n${block}` : block;
	}

	const bare = Object.values(ext).every((v) => v === undefined);
	const missingSelection = prompt.usesSelection && selection === undefined;
	const send = bare && prompt.uriSend === true && !missingSelection;

	return {
		kind: "new-tab",
		text,
		send,
		agentId,
		...(modeId ? { modeId } : {}),
		linkOrigin: linkAgent !== undefined || linkMode !== undefined,
		removedChars,
		...(missingSelection ? { reason: "no-selection" as const } : {}),
	};
}

/** Effects a URI fire needs (a strict subset of {@link QuickPromptActions}). */
export interface UriFireActions {
	openInNewTab(text: string, opts: NewTabPromptOpts): void;
	notify(message: string): void;
}

/**
 * Dispatch a URI plan. Every new tab is foreground and suppresses the
 * provisional active-note pill (the note open in Obsidian has nothing to do
 * with the email or page the user clicked from).
 */
export function executeUriPrompt(
	prompt: Pick<QuickPrompt, "label">,
	plan: UriFirePlan,
	actions: UriFireActions,
): void {
	if (plan.kind === "unknown-agent") {
		actions.notify(
			t("chat.quickPrompts.uriUnknownAgent", { agent: plan.requested }),
		);
		return;
	}
	actions.openInNewTab(plan.text, {
		send: plan.send,
		foreground: true,
		agentId: plan.agentId,
		...(plan.modeId ? { modeId: plan.modeId } : {}),
		...(plan.linkOrigin ? { linkOrigin: true } : {}),
		suppressAutoContext: true,
	});
	if (plan.removedChars > 0) {
		actions.notify(uriHiddenRemovedNotice(plan.removedChars));
	}
	if (plan.reason === "no-selection") {
		actions.notify(noSelectionNotice(prompt.label));
	}
}

export function uriHiddenRemovedNotice(count: number): string {
	return count === 1
		? t("chat.quickPrompts.uriHiddenRemoved_one")
		: t("chat.quickPrompts.uriHiddenRemoved_other", { count });
}
export function uriUnknownPromptNotice(id: string): string {
	return t("chat.quickPrompts.uriUnknownPrompt", { id });
}
export function uriNotReadyNotice(): string {
	return t("chat.quickPrompts.uriNotReady");
}
export function uriBadParamNotice(field: string): string {
	return t("chat.quickPrompts.uriBadParam", { field });
}
export function uriRateLimitedNotice(reason: "rate-limit" | "duplicate"): string {
	return reason === "duplicate"
		? t("chat.quickPrompts.uriDuplicate")
		: t("chat.quickPrompts.uriRateLimited");
}

/** A stray key is shown cut to this many code points. */
const STRAY_KEY_MAX_CHARS = 40;

/**
 * The notice for a link judged cut short. A stray key is shown with its
 * hidden characters stripped, on one line, and cut to 40 code points
 * (`Array.from`, so an emoji isn't split in half); a key that is empty once
 * cleaned, as from a trailing `&&`, is left out of the notice.
 */
export function uriCutShortNotice(
	reason: UriCutShortReason,
	key?: string,
): string {
	if (reason === "hash") return t("chat.quickPrompts.uriCutShortHash");
	if (reason === "crc") return t("chat.quickPrompts.uriCutShortCrc");
	const name = Array.from(toOneLine(sanitizeExternalText(key ?? "").text))
		.slice(0, STRAY_KEY_MAX_CHARS)
		.join("");
	return name
		? t("chat.quickPrompts.uriCutShortKey", { key: name })
		: t("chat.quickPrompts.uriCutShortUnnamed");
}

export type FirstScanState = "loaded" | "failed" | "destroyed";
export type WhenReadyState = FirstScanState | "timeout";

/** What the URI wait needs from `QuickPromptLibrary` (I494). */
export interface UriPromptLibrary {
	whenReady(
		timeoutMs: number,
		sleep: (ms: number) => Promise<void>,
	): Promise<WhenReadyState>;
	getPrompts(): readonly QuickPrompt[];
}

export type ResolvedUriPrompt =
	| QuickPromptUriParse<QuickPrompt>
	/** The library hasn't read the prompts (scan failed or outlasted the wait). */
	| { kind: "not-ready" }
	/** The plugin unloaded while the link waited. */
	| { kind: "gone" };

/**
 * Parse a quick-prompt link once the library has read the vault's prompts
 * (I494). A link that starts a vault arrives before the first scan finishes;
 * it waits up to `timeoutMs` for that scan. When the scan failed or didn't
 * finish, a link whose prompt isn't found gets `not-ready` rather than
 * `unknown-prompt`, because the plugin can't tell that the id is wrong.
 */
export async function resolveUriPrompt(
	params: Record<string, string | undefined>,
	library: UriPromptLibrary,
	opts: {
		timeoutMs: number;
		sleep: (ms: number) => Promise<void>;
	} & ParseQuickPromptUriOptions,
): Promise<ResolvedUriPrompt> {
	const state = await library.whenReady(opts.timeoutMs, opts.sleep);
	if (state === "destroyed") return { kind: "gone" };
	const parsed = parseQuickPromptUri(params, library.getPrompts(), {
		strictKeys: opts.strictKeys,
	});
	if (state !== "loaded" && parsed.kind === "unknown-prompt") {
		return { kind: "not-ready" };
	}
	return parsed;
}

/** What a URI fire needs from the plugin. plugin.ts passes the real ones. */
export interface UriFireDeps {
	/** The plugin's rate-limit state (read, then replaced). */
	rateLimit: {
		get: () => UriRateLimitState;
		set: (state: UriRateLimitState) => void;
	};
	now: () => number;
	/** The quick-prompt library; a link waits for its first scan (I494). */
	library: UriPromptLibrary;
	/** How long a link waits for that scan (`URI_PROMPTS_WAIT_MS`). */
	promptsWaitMs: number;
	/** A main-window timer, so the wait's deadline holds in a popout. */
	sleep: (ms: number) => Promise<void>;
	/** See `ParseQuickPromptUriOptions.strictKeys`. */
	strictKeys: boolean;
	planContext: () => UriFireContext;
	/**
	 * Reveal the chat view and wait for its new-tab opener. Null when the
	 * view never mounts.
	 */
	openChatView: () => Promise<{
		openPromptInNewTab: (text: string, opts: NewTabPromptOpts) => void;
	} | null>;
	notify: (message: string) => void;
	logError: (message: string, err?: unknown) => void;
}

/**
 * Handle an `obsidian://agent-console?prompt=…` fire: rate limit → damaged
 * link check → wait for the first prompt scan (I494) → parse → plan →
 * open/reveal the chat view → open a new foreground tab. A link can stage a
 * prompt; only the vault (`uri send: true`, bare link) can send. Errors are
 * a notice and a no-op — nothing is guessed or coerced.
 *
 * A damaged link is judged before the wait, because that check doesn't need
 * the prompts, so it fails at once on a cold start too.
 *
 * Every refused fire, a damaged link included, still counts against the
 * rate limit, so a redirect loop can't keep itself alive. The exception is a
 * fire that opened nothing because Agent Console wasn't ready (the prompts
 * weren't read in time, or the chat view never mounted or failed to open):
 * its repeat key is released, so the same link works again once the 2 s
 * limit passes. A fire cut off by the plugin unloading shows nothing.
 */
export async function runUriFire(
	params: Record<string, string | undefined>,
	deps: UriFireDeps,
): Promise<void> {
	const key = uriFireKey(params);
	const gate = checkUriRateLimit(deps.rateLimit.get(), key, deps.now());
	if (!gate.ok) {
		deps.notify(uriRateLimitedNotice(gate.reason));
		return;
	}
	deps.rateLimit.set(gate.state);
	const notReady = () => {
		deps.rateLimit.set(releaseUriRepeatKey(deps.rateLimit.get(), key));
		deps.notify(uriNotReadyNotice());
	};

	const cut = cutShortReason(params, deps.strictKeys);
	if (cut) {
		deps.notify(uriCutShortNotice(cut.reason, cut.key));
		return;
	}

	const parsed = await resolveUriPrompt(params, deps.library, {
		timeoutMs: deps.promptsWaitMs,
		sleep: deps.sleep,
		strictKeys: deps.strictKeys,
	});
	if (parsed.kind === "gone") return;
	if (parsed.kind === "not-ready") {
		deps.logError("[QuickPrompts] URI: prompts not read before the link's wait ended");
		notReady();
		return;
	}
	if (parsed.kind === "cut-short") {
		deps.notify(uriCutShortNotice(parsed.reason, parsed.key));
		return;
	}
	if (parsed.kind === "unknown-prompt") {
		deps.notify(uriUnknownPromptNotice(parsed.promptId));
		return;
	}
	if (parsed.kind === "bad-param") {
		deps.notify(uriBadParamNotice(parsed.field));
		return;
	}

	const plan = planUriFire(parsed.prompt, parsed.context, deps.planContext());
	if (plan.kind === "unknown-agent") {
		executeUriPrompt(parsed.prompt, plan, {
			openInNewTab: () => {},
			notify: deps.notify,
		});
		return;
	}

	let view: Awaited<ReturnType<UriFireDeps["openChatView"]>> = null;
	try {
		view = await deps.openChatView();
		if (!view) deps.logError("[QuickPrompts] URI: chat view never mounted");
	} catch (err) {
		deps.logError("[QuickPrompts] URI: opening the chat view failed", err);
	}
	if (!view) {
		notReady();
		return;
	}
	executeUriPrompt(parsed.prompt, plan, {
		openInNewTab: (text, opts) => {
			view.openPromptInNewTab(text, opts);
		},
		notify: deps.notify,
	});
}

// ============================================================================
// Slice 2 — chip visibility (D6): always-show ∪ tag-matched
// ============================================================================

/**
 * Tag matcher used by the `tags` key of a `show when:` condition. An
 * **empty/undefined** scope matches **nothing**. A scoped tag matches on
 * **any** of the note's tags, with **nested** matching: scope tag `NoteType`
 * matches note tag `NoteType/DailyNote`. Case-insensitive, `#`-tolerant.
 */
export function tagsMatch(
	promptTags: string[] | undefined,
	noteTags: string[],
): boolean {
	if (!promptTags || promptTags.length === 0) return false;
	const clean = (t: string) => t.toLowerCase().replace(/^#/, "");
	const notes = noteTags.map(clean);
	return promptTags.some((promptTag) => {
		const p = clean(promptTag);
		return notes.some((n) => n === p || n.startsWith(`${p}/`));
	});
}

/** The active note's matchable context: its tags + parsed frontmatter. */
export interface NoteMatchContext {
	/** All tags on the note (frontmatter + inline), from `getAllTags`. */
	tags: string[];
	/** The note's parsed frontmatter, or null when it has none. */
	frontmatter: Record<string, unknown> | null;
}

/**
 * Equality / list-membership of a frontmatter value against a condition value.
 * Scalars compare by trimmed, case-insensitive string; a list matches when any
 * item equals the condition value. `undefined` / `null` never matches.
 */
export function propertyMatches(
	noteValue: unknown,
	condValue: string,
): boolean {
	const want = condValue.trim().toLowerCase();
	const eq = (v: unknown): boolean => {
		if (typeof v === "string") return v.trim().toLowerCase() === want;
		if (typeof v === "number" || typeof v === "boolean")
			return String(v).toLowerCase() === want;
		return false;
	};
	return Array.isArray(noteValue) ? noteValue.some(eq) : eq(noteValue);
}

/**
 * Whether a frontmatter value counts as **present** for an `exists` condition:
 * anything other than absent, null, an empty/whitespace-only string, or an
 * empty list. `false` and `0` DO count — the property is there; write
 * `key=true` when you mean truthiness rather than presence.
 */
export function propertyExists(noteValue: unknown): boolean {
	if (noteValue === undefined || noteValue === null) return false;
	if (typeof noteValue === "string") return noteValue.trim().length > 0;
	if (Array.isArray(noteValue)) return noteValue.length > 0;
	return true;
}

/**
 * Whether a single `show when:` condition matches the active note.
 *
 * - `exists` — the note HAS the property (non-empty). Bare `tags` means the
 *   note has at least one tag.
 * - `equals` — the `tags` key routes to the tag matcher (nested, `#`-tolerant);
 *   any other key is frontmatter equality / list-membership.
 */
export function conditionMatches(
	cond: ShowWhenCondition,
	note: NoteMatchContext,
): boolean {
	if (cond.kind === "exists") {
		if (cond.key === "tags") return note.tags.length > 0;
		return propertyExists(note.frontmatter?.[cond.key]);
	}
	if (cond.key === "tags") return tagsMatch([cond.value], note.tags);
	return propertyMatches(note.frontmatter?.[cond.key], cond.value);
}

/**
 * Whether a prompt belongs in the **resting chip row** for the active note.
 * Two explicit ways in — never "untagged ⇒ always shows":
 *
 * - `alwaysShow` (the `always show` checkbox) → a **global** chip on every note.
 * - `showWhen` conditions that ALL match the note (AND) → a **contextual** chip.
 *   Each condition is either `key=value` (equality) or a bare `key` (the note
 *   has that property at all).
 *
 * Neither ⇒ **search-only**: findable in the picker, never in the resting row.
 */
export function promptInRestingRow(
	prompt: Pick<QuickPrompt, "alwaysShow" | "showWhen" | "matchAny">,
	note: NoteMatchContext,
): boolean {
	if (prompt.alwaysShow === true) return true;
	const conds = prompt.showWhen;
	// No conditions ⇒ search-only. `matchAny` NEVER widens an empty list (an
	// `Array.prototype.some` over [] is false, but state it so the intent is
	// explicit): the two ways into the resting row stay `always show` and a
	// non-empty, satisfied `show when`.
	if (!conds || conds.length === 0) return false;
	return prompt.matchAny === true
		? conds.some((cond) => conditionMatches(cond, note))
		: conds.every((cond) => conditionMatches(cond, note));
}

/**
 * The resting chip set for the active note: `always-show ∪ show-when-matched`.
 * Search-only prompts (no `always show`, no matching `show when`) are excluded.
 * Empty result ⇒ the chips row renders nothing (no row).
 */
export function matchPromptsForNote(
	prompts: QuickPrompt[],
	note: NoteMatchContext,
): QuickPrompt[] {
	return prompts.filter((prompt) => promptInRestingRow(prompt, note));
}

/**
 * Whether a chip is disabled in place. A current-tab prompt (`!newTab`) is
 * disabled while a message is queued (composer locked, queue-of-one full); a
 * `newTab` prompt is never disabled (it spawns a fresh tab). Derived
 * render-time predicate — never a captured flag — so it stays correct as the
 * matched set changes on editor-tab switches.
 */
export function quickPromptButtonDisabled(
	prompt: Pick<QuickPrompt, "newTab">,
	hasPendingQueue: boolean,
): boolean {
	return !prompt.newTab && hasPendingQueue;
}

// ============================================================================
// Slice 3 — launcher (Option E): chip count cap + `!` trigger + dropdown rank
//
// Borderless resting chips (count-capped to a single line) + a composer
// `!`-trigger that opens the quick-prompt dropdown. All pure: the cap, the
// token parse/strip, and the ranker are unit-testable without React/Obsidian.
// See [[Agent Console Quick Prompts UX Refinement]] § Next steps → slice 3.
// ============================================================================

/** Result of capping the resting chip row to keep it single-line. */
export interface CappedRestingChips {
	/** Chips to render (first `max`, or all when uncapped). */
	shown: QuickPrompt[];
	/** How many matched prompts folded out of the row (0 when none). */
	overflowCount: number;
}

/**
 * Cap the resting chip row to a single line. The first `max` matched chips
 * render; the remainder fold into the `+N` affordance (which focuses the
 * composer and inserts `!` to search). `max <= 0` disables the cap.
 */
export function capRestingChips(
	matched: QuickPrompt[],
	max: number,
): CappedRestingChips {
	if (max <= 0 || matched.length <= max) {
		return { shown: matched, overflowCount: 0 };
	}
	return {
		shown: matched.slice(0, max),
		overflowCount: matched.length - max,
	};
}

/**
 * Parse the composer's quick-prompt `!` trigger from the text up to the caret.
 * Returns the query after `!`, or null when no trigger is active.
 *
 * Fires ONLY at the start of a line — the start of the composer, or right
 * after a newline — NOT after a space mid-line, so prose like "see you later !"
 * does not false-trigger (maintainer steer 2026-06-28). `foo!bar` mid-word also
 * doesn't trigger. Once triggered, the query spans the rest of the line
 * INCLUDING spaces (QP-I15: a `!` at line start is clear quick-prompt intent,
 * so `!Daily brief` yields the query "Daily brief" — needed to find or create
 * multi-word-named prompts inline); it terminates only at a newline or a second
 * `!`. A bare `!` at line start yields an empty query (show all).
 */
export function parseQuickPromptTrigger(
	textBeforeCaret: string,
): string | null {
	const m = /(?:^|\n)!([^\n!]*)$/.exec(textBeforeCaret);
	if (!m) return null;
	// `![[` is an embed reference — the note picker owns it, not quick prompts.
	if (m[1].startsWith("[[")) return null;
	return m[1];
}

/**
 * Remove only the active `!` token (from its `!` to the caret), preserving any
 * surrounding draft text (No-silent-data-loss / append-safe). Used when a
 * prompt fires from the composer dropdown — the prompt is sent/staged via the
 * engine, so its `!query` token is stripped from the composer.
 */
export function stripQuickPromptTrigger(
	input: string,
	cursorPos: number,
): string {
	const before = input.slice(0, cursorPos);
	const after = input.slice(cursorPos);
	const m = /(^|\n)!([^\n!]*)$/.exec(before);
	if (!m) return input;
	// Keep everything up to and including the leading newline (m[1]); drop
	// from the `!` onward.
	const keep = m.index + m[1].length;
	return before.slice(0, keep) + after;
}

/**
 * Rank prompts for the launcher dropdown. Empty query → all prompts in their
 * stable library order. Non-empty → only prompts the `scorer` matches, sorted
 * by descending score. In production the scorer is Obsidian's sanctioned
 * `prepareFuzzySearch(query)` (a `(text) => SearchResult | null`); injecting it
 * keeps this pure and unit-testable. Falls back to a case-insensitive substring
 * match on the label when no scorer is supplied.
 */
export function rankLauncherPrompts(
	prompts: QuickPrompt[],
	query: string,
	scorer?: (text: string) => { score: number } | null,
): QuickPrompt[] {
	const q = query.trim();
	if (q === "") return prompts;
	if (!scorer) {
		const ql = q.toLowerCase();
		return prompts.filter((prompt) =>
			prompt.label.toLowerCase().includes(ql),
		);
	}
	const scored: { prompt: QuickPrompt; score: number }[] = [];
	for (const prompt of prompts) {
		const result = scorer(prompt.label);
		if (result) scored.push({ prompt, score: result.score });
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.map((s) => s.prompt);
}

// ============================================================================
// Slice 4 — creation flow (D4): filename derivation, collision disambiguation,
// templated-note builder, create-on-no-match decision, composer-label
// derivation. All pure; the file write + open is the service/UI layer.
// See [[Agent Console Quick Prompts UX Refinement]] § Creating quick prompts
// (D4) + § Prior art + UX grounding.
// ============================================================================

/** Placeholder body seeded into a brand-new prompt note (no captured text). */
export const NEW_PROMPT_BODY_PLACEHOLDER = [
	"Write your prompt here.",
	"",
	"---",
	"",
	"Notes & help — everything below this line is ignored; only the text above the --- is sent. Keep it, edit it, or jot draft variations here.",
	"",
	"Set the label above, then choose where this prompt's chip appears:",
	"- `open in new tab`: runs in a new chat tab instead of this one.",
	"- `always show`: the chip shows on every note.",
	"- `show when`: the chip shows only on matching notes. Add one list item per condition, like `type=meeting`, `tags=people`, or `status=open`. A bare property name like `source-url`, for example, matches any note that has it, whatever its value.",
	"- `show when any`: leave it unchecked and every condition listed in `show when` must match. Check it and the chip shows when any one of them matches.",
	"- `order`: a number that sorts this prompt in the chip row and `!` list — lower comes first (`order: 0` pins it leftmost). Leave it blank to sort after pinned prompts, alphabetically.",
	"",
	"Set none of these and the prompt stays out of the chip row — type `!` in the composer to run it.",
	"",
	"To pull in text you've selected in a note, write `{{selection}}` in your prompt above.",
	"",
	"Guide: https://donivatamazondotcom.github.io/obsidian-agent-console/usage/quick-prompts",
].join("\n");

/** Cap on a label derived from composer text (first line can be long). */
export const MAX_DERIVED_LABEL_LENGTH = 60;

/** Fallback name when a label yields no usable filename / no composer text. */
function fallbackPromptName(): string {
	return t("chat.quickPrompts.newPromptName");
}

/**
 * Derive a filesystem-safe basename (no extension, no folder) from a label.
 * Strips the characters Obsidian / Note Refactor reject in filenames
 * (`# : \ / * ? " < > |`), collapses whitespace runs to a single space, and
 * trims. Emoji and ordinary spaces are preserved. A blank / symbol-only result
 * falls back to "New prompt". (Note Refactor strips the same set — see
 * [[Agent Console Quick Prompts UX Refinement]] § Prior art.)
 */
export function deriveFilenameBase(label: string): string {
	const cleaned = label
		.replace(/[#:\\/*?"<>|]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return cleaned.length > 0 ? cleaned : fallbackPromptName();
}

/**
 * Disambiguate a desired basename against existing basenames so a create never
 * overwrites an existing note (No-silent-data-loss). Returns the desired name
 * when free, else appends " 1", " 2", … (Obsidian's new-file convention).
 * Comparison is case-insensitive (macOS filesystem safety).
 */
export function disambiguateFilename(
	desired: string,
	existing: string[],
): string {
	const taken = new Set(existing.map((n) => n.toLowerCase()));
	if (!taken.has(desired.toLowerCase())) return desired;
	let n = 1;
	while (taken.has(`${desired} ${n}`.toLowerCase())) n++;
	return `${desired} ${n}`;
}

/** A templated new-prompt note: typed frontmatter + body. */
export interface NewPromptNote {
	frontmatter: Record<string, unknown>;
	body: string;
}

/**
 * Build a templated new-prompt note. Seeds `label` plus the two unchecked
 * toggle properties (`open in new tab`, `always show`) so the author just flips
 * them, and a body — the captured text when provided (verbatim), else the
 * placeholder. The adapter applies the frontmatter via
 * FileManager.processFrontMatter so Obsidian renders real typed toggles.
 */
export function buildNewPromptNote(opts: {
	label: string;
	body?: string;
}): NewPromptNote {
	const hasBody = (opts.body?.trim().length ?? 0) > 0;
	return {
		frontmatter: {
			// Never write an empty label (QP-I08) — a blank label renders as an
			// "Empty" property dead end; fall back to the standard name.
			label:
				opts.label.trim().length > 0 ? opts.label : fallbackPromptName(),
			"open in new tab": false,
			"always show": false,
			// Seed the contextual-scope property (empty = search-only) so it
			// shows in the note's Properties for the author to fill in. Each
			// item is a `property=value` condition (e.g. `type=meeting`) or a
			// bare property name (existence).
			"show when": [],
			// Seeded IMMEDIATELY after `show when` (asserted by SWA-T4) so the
			// Properties panel renders the combining toggle right beneath the
			// condition pills — the affordance that ties the two together.
			// Unchecked ⇒ ALL conditions must match.
			"show when any": false,
			// Seed an empty `order` (discoverability parity with `show when`)
			// so the sort-key slot shows in Properties. `null` renders blank and
			// parseOrder treats it as unset — a new prompt sorts alphabetically,
			// never auto-pinned. Author types a number (0 = leftmost) to pin.
			order: null,
		},
		body: hasBody ? (opts.body as string) : NEW_PROMPT_BODY_PLACEHOLDER,
	};
}

/** The "create quick prompt" row appended to the `!` dropdown on no match. */
export interface CreatePromptRow {
	kind: "create-prompt";
	/** The trimmed query → the new prompt's label. */
	query: string;
	/** Row label shown in the dropdown. */
	label: string;
	/**
	 * Set when the composer holds a draft (QP-I11): selecting the row captures
	 * the composer text as the new prompt's body (the save-composer flow,
	 * reachable right in the `!` list).
	 */
	fromComposer?: boolean;
}

/**
 * The "create" row that ALWAYS sits at the bottom of the launcher `!` dropdown
 * (QP-I10) — so creation is reachable on every `!`, with matches or not (mirrors
 * Quick Switcher always offering a "Create" option). Labels:
 * - composer holds a draft → `Create quick prompt from this message`, with
 *   `fromComposer` set so the handler captures the draft as the body (QP-I11);
 * - non-blank query → `Create quick prompt "<query>"`;
 * - blank query, zero prompts → `Create your first quick prompt` (on-ramp, QP-I07);
 * - blank query, prompts exist → `Create a quick prompt`.
 * A blank query creates the `New prompt` fallback note (QP-I08).
 */
export function buildCreatePromptRow(
	query: string,
	matchCount: number,
	hasDraft: boolean,
): CreatePromptRow {
	const q = query.trim();
	if (hasDraft) {
		return {
			kind: "create-prompt",
			query: q,
			label: t("chat.quickPrompts.createFromMessage"),
			fromComposer: true,
		};
	}
	if (q.length === 0) {
		return {
			kind: "create-prompt",
			query: "",
			label:
				matchCount > 0
					? t("chat.quickPrompts.create")
					: t("chat.quickPrompts.createFirst"),
		};
	}
	return {
		kind: "create-prompt",
		query: q,
		label: t("chat.quickPrompts.createNamed", { query: q }),
	};
}

/**
 * Derive a provisional label from composer text for "save composer as a
 * prompt": the first non-empty line, trimmed and capped. Blank composer →
 * "New prompt". The author renames in the opened note (Note Refactor's
 * first-line-as-name idiom).
 */
export function deriveLabelFromComposer(text: string): string {
	const firstLine = text
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (!firstLine) return fallbackPromptName();
	return firstLine.slice(0, MAX_DERIVED_LABEL_LENGTH);
}

// ============================================================================
// Launcher dropdown — circular keyboard navigation (QP-I17)
// ============================================================================

/**
 * Next selected index for wrap-around (circular) `!` dropdown navigation. The
 * Create row is always the last row (`maxIndex`), so wrapping makes it reachable
 * with a single `up` from the top — predictable, since it's always last (QP-I17).
 *
 * - `down` past the last row → `0` (top); otherwise `prev + 1`.
 * - `up` past `0` → `maxIndex` (the Create row); otherwise `prev - 1`.
 * - `maxIndex < 0` (nothing to select) → `0`.
 */
export function wrapSelectionIndex(
	prev: number,
	maxIndex: number,
	direction: "up" | "down",
): number {
	if (maxIndex < 0) return 0;
	if (direction === "down") return prev >= maxIndex ? 0 : prev + 1;
	return prev <= 0 ? maxIndex : prev - 1;
}

// ============================================================================
// Slice 6 — first-creation folder prompt
//
// On a user's FIRST quick-prompt creation, when no prompts exist yet AND the
// folder is still the default, ask once where prompts should live, persist the
// choice, then never ask again. Both gate conditions self-latch (count -> >=1
// after the first note; folder != default once a choice is persisted), so no
// extra "hasPrompted" flag is needed. All pure: the modal/suggester is a thin
// Obsidian adapter over these functions.
// See [[Agent Console Quick Prompts UX Refinement]] § Slice 6.
// ============================================================================

/**
 * Normalize a folder path for comparison and persistence: trim, convert
 * backslashes to `/`, collapse repeated slashes, and strip leading/trailing
 * slashes. Empty / root (`/`) normalize to `""` (the vault root). Mirrors the
 * essentials of Obsidian's `normalizePath` but stays Obsidian-free so the
 * logic module remains pure.
 */
export function normalizeFolderChoice(raw: string): string {
	return raw
		.trim()
		.replace(/\\/g, "/")
		.replace(/\/+/g, "/")
		.replace(/^\/+|\/+$/g, "");
}

/**
 * The first-creation folder-prompt gate (pure). Returns true iff there are no
 * prompts yet AND the configured folder is (still) the default. A power user
 * who already set a custom folder never sees the prompt; once the first prompt
 * is created the count latches the gate shut.
 */
export function shouldPromptForQuickPromptFolder(input: {
	/** Current number of parsed prompts in the library. */
	promptCount: number;
	/** The configured `quickPromptsFolder` setting. */
	folder: string;
	/** `DEFAULT_SETTINGS.quickPromptsFolder` — sourced, never hardcoded. */
	defaultFolder: string;
}): boolean {
	if (input.promptCount > 0) return false;
	return (
		normalizeFolderChoice(input.folder) ===
		normalizeFolderChoice(input.defaultFolder)
	);
}

/**
 * Filter vault folder paths for the folder suggester. Empty/whitespace query
 * returns all folders (in their given order); otherwise a case-insensitive
 * substring match on the path. Pure, so the suggester's `getSuggestions` is
 * unit-testable without an Obsidian harness.
 */
export function filterFolderSuggestions(
	folders: string[],
	query: string,
): string[] {
	const q = query.trim().toLowerCase();
	if (q === "") return folders;
	return folders.filter((folder) => folder.toLowerCase().includes(q));
}

/** Injected dependencies for the first-creation folder-prompt orchestration. */
export interface CreateFolderGateDeps {
	/** Current number of parsed prompts in the library. */
	promptCount: number;
	/** The configured `quickPromptsFolder` setting. */
	folder: string;
	/** `DEFAULT_SETTINGS.quickPromptsFolder`. */
	defaultFolder: string;
	/** Open the folder-choice modal; resolves the chosen folder, or null on Cancel. */
	chooseFolder: () => Promise<string | null>;
	/** Persist the chosen folder (single settings writer) + rescan. */
	persistFolder: (folder: string) => Promise<void>;
	/** Create the prompt note (the existing clobber-safe path). */
	create: () => Promise<void>;
}

/**
 * Orchestrate creation behind the first-creation folder-prompt gate (pure
 * control flow over injected side effects, so it is unit-testable without an
 * Obsidian harness — the same testability tenet as the resolvers above):
 *
 * - Gate closed (prompts exist, or folder already non-default) → create directly.
 * - Gate open → open the folder modal. **Cancel (null) aborts the whole
 *   creation** — no persist, no note written (No-silent-data-loss). A choice
 *   is normalized, persisted via the single settings writer, then the note is
 *   created.
 */
export async function runCreateWithFolderGate(
	deps: CreateFolderGateDeps,
): Promise<void> {
	const gateOpen = shouldPromptForQuickPromptFolder({
		promptCount: deps.promptCount,
		folder: deps.folder,
		defaultFolder: deps.defaultFolder,
	});
	if (gateOpen) {
		const chosen = await deps.chooseFolder();
		if (chosen === null) return; // Cancel — abort creation entirely.
		await deps.persistFolder(normalizeFolderChoice(chosen));
	}
	await deps.create();
}
