/**
 * I527: sub-agent tab notices give the reason and what happens next.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { en } from "../en";

describe("I527 sub-agent tab strings", () => {
	it("the reload notice and tooltip say why reload isn't needed", () => {
		expect(en["notices.reloadSubagentTab"]).toBe(
			"[Agent Console] Sub-agent tabs can't reload. A sub-agent tab shows new work by itself while its parent chat runs it.",
		);
		expect(en["chat.readOnlyTab.reloadNote"]).toBe(
			"Reload isn't available in a sub-agent tab. It shows new work by itself while its parent chat runs it.",
		);
	});
	it("the trimmed row gives its reason", () => {
		expect(en["chat.messages.subagentTrimmed"]).toBe(
			"This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was.",
		);
	});
	it("the read-only composer keeps its hint readable (styles.css)", () => {
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8").replace(/\s+/g, " ");
		expect(css).toContain(
			".agent-client-chat-input-box textarea.agent-client-chat-input-textarea:disabled { opacity: 1; }",
		);
		expect(css).toContain(
			".agent-client-chat-input-box textarea.agent-client-chat-input-textarea:disabled::placeholder { color: var(--text-muted); }",
		);
	});
});
