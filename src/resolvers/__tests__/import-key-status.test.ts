import { describe, it, expect } from "vitest";
import { importKeyStatusLabelKey, countsAsRelink } from "../import-key-status";

describe("I498 import preview key status", () => {
	it("a kept key link gets its own label", () => {
		expect(importKeyStatusLabelKey("kept")).toBe("modals.importSettings.keyKept");
	});

	it("the other statuses keep their labels; an untouched key has none", () => {
		expect(importKeyStatusLabelKey("by-reference")).toBe("modals.importSettings.keyPorted");
		expect(importKeyStatusLabelKey("will-migrate-plaintext")).toBe("modals.importSettings.keyMigrated");
		expect(importKeyStatusLabelKey("needs-relink")).toBe("modals.importSettings.needsRelink");
		expect(importKeyStatusLabelKey("none")).toBeNull();
	});

	it("only needs-relink counts toward the re-link warning", () => {
		expect(countsAsRelink("needs-relink")).toBe(true);
		expect(countsAsRelink("kept")).toBe(false);
		expect(countsAsRelink("by-reference")).toBe(false);
	});
});
