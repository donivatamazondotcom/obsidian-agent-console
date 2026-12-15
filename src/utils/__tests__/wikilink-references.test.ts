/**
 * Wikilink note references in the composer — parser layer (T1–T4).
 *
 * Spec: [[Wikilink Note References in the Composer]]. Bare `[[Note]]` is a
 * second spelling of `@[[Note]]`: `[[` opens the note picker, a pick inserts
 * with no added spaces, and `findNoteReferences` finds both forms outside code.
 */
import { describe, it, expect } from "vitest";
import {
	detectMention,
	findNoteReferences,
	replaceMention,
} from "../mention-parser";
import { parseQuickPromptTrigger } from "../../services/quick-prompts-logic";

const at = (text: string) => detectMention(text, text.length);

// ── T1 findNoteReferences ─────────────────────────────────────────────────

describe("T1 findNoteReferences", () => {
	const paths = (text: string, opts?: { bare?: boolean }) =>
		findNoteReferences(text, opts).map((r) => r.linkpath);

	it("finds both forms, in order", () => {
		const refs = findNoteReferences("see @[[A]] and [[B]]");
		expect(refs.map((r) => [r.form, r.linkpath])).toEqual([
			["at", "A"],
			["bare", "B"],
		]);
	});

	it("strips alias, heading and block parts for resolution", () => {
		const refs = findNoteReferences("[[A|Alias]] [[B#H]] [[C^blk]] [[f/D]]");
		expect(refs.map((r) => r.linkpath)).toEqual(["A", "B", "C", "f/D"]);
		expect(refs[0].alias).toBe("Alias");
		expect(refs[1].alias).toBeUndefined();
	});

	it("flags embeds and keeps start/end on the link itself", () => {
		const text = "x ![[A]] y";
		const [r] = findNoteReferences(text);
		expect(r.embed).toBe(true);
		expect(r.form).toBe("bare");
		expect(text.slice(r.start, r.end)).toBe("[[A]]");
	});

	it("covers the @ in an at-form range", () => {
		const text = "x @[[A]] y";
		const [r] = findNoteReferences(text);
		expect(text.slice(r.start, r.end)).toBe("@[[A]]");
	});

	it("finds two on one line and ignores an unclosed link", () => {
		expect(paths("[[A]] [[B]] [[C")).toEqual(["A", "B"]);
	});

	it("excludes references in a code span", () => {
		expect(paths("use `[[A]]` and `@[[B]]` but [[C]]")).toEqual(["C"]);
	});

	it("excludes references in backtick and tilde fences", () => {
		expect(paths("```\n[[A]]\n```\n[[B]]")).toEqual(["B"]);
		expect(paths("~~~js\n@[[A]]\n~~~\n[[B]]")).toEqual(["B"]);
	});

	it("treats an unclosed fence as running to the end", () => {
		expect(paths("[[A]]\n```\n[[B]]\n[[C]]")).toEqual(["A"]);
	});

	it("treats an unmatched backtick as literal text", () => {
		expect(paths("a ` [[A]]")).toEqual(["A"]);
	});

	it("ends a code span only at a run of the same length", () => {
		expect(paths("``a ` [[A]]`` [[B]]")).toEqual(["B"]);
	});

	it("reads a ```js``` line as an inline span, not an unclosed fence", () => {
		expect(paths("```js``` then [[A]]\n[[B]]")).toEqual(["A", "B"]);
	});

	it("parses array-like brackets (they simply won't resolve)", () => {
		expect(paths("arr[[0]]")).toEqual(["0"]);
	});

	it("returns at-form only when bare is false", () => {
		expect(paths("@[[A]] [[B]]", { bare: false })).toEqual(["A"]);
	});
});

// ── T2 detectMention ─────────────────────────────────────────────────────

describe("T2 detectMention — [[ trigger", () => {
	it("opens on a bare [[", () => {
		expect(at("[[ag")).toEqual({
			start: 0,
			end: 4,
			query: "ag",
			form: "bare",
			embed: false,
		});
	});

	it("keeps the at-form for @[[", () => {
		expect(at("x @[[ag")).toMatchObject({ start: 2, form: "at", query: "ag" });
	});

	it("flags an embed and starts at the first [", () => {
		expect(at("![[ag")).toMatchObject({ start: 1, form: "bare", embed: true });
	});

	it("prefers a later [[ over an earlier @ on the line", () => {
		const text = "mail me@x.com, see [[No";
		expect(at(text)).toMatchObject({ form: "bare", start: 19, query: "No" });
	});

	it("stays closed after a pick when an earlier @ is on the line", () => {
		const text = "mail me@x.com, see [[No";
		const ctx = at(text)!;
		const { newText, newCursorPos } = replaceMention(text, ctx, "Note");
		expect(newText).toBe("mail me@x.com, see [[Note]]");
		expect(detectMention(newText, newCursorPos)).toBeNull();
	});

	it("lets [[ win over an @ typed inside it", () => {
		expect(at("[[John @")).toMatchObject({ form: "bare", query: "John @" });
	});

	it.each(["[[A|al", "[[A#He", "[[A^bl"])(
		"closes when the query has an alias, heading or block part (%s)",
		(text) => {
			expect(at(text)).toBeNull();
		},
	);

	it("closes once the caret is past ]]", () => {
		expect(at("[[Note]]")).toBeNull();
	});

	it("does not let an unclosed [[ on an earlier line block a later @", () => {
		expect(at("arr[[0 here\n\n@Pla")).toMatchObject({
			form: "at",
			query: "Pla",
		});
	});

	it("does not carry an @[[ across a newline", () => {
		expect(at("@[[foo\nbar")).toBeNull();
	});

	it("extends the replacement range through ]] ahead of the caret", () => {
		const text = "[[No|te]] tail";
		const ctx = detectMention(text, 4)!;
		expect(ctx).toMatchObject({ start: 0, end: 9, query: "No" });
	});
});

// ── T3 replaceMention ────────────────────────────────────────────────────

describe("T3 replaceMention — no padding, either form", () => {
	it.each([
		["@doc", "@[[Document]]"],
		["a @doc", "a @[[Document]]"],
		["(@doc)", "(@[[Document]])"],
		["[[doc", "[[Document]]"],
		["see[[doc", "see[[Document]]"],
	])("%s → %s", (text, expected) => {
		const caret = text.endsWith(")") ? text.length - 1 : text.length;
		const ctx = detectMention(text, caret)!;
		const { newText, newCursorPos } = replaceMention(text, ctx, "Document");
		expect(newText).toBe(expected);
		expect(newText.slice(newCursorPos)).toBe(text.slice(caret));
		expect(newText.slice(0, newCursorPos).endsWith("]]")).toBe(true);
	});

	it("replaces a whole link when the caret is inside it", () => {
		for (const text of ["[[No|te]] x", "@[[No|te]] x"]) {
			const caret = text.indexOf("|");
			const ctx = detectMention(text, caret)!;
			const { newText } = replaceMention(text, ctx, "Note");
			expect(newText).toBe(text.startsWith("@") ? "@[[Note]] x" : "[[Note]] x");
		}
	});

	it("does not consume text after a simple @ query", () => {
		const text = "@foo]] x";
		const ctx = detectMention(text, 2)!;
		const { newText } = replaceMention(text, ctx, "Note");
		expect(newText).toBe("@[[Note]]oo]] x");
	});

	it("keeps the ! of an embed", () => {
		const ctx = at("![[doc")!;
		expect(replaceMention("![[doc", ctx, "Document").newText).toBe(
			"![[Document]]",
		);
	});
});

// ── T4 quick-prompt trigger declines ![[ ─────────────────────────────────

describe("T4 parseQuickPromptTrigger", () => {
	it("declines a ! followed by [[", () => {
		expect(parseQuickPromptTrigger("![[ag")).toBeNull();
		expect(parseQuickPromptTrigger("x\n![[ag")).toBeNull();
	});

	it("still opens for an ordinary ! prompt", () => {
		expect(parseQuickPromptTrigger("!daily")).toBe("daily");
	});
});
