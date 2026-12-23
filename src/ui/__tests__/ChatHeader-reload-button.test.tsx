/**
 * T5 — header Reload button routing. Plain click → soft reload (`onReload(false)`);
 * Shift-click → hard reload (`onReload(true)`). Spec: `Agent Console Reload Control`.
 */
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import * as React from "react";
import { ChatHeader, type HeaderSegments } from "../ChatHeader";

// ChatHeader's NavActionButton + BrandedTitle use setIcon / ResizeObserver.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

vi.mock("obsidian", () => ({
	setIcon: vi.fn(),
	setTooltip: vi.fn(),
}));

function segments(): HeaderSegments {
	return {
		title: "Test chat",
		titleIsDefault: false,
		extras: { agent: { kind: "label", label: "Test Agent" }, model: null },
		profile: "Test Agent",
		engine: { kind: "unknown" },
		model: null,
		effort: null,
		mode: null,
		folder: null,
	};
}

describe("ChatHeader reload button (T5)", () => {
	it("routes plain click to soft reload and Shift-click to hard reload", () => {
		const onReload = vi.fn();
		const { container } = render(
			<ChatHeader
				agentLabel="Test Agent"
				headerSegments={segments()}
				isUpdateAvailable={false}
				onUpdateClick={vi.fn()}
				onReload={onReload}
				onExportChat={vi.fn()}
				onShowMenu={vi.fn()}
			/>,
		);

		const btn = container.querySelector(
			'[aria-label^="Reload"]',
		) as HTMLElement | null;
		expect(btn).toBeTruthy();

		fireEvent.click(btn!);
		expect(onReload).toHaveBeenLastCalledWith(false);

		fireEvent.click(btn!, { shiftKey: true });
		expect(onReload).toHaveBeenLastCalledWith(true);

		expect(onReload).toHaveBeenCalledTimes(2);
	});

	it("(b) spins the reload icon only while isReloading is true", () => {
		const renderWith = (isReloading: boolean) =>
			render(
				<ChatHeader
					agentLabel="Test Agent"
					headerSegments={segments()}
					isUpdateAvailable={false}
					onUpdateClick={vi.fn()}
					onReload={vi.fn()}
					isReloading={isReloading}
					onExportChat={vi.fn()}
					onShowMenu={vi.fn()}
				/>,
			);

		const spinning = renderWith(true).container.querySelector(
			'[aria-label^="Reload"]',
		) as HTMLElement;
		expect(
			spinning.classList.contains("agent-client-reload-spinning"),
		).toBe(true);

		const idle = renderWith(false).container.querySelector(
			'[aria-label^="Reload"]',
		) as HTMLElement;
		expect(idle.classList.contains("agent-client-reload-spinning")).toBe(
			false,
		);
	});
});

describe("ChatHeader reload button in a helper tab ([[Agent-Spawned Sessions]] §2, T11b)", () => {
	it("carries the hard-reload sentence as a second line and still soft-reloads on click", () => {
		const onReload = vi.fn();
		const { container } = render(
			<ChatHeader
				agentLabel="Test Agent"
				headerSegments={segments()}
				isUpdateAvailable={false}
				onUpdateClick={vi.fn()}
				onReload={onReload}
				hardReloadNote="Hard reload isn't available in a helper tab while its parent tab runs it."
				onExportChat={vi.fn()}
				onShowMenu={vi.fn()}
			/>,
		);
		const btn = container.querySelector('[aria-label^="Reload"]') as HTMLElement;
		const label = btn.getAttribute("aria-label") ?? "";
		const lines = label.split("\n");
		expect(lines).toHaveLength(2);
		expect(lines[1]).toBe(
			"Hard reload isn't available in a helper tab while its parent tab runs it.",
		);
		fireEvent.click(btn);
		expect(onReload).toHaveBeenLastCalledWith(false);
	});
});

describe("ChatHeader reload button in a sub-agent tab (I527)", () => {
	it("replaces the tooltip with the override instead of appending it", () => {
		const onReload = vi.fn();
		const note = "Reload isn't available in a sub-agent tab. It shows new work by itself while its parent chat runs it.";
		const { container } = render(
			<ChatHeader
				agentLabel="Test Agent"
				headerSegments={segments()}
				isUpdateAvailable={false}
				onUpdateClick={vi.fn()}
				onReload={onReload}
				hardReloadNote="ignored when an override is set"
				reloadLabelOverride={note}
				onExportChat={vi.fn()}
				onShowMenu={vi.fn()}
			/>,
		);
		const btn = container.querySelector('[aria-label^="Reload"]') as HTMLElement;
		expect(btn.getAttribute("aria-label")).toBe(note);
		fireEvent.click(btn);
		expect(onReload).toHaveBeenLastCalledWith(false);
	});
});
