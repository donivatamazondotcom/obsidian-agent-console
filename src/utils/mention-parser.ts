import type { MetadataCache, TFile } from "obsidian";
import { getLogger } from "./logger";

// Interface for mention service to avoid circular dependency
export interface IMentionService {
	getAllFiles(): TFile[];
}

// Mention detection utilities
export interface MentionContext {
	/** Trigger index: the `@` for the at-form, else the first `[` of `[[`. */
	start: number;
	/** End of the text a pick replaces: the caret, or through a `]]` ahead of it. */
	end: number;
	/** Text the picker searches on. */
	query: string;
	/** `at` = `@query` / `@[[query`; `bare` = `[[query` / `![[query`. */
	form: "at" | "bare";
	/** A `!` immediately precedes the `[[` (kept on insert). */
	embed: boolean;
}

/**
 * Detect the note-picker trigger at the caret ([[Wikilink Note References in
 * the Composer]] § Trigger detection). Both steps look only at the current
 * line, from the last newline before the caret up to the caret.
 *
 * 1. An open `[[` (no `]]` between it and the caret) is the trigger, in the
 *    at-form when `@` precedes it. A query holding `|`, `#` or `^` closes it
 *    (the user is writing an alias, heading or block ref by hand).
 * 2. Otherwise the simple `@query` rule applies; that run closes once its
 *    query holds `[[`, so a link written after an `@` ends the `@` run.
 *
 * No code-span check here: this runs per keystroke and exclusion applies at
 * send and render only.
 */
export function detectMention(
	text: string,
	cursorPosition: number,
): MentionContext | null {
	if (cursorPosition < 0 || cursorPosition > text.length) {
		getLogger().log("[detectMention] Invalid cursor position:", cursorPosition);
		return null;
	}

	const before = text.slice(0, cursorPosition);
	const lineStart = before.lastIndexOf("\n") + 1;
	const line = before.slice(lineStart);

	// Step 1 — an open [[ on this line.
	const open = line.lastIndexOf("[[");
	if (open !== -1 && line.indexOf("]]", open) === -1) {
		const query = line.slice(open + 2);
		if (/[|#^]/.test(query)) return null;
		const bracket = lineStart + open;
		const isAt = bracket > 0 && text[bracket - 1] === "@";
		const embed = !isAt && bracket > 0 && text[bracket - 1] === "!";
		return {
			start: isAt ? bracket - 1 : bracket,
			end: linkEndAhead(text, cursorPosition),
			query,
			form: isAt ? "at" : "bare",
			embed,
		};
	}

	// Step 2 — the simple @query form. Spaces are allowed so multi-word titles
	// match like the quick switcher; Esc-to-dismiss handles a stray @ in prose.
	const atIndex = line.lastIndexOf("@");
	if (atIndex === -1) return null;
	const query = line.slice(atIndex + 1);
	if (query.includes("[[")) return null;
	return {
		start: lineStart + atIndex,
		end: cursorPosition,
		query,
		form: "at",
		embed: false,
	};
}

/**
 * When the caret sits inside a link, a pick replaces the rest of it: the end
 * extends through the next `]]` if that comes before any newline or `[[`.
 */
function linkEndAhead(text: string, caret: number): number {
	const after = text.slice(caret);
	const close = after.indexOf("]]");
	if (close === -1) return caret;
	const newline = after.indexOf("\n");
	const reopen = after.indexOf("[[");
	if (newline !== -1 && newline < close) return caret;
	if (reopen !== -1 && reopen < close) return caret;
	return caret + close + 2;
}

/**
 * Replace the active trigger with the picked note's link text. Nothing is
 * padded: Obsidian's own `[[` suggest adds no spaces, and the caret lands
 * right after `]]`. The `!` of an embed sits before `start`, so it is kept.
 */
export function replaceMention(
	text: string,
	mentionContext: MentionContext,
	linktext: string,
): { newText: string; newCursorPos: number } {
	const before = text.slice(0, mentionContext.start);
	const after = text.slice(mentionContext.end);
	const core =
		mentionContext.form === "at" ? `@[[${linktext}]]` : `[[${linktext}]]`;
	return {
		newText: before + core + after,
		newCursorPos: before.length + core.length,
	};
}

// ── Note references (both forms) ────────────────────────────────────────────

export interface NoteReference {
	/** Start of the reference (the `@` for the at-form, else the first `[`). */
	start: number;
	/** Index just past the closing `]]`. */
	end: number;
	form: "at" | "bare";
	/** A `!` immediately precedes a bare reference. */
	embed: boolean;
	/** Link target with `#…`, `^…` and `|…` removed — what resolution uses. */
	linkpath: string;
	/** Display text after `|`, when given. */
	alias?: string;
}

const REFERENCE_RE = /(@|!)?\[\[([^[\]\n]+)\]\]/g;

/**
 * Every note reference in `text`, in order, outside code spans and fenced
 * code blocks. `bare: false` returns at-form references only.
 */
export function findNoteReferences(
	text: string,
	options: { bare?: boolean } = {},
): NoteReference[] {
	const includeBare = options.bare ?? true;
	const code = codeRanges(text);
	const inCode = (i: number) => code.some(([s, e]) => i >= s && i < e);
	const refs: NoteReference[] = [];

	for (const m of text.matchAll(REFERENCE_RE)) {
		const prefix = m[1];
		const bracket = (m.index ?? 0) + (prefix ? 1 : 0);
		if (inCode(bracket)) continue;
		const form = prefix === "@" ? "at" : "bare";
		if (form === "bare" && !includeBare) continue;
		const inner = m[2];
		const pipe = inner.indexOf("|");
		const target = pipe === -1 ? inner : inner.slice(0, pipe);
		const linkpath = target.split(/[#^]/)[0].trim();
		if (linkpath.length === 0) continue;
		const ref: NoteReference = {
			start: form === "at" ? bracket - 1 : bracket,
			end: (m.index ?? 0) + m[0].length,
			form,
			embed: prefix === "!",
			linkpath,
		};
		if (pipe !== -1) ref.alias = inner.slice(pipe + 1);
		refs.push(ref);
	}
	return refs;
}

/**
 * Half-open ranges of `text` that are code (CommonMark rules, simplified):
 * fences of 3+ backticks or tildes, closed by a line of the same character at
 * least as long (an unclosed fence runs to the end), and code spans that end
 * at the next backtick run of the same length (an unmatched run is literal).
 * Not handled (I393): indented code blocks and fences nested in list items or
 * block quotes.
 */
export function codeRanges(text: string): Array<[number, number]> {
	const ranges: Array<[number, number]> = [];
	const lines = text.split("\n");
	let offset = 0;
	let fence: { char: string; len: number; start: number } | null = null;
	let segmentStart = 0;

	for (const line of lines) {
		const lineEnd = offset + line.length;
		// A backtick fence's info string can't contain backticks (CommonMark),
		// so a line like ```js``` is an inline code span, not a fence.
		const m = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
		if (fence) {
			const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
			if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
				ranges.push([fence.start, lineEnd]);
				fence = null;
				segmentStart = lineEnd + 1;
			}
		} else if (m) {
			spanRanges(text, segmentStart, offset, ranges);
			fence = { char: m[1][0], len: m[1].length, start: offset };
		}
		offset = lineEnd + 1;
	}
	if (fence) {
		ranges.push([fence.start, text.length]);
	} else {
		spanRanges(text, segmentStart, text.length, ranges);
	}
	return ranges;
}

function spanRanges(
	text: string,
	from: number,
	to: number,
	out: Array<[number, number]>,
): void {
	let i = from;
	while (i < to) {
		if (text[i] !== "`") {
			i++;
			continue;
		}
		let n = 0;
		while (i + n < to && text[i + n] === "`") n++;
		let j = i + n;
		let closed = -1;
		while (j < to) {
			if (text[j] !== "`") {
				j++;
				continue;
			}
			let k = 0;
			while (j + k < to && text[j + k] === "`") k++;
			if (k === n) {
				closed = j;
				break;
			}
			j += k;
		}
		if (closed === -1) {
			i += n; // unmatched run: literal backticks
			continue;
		}
		out.push([i, closed + n]);
		i = closed + n;
	}
}

// At-form `@[[…]]` references in text, matched to files by basename (the
// Channel 3 fallback when no resolved `mentionPaths` are given, and the
// legacy autoMention path). Code spans and fences are excluded.
export function extractMentionedNotes(
	text: string,
	noteMentionService: IMentionService,
): Array<{ noteTitle: string; file: TFile | undefined }> {
	const result: Array<{ noteTitle: string; file: TFile | undefined }> = [];
	const seen = new Set<string>(); // Avoid duplicates

	for (const ref of findNoteReferences(text, { bare: false })) {
		const noteTitle = ref.linkpath;
		if (seen.has(noteTitle)) continue;
		seen.add(noteTitle);
		const file = noteMentionService
			.getAllFiles()
			.find((f: TFile) => f.basename === noteTitle);
		result.push({ noteTitle, file });
	}

	return result;
}

/**
 * Resolve a reference's linkpath to a markdown note. Every consumer (pills,
 * inlining, the bubble chip) resolves with an empty source path, so all three
 * agree on the same note for an ambiguous basename on every render.
 */
export function resolveNoteReference(
	metadataCache: Pick<MetadataCache, "getFirstLinkpathDest">,
	linkpath: string,
): TFile | null {
	const file = metadataCache.getFirstLinkpathDest(linkpath, "");
	return file && file.extension === "md" ? file : null;
}
