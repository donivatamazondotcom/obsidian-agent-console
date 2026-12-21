import { describe, it, expect } from "vitest";
import { importKeyStatusLabelKey, countsAsRelink } from "../import-key-status";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";
import { zh } from "../../i18n/zh";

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

	it("every locale translates the kept-key label", () => {
		for (const locale of [ja(), ko(), zh()]) {
			expect(locale["modals.importSettings.keyKept"]).toBeTruthy();
		}
	});
});
