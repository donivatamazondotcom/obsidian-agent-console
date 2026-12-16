/**
 * Session tools settings row ([[Agent-Spawned Sessions]] § Slice (a), cut
 * tests T3): the "Find other sessions" toggle follows the engine live and is
 * shown for a custom agent only while its command is kiro-cli.
 */
import { describe, it, expect, vi } from "vitest";

// ── Obsidian DOM augmentation (createEl family + createFragment) ────────────
type ElOpts = {
	cls?: string | string[];
	text?: string;
	href?: string;
	attr?: Record<string, string>;
};
function applyOpts(el: HTMLElement, opts?: ElOpts) {
	if (!opts) return;
	if (opts.cls)
		el.classList.add(...(Array.isArray(opts.cls) ? opts.cls : [opts.cls]));
	if (opts.text != null) el.textContent = opts.text;
	if (opts.href) el.setAttribute("href", opts.href);
	if (opts.attr)
		for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, v);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const proto = HTMLElement.prototype as any;
if (!proto.createEl)
	proto.createEl = function (this: HTMLElement, tag: string, opts?: ElOpts) {
		const el = document.createElement(tag);
		applyOpts(el, opts);
		this.appendChild(el);
		return el;
	};
if (!proto.createDiv)
	proto.createDiv = function (this: HTMLElement, opts?: ElOpts) {
		return (
			this as unknown as { createEl: typeof proto.createEl }
		).createEl("div", opts);
	};
if (!proto.createSpan)
	proto.createSpan = function (this: HTMLElement, opts?: ElOpts) {
		return (
			this as unknown as { createEl: typeof proto.createEl }
		).createEl("span", opts);
	};
if (!proto.empty)
	proto.empty = function (this: HTMLElement) {
		while (this.firstChild) this.removeChild(this.firstChild);
	};
if (!proto.addClass)
	proto.addClass = function (this: HTMLElement, ...c: string[]) {
		this.classList.add(...c);
	};
if (!proto.appendText)
	proto.appendText = function (this: HTMLElement, t: string) {
		this.appendChild(document.createTextNode(t));
	};
(
	globalThis as unknown as { createFragment: () => HTMLElement }
).createFragment = () => document.createElement("div");

interface MockSetting {
	name: string;
	isHeading: boolean;
	controlEl: HTMLElement;
	desc: string;
	settingEl: HTMLElement;
	comps: Record<
		string,
		{
			onChangeCb: ((v: unknown) => unknown) | null;
			getValue(): unknown;
			disabled: boolean;
		}
	>;
}

// ── obsidian mock: functional Setting that records into a registry ──────────
vi.mock("obsidian", () => {
	const reg: MockSetting[] = [];
	(globalThis as unknown as { __settings: MockSetting[] }).__settings = reg;

	class Comp {
		inputEl = document.createElement("input");
		selectEl = document.createElement("select");
		_value: unknown;
		btnText = "";
		onChangeCb: ((v: unknown) => unknown) | null = null;
		onClickCb: (() => unknown) | null = null;
		setPlaceholder() {
			return this;
		}
		setValue(v: unknown) {
			this._value = v;
			return this;
		}
		getValue() {
			return this._value;
		}
		onChange(cb: (v: unknown) => unknown) {
			this.onChangeCb = cb;
			return this;
		}
		addOption() {
			return this;
		}
		setButtonText(t: string) {
			this.btnText = t;
			return this;
		}
		setTooltip() {
			return this;
		}
		setIcon() {
			return this;
		}
		setCta() {
			return this;
		}
		disabled = false;
		setDisabled(v: boolean) {
			this.disabled = v;
			return this;
		}
		onClick(cb: () => unknown) {
			this.onClickCb = cb;
			return this;
		}
	}
	class SecretComponent {
		constructor(_app: unknown, _el: unknown) {}
		setValue() {
			return this;
		}
		onChange() {
			return this;
		}
	}
	class MockSettingImpl {
		name = "";
		isHeading = false;
		controlEl: HTMLElement;
		settingEl: HTMLElement;
		comps: Record<string, Comp> = {};
		constructor(public containerEl: HTMLElement) {
			this.controlEl = (
				containerEl as unknown as { createDiv: () => HTMLElement }
			).createDiv();
			this.settingEl = (
				containerEl as unknown as { createDiv: () => HTMLElement }
			).createDiv();
			reg.push(this as unknown as MockSetting);
		}
		setName(n: string) {
			this.name = n;
			return this;
		}
		desc = "";
		setDesc(d: string) {
			this.desc = d;
			return this;
		}
		setHeading() {
			this.isHeading = true;
			return this;
		}
		private add(kind: string) {
			const c = new Comp();
			this.comps[kind] = c;
			return c;
		}
		addText(cb: (c: Comp) => void) {
			cb(this.add("text"));
			return this;
		}
		addToggle(cb: (c: Comp) => void) {
			cb(this.add("toggle"));
			return this;
		}
		addDropdown(cb: (c: Comp) => void) {
			cb(this.add("dropdown"));
			return this;
		}
		addButton(cb: (c: Comp) => void) {
			cb(this.add("button"));
			return this;
		}
		addExtraButton(cb: (c: Comp) => void) {
			cb(this.add("extra"));
			return this;
		}
		addTextArea(cb: (c: Comp) => void) {
			cb(this.add("textarea"));
			return this;
		}
		addComponent(cb: (el: HTMLElement) => void) {
			cb(
				(
					this.controlEl as unknown as {
						createDiv: () => HTMLElement;
					}
				).createDiv(),
			);
			return this;
		}
	}
	class PluginSettingTab {
		app: unknown;
		containerEl: HTMLElement = document.createElement("div");
		constructor(app: unknown, _plugin: unknown) {
			this.app = app;
		}
	}
	class App {}
	class Notice {
		constructor(_m?: string) {}
	}
	class FileSystemAdapter {
		getBasePath() {
			return "/vault";
		}
	}
	class Modal {
		contentEl: HTMLElement = document.createElement("div");
		constructor(public app: unknown) {}
		open() {
			(this as unknown as { onOpen?: () => void }).onOpen?.();
		}
		close() {
			(this as unknown as { onClose?: () => void }).onClose?.();
		}
	}
	return {
		// Pre-1.13 imperative path under test by default: rerender() falls back
		// to display(). The drift guard flips the flag to invoke page factories.
		requireApiVersion: () =>
			(globalThis as unknown as { __obsidian113?: boolean }).__obsidian113 ===
			true,
		App,
		Modal,
		PluginSettingTab,
		SettingPage: class {
			rootEl = document.createElement("div");
			titlebarEl = document.createElement("div");
			containerEl = document.createElement("div");
			title = "";
			hide() {}
		},
		Setting: MockSettingImpl,
		DropdownComponent: Comp,
		SecretComponent,
		Notice,
		FileSystemAdapter,
		Platform: { isWin: false, isMobile: false, isDesktop: true },
	};
});

// Mock the folder picker (only invoked on Browse click; keep it inert).
vi.mock("../../utils/folder-picker", () => ({ pickFolder: vi.fn() }));

import { App, FileSystemAdapter } from "obsidian";
import { AgentClientSettingTab } from "../SettingsTab";
import { t } from "../../i18n";
import { DEFAULT_SETTINGS, normalizeRawSettings } from "../../services/settings-normalizer";

function makePlugin(
	over: Record<string, unknown> = {},
	opts: { live?: boolean } = {},
) {
	const settings = structuredClone(DEFAULT_SETTINGS) as unknown as Record<
		string,
		unknown
	>;
	Object.assign(settings, over);
	const updateSettings = vi.fn(async (patch?: Record<string, unknown>) => {
		// Opt-in: actually persist the patch so state changes (e.g. mode →
		// "full") propagate through a subsequent display(), letting tests
		// exercise re-render flows. Default is a no-op for call-arg assertions.
		if (opts.live && patch) Object.assign(settings, patch);
	});
	const saveSettingsAndNotify = vi.fn(async () => {});
	const updateAllAutoAllow = vi.fn();
	const adapter = new FileSystemAdapter();
	const plugin = {
		settings,
		settingsService: {
			subscribe: vi.fn(() => () => {}),
			getSnapshot: () => settings,
			updateSettings,
		},
		saveSettingsAndNotify,
		updateAllAutoAllow,
		ensureDefaultAgentId: vi.fn(),
		quickPromptLibrary: { rescan: vi.fn() },
		openImportSettingsModal: vi.fn(),
		app: {
			vault: {
				adapter,
				metadataCache: { getFirstLinkpathDest: () => null },
			},
		},
	};
	return {
		plugin,
		updateSettings,
		saveSettingsAndNotify,
		updateAllAutoAllow,
	};
}

function renderPane(
	over: Record<string, unknown> = {},
	opts: { live?: boolean } = {},
) {
	const ctx = makePlugin(over, opts);
	const reg = (globalThis as unknown as { __settings: MockSetting[] })
		.__settings;
	reg.length = 0;
	const tab = new AgentClientSettingTab(
		new App() as never,
		ctx.plugin as never,
	);
	tab.display();
	return { ...ctx, tab, settings: reg, container: tab.containerEl };
}


const AWARE = t("settings.kiroSessionTools.awareness.name");
const ENGINE = t("settings.kiroEngine.name");
const all = (reg: MockSetting[], name: string) =>
	reg.filter((s) => s.name === name);

describe("Find other sessions toggle (T3)", () => {
	it("built-in Kiro: enabled on V3, disabled with the V3 note after switching to V2, live", async () => {
		const { settings, updateSettings } = renderPane({}, { live: true });
		const row = all(settings, AWARE)[0];
		expect(row).toBeDefined();
		expect(row.comps.toggle.disabled).toBe(false);
		const engine = all(settings, ENGINE)[0];
		await engine.comps.dropdown.onChangeCb?.("v2");
		expect(row.comps.toggle.disabled).toBe(true);
		expect(row.desc.startsWith(t("settings.kiroSessionTools.needsV3"))).toBe(true);
		await engine.comps.dropdown.onChangeCb?.("v3");
		expect(row.comps.toggle.disabled).toBe(false);
		expect(updateSettings).toHaveBeenCalled();
	});

	it("built-in Kiro: turning it on stores awareness and off stores false (I419)", async () => {
		const ctx = renderPane({}, { live: true });
		const row = all(ctx.settings, AWARE)[0];
		await row.comps.toggle.onChangeCb?.(true);
		expect(
			(ctx.plugin.settings.kiro as { kiroSessionTools?: unknown }).kiroSessionTools,
		).toEqual({ awareness: true });
		await row.comps.toggle.onChangeCb?.(false);
		expect(
			(ctx.plugin.settings.kiro as { kiroSessionTools?: unknown }).kiroSessionTools,
		).toEqual({ awareness: false });
	});

	it("custom agent: shown only on a kiro-cli command, follows command and engine live, writes the value and stores false on off (I419)", async () => {
		const ctx = renderPane(
			{
				customAgents: [
					{ id: "my-kiro", displayName: "My Kiro", command: "kiro-cli", args: [], env: [] },
				],
			},
			{ live: true },
		);
		const rows = all(ctx.settings, AWARE);
		expect(rows.length).toBe(2);
		// The custom agent's block: its path field (holding its command),
		// then its engine row, then its session tools row.
		// The built-in Kiro page has a path field with the same value, so
		// take the last one: custom agents render after the built-in pages.
		const pathIdx = ctx.settings.findLastIndex(
			(x) => x.name === t("settings.path.name6") && x.comps.text?.getValue() === "kiro-cli",
		);
		expect(pathIdx).toBeGreaterThanOrEqual(0);
		const after = ctx.settings.slice(pathIdx);
		const row = after.find((x) => x.name === AWARE)!;
		expect(row).toBeDefined();
		expect(ctx.settings[ctx.settings.indexOf(row) - 1].name).toBe(ENGINE);
		const customEngine = ctx.settings[ctx.settings.indexOf(row) - 1];
		expect(row.settingEl.classList.contains("agent-client-setting-hidden")).toBe(false);
		expect(row.comps.toggle.disabled).toBe(false);
		await customEngine.comps.dropdown.onChangeCb?.("v2");
		expect(row.comps.toggle.disabled).toBe(true);
		expect(row.desc.startsWith(t("settings.kiroSessionTools.needsV3"))).toBe(true);
		await customEngine.comps.dropdown.onChangeCb?.("default");
		expect(row.comps.toggle.disabled).toBe(false);
		await row.comps.toggle.onChangeCb?.(true);
		const agents = ctx.plugin.settings.customAgents as Array<Record<string, unknown>>;
		expect(ctx.plugin.settings.kiro).not.toHaveProperty("kiroSessionTools");
		expect(agents[0].kiroSessionTools).toEqual({ awareness: true });
		await row.comps.toggle.onChangeCb?.(false);
		expect(agents[0].kiroSessionTools).toEqual({ awareness: false });
		// The custom agent's own path field is the one holding its command.
		await ctx.settings[pathIdx].comps.text.onChangeCb?.("claude");
		expect(row.settingEl.classList.contains("agent-client-setting-hidden")).toBe(true);
		await ctx.settings[pathIdx].comps.text.onChangeCb?.("kiro-cli");
		expect(row.settingEl.classList.contains("agent-client-setting-hidden")).toBe(false);
	});
});

// b3 commit 14 (§ Slice (a) UI, T3 for all three toggles; §6 the limit row).
const LOCAL = t("settings.kiroSessionTools.local.name");
const MESSAGING = t("settings.kiroSessionTools.messaging.name");
const LIMIT = t("settings.helperTabLimit.name");

describe("Start helper sessions and Message other sessions toggles (T3)", () => {
	it("built-in Kiro: both rows follow the engine live", async () => {
		const { settings } = renderPane({}, { live: true });
		const local = all(settings, LOCAL)[0];
		const messaging = all(settings, MESSAGING)[0];
		expect(local).toBeDefined();
		expect(messaging).toBeDefined();
		expect(local.comps.toggle.disabled).toBe(false);
		const engine = all(settings, ENGINE)[0];
		await engine.comps.dropdown.onChangeCb?.("v2");
		expect(local.comps.toggle.disabled).toBe(true);
		expect(messaging.comps.toggle.disabled).toBe(true);
		expect(local.desc.startsWith(t("settings.kiroSessionTools.needsV3"))).toBe(true);
		await engine.comps.dropdown.onChangeCb?.("v3");
		expect(messaging.comps.toggle.disabled).toBe(false);
	});

	it("built-in Kiro: each toggle writes only its own key; off is stored as false (I419)", async () => {
		const ctx = renderPane({}, { live: true });
		const tools = () => (ctx.plugin.settings.kiro as { kiroSessionTools?: unknown }).kiroSessionTools;
		await all(ctx.settings, AWARE)[0].comps.toggle.onChangeCb?.(true);
		await all(ctx.settings, LOCAL)[0].comps.toggle.onChangeCb?.(true);
		await all(ctx.settings, MESSAGING)[0].comps.toggle.onChangeCb?.(true);
		expect(tools()).toEqual({ awareness: true, local: true, messaging: true });
		await all(ctx.settings, AWARE)[0].comps.toggle.onChangeCb?.(false);
		expect(tools()).toEqual({ awareness: false, local: true, messaging: true });
		await all(ctx.settings, LOCAL)[0].comps.toggle.onChangeCb?.(false);
		await all(ctx.settings, MESSAGING)[0].comps.toggle.onChangeCb?.(false);
		expect(tools()).toEqual({ awareness: false, local: false, messaging: false });
	});

	it("I419 T5: with nothing stored, Start helper sessions renders on and the other two off", () => {
		const ctx = renderPane({}, { live: true });
		expect(all(ctx.settings, LOCAL)[0].comps.toggle.getValue()).toBe(true);
		expect(all(ctx.settings, MESSAGING)[0].comps.toggle.getValue()).toBe(false);
		expect(all(ctx.settings, AWARE)[0].comps.toggle.getValue()).toBe(false);
		expect(ctx.plugin.settings.kiro).not.toHaveProperty("kiroSessionTools");
	});

	it("I419 T5: turning Start helper sessions off writes only local: false and renders off after", async () => {
		const ctx = renderPane({}, { live: true });
		await all(ctx.settings, LOCAL)[0].comps.toggle.onChangeCb?.(false);
		expect(
			(ctx.plugin.settings.kiro as { kiroSessionTools?: unknown }).kiroSessionTools,
		).toEqual({ local: false });
		const again = renderPane(
			{ kiro: { ...(ctx.plugin.settings.kiro as object), kiroSessionTools: { local: false } } },
			{ live: true },
		);
		expect(all(again.settings, LOCAL)[0].comps.toggle.getValue()).toBe(false);
	});

	it("I419 L6: a custom kiro-cli agent with nothing stored renders on/off/off, and its stored off survives a reload", async () => {
		const ctx = renderPane(
			{
				customAgents: [
					{ id: "my-kiro", displayName: "My Kiro", command: "kiro-cli", args: [], env: [] },
				],
			},
			{ live: true },
		);
		// Index 1 is the custom agent's row; the built-in Kiro rows come first.
		const local = all(ctx.settings, LOCAL)[1];
		expect(local.comps.toggle.getValue()).toBe(true);
		expect(all(ctx.settings, MESSAGING)[1].comps.toggle.getValue()).toBe(false);
		expect(all(ctx.settings, AWARE)[1].comps.toggle.getValue()).toBe(false);
		await local.comps.toggle.onChangeCb?.(false);
		const agents = ctx.plugin.settings.customAgents as Array<Record<string, unknown>>;
		expect(agents[0].kiroSessionTools).toEqual({ local: false });
		const reloaded = normalizeRawSettings(
			{ kiroEngineDefaultMigrated: true, customAgents: structuredClone(agents) },
			DEFAULT_SETTINGS,
			(_d: string, _f: string, current: string) => current,
		);
		expect(reloaded.customAgents[0].kiroSessionTools).toEqual({ local: false });
		const again = renderPane({ customAgents: reloaded.customAgents }, { live: true });
		expect(all(again.settings, LOCAL)[1].comps.toggle.getValue()).toBe(false);
	});

	it("the helper toggle's help text says where helpers show and that Always allow applies to them", () => {
		const { settings } = renderPane({}, { live: true });
		const desc = all(settings, LOCAL)[0].desc;
		expect(desc).toContain("Helpers list above the chat");
		expect(desc).toContain("'Always allow'");
	});

	it("custom agent: both rows write the agent's own keys and hide off kiro-cli", async () => {
		const ctx = renderPane(
			{
				customAgents: [
					{ id: "my-kiro", displayName: "My Kiro", command: "kiro-cli", args: [], env: [], kiroSessionTools: { awareness: true } },
				],
			},
			{ live: true },
		);
		const local = all(ctx.settings, LOCAL).at(-1)!;
		const messaging = all(ctx.settings, MESSAGING).at(-1)!;
		expect(all(ctx.settings, LOCAL)).toHaveLength(2);
		await local.comps.toggle.onChangeCb?.(true);
		await messaging.comps.toggle.onChangeCb?.(true);
		const agents = ctx.plugin.settings.customAgents as Array<Record<string, unknown>>;
		expect(agents[0].kiroSessionTools).toEqual({ awareness: true, local: true, messaging: true });
		expect(ctx.plugin.settings.kiro).not.toHaveProperty("kiroSessionTools");
		const pathIdx = ctx.settings.findLastIndex(
			(x) => x.name === t("settings.path.name6") && x.comps.text?.getValue() === "kiro-cli",
		);
		await ctx.settings[pathIdx].comps.text.onChangeCb?.("claude");
		expect(local.settingEl.classList.contains("agent-client-setting-hidden")).toBe(true);
		expect(messaging.settingEl.classList.contains("agent-client-setting-hidden")).toBe(true);
	});
});

describe("Most helpers working at once (§6)", () => {
	it("shows the saved limit and writes a number or null for Unlimited", async () => {
		const ctx = renderPane({}, { live: true });
		const row = all(ctx.settings, LIMIT)[0];
		expect(row).toBeDefined();
		expect(row.comps.dropdown.getValue()).toBe("8");
		await row.comps.dropdown.onChangeCb?.("unlimited");
		expect(ctx.plugin.settings.helperTabLimit).toBeNull();
		await row.comps.dropdown.onChangeCb?.("12");
		expect(ctx.plugin.settings.helperTabLimit).toBe(12);
	});
});
