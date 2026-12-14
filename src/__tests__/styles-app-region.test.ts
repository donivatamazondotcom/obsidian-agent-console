/**
 * I51 regression guard: chat content must not take part in the window's
 * drag map.
 *
 * Obsidian's app.css gives `button`, `.clickable-icon`, inputs and a few
 * other controls `-webkit-app-region: no-drag`. Electron builds the native
 * drag map from those rectangles without clipping them to their scroll
 * container, so a tool-call row (a full-width <button>) scrolled up under the
 * title bar cut a hole in the drag strip above the Agent Console leaf. The
 * fix resets those controls to `initial` inside the chat view's `.view-content`.
 * It must be `initial`: in Obsidian's Chromium a declared `none` is ignored
 * and the control keeps no-drag (probed live 2026-12-14); `initial`, `unset`
 * and `revert` compute to none.
 *
 * esbuild never parses CSS and jsdom doesn't apply app-region, so this parses
 * the shipped stylesheet. Runtime companion: INV-12 in tools/invariant-suite.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { VIEW_TYPE_CHAT } from "../ui/chat-view-type";

const root = postcss.parse(
	readFileSync(resolve(process.cwd(), "styles.css"), "utf8"),
);

/** Every Obsidian no-drag selector that can match inside a leaf. */
const NO_DRAG_TARGETS = [
	"button",
	".clickable-icon",
	".text-icon-button",
	"select",
	".combobox-button",
	".dropdown",
	"textarea",
	"input",
	".multi-select-container",
	".checkbox-container",
];

const SCOPE = `.workspace-leaf-content[data-type="${VIEW_TYPE_CHAT}"] > .view-content`;
const APP_REGION = /^(-webkit-)?app-region$/i;

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** Selectors of every rule that resets `-webkit-app-region` to `initial`. */
function resetSelectors(): Set<string> {
	const out = new Set<string>();
	root.walkRules((rule) => {
		const resets = (rule.nodes ?? []).some(
			(n) =>
				n.type === "decl" &&
				n.prop.toLowerCase() === "-webkit-app-region" &&
				n.value.trim().toLowerCase() === "initial",
		);
		if (!resets) return;
		for (const sel of rule.selectors) out.add(collapse(sel));
	});
	return out;
}

describe("I51 — chat controls are kept out of the window drag map", () => {
	const selectors = resetSelectors();

	it.each(NO_DRAG_TARGETS)(
		"resets app-region on %s inside the chat view's content",
		(target) => {
			expect(selectors).toContain(`${SCOPE} ${target}`);
		},
	);

	it("never declares app-region: none, which Chromium ignores", () => {
		const offenders: string[] = [];
		root.walkDecls((decl) => {
			if (APP_REGION.test(decl.prop) && decl.value.trim().toLowerCase().startsWith("none")) {
				offenders.push(`line ${decl.source?.start?.line}`);
			}
		});
		expect(offenders).toEqual([]);
	});

	it("never declares a drag or no-drag app-region of its own", () => {
		const offenders: string[] = [];
		root.walkDecls((decl) => {
			if (!APP_REGION.test(decl.prop)) return;
			const v = decl.value.trim().toLowerCase();
			if (v === "drag" || v === "no-drag") {
				offenders.push(
					`${decl.prop}: ${decl.value} (line ${decl.source?.start?.line})`,
				);
			}
		});
		expect(offenders).toEqual([]);
	});
});
