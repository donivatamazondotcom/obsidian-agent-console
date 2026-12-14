/**
 * [[Agent-Spawned Sessions]] b2 step 4c: the helper-tab decisions as truth
 * tables (§2 Label and Marking, §1 Stopped row, §4 sender label; T14, T25).
 * Pure resolvers; the wiring tests enter at the hooks and the modal.
 */
import { describe, expect, it } from "vitest";
import {
	decideEngineTitle,
	deriveHelperParent,
	deriveSenderLabel,
	helpersStoppedParentLabel,
} from "../helper-tab";

describe("decideEngineTitle (§2 Label)", () => {
	const base = {
		title: "Lint the vault",
		isHelperTab: true,
		labelIsCustom: false,
		recordMarked: false,
		lastApplied: null as string | null,
	};

	it("applies a new title in a helper tab", () => {
		expect(decideEngineTitle(base)).toEqual({ kind: "apply", title: "Lint the vault" });
	});

	it("trims the title it applies", () => {
		expect(decideEngineTitle({ ...base, title: "  Lint  " })).toEqual({ kind: "apply", title: "Lint" });
	});

	it.each([
		["a tab without spawnedBy", { isHelperTab: false }],
		["a custom label", { labelIsCustom: true }],
		["a record marked as renamed", { recordMarked: true }],
		["no title (a turn marker)", { title: undefined }],
		["a null title", { title: null }],
		["an empty title", { title: "   " }],
		["the title already applied", { lastApplied: "Lint the vault" }],
	])("skips %s", (_name, over) => {
		expect(decideEngineTitle({ ...base, ...over })).toEqual({ kind: "skip" });
	});
});

describe("deriveHelperParent (§2 Marking)", () => {
	const spawnedBy = { tabId: "P", sessionId: "sP", label: "Parent at link" };

	it("an open parent shows its current label as a button", () => {
		expect(deriveHelperParent(spawnedBy, { label: "Parent renamed" })).toEqual({
			label: "Parent renamed",
			open: true,
		});
	});

	it("a gone parent shows the link-time label as plain text", () => {
		expect(deriveHelperParent(spawnedBy, null)).toEqual({ label: "Parent at link", open: false });
	});

	it("an open parent with an empty label falls back to the link-time label", () => {
		expect(deriveHelperParent(spawnedBy, { label: "" })).toEqual({ label: "Parent at link", open: true });
	});
});

describe("deriveSenderLabel (§4, T14)", () => {
	const lookups = (tab: string | null, title: string | null) => ({
		tabLabel: () => tab,
		engineTitle: () => title,
	});

	it("tab label first", () => {
		expect(deriveSenderLabel("abcdef1234", lookups("Helper tab", "Roster"), "another session")).toBe("Helper tab");
	});

	it("engine title when no tab holds it", () => {
		expect(deriveSenderLabel("abcdef1234", lookups(null, "Roster"), "another session")).toBe("Roster");
	});

	it("short ID when neither is known", () => {
		expect(deriveSenderLabel("abcdef1234", lookups(null, null), "another session")).toBe("abcdef12");
	});

	it("blank tab label and title fall through to the short ID", () => {
		expect(deriveSenderLabel("abcdef1234", lookups("  ", ""), "another session")).toBe("abcdef12");
	});

	it("no caller reads the unknown-sender text and never looks anything up", () => {
		let looked = false;
		const spy = { tabLabel: () => ((looked = true), "x"), engineTitle: () => ((looked = true), "y") };
		expect(deriveSenderLabel(null, spy, "another session")).toBe("another session");
		expect(looked).toBe(false);
	});
});

describe("helpersStoppedParentLabel (§1 Stopped row)", () => {
	it("names the holder tab's label", () => {
		expect(helpersStoppedParentLabel("abcdef1234", "Parent tab")).toBe("Parent tab");
	});

	it("falls back to the parent's short ID when no tab holds it", () => {
		expect(helpersStoppedParentLabel("abcdef1234", null)).toBe("abcdef12");
	});

	it("no parent session gives no label", () => {
		expect(helpersStoppedParentLabel(null, null)).toBeNull();
	});
});
