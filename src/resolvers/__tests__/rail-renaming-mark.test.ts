/**
 * I387 — `deriveRailRenamingMark`, full truth table (renaming × named).
 */
import { describe, it, expect } from "vitest";
import { deriveRailRenamingMark } from "../rail-renaming-mark";

describe("deriveRailRenamingMark", () => {
	it.each([
		{ renaming: false, named: false, expected: "none" },
		{ renaming: false, named: true, expected: "none" },
		{ renaming: true, named: true, expected: "beside-name" },
		{ renaming: true, named: false, expected: "corner-badge" },
	])("renaming=$renaming named=$named → $expected", ({ renaming, named, expected }) => {
		expect(deriveRailRenamingMark({ renaming, named }).kind).toBe(expected);
	});
});
