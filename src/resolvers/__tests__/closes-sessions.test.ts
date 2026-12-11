/**
 * I387 — `resolveClosesSessions`: the running process answers for itself;
 * otherwise the launch-keyed cache answers for the next launch; otherwise
 * unknown. Full truth table; expected values are literals.
 */
import { describe, it, expect } from "vitest";
import { resolveClosesSessions } from "../closes-sessions";

const cache = {
	"kiro-v2": { capabilities: { closesSessions: false } },
	"kiro-v3": { capabilities: { closesSessions: true } },
} as const;

describe("resolveClosesSessions", () => {
	it.each([
		// Process up: its own answer wins over any cache entry.
		{ initCaps: { closesSessions: true }, key: "kiro-v2", expected: true },
		{ initCaps: { closesSessions: false }, key: "kiro-v3", expected: false },
		{ initCaps: { closesSessions: false }, key: null, expected: false },
		// No process: the next launch's cache entry answers.
		{ initCaps: null, key: "kiro-v2", expected: false },
		{ initCaps: null, key: "kiro-v3", expected: true },
		// No process, launch never seen or key unknown: unknown.
		{ initCaps: null, key: "claude-code", expected: null },
		{ initCaps: null, key: null, expected: null },
	])("initCaps=$initCaps key=$key → $expected", ({ initCaps, key, expected }) => {
		expect(
			resolveClosesSessions({
				initCaps,
				launchCache: cache,
				nextLaunchKey: key,
			}),
		).toBe(expected);
	});
});
