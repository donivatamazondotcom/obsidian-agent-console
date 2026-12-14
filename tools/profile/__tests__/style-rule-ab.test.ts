/**
 * The I51 style-rule A/B harness: its rule matches what styles.css ships,
 * its page JS is pure ASCII, and a run leaves nothing behind.
 */
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import {
	I51_RULE_SELECTORS,
	STYLE_RULE_AB_CLEANUP_JS,
	STYLE_RULE_AB_SETUP_JS,
	styleRuleAbRunJs,
} from "../style-rule-ab";

function run<T>(js: string): T {
	return new Function(`return ${js}`)() as T;
}

const ASCII = /^[\x20-\x7e\t\n]*$/;

describe("style-rule A/B harness", () => {
	afterEach(() => {
		run(STYLE_RULE_AB_CLEANUP_JS);
	});

	it("measures exactly the I51 rule styles.css ships", () => {
		const root = postcss.parse(
			readFileSync(resolve(process.cwd(), "styles.css"), "utf8"),
		);
		const shipped: string[] = [];
		root.walkRules((rule) => {
			const resets = (rule.nodes ?? []).some(
				(n) =>
					n.type === "decl" &&
					n.prop === "-webkit-app-region" &&
					n.value.trim() === "initial",
			);
			if (resets)
				shipped.push(
					...rule.selectors.map((s) => s.replace(/\s+/g, " ").trim()),
				);
		});
		expect([...I51_RULE_SELECTORS].sort()).toEqual(shipped.sort());
	});

	it("is pure ASCII", () => {
		expect(STYLE_RULE_AB_SETUP_JS).toMatch(ASCII);
		expect(styleRuleAbRunJs("rule", "none")).toMatch(ASCII);
		expect(STYLE_RULE_AB_CLEANUP_JS).toMatch(ASCII);
	});

	it("runs a comparison and leaves no sheet, class or global behind", () => {
		expect(run<string>(STYLE_RULE_AB_SETUP_JS)).toBe("ok");
		const result = run<{
			pair: string;
			rounds: number;
			mA: number;
			mB: number;
		}>(styleRuleAbRunJs("rule", "none", 2, 2));
		expect(result.pair).toBe("rule/none");
		expect(result.rounds).toBe(2);
		expect(Number.isFinite(result.mA) && Number.isFinite(result.mB)).toBe(
			true,
		);
		expect(document.querySelectorAll('[id^="i51-"]').length).toBe(0);
		expect(document.body.classList.contains("i51-ab")).toBe(false);
		expect(run<string>(STYLE_RULE_AB_CLEANUP_JS)).toBe("ok");
		expect(
			(window as unknown as { __i51?: unknown }).__i51,
		).toBeUndefined();
	});
});
