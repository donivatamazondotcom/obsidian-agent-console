/**
 * Tool Call Summary Utilities
 *
 * Pure functions for deriving the one-row summary of a tool-call message:
 *   - countLines: total rendered line count across input + output content
 *   - extractPreviewLine: last meaningful output line, truncated for the summary row
 *
 * Used by `ToolCallBlock` (and any future tool-call surface) to render the
 * collapsed "▶ <tool> · <status> · <preview> [N lines]" row without expanding
 * the full block.
 *
 * Design notes:
 *   - Both functions are pure and easy to unit-test.
 *   - Terminal content carries only a terminalId — its actual output lives
 *     in a separate streaming pipeline (TerminalBlock polls AcpClient.terminal).
 *     For C2/C3 we count the in-message structure only; live terminal-stream
 *     line counting comes in C5 along with the live preview update.
 *   - Diffs count the larger of (oldText lines, newText lines) — the rendered
 *     diff width is dominated by whichever side is bigger plus context.
 *   - rawInput / rawOutput are JSON-serialized only when contributing to the
 *     line count; their nested-object values are flattened to a heuristic
 *     line count rather than rendered.
 */

import type { MessageContent, ToolResultBlock } from "../types/chat";
import { computeDiffLines } from "./toolCallDiff";

type ToolCallContent = Extract<MessageContent, { type: "tool_call" }>;

const PREVIEW_MAX_CHARS = 120;

/**
 * Does this tool call have content blocks the expanded body actually renders?
 *
 * `ToolCallBlock` only renders `diff` and `terminal` blocks (plus the permission
 * banner and, for `execute` calls, a command strip). When a tool call has neither
 * a diff nor a terminal block, the body falls back to rendering the raw
 * input/output payload — see `formatRawPayload`.
 */
export function hasRenderableContent(content: ToolCallContent): boolean {
	return (
		(!!content.content &&
			content.content.some(
				(block) => block.type === "diff" || block.type === "terminal",
			)) ||
		// I549: a Review changes row renders the diffs of the files it covers.
		!!content.reviewFiles?.some((f) => (f.diffs?.length ?? 0) > 0)
	);
}

/**
 * The text a tool-result text block shows (I459 smoke P3, code review r4 M1).
 * Results render as plain text (Decision 5). Claude Code's Bash wraps the
 * output in one markdown fence ("```console … ```") and puts the unwrapped
 * output in `rawOutput`. So the fence counts as the agent's wrapper, and the
 * inside is shown, only when the whole text is one fence (three or more
 * backticks, matching close) and `rawOutput` is a string equal to the
 * inside. Any other text, including a tool's own fenced output, is shown
 * as it came.
 */
const SINGLE_FENCE = /^(`{3,})[^\n`]*\n([\s\S]*?)\n?\1[ \t]*\n?$/;

export function resultDisplayText(text: string, rawOutput: unknown): string {
	if (typeof rawOutput !== "string") return text;
	const m = SINGLE_FENCE.exec(text);
	if (!m) return text;
	return rawOutput.trim() === m[2].trim() ? m[2] : text;
}

/**
 * The tool-result blocks (standard ACP `content` items, I459 C3) of a row,
 * in order. Empty when the row has none.
 */
export function resultBlocks(content: ToolCallContent): ToolResultBlock[] {
	const out: ToolResultBlock[] = [];
	for (const item of content.content ?? []) {
		if (item.type === "content") out.push(item.content);
	}
	return out;
}

/**
 * Lines a block of plain text renders as in a `<pre>`: one per line, with a
 * single trailing newline not adding an empty line. Empty text renders
 * nothing (0).
 */
export function textLineCount(text: string): number {
	if (text.length === 0) return 0;
	let lines = 1;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) lines++;
	}
	return text.charCodeAt(text.length - 1) === 10 ? lines - 1 : lines;
}

/**
 * Line counts per block, cached on the block object. Blocks are immutable:
 * a merge replaces them with new objects (C2) and keeps unchanged ones by
 * reference, so a streaming row re-counts only what changed (Performance:
 * ≤ 1 ms per flush for a 1,000-line result).
 */
const blockLineCache = new WeakMap<ToolResultBlock, number>();
/** Text blocks, keyed by the text actually shown (r4 M1: it can depend on rawOutput). */
const textLineCache = new WeakMap<ToolResultBlock, { shown: string; lines: number }>();

/** Lines `ToolResultContent` renders for one block of a row with this `rawOutput`. */
export function countResultBlockLines(
	block: ToolResultBlock,
	rawOutput?: unknown,
): number {
	if (block.type === "text") {
		const shown = resultDisplayText(block.text, rawOutput);
		const hit = textLineCache.get(block);
		if (hit && hit.shown === shown) return hit.lines;
		const lines = textLineCount(shown);
		textLineCache.set(block, { shown, lines });
		return lines;
	}
	const cached = blockLineCache.get(block);
	if (cached !== undefined) return cached;
	let lines: number;
	switch (block.type) {
		case "resource":
			lines =
				block.resource.kind === "text"
					? 1 + textLineCount(block.resource.text)
					: 1;
			break;
		default:
			// image, audio, resource_link, and every placeholder: one line.
			lines = 1;
	}
	blockLineCache.set(block, lines);
	return lines;
}

/**
 * Does `rawOutput` only repeat what the row's result blocks already render?
 * Then the body leaves it out (C3) and a saved transcript drops it when the
 * row has media. It is a repeat when rawOutput is the shown text, an object
 * whose one field is that text, or an array of content items (bare or under
 * `content`) whose texts equal the shown text and whose image/audio items
 * carry the same `data` as a rendered block.
 */
export function rawOutputRepeatsContent(content: ToolCallContent): boolean {
	const raw: unknown = content.rawOutput;
	if (raw === undefined || raw === null) return false;
	const blocks = resultBlocks(content);
	const texts = blocks.flatMap((b) =>
		b.type === "text" ? [resultDisplayText(b.text, raw)] : [],
	);
	const joined = texts.join("\n").trim();
	// I459 smoke P3 (review r2 L7): media the row already renders. Claude
	// Code's Read mirrors an image into rawOutput as base64.
	const media = new Set(
		blocks.flatMap((b) =>
			(b.type === "image" || b.type === "audio") && b.data !== undefined
				? [b.data]
				: [],
		),
	);
	if (typeof raw === "string") return texts.length > 0 && raw.trim() === joined;
	if (typeof raw !== "object") return false;
	const obj = raw as { [k: string]: unknown };
	if (!Array.isArray(raw)) {
		const keys = Object.keys(obj);
		if (keys.length === 1 && typeof obj[keys[0]] === "string") {
			return texts.length > 0 && (obj[keys[0]] as string).trim() === joined;
		}
	}
	// An array of content items, bare or under `content` (MCP style).
	const inner: unknown = Array.isArray(raw) ? raw : obj.content;
	if (!Array.isArray(inner) || inner.length === 0) return false;
	const innerTexts: string[] = [];
	let mirroredMedia = 0;
	for (const item of inner as Array<{
		type?: unknown;
		text?: unknown;
		data?: unknown;
		source?: { data?: unknown };
	}>) {
		if (item?.type === "text" && typeof item.text === "string") {
			innerTexts.push(item.text);
			continue;
		}
		if (item?.type === "image" || item?.type === "audio") {
			const data =
				typeof item.data === "string" ? item.data : item.source?.data;
			if (typeof data !== "string" || !media.has(data)) return false;
			mirroredMedia++;
			continue;
		}
		return false;
	}
	if (innerTexts.length === 0) return mirroredMedia > 0;
	return texts.length > 0 && innerTexts.join("\n").trim() === joined;
}

/**
 * Format a rawInput / rawOutput object into the text the expanded body shows
 * for a generic (non-diff, non-terminal) tool call.
 *
 * Pretty-printed JSON is faithful to the payload and gives the renderer and the
 * line-count badge a single shared representation, so the badge can never again
 * promise lines the body doesn't render (the I03 "phantom body" bug). Returns an
 * empty string for absent or empty payloads so the caller can skip the block.
 */
export function formatRawPayload(
	obj: { [k: string]: unknown } | undefined,
): string {
	if (!obj || Object.keys(obj).length === 0) return "";
	try {
		return JSON.stringify(obj, null, 2);
	} catch {
		// Circular or otherwise non-serializable payload — degrade gracefully.
		return "[unserializable payload]";
	}
}

/**
 * Number of lines `JSON.stringify(value, null, 2)` would render, computed
 * structurally WITHOUT building the serialized string.
 *
 * The collapsed line-count badge recomputes on every streaming content update,
 * so serializing the whole payload there (and again in the body) would be an
 * O(size) string allocation per chunk. This walks the value and counts lines
 * instead — staying exactly consistent with what RawPayloadBlock renders on
 * expand, while paying no string-building cost. Strings keep their internal
 * newlines escaped as `\n` in JSON, so each occupies a single line (matching
 * the renderer).
 */
export function countJsonLines(value: unknown): number {
	if (value === null || typeof value !== "object") {
		return 1;
	}
	if (Array.isArray(value)) {
		if (value.length === 0) return 1; // "[]"
		let lines = 2; // "[" and "]"
		for (const item of value) {
			// undefined / function / symbol array elements serialize as `null`.
			lines +=
				item === undefined ||
				typeof item === "function" ||
				typeof item === "symbol"
					? 1
					: countJsonLines(item);
		}
		return lines;
	}
	// Plain object: keys whose value is undefined / function / symbol are omitted.
	const rendered = Object.values(value as { [k: string]: unknown }).filter(
		(v) =>
			v !== undefined && typeof v !== "function" && typeof v !== "symbol",
	);
	if (rendered.length === 0) return 1; // "{}"
	let lines = 2; // "{" and "}"
	for (const v of rendered) {
		lines += countJsonLines(v);
	}
	return lines;
}

/**
 * Count the lines the expanded body will actually render.
 *
 * The count is derived from the SAME inputs the renderer uses, so the
 * `N lines` badge always matches what expansion reveals (see I03 / I79):
 *   - diff blocks → exact `computeDiffLines(block).length`
 *   - terminal blocks → 1 (the placeholder; the live stream length is not
 *     known statically)
 *   - `execute` command strip → 1 when a command is present
 *   - tool-result blocks (I459 C3) → `countResultBlockLines`, cached per block
 *   - generic tool calls with no diff/terminal block → the rendered
 *     `rawInput` + `rawOutput` payload (via `formatRawPayload`); rawOutput
 *     is left out when it only repeats the text result
 *
 * `rawInput` / `rawOutput` are NOT counted when a diff or terminal renders,
 * because the body does not show them in that case.
 */
export function countLines(content: ToolCallContent): number {
	let total = 0;

	// Command strip — rendered in the expanded header for execute calls.
	if (
		content.kind === "execute" &&
		content.rawInput &&
		typeof content.rawInput.command === "string"
	) {
		total += 1;
	}

	// I459 C3: tool-result blocks render after any diff or terminal.
	for (const block of resultBlocks(content)) {
		total += countResultBlockLines(block, content.rawOutput);
	}

	if (hasRenderableContent(content)) {
		// Count exactly what the diff / terminal renderers will show.
		for (const block of content.content || []) {
			if (block.type === "diff") {
				total += computeDiffLines(block).length;
			} else if (block.type === "terminal") {
				// In-message placeholder; live stream length comes later.
				total += 1;
			}
		}
	}
	// I549: a Review changes row shows a path line per file, then its diffs.
	for (const file of content.reviewFiles ?? []) {
		total += 1;
		for (const diff of file.diffs ?? []) total += computeDiffLines(diff).length;
	}
	if (!hasRenderableContent(content)) {
		// Generic tool call (e.g. an MCP tool or a subagent "spawn"): the body
		// renders the raw input/output payload as pretty-printed JSON. Count the
		// lines structurally (countJsonLines) rather than serializing here — the
		// badge recomputes on every streaming update, and the full JSON.stringify
		// is deferred to RawPayloadBlock, which only mounts when the user expands.
		if (content.rawInput && Object.keys(content.rawInput).length > 0) {
			total += countJsonLines(content.rawInput);
		}
		if (
			content.rawOutput &&
			Object.keys(content.rawOutput).length > 0 &&
			!rawOutputRepeatsContent(content)
		) {
			total += countJsonLines(content.rawOutput);
		}
	}

	return total;
}

/**
 * Extract the "last meaningful output line" for the summary preview.
 *
 * Priority order:
 *   1. rawOutput.stdout — the most common useful signal for shell calls
 *   2. rawOutput.output — generic output field used by some MCP tools
 *   3. rawOutput.error / rawOutput.message — error / message strings
 *   4. The final non-empty line of any string field in rawOutput
 *   5. The title (already in the row, so this is the "no preview" fallback)
 *
 * The returned string is truncated at PREVIEW_MAX_CHARS with an ellipsis.
 * Returns an empty string if no meaningful line could be extracted —
 * the caller should hide the preview slot entirely in that case.
 *
 * Live-streaming preview behavior (C5): each render derives this from the
 * current `content`. As the ACP message-state pipeline mutates `rawOutput`
 * during execution, the preview updates without a separate subscription.
 */
export function extractPreviewLine(content: ToolCallContent): string {
	const candidates: string[] = [];

	if (content.rawOutput) {
		const out = content.rawOutput;
		if (typeof out.stdout === "string") candidates.push(out.stdout);
		if (typeof out.output === "string") candidates.push(out.output);
		if (typeof out.error === "string") candidates.push(out.error);
		if (typeof out.message === "string") candidates.push(out.message);

		// Fallback: any string-valued field
		if (candidates.length === 0) {
			for (const value of Object.values(out)) {
				if (typeof value === "string" && value.trim().length > 0) {
					candidates.push(value);
				}
			}
		}
	}

	for (const candidate of candidates) {
		const lastLine = lastNonEmptyLine(candidate);
		if (lastLine) return truncate(lastLine, PREVIEW_MAX_CHARS);
	}

	return "";
}

function lastNonEmptyLine(text: string): string {
	const lines = text.split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		const trimmed = lines[i].trim();
		if (trimmed.length > 0) return trimmed;
	}
	return "";
}

function truncate(text: string, maxLen: number): string {
	if (text.length <= maxLen) return text;
	return text.slice(0, maxLen - 1) + "…";
}
