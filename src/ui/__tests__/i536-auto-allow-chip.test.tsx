/**
 * I536: the composer's Auto-allow chip. It shows only while Agent Console
 * answers this agent's permission requests (`deriveAutoAllowChipState`, the same
 * function the permission manager calls), sits left of the agent's own
 * chips, and its menu turns Auto-allow off or opens Settings.
 *
 * Seam (R2): the real InputToolbar rendered with the props ChatPanel passes;
 * the Obsidian Menu is the declared boundary, stubbed to record its items.
 *
 * Spec: [[I536 fix plan – Auto-allow per agent]] § Composer chip (T9, T14).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";

(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

type Item = { title: string; label: boolean; checked: boolean; click?: () => void };
const menus: Item[][] = [];
vi.mock("obsidian", () => ({
	setIcon: vi.fn(),
	setTooltip: vi.fn((el: HTMLElement, text: string) => el.setAttribute("aria-label", text)),
	Menu: class {
		items: Item[] = [];
		constructor() {
			menus.push(this.items);
		}
		addItem(cb: (i: unknown) => void) {
			const item: Item = { title: "", label: false, checked: false };
			const api = {
				setTitle: (t: string) => ((item.title = t), api),
				setIsLabel: (v: boolean) => ((item.label = v), api),
				setChecked: (v: boolean) => ((item.checked = v), api),
				onClick: (f: () => void) => ((item.click = f), api),
				setIcon: () => api,
			};
			cb(api);
			this.items.push(item);
			return this;
		}
		addSeparator() {
			this.items.push({ title: "---", label: false, checked: false });
			return this;
		}
		onHide() {
			return this;
		}
		showAtMouseEvent() {}
		showAtPosition() {}
		hide() {}
	},
	MarkdownRenderer: { render: vi.fn() },
	Component: class {},
	Platform: { isMobile: false },
}));

import { InputToolbar } from "../InputToolbar";
import { deriveAutoAllowChipState } from "../../resolvers/auto-allow";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";

const MODES = {
	availableModes: [
		{ id: "a", name: "Default" },
		{ id: "b", name: "Plan" },
	],
	currentModeId: "a",
} as never;

function renderToolbar(autoAllow?: { onTurnOff: () => void; onOpenSettings: () => void }) {
	return render(
		<InputToolbar
			isSending={false}
			isButtonDisabled={false}
			hasContent={true}
			onSendOrStop={vi.fn()}
			lazyState={{ kind: "ready" } as never}
			modes={MODES}
			onModeChange={vi.fn()}
			autoAllow={autoAllow}
		/>,
	);
}

afterEach(() => {
	cleanup();
	menus.length = 0;
});

describe("Auto-allow chip (I536)", () => {
	it("is absent when Auto-allow isn't answering for this agent", () => {
		renderToolbar(undefined);
		expect(screen.queryByRole("button", { name: /^Auto-allow/ })).toBeNull();
	});

	it("shows left of the agent's own chips while on, and its menu turns it off or opens Settings", () => {
		const onTurnOff = vi.fn();
		const onOpenSettings = vi.fn();
		const { container } = renderToolbar({ onTurnOff, onOpenSettings });
		const chip = screen.getByRole("button", { name: /^Auto-allow/ });
		expect(chip.getAttribute("aria-label")).toContain(
			"Agent Console answers permission requests for you with a one-time allow, for Kiro CLI, OpenCode and your custom agents. Show permission requests turns it off for all of them.",
		);
		const buttons: HTMLElement[] = Array.from(container.querySelectorAll("button"));
		const mode = screen.getByRole("button", { name: /Default/ });
		expect(buttons.indexOf(chip)).toBeLessThan(buttons.indexOf(mode));

		fireEvent.click(chip);
		const items = menus.at(-1)!;
		expect(items.map((i) => i.title)).toEqual([
			"Auto-allow",
			"Show permission requests",
			"Auto-allow",
			"---",
			"Auto-allow settings…",
		]);
		expect(items.filter((i) => i.checked).map((i) => i.title)).toEqual(["Auto-allow"]);
		items.find((i) => i.title === "Show permission requests")!.click!();
		expect(onTurnOff).toHaveBeenCalledTimes(1);
		items.find((i) => i.title === "Auto-allow settings…")!.click!();
		expect(onOpenSettings).toHaveBeenCalledTimes(1);
		expect(onTurnOff).toHaveBeenCalledTimes(1);
	});
});

describe("T14 (I544 P5 D8): when ChatPanel shows the chip", () => {
	const on = { ...DEFAULT_SETTINGS, globalAutoAllow: true };
	const show = (launch: { id: string; kiroEngine?: "v2" | "v3" } | null) =>
		deriveAutoAllowChipState(on, { launchKnown: true, launch }).show;
	it("OpenCode, Kiro V2 and Kiro V3 tabs show it with the switch on; a tab whose launch isn't known yet, and Claude Code, never", () => {
		expect(show({ id: DEFAULT_SETTINGS.opencode.id })).toBe(true);
		expect(show({ id: "kiro-cli", kiroEngine: "v3" })).toBe(true);
		expect(show({ id: "kiro-cli", kiroEngine: "v2" })).toBe(true);
		expect(deriveAutoAllowChipState(on, { launchKnown: false, launch: { id: "kiro-cli", kiroEngine: "v3" } }).show).toBe(false);
		expect(show(null)).toBe(false);
		expect(show({ id: DEFAULT_SETTINGS.claude.id })).toBe(false);
	});
	it("hidden in every tab with the switch off, even with per-agent flags left true", () => {
		const off = { ...DEFAULT_SETTINGS, opencode: { ...DEFAULT_SETTINGS.opencode, autoAllowPermissions: true } };
		expect(deriveAutoAllowChipState(off, { launchKnown: true, launch: { id: DEFAULT_SETTINGS.opencode.id } }).show).toBe(false);
	});
});
