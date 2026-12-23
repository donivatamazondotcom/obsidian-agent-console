/**
 * Interaction checks for the homepage "More features" list (spec T02–T05,
 * T07 motion, T08, T10–T13), driven with Playwright against a built site.
 *
 * Usage:
 *   npm run docs:build
 *   HOME_URL=http://127.0.0.1:4199/obsidian-agent-console/ npx tsx tools/docs/home-feature-list-e2e.ts
 *
 * Serve docs/.vitepress/dist under /obsidian-agent-console/ on localhost
 * first. CHROME_PATH overrides the browser (defaults to Google Chrome on macOS).
 */
import { chromium, type Browser, type Page } from "playwright-core";

const URL_ = process.env.HOME_URL ?? "http://127.0.0.1:4199/obsidian-agent-console/";
const CHROME =
	process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Result = { id: string; ok: boolean; note: string };
const results: Result[] = [];
const check = (id: string, ok: boolean, note: string) => results.push({ id, ok, note });

const ROW = (title: string) => `.hfl-item:has(.hfl-text:text-is("${title}")) .hfl-row`;
const T_TABS = "Run several chats at once, each in its own tab";
const T_LIST = "Switch to the chat that needs you from a list you can search and sort";
const T_HISTORY = "Chats come back after a restart, and you can search past chats by what was said";
const T_LAST = "11,000+ tests run on every change, and every fix adds one";

async function page(b: Browser, width: number, opts: { touch?: boolean; scheme?: "dark" | "light"; motion?: "reduce" } = {}) {
	const ctx = await b.newContext({
		viewport: { width, height: 1000 },
		hasTouch: opts.touch ?? false,
		colorScheme: opts.scheme ?? "dark",
		reducedMotion: opts.motion ?? "no-preference",
	});
	const p = await ctx.newPage();
	await p.goto(URL_);
	await p.waitForSelector(".HomeFeatureList");
	await p.waitForTimeout(300);
	return p;
}
const expanded = (p: Page, title: string) => p.locator(ROW(title)).getAttribute("aria-expanded");
async function center(p: Page, sel: string, scroll = true) {
	if (scroll) await p.locator(sel).scrollIntoViewIfNeeded();
	const bb = await p.locator(sel).boundingBox();
	if (!bb) throw new Error(`no box for ${sel}`);
	return { x: bb.x + Math.min(60, bb.width / 2), y: bb.y + bb.height / 2, bb };
}
async function rest(p: Page) {
	await p.mouse.move(2, 2);
	await p.waitForTimeout(350);
}

async function main() {
	const b = await chromium.launch({ executablePath: CHROME, headless: true });
	try {
		// T02 hover opens, card is reachable, leaving closes
		{
			const p = await page(b, 1280);
			const r = await center(p, ROW(T_LIST));
			await p.mouse.move(r.x, r.y);
			await p.waitForTimeout(80);
			const early = await expanded(p, T_LIST);
			await p.waitForTimeout(120);
			const opened = await expanded(p, T_LIST);
			const link = await center(p, `.hfl-item:has(.hfl-text:text-is("${T_LIST}")) .hfl-link`, false);
			await p.mouse.move(link.x, link.y, { steps: 8 });
			await p.waitForTimeout(250);
			const stillOpen = await expanded(p, T_LIST);
			await rest(p);
			check("T02", early === "false" && opened === "true" && stillOpen === "true" && (await expanded(p, T_LIST)) === "false",
				`before 120ms=${early}, after=${opened}, over card=${stillOpen}, after leave=${await expanded(p, T_LIST)}`);
			await p.context().close();
		}
		// T03a/b/c keyboard
		{
			const p = await page(b, 1280);
			await p.locator(ROW(T_TABS)).focus();
			await p.keyboard.press("Shift+Tab");
			await p.keyboard.press("Tab");
			const opens = await expanded(p, T_TABS);
			await p.keyboard.press("Escape");
			await p.waitForTimeout(300);
			const a = await expanded(p, T_TABS);
			const onRow = await p.evaluate(() => window.document.activeElement?.classList.contains("hfl-row"));
			check("T03a", opens === "true" && a === "false" && onRow === true, `focus opens=${opens}, after Esc=${a}, focus on row=${onRow}`);

			await p.keyboard.press("Tab"); // next row
			await p.keyboard.press("Shift+Tab"); // back: opens again
			await p.keyboard.press("Tab"); // into link
			const onLink = await p.evaluate(() => window.document.activeElement?.classList.contains("hfl-link"));
			await p.keyboard.press("Escape");
			await p.waitForTimeout(300);
			check("T03b", onLink === true && (await expanded(p, T_TABS)) === "false",
				`on link=${onLink}, after Esc=${await expanded(p, T_TABS)}`);

			await p.locator(ROW(T_TABS)).click();
			await rest(p);
			await p.keyboard.press("Tab");
			await p.keyboard.press("Tab");
			await p.waitForTimeout(100);
			const open = await p.locator('.hfl-row[aria-expanded="true"]').count();
			check("T03c", open === 1 && (await expanded(p, T_TABS)) === "false", `open rows=${open}`);
			await p.context().close();
		}
		// T03d/e Esc closes a hover card and a pinned card when focus is elsewhere
		{
			const p = await page(b, 1280);
			const r = await center(p, ROW(T_LIST));
			await p.mouse.move(r.x, r.y);
			await p.waitForTimeout(250);
			const opened = await expanded(p, T_LIST);
			await p.evaluate(() => (window.document.activeElement as HTMLElement | null)?.blur());
			await p.keyboard.press("Escape");
			await p.waitForTimeout(100);
			check("T03d", opened === "true" && (await expanded(p, T_LIST)) === "false", `hover open=${opened}, after Esc=${await expanded(p, T_LIST)}`);
			await rest(p);
			await p.locator(ROW(T_HISTORY)).click();
			await rest(p);
			await p.evaluate(() => (window.document.activeElement as HTMLElement | null)?.blur());
			const pinned = await expanded(p, T_HISTORY);
			await p.keyboard.press("Escape");
			await p.waitForTimeout(100);
			check("T03e", pinned === "true" && (await expanded(p, T_HISTORY)) === "false", `pinned=${pinned}, after Esc=${await expanded(p, T_HISTORY)}`);
			await p.context().close();
		}
		// T04 touch
		{
			const p = await page(b, 1280, { touch: true });
			const row = p.locator(ROW(T_LIST));
			await row.tap();
			await p.waitForTimeout(250);
			const t1 = await expanded(p, T_LIST);
			const inline = await p.locator(`.hfl-item:has(.hfl-text:text-is("${T_LIST}")) .hfl-det`).evaluate((e) => e.classList.contains("is-inline"));
			await row.tap();
			await p.waitForTimeout(500);
			const t2 = await expanded(p, T_LIST);
			await p.locator(ROW(T_HISTORY)).tap();
			await p.waitForTimeout(200);
			const other = await p.locator('.hfl-row[aria-expanded="true"]').count();
			await p.locator(".hfl-title").tap();
			await p.waitForTimeout(200);
			const out = await p.locator('.hfl-row[aria-expanded="true"]').count();
			check("T04", t1 === "true" && inline && t2 === "false" && other === 1 && out === 0,
				`tap=${t1} inline=${inline}, 2nd tap+500ms=${t2}, other open=${other}, after outside=${out}`);
			await p.context().close();
		}
		// T05 placement at widths, and close on breakpoint change
		for (const w of [1280, 1152, 960, 800, 720, 680, 600]) {
			const p = await page(b, w);
			const firsts = await p.locator(".hfl-group").evaluateAll((gs) => gs.map((g) => g.querySelector(".hfl-text")?.textContent ?? ""));
			const notes: string[] = [];
			let ok = true;
			// VitePress's own nav can overflow some widths (800 px); compare against the page at rest.
			const restWidth = await p.evaluate(() => window.document.documentElement.scrollWidth);
			for (const t of firsts) {
				await rest(p);
				await p.locator(ROW(t)).scrollIntoViewIfNeeded();
				const inlineMode = await p.locator(".HomeFeatureList").evaluate((e) => e.classList.contains("is-inline-mode"));
				if (inlineMode) await p.locator(ROW(t)).click();
				else {
					const r = await center(p, ROW(t));
					await p.mouse.move(r.x, r.y);
					await p.waitForTimeout(250);
				}
				const det = p.locator(`.hfl-item:has(.hfl-text:text-is("${t}")) .hfl-det`);
				const isOpen = await det.evaluate((e) => e.classList.contains("is-open"));
				const box = await det.boundingBox();
				const m = await p.evaluate(() => ({ cw: window.document.documentElement.clientWidth, sw: window.document.documentElement.scrollWidth }));
				const cls = await det.getAttribute("class");
				const side = cls?.match(/is-(right|left|inline)/)?.[1] ?? (isOpen ? "?" : "closed");
				if (inlineMode && !isOpen) ok = false;
				if (isOpen && box && (box.x < 0 || box.x + box.width > m.cw + 0.5)) ok = false;
				if (m.sw !== restWidth) ok = false;
				if (w < 720 && isOpen && side !== "inline") ok = false;
				notes.push(side);
				if (inlineMode) await p.locator(ROW(t)).click();
			}
			check(`T05@${w}`, ok, notes.join(","));
			await p.context().close();
		}
		// T05 near the viewport bottom: the card opens upward and stays inside
		{
			const p = await page(b, 1280);
			await p.setViewportSize({ width: 1280, height: 700 });
			const row = p.locator(ROW(T_HISTORY));
			await row.scrollIntoViewIfNeeded();
			const rb = await row.boundingBox();
			if (rb) await p.mouse.wheel(0, rb.y + rb.height - 700 + 4);
			await p.waitForTimeout(150);
			const r = await center(p, ROW(T_HISTORY), false);
			await p.mouse.move(r.x, r.y);
			await p.waitForTimeout(300);
			const det = p.locator(`.hfl-item:has(.hfl-text:text-is("${T_HISTORY}")) .hfl-det`);
			const box = await det.boundingBox();
			const cls = await det.getAttribute("class");
			const inside = !!box && box.y >= 0 && box.y + box.height <= 700 + 0.5;
			check("T05-bottom", !!cls?.includes("is-up") && inside, `class=${cls}, card ${box ? Math.round(box.y) : "?"}–${box ? Math.round(box.y + box.height) : "?"} in 700`);
			await p.context().close();
		}
		{
			const p = await page(b, 1152);
			const third = p.locator(".hfl-group").nth(2).locator(".hfl-row").first();
			await third.click();
			await rest(p);
			const before = await third.getAttribute("aria-expanded");
			await p.setViewportSize({ width: 900, height: 1000 });
			await p.waitForTimeout(300);
			const m = await p.evaluate(() => window.document.documentElement.scrollWidth === window.document.documentElement.clientWidth);
			check("T05-resize", before === "true" && (await third.getAttribute("aria-expanded")) === "false" && m,
				`pinned=${before}, after resize=${await third.getAttribute("aria-expanded")}, no h-scroll=${m}`);
			await p.context().close();
		}
		// T07 reduced motion: no chevron transition
		{
			const p = await page(b, 1280, { motion: "reduce" });
			const tr = await p.locator(".hfl-chev").first().evaluate((e) => getComputedStyle(e).transitionDuration);
			check("T07-motion", tr === "0s", `chevron transition=${tr}`);
			await p.context().close();
		}
		// T08 straight down a column
		{
			const p = await page(b, 1280);
			const titles = await p.locator(".hfl-group").first().locator(".hfl-text").allTextContents();
			const seq: string[] = [];
			for (const t of titles) {
				const r = await center(p, ROW(t));
				await p.mouse.move(r.x, r.y, { steps: 5 });
				await p.waitForTimeout(450);
				seq.push(String(await expanded(p, t)));
			}
			check("T08", seq.every((s) => s === "true"), seq.join(","));
			await p.context().close();
		}
		// T10 probe: move to the card's link at two speeds
		for (const ms of [400, 900]) {
			const p = await page(b, 1280);
			const r = await center(p, ROW(T_TABS));
			await p.mouse.move(r.x, r.y);
			await p.waitForTimeout(250);
			const link = await center(p, `.hfl-item:has(.hfl-text:text-is("${T_TABS}")) .hfl-link`, false);
			const steps = Math.round(ms / 16);
			for (let i = 1; i <= steps; i++) {
				await p.mouse.move(r.x + ((link.x - r.x) * i) / steps, r.y + ((link.y - r.y) * i) / steps);
				await p.waitForTimeout(16);
			}
			const stays = (await expanded(p, T_TABS)) === "true";
			check(`T10@${ms}ms`, stays, stays ? "card stayed on the original row" : "switched rows: needs the safe-triangle check");
			await p.context().close();
		}
		// T11 inline mode with a mouse; hydration keeps height
		for (const w of [600, 680]) {
			const p = await page(b, w);
			const r = await center(p, ROW(T_LIST));
			await p.mouse.move(r.x, r.y);
			await p.waitForTimeout(300);
			const hover = await expanded(p, T_LIST);
			await p.locator(ROW(T_LIST)).click();
			await p.waitForTimeout(150);
			const click = await expanded(p, T_LIST);
			check(`T11@${w}`, hover === "false" && click === "true", `hover=${hover}, click=${click}`);
			await p.context().close();
		}
		{
			const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } });
			const p = await ctx.newPage();
			const heights: number[] = [];
			await p.exposeFunction("__h", (h: number) => heights.push(h));
			await p.addInitScript(() => {
				window.document.addEventListener("DOMContentLoaded", () => {
					const el = window.document.querySelector(".HomeFeatureList");
					if (el) (window as unknown as { __h: (h: number) => void }).__h(el.getBoundingClientRect().height);
				});
			});
			await p.goto(URL_);
			await p.waitForTimeout(800);
			const after = await p.locator(".HomeFeatureList").evaluate((e) => e.getBoundingClientRect().height);
			const before = heights[0];
			check("T11-hydration", before !== undefined && Math.abs(before - after) < 2, `before=${before}, after=${after}`);
			await ctx.close();
		}
		// T12 Tab out of the list
		{
			const p = await page(b, 1280);
			await p.locator(ROW(T_LAST)).focus();
			await p.keyboard.press("Shift+Tab");
			for (let i = 0; i < 6; i++) {
				await p.keyboard.press("Tab");
				const onLast = await p.evaluate(() => window.document.activeElement?.textContent?.includes("See the repo"));
				if (onLast) break;
			}
			const onLink = await p.evaluate(() => window.document.activeElement?.textContent?.includes("See the repo"));
			if (!onLink) check("T12-setup", false, "could not reach the last row's link with Tab");
			await p.keyboard.press("Tab"); // out of the list
			await p.waitForTimeout(150);
			check("T12", (await expanded(p, T_LAST)) === "false", `after tabbing out=${await expanded(p, T_LAST)}`);
			await p.context().close();
		}
		// T13 links card inline links, both themes
		for (const scheme of ["dark", "light"] as const) {
			const p = await page(b, 1152, { scheme });
			const card = p.locator(".VPFeature").first();
			const links = card.locator(".details a");
			const n = await links.count();
			const styles = await links.evaluateAll((as) => as.map((a) => {
				const cs = getComputedStyle(a);
				const r = a.getClientRects();
				return { deco: cs.textDecorationLine, color: cs.color, lines: r.length };
			}));
			const sepHidden = await card.locator(".feature-more-sep").getAttribute("aria-hidden");
			const t0 = await card.evaluate((e) => getComputedStyle(e).transform);
			await card.hover();
			await p.waitForTimeout(350);
			const t1 = await card.evaluate((e) => ({ tf: getComputedStyle(e).transform, sh: getComputedStyle(e).boxShadow }));
			await links.first().focus();
			const focusOutline = await links.first().evaluate((e) => getComputedStyle(e).outlineStyle);
			const ok = n === 2 && styles.every((s) => s.deco.includes("underline") && s.lines === 1)
				&& sepHidden === "true" && t1.tf === t0 && t1.sh === "none" && focusOutline !== "none";
			check(`T13-${scheme}`, ok, `links=${n} ${JSON.stringify(styles)} sep aria-hidden=${sepHidden} hover transform=${t1.tf} shadow=${t1.sh} focus outline=${focusOutline}`);
			await p.context().close();
		}
	} finally {
		await b.close();
	}
	let failed = 0;
	for (const r of results) {
		if (!r.ok) failed++;
		process.stdout.write(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.note}\n`);
	}
	process.stdout.write(`${results.length - failed}/${results.length} passed\n`);
	process.exit(failed ? 1 : 0);
}

main().catch((e) => {
	console.error(e);
	process.exit(2);
});
