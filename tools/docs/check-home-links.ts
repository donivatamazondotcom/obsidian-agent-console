/**
 * Checks the built docs homepage (run after `npm run docs:build`).
 *
 * VitePress's dead-link check reads only markdown links and ignores anchors,
 * so links in homepage frontmatter (key cards, inline links in card details,
 * the "More features" list) are never checked. This script loads
 * docs/.vitepress/dist/index.html in headless Chrome and checks that:
 *
 *  - every internal link in the key cards and the feature list carries the
 *    site base and resolves to a built file, and every #anchor exists there
 *  - all 4 key-card details and every feature-list row's details are present
 *  - the links card's details hold exactly two real links (the HTML in the
 *    quoted YAML wasn't escaped or cut short)
 *
 * Usage: npx tsx tools/docs/check-home-links.ts
 * CHROME_PATH overrides the browser (defaults to Google Chrome on macOS).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";

const BASE = "/obsidian-agent-console/";
const DIST = path.resolve(__dirname, "../../docs/.vitepress/dist");
const CHROME =
	process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

interface Card {
	title: string;
	details: string;
	isLink: boolean;
	href: string | null;
	inline: string[];
	hasMore: boolean;
}
interface Row {
	title: string;
	details: string;
	href: string | null;
}

/**
 * Read the moreFeatures row titles and details from docs/index.md. The
 * frontmatter writes them as single-quoted YAML strings ('' escapes a quote).
 */
function sourceRows(): { title: string; details: string }[] {
	const md = readFileSync(path.resolve(__dirname, "../../docs/index.md"), "utf8");
	const fm = md.split("\n---\n")[0];
	const start = fm.indexOf("\nmoreFeatures:");
	if (start < 0) return [];
	const unq = (v: string) => v.replace(/^'|'$/g, "").replace(/''/g, "'");
	const out: { title: string; details: string }[] = [];
	let title = "";
	for (const line of fm.slice(start).split("\n")) {
		const t = line.match(/^ {10}title: (.*)$/);
		const d = line.match(/^ {10}details: (.*)$/);
		if (t) title = unq(t[1]);
		if (d) {
			if (/^["|>]/.test(d[1]))
				throw new Error(`docs/index.md row "${title}": details must be single-quoted for check-home (found ${d[1][0]})`);
			out.push({ title, details: unq(d[1]) });
		}
	}
	return out;
}

/** Map a site URL path to a built file, the way GitHub Pages serves it. */
function builtFileFor(urlPath: string): string | null {
	if (!urlPath.startsWith(BASE)) return null;
	const rel = decodeURIComponent(urlPath.slice(BASE.length));
	const candidates =
		rel === "" || rel.endsWith("/")
			? [path.join(DIST, rel, "index.html")]
			: [path.join(DIST, rel), path.join(DIST, `${rel}.html`)];
	for (const c of candidates) {
		if (existsSync(c) && statSync(c).isFile()) return c;
	}
	return null;
}

async function hasId(page: Page, file: string, id: string): Promise<boolean> {
	await page.setContent(readFileSync(file, "utf8"), { waitUntil: "domcontentloaded" });
	return page.evaluate((i) => window.document.getElementById(i) !== null, id);
}

async function main(): Promise<number> {
	const index = path.join(DIST, "index.html");
	if (!existsSync(index)) {
		console.error(`No ${index}. Run npm run docs:build first.`);
		return 2;
	}
	const problems: string[] = [];
	const browser = await chromium.launch({ executablePath: CHROME, headless: true });
	try {
		const page = await browser.newPage({ javaScriptEnabled: false });
		await page.setContent(readFileSync(index, "utf8"), { waitUntil: "domcontentloaded" });
		// Plain function bodies only: tsx wraps named inner functions in a
		// __name helper that doesn't exist inside the page.
		const { cards, rows } = await page.evaluate<{ cards: Card[]; rows: Row[] }>(() => ({
			cards: Array.from(window.document.querySelectorAll(".VPFeatures .VPFeature")).map((c) => ({
				title: (c.querySelector(".title")?.textContent ?? "").trim(),
				details: (c.querySelector(".details")?.textContent ?? "").trim(),
				isLink: c.tagName === "A",
				href: c.getAttribute("href"),
				inline: Array.from(c.querySelectorAll(".details a")).map((a) => a.getAttribute("href") ?? ""),
				hasMore: c.querySelector(".details .feature-more") !== null,
			})),
			rows: Array.from(window.document.querySelectorAll(".HomeFeatureList .hfl-item")).map((r) => ({
				title: (r.querySelector(".hfl-text")?.textContent ?? "").trim(),
				details: (r.querySelector(".hfl-det p")?.textContent ?? "").trim(),
				href: r.querySelector(".hfl-link")?.getAttribute("href") ?? null,
			})),
		}));

		const links: { href: string; where: string }[] = [];
		if (cards.length !== 4) problems.push(`expected 4 key cards, found ${cards.length}`);
		for (const c of cards) {
			if (c.details.length < 40) problems.push(`key card "${c.title}": details missing or cut short`);
			if (c.isLink && c.href) links.push({ href: c.href, where: `key card "${c.title}"` });
			for (const h of c.inline) links.push({ href: h, where: `key card "${c.title}" inline link` });
		}
		const linksCard = cards.find((c) => c.hasMore);
		if (!linksCard) problems.push("links card: no .feature-more in any key card's details");
		else {
			if (linksCard.inline.length !== 2)
				problems.push(`links card: expected exactly 2 links in details, found ${linksCard.inline.length}`);
			if (linksCard.isLink) problems.push("links card must not be a card link (nested links)");
		}
		const source = sourceRows();
		if (source.length === 0) problems.push("docs/index.md: no moreFeatures rows found");
		if (rows.length !== source.length)
			problems.push(`feature list: ${rows.length} rows rendered, ${source.length} in docs/index.md`);
		source.forEach((s, i) => {
			const r = rows[i];
			if (!r) return;
			if (r.title !== s.title) problems.push(`row ${i + 1}: title "${r.title}" != source "${s.title}"`);
			if (r.details !== s.details) problems.push(`row "${s.title}": rendered details differ from docs/index.md`);
		});
		for (const r of rows) {
			if (r.details.length < 40) problems.push(`row "${r.title}": details missing or cut short`);
			if (!r.href) problems.push(`row "${r.title}": no link`);
			else links.push({ href: r.href, where: `row "${r.title}"` });
		}

		for (const { href, where } of links) {
			if (/^https?:\/\//.test(href)) continue;
			const [p, anchor] = href.split("#");
			const file = builtFileFor(p);
			if (!file) {
				problems.push(`${where}: ${href} does not start with ${BASE} or has no built file`);
				continue;
			}
			if (anchor && !(await hasId(page, file, decodeURIComponent(anchor)))) {
				problems.push(`${where}: ${href} – no id="${anchor}" in ${path.relative(DIST, file)}`);
			}
		}

		if (problems.length) {
			console.error(`Homepage check failed (${problems.length}):`);
			for (const p of problems) console.error(`  - ${p}`);
			return 1;
		}
		process.stdout.write(
			`Homepage check passed: 4 key cards, ${rows.length} feature rows, all links and anchors resolve.\n`,
		);
		return 0;
	} finally {
		await browser.close();
	}
}

main().then(
	(code) => process.exit(code),
	(e: unknown) => {
		console.error(e);
		process.exit(2);
	},
);
