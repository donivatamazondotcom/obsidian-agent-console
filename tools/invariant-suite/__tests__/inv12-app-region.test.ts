import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import {
	I51_TARGETS,
	classifyNoDragRules,
	isCovered,
	rightmostCompound,
	specificity,
	splitSelectorList,
	type NoDragRule,
} from "../lib/invariants";

const APP = "app://obsidian.md/app.css";

/** The no-drag rules Obsidian 1.15.1 shipped, read live on 2026-12-14. */
const LIVE_RULES: NoDragRule[] = [
	".is-hidden-frameless:not(.starter, .is-popout-modal) .titlebar",
	".is-hidden-frameless:not(.is-fullscreen):not(.mod-macos) .workspace-tabs.mod-top-left-space .workspace-tab-header-container::before",
	".is-hidden-frameless:not(.is-fullscreen):not(.mod-macos) .workspace-tabs.mod-top-right-space .workspace-tab-header-container::after",
	"body.is-frameless > .app-container ~ *",
	"body.is-frameless .modal",
	".titlebar-button",
	".workspace-leaf-resize-handle",
	".workspace-tab-header-container .workspace-tab-header",
	".workspace-tab-header-tab-list, .workspace-tab-header-new-tab",
	".mod-primary-split .workspace-tab-header-container .workspace-tab-header-container-inner, .mod-secondary-split .workspace-tab-header-container .workspace-tab-header-container-inner",
	".workspace .mod-root .workspace-tab-header",
	".sidebar-toggle-button",
	"button",
	"select, .combobox-button, .dropdown",
	".clickable-icon",
	".text-icon-button",
	'textarea, .multi-select-container, input.metadata-input-text, input[type="date"], input[type="datetime-local"], input[type="text"], input[type="search"], input[type="email"], input[type="password"], input[type="number"]',
	".menu",
	".checkbox-container",
	".open-vault-options .back-button",
	".setting-item.mod-change-language",
	".recent-vaults-list-item",
].map((selectorText) => ({ href: APP, selectorText, important: false }));

describe("INV-12 selector helpers", () => {
	it("splits only on top-level commas", () => {
		expect(splitSelectorList(".a:not(.b, .c) .d, .e")).toEqual([
			".a:not(.b, .c) .d",
			".e",
		]);
	});

	it("finds the rightmost compound", () => {
		expect(
			rightmostCompound("body.is-frameless > .app-container ~ *"),
		).toBe("*");
		expect(rightmostCompound('.x input[type="date"]')).toBe(
			'input[type="date"]',
		);
	});

	it("computes specificity", () => {
		expect(specificity("button")).toEqual([0, 0, 1]);
		expect(specificity('input[type="date"]')).toEqual([0, 1, 1]);
		expect(
			specificity(
				".is-hidden-frameless:not(.starter, .is-popout-modal) .titlebar",
			),
		).toEqual([0, 3, 0]);
		expect(specificity("::before")).toEqual([0, 0, 1]);
	});

	it("counts the I51 rule's own specificity as (0,3,1) for tags", () => {
		expect(
			specificity(
				'.workspace-leaf-content[data-type="agent-console-chat-view"] > .view-content button',
			),
		).toEqual([0, 3, 1]);
	});
});

describe("INV-12 coverage", () => {
	it("covers or allowlists every live Obsidian no-drag rule", () => {
		expect(classifyNoDragRules(LIVE_RULES)).toEqual({
			failures: [],
			warnings: [],
		});
	});

	it("fails on a new Obsidian rule it can't account for", () => {
		const report = classifyNoDragRules([
			...LIVE_RULES,
			{ href: APP, selectorText: ".new-chat-thing", important: false },
		]);
		expect(report.failures).toEqual([".new-chat-thing"]);
	});

	it("warns, not fails, on theme and plugin rules", () => {
		const report = classifyNoDragRules([
			{
				href: null,
				selectorText: ".mk-filter-bar .mk-filter",
				important: false,
			},
		]);
		expect(report.failures).toEqual([]);
		expect(report.warnings).toEqual([
			".mk-filter-bar .mk-filter (inline sheet)",
		]);
	});

	it("does not count a target rule that outranks the I51 rule", () => {
		expect(isCovered(".a .b .c .d button", false)).toBe(false);
		expect(isCovered("button", true)).toBe(false);
		expect(isCovered(".x button.clickable-icon", false)).toBe(true);
		expect(isCovered(".clickable-icon-wide", false)).toBe(false);
	});

	it("keeps I51_TARGETS in sync with the styles.css rule", () => {
		const root = postcss.parse(
			readFileSync(resolve(process.cwd(), "styles.css"), "utf8"),
		);
		const scope =
			'.workspace-leaf-content[data-type="agent-console-chat-view"] > .view-content ';
		const found: string[] = [];
		root.walkRules((rule) => {
			const resets = (rule.nodes ?? []).some(
				(n) =>
					n.type === "decl" &&
					n.prop === "-webkit-app-region" &&
					n.value.trim() === "initial",
			);
			if (!resets) return;
			for (const s of rule.selectors) {
				const c = s.replace(/\s+/g, " ").trim();
				if (c.startsWith(scope)) found.push(c.slice(scope.length));
			}
		});
		expect(found.sort()).toEqual([...I51_TARGETS].sort());
	});
});
