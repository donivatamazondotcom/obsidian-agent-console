/**
 * I535 T7: every "What's new" heading that links to the docs points at a page
 * that exists, names that page by its H1 in the tooltip, and (for an
 * `#anchor`) at a heading that exists, so the card's links can't drift from
 * the docs site.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HIGHLIGHTS } from "../highlights";
import { en } from "../../i18n/en";
import type { WhatsNewHighlight } from "../../resolvers/whats-new";

const DOCS = resolve(__dirname, "../../../docs");

/** VitePress's default heading slug (lowercase, non-alphanumerics to "-"). */
function slug(heading: string): string {
	return heading
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** Problems with one entry's docs link, or [] when it's fine. */
function docsProblems(
	h: WhatsNewHighlight,
	readPage: (file: string) => string | null,
	label: (key: string) => string,
): string[] {
	if (!h.docs) return [];
	const [page, anchor] = h.docs.path.split("#");
	const src = readPage(`${page}.md`);
	if (src === null) return [`${h.id}: docs/${page}.md missing`];
	const out: string[] = [];
	const h1 = /^# (.+)$/m.exec(src)?.[1]?.trim();
	if (h1 !== label(h.docs.labelKey)) {
		out.push(`${h.id}: label "${label(h.docs.labelKey)}" != H1 "${h1}"`);
	}
	if (anchor) {
		const slugs = [...src.matchAll(/^#{2,6} (.+)$/gm)].map((m) => slug(m[1]));
		if (!slugs.includes(anchor)) out.push(`${h.id}: no heading #${anchor}`);
	}
	return out;
}

const readDocs = (file: string) => {
	const p = resolve(DOCS, file);
	return existsSync(p) ? readFileSync(p, "utf8") : null;
};
const enLabel = (key: string) => (en as Record<string, string>)[key];

describe("I535 T7 What's new docs links", () => {
	it("every shipped docs link resolves to a page, its H1 and its anchor", () => {
		const linked = HIGHLIGHTS.filter((h) => h.docs);
		expect(linked.length).toBeGreaterThan(0);
		expect(linked.flatMap((h) => docsProblems(h, readDocs, enLabel))).toEqual(
			[],
		);
	});

	it("red: a missing anchor and a label that isn't the H1 are both caught", () => {
		const bad: WhatsNewHighlight = {
			id: "x",
			version: "2.6.0",
			titleKey: "chat.whatsNew.tabList.title",
			bodyKey: "chat.whatsNew.tabList.body",
			docs: {
				labelKey: "chat.whatsNew.docs.helperSessions",
				path: "usage/tabbed-sessions#no-such-heading",
			},
		};
		const problems = docsProblems(bad, readDocs, enLabel);
		expect(problems.some((p) => p.includes("no heading #no-such-heading"))).toBe(true);
		expect(problems.some((p) => p.includes("!= H1"))).toBe(true);
	});

	it("slug matches VitePress for the anchors we use", () => {
		expect(slug("Find any tab")).toBe("find-any-tab");
	});
});
