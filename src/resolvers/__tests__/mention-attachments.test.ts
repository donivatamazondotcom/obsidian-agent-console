/**
 * T5 — decideMentionAttachments ([[Wikilink Note References in the Composer]]).
 */
import { describe, it, expect } from "vitest";
import { decideMentionAttachments } from "../mention-attachments";

const decide = (
	references: string[],
	opts: { pinned?: string[]; reserve?: string | null; cap?: number } = {},
) =>
	decideMentionAttachments({
		references,
		pinned: opts.pinned ?? [],
		reserveAutoDefault: opts.reserve ?? null,
		cap: opts.cap ?? 8,
	});

const refs = (n: number) => Array.from({ length: n }, (_, i) => `n${i}.md`);

describe("T5 decideMentionAttachments", () => {
	it("dedupes by path", () => {
		expect(decide(["A.md", "A.md", "B.md"])).toEqual({
			attach: ["A.md", "B.md"],
			total: 2,
		});
	});

	it("keeps an already-pinned reference at zero cost", () => {
		const pinned = refs(8);
		const out = decide(["n3.md", "x.md"], { pinned });
		expect(out.attach).toEqual(["n3.md"]);
		expect(out.total).toBe(2);
	});

	it("caps new attachments at the free slots", () => {
		const out = decide(refs(10));
		expect(out.attach).toEqual(refs(8));
		expect(out.total).toBe(10);
	});

	it("reserves a slot for the auto-default note", () => {
		const out = decide(refs(10), { reserve: "active.md" });
		expect(out.attach).toHaveLength(7);
	});

	it("drops the reservation when the active note is already pinned", () => {
		const out = decide(refs(10), { reserve: "active.md", pinned: ["active.md"] });
		expect(out.attach).toHaveLength(7); // 8 cap − 1 pinned, no extra reserve
	});

	it("drops the reservation when the active note is itself referenced", () => {
		const out = decide(["active.md", ...refs(9)], { reserve: "active.md" });
		expect(out.attach).toHaveLength(8);
		expect(out.attach[0]).toBe("active.md");
	});

	it("attaches nothing new when the strip is full", () => {
		expect(decide(["x.md"], { pinned: refs(8) }).attach).toEqual([]);
	});
});
