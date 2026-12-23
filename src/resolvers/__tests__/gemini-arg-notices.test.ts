/**
 * I538: Gemini Arguments notice. Gemini's last Mode pick replaces the
 * starting mode `--yolo` / `--approval-mode` ask for (restoreLegacyConfig),
 * and with no flag a relaxing pick still applies.
 * Spec: [[I538 fix plan – Gemini Arguments notice]] (G-T1, G-T2).
 */
import { describe, expect, it } from "vitest";
import { deriveGeminiArgNotices } from "../gemini-arg-notices";

const base = ["--experimental-acp"];

describe("G-T1: a mode flag the last pick replaces", () => {
	it("--yolo with a Default pick: replaced, not relaxing", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo"], pick: "default" })).toEqual([
			{ kind: "replaced", flag: "--yolo", pick: "default", relaxes: false },
		]);
	});
	it("-y counts as --yolo", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "-y"], pick: "plan" })).toEqual([
			{ kind: "replaced", flag: "-y", pick: "plan", relaxes: false },
		]);
	});
	it("--approval-mode auto_edit (two tokens or =) with a YOLO pick: the flag as written, relaxing", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "auto_edit"], pick: "yolo" })).toEqual([
			{ kind: "replaced", flag: "--approval-mode auto_edit", pick: "yolo", relaxes: true },
		]);
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode=auto_edit"], pick: "yolo" })).toEqual([
			{ kind: "replaced", flag: "--approval-mode=auto_edit", pick: "yolo", relaxes: true },
		]);
	});
	it("--approval-mode default with a YOLO pick says it relaxes; with an Auto Edit pick too", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "default"], pick: "yolo" })[0]).toMatchObject({ relaxes: true });
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "plan"], pick: "autoEdit" })[0]).toMatchObject({ relaxes: true });
	});
	it("no notice: pick equal to the flag, no pick, empty pick, unknown pick id", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo"], pick: "yolo" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "auto_edit"], pick: "autoEdit" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo"], pick: undefined })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo"], pick: "" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo"], pick: "turbo" })).toEqual([]);
	});
	it("no notice where Gemini refuses to start: --yolo with --approval-mode, two --approval-mode, an unknown or missing value", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo", "--approval-mode", "default"], pick: "plan" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "plan", "--approval-mode", "yolo"], pick: "default" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode", "turbo"], pick: "default" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [...base, "--approval-mode"], pick: "default" })).toEqual([]);
	});
	it("--yolo twice counts as one", () => {
		expect(deriveGeminiArgNotices({ args: [...base, "--yolo", "-y"], pick: "default" })).toHaveLength(1);
	});
});

describe("G-T2: no mode flag, a relaxing pick", () => {
	it("YOLO and Auto Edit picks show a pick-only notice; Plan and Default don't", () => {
		expect(deriveGeminiArgNotices({ args: base, pick: "yolo" })).toEqual([{ kind: "pickOnly", pick: "yolo" }]);
		expect(deriveGeminiArgNotices({ args: base, pick: "autoEdit" })).toEqual([{ kind: "pickOnly", pick: "autoEdit" }]);
		expect(deriveGeminiArgNotices({ args: base, pick: "plan" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: base, pick: "default" })).toEqual([]);
		expect(deriveGeminiArgNotices({ args: [], pick: undefined })).toEqual([]);
	});
});
