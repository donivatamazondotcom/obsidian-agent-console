/**
 * In-page A/B for the cost of one CSS rule (I51 pass bar).
 *
 * The profiler can't measure a rule this cheap: its gate skips style
 * durations under 100 ms, and scrolling restyles almost nothing. This
 * harness forces full-document restyles instead. A test-only
 * `body.i51-ab * { --i51-ab: 1; }` makes each toggle of the `i51-ab` class
 * restyle every element; one forced recalc is a toggle plus a read of
 * `document.body.offsetHeight`. Each sample times a batch of 50 recalcs with
 * one `performance.now()` pair. The rule under test sits alone in a test
 * <style> and is swapped with deleteRule/insertRule, with one untimed recalc
 * after each swap; rounds alternate which arm goes first. The plugin's own
 * sheet is never edited, so on a branch build the "rule" arm holds the
 * shipped rule plus this copy and the delta is one copy's cost.
 *
 * Each expression is pure ASCII and self-contained, for `st eval`:
 *
 *   ST="npx tsx tools/smoke-test/st.ts eval <wt>"
 *   $ST "$(npx tsx tools/profile/style-rule-ab.ts setup)"
 *   $ST "$(npx tsx tools/profile/style-rule-ab.ts run none none)"   # A/A
 *   $ST "$(npx tsx tools/profile/style-rule-ab.ts run rule none)"
 *   $ST "$(npx tsx tools/profile/style-rule-ab.ts run control none)"
 *   $ST "$(npx tsx tools/profile/style-rule-ab.ts cleanup)"
 *
 * Run each comparison as its own call: one call running all of them
 * exceeds the CDP timeout. Pass rule: vault note "I51 fix plan – title bar
 * drag region" § Performance.
 */

/** The selectors of the I51 rule in styles.css. Kept in sync by a test. */
export const I51_RULE_SELECTORS = [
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
].map(
	(t) =>
		`.workspace-leaf-content[data-type="agent-console-chat-view"] > .view-content ${t}`,
);

export type Arm = "none" | "rule" | "prop" | "control";

const ARM_CSS: Record<Arm, string> = {
	none: "",
	rule: `${I51_RULE_SELECTORS.join(",")} { -webkit-app-region: initial; }`,
	// Same selectors, a custom property: isolates matching from app-region.
	prop: `${I51_RULE_SELECTORS.join(",")} { --i51x: 1; }`,
	// Positive control: a deliberately expensive rule the harness must see.
	control:
		":is(div, span, button, p, svg, path):not(:has(.i51-never)) { -webkit-app-region: initial; }",
};

/** Installs `window.__i51(a, b, rounds)`. Returns "ok". */
export const STYLE_RULE_AB_SETUP_JS = `(function(){
var CSS = ${JSON.stringify(ARM_CSS)};
window.__i51 = function (a, b, rounds, batchSize) {
  var n = batchSize || 50;
  var mk = function (id, css) { var s = document.createElement("style"); s.id = id; s.textContent = css; document.head.appendChild(s); return s; };
  var ab = mk("i51-ab-sheet", "body.i51-ab * { --i51-ab: 1; }");
  var host = mk("i51-rule-sheet", "");
  var recalc = function () { document.body.classList.toggle("i51-ab"); void document.body.offsetHeight; };
  var batch = function () { var t0 = performance.now(); for (var i = 0; i < n; i++) recalc(); return (performance.now() - t0) / n; };
  var set = function (k) { var sh = host.sheet; while (sh.cssRules.length) sh.deleteRule(0); if (CSS[k]) sh.insertRule(CSS[k], 0); void document.body.offsetHeight; recalc(); };
  var med = function (x) { var y = x.slice().sort(function (p, q) { return p - q; }); return y[Math.floor(y.length / 2)]; };
  try {
    for (var w = 0; w < 20; w++) recalc();
    var A = [], B = [];
    for (var r = 0; r < rounds; r++) {
      if (r % 2 === 0) { set(a); A.push(batch()); set(b); B.push(batch()); }
      else { set(b); B.push(batch()); set(a); A.push(batch()); }
    }
    var mA = med(A), mB = med(B);
    return { pair: a + "/" + b, rounds: rounds, mA: +mA.toFixed(3), mB: +mB.toFixed(3), deltaMs: +(mA - mB).toFixed(3), pct: mB > 0 ? +((mA - mB) / mB * 100).toFixed(2) : 0 };
  } finally { ab.remove(); host.remove(); document.body.classList.remove("i51-ab"); }
};
return "ok";
})()`;

/** One comparison. Returns `{pair, rounds, mA, mB, deltaMs, pct}`. */
export function styleRuleAbRunJs(
	a: Arm,
	b: Arm,
	rounds = 15,
	batchSize = 50,
): string {
	return `window.__i51(${JSON.stringify(a)}, ${JSON.stringify(b)}, ${rounds}, ${batchSize})`;
}

/** Removes the installed global. Returns "ok". */
export const STYLE_RULE_AB_CLEANUP_JS = `(function(){ delete window.__i51; return "ok"; })()`;

const ARMS = new Set<string>(Object.keys(ARM_CSS));

function main(argv: string[]): void {
	const [cmd, a, b, rounds] = argv;
	if (cmd === "setup")
		return void process.stdout.write(STYLE_RULE_AB_SETUP_JS);
	if (cmd === "cleanup")
		return void process.stdout.write(STYLE_RULE_AB_CLEANUP_JS);
	if (cmd === "run" && a && b && ARMS.has(a) && ARMS.has(b)) {
		return void process.stdout.write(
			styleRuleAbRunJs(a as Arm, b as Arm, rounds ? Number(rounds) : 15),
		);
	}
	process.stderr.write(
		"usage: style-rule-ab.ts setup | cleanup | run <none|rule|prop|control> <none|rule|prop|control> [rounds]\n",
	);
	process.exitCode = 2;
}

if (process.argv[1] && /style-rule-ab\.ts$/.test(process.argv[1])) {
	main(process.argv.slice(2));
}
