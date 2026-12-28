import {
	WIKI_LINK_INSTRUCTION,
	TABLE_INSTRUCTION,
	LATEX_MATH_INSTRUCTION,
} from "./system-instructions";
import { isSameDirectory } from "./platform";

/**
 * Obsidian system prompt — the honest, plugin-generic orientation injected on
 * the first message of a session so a connected agent behaves natively in
 * Obsidian out of the box.
 *
 * This module is the pure composer (a resolver, per the Agent Console tenets):
 * total, no throw, no React/Obsidian runtime. It assembles a briefing string
 * from a settings selection + live session state `{ cwd, vaultRoot }`. The
 * services layer wraps the result in an `<obsidian_system_instruction>` block
 * at emit time (so the existing tab-label leak-stripper handles it) — that
 * wrapping is NOT this module's concern.
 *
 * Spec: [[Obsidian System Prompt]].
 */

// ── Block constants (shipped defaults) ──────────────────────────────────────

export const HOST_IDENTITY_BLOCK =
	"You are running inside Obsidian via the Agent Console plugin.";

/**
 * Rendering affordances. Folds in the three shipped formatting instructions
 * (wikilink, table, LaTeX) so they live in exactly one place and the legacy
 * constants stay the single source of truth for the leak-stripper sentinels.
 */
export const RENDERING_AFFORDANCES_BLOCK = [
	"Your replies are shown to the user in a chat panel and rendered as Obsidian-flavored markdown (display only — they are not saved as notes).",
	WIKI_LINK_INSTRUCTION,
	"Prefer wikilinks when referencing notes so they connect in the user's knowledge graph.",
	TABLE_INSTRUCTION,
	LATEX_MATH_INSTRUCTION,
	"Fenced `mermaid` code blocks render as diagrams, and callouts, embeds, and images render natively.",
].join(" ");

export const VAULT_COLLABORATION_BLOCK =
	"This working directory is the user's Obsidian vault, a linked knowledge " +
	"graph of markdown notes. When you create or edit notes, use Obsidian " +
	"conventions: callouts (`> [!note]`), task lists (`- [ ]`), tags (`#tag`), " +
	"and YAML frontmatter.";

/**
 * Interactive buttons (agent-emitted interactive prompts, buttons-v0).
 * Teaches the model the fenced-A2UI convention: when to offer clickable
 * choices, the exact envelope shape, and how the answer comes back. The
 * restraint wording implements the spec's D16 decision: buttons never attach
 * to an open-ended question itself, but a concrete clarifying choice that
 * unblocks one is legitimate.
 */
export const INTERACTIVE_BUTTONS_BLOCK = `<interactive_controls>
You can offer clickable choices with an A2UI surface. Use ONLY for a small set (2–5) of concrete, mutually exclusive options. Never attach buttons to an open-ended or opinion question itself; a concrete clarifying choice that unblocks one is fine. When in doubt, reply in prose with no fence. Keep prose around it so a reader without buttons can still answer by typing. At most one surface per reply.

Emit a fenced \`a2ui\` block containing EXACTLY ONE line of JSON: a v1.0 createSurface envelope with inline components. Requirements:
- the envelope has EXACTLY two top-level keys: "version":"v1.0" and "createSurface":{...}. Do NOT add any other top-level key; in particular "catalogId" is NOT a top-level key.
- inside "createSurface": "catalogId":"https://agentconsole.dev/a2ui/catalogs/buttons-v0", a unique kebab-case "surfaceId" (e.g. "scope-7f3a"), and the "components" array
- flat "components" array, exactly one with "id":"root"
- component types ONLY: Text, Row, Column, Card, Button, Divider
- each Button has "child" (a Text component's id) and "action":{"event":{"name":"...","context":{...}}}
- event names are identifiers, NOT kebab-case like the surfaceId: letters/digits/underscore only, no hyphens (e.g. "scope" or "pick_scope", never "pick-scope")
- every value is a literal — no paths, functions, checks, dataModel, URLs, or images; Text holds plain text

Example:

\`\`\`a2ui
{"version":"v1.0","createSurface":{"surfaceId":"scope-7f3a","catalogId":"https://agentconsole.dev/a2ui/catalogs/buttons-v0","components":[{"id":"root","component":"Row","children":["min","full"]},{"id":"min-l","component":"Text","text":"Minimal fix"},{"id":"min","component":"Button","child":"min-l","action":{"event":{"name":"scope","context":{"scope":"minimal"}}}},{"id":"full-l","component":"Text","text":"Full refactor"},{"id":"full","component":"Button","child":"full-l","action":{"event":{"name":"scope","context":{"scope":"full"}}}}]}}
\`\`\`

When the user clicks, their next message contains an \`a2ui\` "action" envelope with your surfaceId, the button's event name, and its context — treat it as their answer and proceed; don't re-ask.
</interactive_controls>`;

/**
 * Helper sessions ([[Obsidian System Prompt – helper sessions block]]).
 * Delegation judgment plus the host facts that change it. Sent only when the
 * receiving session has Local sessions on, Kiro doesn't offer its Conductor
 * skill and the tab isn't a helper (`ctx.helperSessions`, `sendsHelperBlock`,
 * I480, I481). The last sentences are fixed by
 * probes (Kiro Session Messaging T21): a status message to a stopped helper
 * restarts it or makes it report done, and a result that lands mid-turn
 * starts no turn of its own. The send-result sentence is fixed by Kiro Session
 * Messaging T22 (`'parent'` fails for `create_session` helpers) and T25 (the
 * parent copies the sentence's target into helper prompts).
 */
export const HELPER_SESSIONS_BLOCK =
	"Helper sessions are on for this chat. When Kiro's `create_session` tool is available, you can hand work to helper sessions that run at the same time as this chat. " +
	"Start helpers when a task splits into independent parts that each need real depth (researching several sources, reviewing separate areas of a codebase, drafting alternatives). " +
	"Each helper costs about as much as a separate chat, so use them when the parallel depth is worth it. " +
	"Stay in this chat for small, quick or step-by-step work, and for anything that depends on the conversation so far. " +
	"A helper starts as a new session from the prompt you give it, so make that prompt self-contained: the goal, the context it needs, the files it may change, and what to send back. " +
	"End each helper's prompt by asking it to send its result with `send_message` to the `sessionId` on its task notification, not to 'parent', which works only for workflow steps, because a helper that only writes a final reply sends you nothing. " +
	"Start each helper's prompt with a short plain first line naming its part of the work, such as Review Docs/Sessions, because that line becomes the helper's name. " +
	"If a helper request is declined, it may be the helper limit or the user's choice: don't retry it, do that part here or ask the user. " +
	"Helpers share this folder with you, so give each one its own files, or tasks that only read, and don't edit those files yourself while they work. " +
	"A result that arrives after your turn ends starts a new turn; one that arrives while you're working comes into that turn, so include it in your reply. " +
	"Before you end the turn, tell the user what you started. While others are still running, say briefly what came in and end the turn. " +
	"When the last one arrives, check and combine them, then report. " +
	"If the user stops a helper, no result comes; a later prompt may list it as ending a turn without messaging you. " +
	"Before you message a helper whose result seems overdue, ask the user whether to restart it: a message restarts a helper that was stopped or whose work ended when Obsidian closed, or makes it report done without finishing. " +
	"If a helper says its work was interrupted, don't tell it to rerun; ask the user first. " +
	"A working helper may answer only when it finishes, so don't wait for the answer.";

/** Working-directory block is parameterized by the resolved cwd. */
export function workingDirectoryBlock(cwd: string): string {
	return `Your working directory is ${cwd}.`;
}

/**
 * Reply-language block (slice #4) — parameterized by the English name of the
 * user's resolved locale. Emitted only when a non-English reply language is
 * active; the escape clause keeps mixed-language use working (a user who
 * writes in another language, or asks for English, still gets it). This is a
 * new English instruction about OUTPUT language — it does not translate the
 * English chrome (Decision 7 stands).
 */
export function respondInLanguageBlock(englishName: string): string {
	return (
		`The user's language is ${englishName}. Reply in ${englishName} ` +
		`unless the user writes to you in another language or asks otherwise.`
	);
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface ObsidianSystemPromptBlocks {
	hostIdentity: boolean;
	rendering: boolean;
	workingDirectory: boolean;
	vaultCollaboration: boolean;
	/** Teach the agent to offer clickable choices (fenced A2UI buttons). */
	interactiveButtons: boolean;
	/** Ask the agent to reply (and title tabs) in the user's language. */
	respondInLanguage: boolean;
	/** Guide helper sessions (sent only to sessions that stated them). */
	helperSessions: boolean;
}

export type ObsidianSystemPromptMode = "options" | "full";

export interface ObsidianSystemPromptSettings {
	blocks: ObsidianSystemPromptBlocks;
	/**
	 * The user's own additions (vault structure, conventions, preferences).
	 * Appended after the composed blocks in "options" mode. The scope-safe
	 * personalization on-ramp — user-authored, never plugin-derived.
	 */
	appendText?: string;
	/**
	 * Full hand-edited prompt. Used ONLY in "full" mode, where it replaces the
	 * entire composed prompt. The "Edit full prompt" escape seeds it with the
	 * current composed text so the user edits the real prompt.
	 */
	customText?: string;
	/** "options" = blocks + appendText (cwd-gated); "full" = customText verbatim. */
	mode?: ObsidianSystemPromptMode;
}

export interface ObsidianSystemPromptContext {
	/** The session's resolved working directory. */
	cwd: string;
	/** The vault base path. */
	vaultRoot: string;
	/**
	 * English name of the user's reply language (slice #4), or null/undefined
	 * when English is active — the respondInLanguage block is emitted only when
	 * this is set. Resolved at the call site (i18n getReplyLanguage) so this
	 * composer stays a pure resolver.
	 */
	replyLanguageName?: string | null;
	/**
	 * The receiving session has Local sessions on and doesn't offer Kiro's
	 * Conductor skill, and the tab isn't a helper (`sendsHelperBlock`, I480,
	 * I481). Read from the session's own values at send time, never the
	 * remembered picks or the agent id.
	 */
	helperSessions?: boolean;
}

export const DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS: ObsidianSystemPromptBlocks = {
	hostIdentity: true,
	rendering: true,
	workingDirectory: true,
	vaultCollaboration: true,
	interactiveButtons: true,
	respondInLanguage: true,
	helperSessions: true,
};

/**
 * Whether these settings let the helper sessions block go out at all: not in
 * "full" custom-prompt mode, and the block isn't turned off (I544 P1 sends
 * its per-turn line only when they do).
 */
export function helperBlockEnabled(
	settings: ObsidianSystemPromptSettings | undefined,
): boolean {
	if (!settings) return DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS.helperSessions;
	if ((settings.mode ?? "options") === "full") return false;
	return settings.blocks?.helperSessions !== false;
}

// ── Gating ────────────────────────────────────────────────────────────────────

/**
 * True when `cwd` is the vault root OR a descendant of it. The
 * vault-collaboration claim is honest only inside the vault tree — a cwd set to
 * an external repo must not get the "you can edit the user's vault" line.
 *
 * Broader than the spec's original `deriveCwdBanner === false` shorthand (which
 * is true only at the exact vault root): a vault SUBFOLDER cwd is still the
 * vault, so the claim should hold there too.
 */
export function isCwdInsideVault(cwd: string, vaultRoot: string): boolean {
	if (!cwd || !vaultRoot) return false;
	if (isSameDirectory(cwd, vaultRoot)) return true;
	const norm = (p: string): string =>
		p.replace(/\\/g, "/").replace(/\/+$/, "");
	return norm(cwd).startsWith(norm(vaultRoot) + "/");
}

// ── Composer ──────────────────────────────────────────────────────────────────

/**
 * Compose the host-context briefing.
 *
 * Returns the assembled briefing text, or `null` when nothing is produced.
 *
 * - In "full" mode `customText` replaces everything (verbatim, no gating).
 * - In "options" mode, enabled blocks join in a stable order, then the user's
 *   `appendText` ("Your vault context") is appended.
 * - The working-directory block is omitted when `cwd` is empty.
 * - The vault-collaboration block is gated on {@link isCwdInsideVault}.
 */
export function composeObsidianSystemPrompt(
	settings: ObsidianSystemPromptSettings,
	ctx: ObsidianSystemPromptContext,
): string | null {
	if ((settings.mode ?? "options") === "full") {
		const full = (settings.customText ?? "").trim();
		return full || null;
	}

	const { blocks } = settings;
	const parts: string[] = [];

	if (blocks.hostIdentity) parts.push(HOST_IDENTITY_BLOCK);
	if (blocks.rendering) parts.push(RENDERING_AFFORDANCES_BLOCK);
	if (blocks.workingDirectory && ctx.cwd) {
		parts.push(workingDirectoryBlock(ctx.cwd));
	}
	if (blocks.vaultCollaboration && isCwdInsideVault(ctx.cwd, ctx.vaultRoot)) {
		parts.push(VAULT_COLLABORATION_BLOCK);
	}
	if (blocks.interactiveButtons) {
		parts.push(INTERACTIVE_BUTTONS_BLOCK);
	}
	if (blocks.helperSessions && ctx.helperSessions === true) {
		parts.push(HELPER_SESSIONS_BLOCK);
	}
	if (blocks.respondInLanguage && ctx.replyLanguageName) {
		parts.push(respondInLanguageBlock(ctx.replyLanguageName));
	}

	const append = (settings.appendText ?? "").trim();
	if (append) parts.push(append);

	return parts.length > 0 ? parts.join("\n\n") : null;
}

// ── Settings normalization (trust boundary) ────────────────────────────────

export const DEFAULT_OBSIDIAN_SYSTEM_PROMPT_SETTINGS: ObsidianSystemPromptSettings =
	{
		blocks: { ...DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS },
		appendText: "",
		customText: "",
		mode: "options",
	};

/**
 * Normalize a raw, untrusted `obsidianSystemPrompt` value from persisted config
 * into a valid {@link ObsidianSystemPromptSettings}. Missing/garbage values fall
 * back to the shipped defaults (all blocks on, no custom text). Never throws.
 *
 * A fresh install or a pre-feature upgrade has no `obsidianSystemPrompt` key →
 * full defaults. (The dormant `promptInjection` keys from the superseded
 * Prompt Injection Defaults work are simply ignored here.)
 */
export function normalizeObsidianSystemPromptSettings(
	raw: unknown,
): ObsidianSystemPromptSettings {
	const obj =
		raw && typeof raw === "object" && !Array.isArray(raw)
			? (raw as Record<string, unknown>)
			: {};
	const rawBlocks =
		obj.blocks && typeof obj.blocks === "object" && !Array.isArray(obj.blocks)
			? (obj.blocks as Record<string, unknown>)
			: {};
	const b = (k: keyof ObsidianSystemPromptBlocks): boolean => {
		const v = rawBlocks[k];
		return typeof v === "boolean"
			? v
			: DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS[k];
	};
	const appendText =
		typeof obj.appendText === "string" ? obj.appendText : "";
	const customText =
		typeof obj.customText === "string" ? obj.customText : "";
	// Migration: a pre-mode config carrying non-empty customText meant
	// "replace" → preserve as "full"; otherwise default to "options".
	const mode: ObsidianSystemPromptMode =
		obj.mode === "full"
			? "full"
			: obj.mode === "options"
				? "options"
				: customText.trim()
					? "full"
					: "options";
	return {
		blocks: {
			hostIdentity: b("hostIdentity"),
			rendering: b("rendering"),
			workingDirectory: b("workingDirectory"),
			vaultCollaboration: b("vaultCollaboration"),
			interactiveButtons: b("interactiveButtons"),
			respondInLanguage: b("respondInLanguage"),
			helperSessions: b("helperSessions"),
		},
		appendText,
		customText,
		mode,
	};
}

// ── Reset confirmation gate ────────────────────────────────────────────────

/**
 * True when the settings differ from the shipped defaults in any way — a block
 * toggled off, full-prompt mode, typed vault context, or a hand-edited full
 * prompt. "Reset to defaults" discards all of that, so the UI confirms before
 * resetting whenever this is true; only a pristine, all-default state resets
 * without a prompt.
 *
 * Pure decision (per the resolver tenet) so the confirm gate is unit-testable
 * independently of the settings UI.
 */
export function obsidianSystemPromptIsCustomized(
	settings: ObsidianSystemPromptSettings,
): boolean {
	const blocksAtDefault = (
		Object.keys(
			DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS,
		) as (keyof ObsidianSystemPromptBlocks)[]
	).every(
		(k) => settings.blocks[k] === DEFAULT_OBSIDIAN_SYSTEM_PROMPT_BLOCKS[k],
	);
	return (
		!blocksAtDefault ||
		(settings.mode ?? "options") !== "options" ||
		(settings.appendText ?? "").trim() !== "" ||
		(settings.customText ?? "").trim() !== ""
	);
}
