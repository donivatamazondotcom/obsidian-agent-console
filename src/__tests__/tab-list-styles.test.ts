/**
 * I522 — the tab list's horizontal gutter.
 *
 * Obsidian's `.prompt-results` pads its list by 12 px on every side, and the
 * tab list row added another 12 px inside its highlight, so row content sat
 * 24 px in while the header's search icon sits 12 px in. The fix narrows the
 * list's side padding to 4 px and the row's to 8 px: the row icon lines up
 * with the search icon (4 + 8 = 12) and the row ✕ with the header ✕, and long
 * titles get 24 px more room.
 *
 * jsdom applies no layout, so this pins the CSS contract. The rendered
 * geometry is checked in the smoke studio (I522 agent checks).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";

const root = postcss.parse(readFileSync(resolve(process.cwd(), "styles.css"), "utf8"), {
	from: "styles.css",
});

function decls(selector: string, prop: string): string[] {
	const out: string[] = [];
	root.walkRules((rule) => {
		if (!rule.selectors.map((s) => s.trim()).includes(selector)) return;
		rule.walkDecls(prop, (d) => {
			out.push(d.value);
		});
	});
	return out;
}

const LIST = ".agent-client-tab-list .prompt-results";
const ROW = ".agent-client-tab-list .suggestion-item.agent-client-tab-list-row";

describe("tab list gutter (I522)", () => {
	it("narrows the list's side padding to 4 px and leaves its top and bottom to Obsidian", () => {
		expect(decls(LIST, "padding-inline")).toEqual(["var(--size-4-1)"]);
		for (const prop of ["padding", "padding-left", "padding-right", "padding-block"]) {
			expect(decls(LIST, prop), prop).toEqual([]);
		}
	});

	it("pads rows 8 px at the sides, so the row icon sits 12 px in like the search icon", () => {
		expect(decls(ROW, "padding")).toEqual(["3px var(--size-4-2)"]);
		// The header's search icon starts at the top row's left padding.
		expect(decls(".agent-client-tab-list .agent-client-tab-list-top", "padding")).toEqual([
			"4px var(--size-4-2) 4px var(--size-4-3)",
		]);
	});

	it("keeps the rounded highlight (no flush, square rows)", () => {
		expect(decls(ROW, "border-radius")).toEqual([]);
	});
});
