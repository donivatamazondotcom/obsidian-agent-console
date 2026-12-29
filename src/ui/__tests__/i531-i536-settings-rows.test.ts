/**
 * I531 and I536 in Settings, on the pre-1.13 render path (rerender falls
 * back to display()):
 * - I531: a notice under Kiro's Arguments names each flag the last composer
 *   pick replaces and each flag Kiro V3 ignores, for built-in Kiro and
 *   custom kiro-cli agents, refreshed in place (no display(), focus kept).
 * - I536: no global Auto-allow row; a per-agent toggle for Kiro, OpenCode and
 *   custom agents; a "Permission prompts" row for agents with their own Mode.
 *
 * - I538: a notice under Gemini's Arguments when the last Mode pick replaces
 *   --yolo / --approval-mode, or a relaxing pick applies with no flag.
 *
 * Specs: [[I531 fix plan – Kiro Arguments notices]] (T5, T11, T12),
 * [[I538 fix plan – Gemini Arguments notice]] (G-T3),
 * [[I536 fix plan – Auto-allow per agent]] (T10).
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
		descEl: HTMLElement;
		comps: Record<string, Comp> = {};
		constructor(public containerEl: HTMLElement) {
			this.controlEl = (
				containerEl as unknown as { createDiv: () => HTMLElement }
			).createDiv();
			this.settingEl = (
				containerEl as unknown as { createDiv: () => HTMLElement }
			).createDiv();
			this.descEl = (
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



const AUTO = t("settings.globalAutoAllow.name");
const PROMPTS = t("settings.permissionPrompts.name");
const all = (reg: MockSetting[], name: string) => reg.filter((s) => s.name === name);
const hasNotice = (s: MockSetting) =>
	!!(s as unknown as { descEl?: HTMLElement }).descEl?.querySelector(".agent-client-setting-arg-notice");
/** Gemini's Arguments row (I538) is the one with the generic Arguments description. */
const isGeminiArgs = (s: MockSetting) => s.desc === t("settings.arguments.desc");
/** Kiro Arguments rows that carry a notice element: built-in Kiro first, then custom agents in order. */
const noticeRows = (reg: MockSetting[]) => reg.filter((s) => hasNotice(s) && !isGeminiArgs(s));
const noticeLines = (row: MockSetting) =>
	Array.from((row as unknown as { descEl: HTMLElement }).descEl.querySelectorAll(".agent-client-setting-arg-notice-line")).map(
		(e) => e.textContent,
	);

const kiroCustom = (over: Record<string, unknown> = {}) => ({
	id: "team",
	displayName: "Team",
	command: "/Users/x/.toolbox/bin/kiro-cli",
	args: ["acp", "--model", "m1"],
	env: [],
	...over,
});

describe("I531: Kiro Arguments notices", () => {
	it("T5: built-in Kiro reads picks under its id kiro-cli, not kiro; the notice shows on first render", () => {
		const ctx = renderPane({
			kiro: { ...DEFAULT_SETTINGS.kiro, args: ["acp", "--model", "m1"] },
			lastUsedModels: { "kiro-cli": "m2", kiro: "wrong" },
		});
		expect(noticeLines(noticeRows(ctx.settings)[0])).toEqual([
			"--model m1: Agent Console asks for m2, your last pick in the composer, when a chat starts. Kiro V3 doesn't get this flag while you have a pick.",
		]);
	});

	it("T5: a custom kiro-cli agent gets the notice under its own id; a custom non-Kiro agent gets none", () => {
		const ctx = renderPane({
			customAgents: [kiroCustom(), kiroCustom({ id: "other", command: "claude-agent-acp", displayName: "Other" })],
			lastUsedModels: { team: "m2", other: "m2" },
		});
		const rows = noticeRows(ctx.settings).slice(1);
		expect(noticeLines(rows[0])).toHaveLength(1);
		expect(noticeLines(rows[0])[0]).toContain("asks for m2");
		expect(noticeLines(rows[1])).toEqual([]);
	});

	it("T4/T11: trust flags on V3 show; a non-kiro-cli command with Default engine shows none; pinned V3 keeps the trust notice", async () => {
		const ctx = renderPane(
			{ customAgents: [kiroCustom({ args: ["acp", "--trust-all-tools"] })] },
			{ live: true },
		);
		const row = noticeRows(ctx.settings)[1];
		expect(noticeLines(row)).toEqual([
			"--trust-all-tools: Kiro V3 ignores this flag. Use this agent's allowedTools, or choose Always allow on an approval where Kiro offers it.",
		]);
		const path = all(ctx.settings, t("settings.path.name6")).at(-1)!;
		await path.comps.text.onChangeCb?.("claude-agent-acp");
		expect(noticeLines(row)).toEqual([]);
		const engine = all(ctx.settings, t("settings.kiroEngine.name")).at(-1)!;
		await engine.comps.dropdown.onChangeCb?.("v3");
		expect(noticeLines(row)).toHaveLength(1);
	});

	it("T12: editing Arguments or the engine updates the notice in place, without display(), keeping the same row", async () => {
		const ctx = renderPane({ lastUsedModels: { "kiro-cli": "m2" } }, { live: true });
		const display = vi.spyOn(ctx.tab, "display");
		const row = noticeRows(ctx.settings)[0];
		expect(noticeLines(row)).toEqual([]);
		await row.comps.textarea.onChangeCb?.("acp --model m1 --trust-all-tools");
		expect(noticeLines(row)).toHaveLength(2);
		const engine = all(ctx.settings, t("settings.kiroEngine.name"))[0];
		await engine.comps.dropdown.onChangeCb?.("v2");
		const v2 = noticeLines(row);
		expect(v2).toHaveLength(1);
		expect(v2[0]).toContain("This flag applies only if m2 isn't available.");
		expect(display).not.toHaveBeenCalled();
		expect(noticeRows(ctx.settings)[0]).toBe(row);
	});
});

const KIRO_PROMPTS =
	"Set in this Kiro agent's config (allowedTools), or choose Always allow on an approval where Kiro offers it. On V3, Review changes follows the Autopilot chip. Or turn on Auto-allow permissions under Permissions.";
const hidden = (row: MockSetting) => row.settingEl.classList.contains("agent-client-setting-hidden");
const shown = (reg: MockSetting[], name: string) => all(reg, name).filter((r) => !hidden(r));
const nonKiroCustom = (over: Record<string, unknown> = {}) =>
	kiroCustom({ id: "other", displayName: "Other", command: "claude-agent-acp", ...over });

describe("I544 P5 (D8): one global Auto-allow row; Kiro and the four own-mode agents keep Permission prompts", () => {
	it("one Auto-allow row under Permissions, no per-agent toggles; Permission prompts rows as before", () => {
		const ctx = renderPane({ customAgents: [kiroCustom(), nonKiroCustom()] });
		const rows = shown(ctx.settings, AUTO);
		expect(rows).toHaveLength(1);
		expect(rows[0].desc).toBe(t("settings.globalAutoAllow.desc"));
		expect(rows[0].desc).toContain("for Kiro CLI, OpenCode and your custom agents");
		expect(rows[0].desc).toContain("The built-in Claude Code, Codex, Gemini CLI and Antigravity CLI agents use their own Mode menu instead.");
		expect(rows[0].comps.toggle).toBeTruthy();
		expect(shown(ctx.settings, PROMPTS).map((s) => s.desc)).toEqual([
			"Set in Claude Code's Mode menu in the composer.",
			"Set in Codex's Mode menu in the composer.",
			"Set in Gemini CLI's Mode menu in the composer.",
			KIRO_PROMPTS,
			"Set in Antigravity CLI's Mode menu in the composer.",
			KIRO_PROMPTS,
		]);
	});

	it("the toggle writes the switch and mirrors it into every per-agent flag", async () => {
		const ctx = renderPane({ customAgents: [nonKiroCustom()] }, { live: true });
		const [row] = shown(ctx.settings, AUTO);
		await row.comps.toggle.onChangeCb?.(true);
		const s = ctx.plugin.settings as unknown as {
			globalAutoAllow: boolean;
			kiro: { autoAllowPermissions?: boolean };
			opencode: { autoAllowPermissions?: boolean };
			customAgents: { autoAllowPermissions?: boolean }[];
		};
		expect(s.globalAutoAllow).toBe(true);
		expect(s.kiro.autoAllowPermissions).toBe(true);
		expect(s.opencode.autoAllowPermissions).toBe(true);
		expect(s.customAgents[0].autoAllowPermissions).toBe(true);
		await row.comps.toggle.onChangeCb?.(false);
		expect(s.globalAutoAllow).toBe(false);
		expect(s.opencode.autoAllowPermissions).toBe(false);
	});
});

describe("K-T5: a custom agent's rows follow whether it launches Kiro", () => {
	const customRows = (reg: MockSetting[]) => ({
		kiro: all(reg, PROMPTS).at(-1)!,
		engine: all(reg, t("settings.kiroEngine.name")).at(-1)!,
		path: all(reg, t("settings.path.name6")).at(-1)!,
	});

	it("engine Default: kiro-cli shows the Kiro row; another command hides it; and back", async () => {
		const ctx = renderPane({ customAgents: [kiroCustom()] }, { live: true });
		const r = customRows(ctx.settings);
		expect(hidden(r.kiro)).toBe(false);
		await r.path.comps.text.onChangeCb?.("claude-agent-acp");
		expect(hidden(r.kiro)).toBe(true);
		await r.path.comps.text.onChangeCb?.("/opt/bin/kiro-cli");
		expect(hidden(r.kiro)).toBe(false);
	});

	it("a V3 pin keeps the agent a Kiro launch on another command, with the engine row visible; Default then hides the Kiro row", async () => {
		const ctx = renderPane({ customAgents: [kiroCustom({ engine: "v3" })] }, { live: true });
		const r = customRows(ctx.settings);
		await r.path.comps.text.onChangeCb?.("claude-agent-acp");
		const entry = (ctx.plugin.settings as unknown as { customAgents: { engine?: string }[] }).customAgents[0];
		expect(entry.engine).toBe("v3");
		expect(hidden(r.engine)).toBe(false);
		expect(hidden(r.kiro)).toBe(false);
		await r.engine.comps.dropdown.onChangeCb?.("default");
		expect(entry.engine).toBeUndefined();
		expect(hidden(r.kiro)).toBe(true);
		// The row stays until the next render, so the control isn't pulled away.
		expect(hidden(r.engine)).toBe(false);
	});

	it("a stale V3 pin loaded with a non-kiro-cli command shows the engine row and the Kiro row", () => {
		const ctx = renderPane({ customAgents: [nonKiroCustom({ engine: "v3" })] });
		const r = customRows(ctx.settings);
		expect(hidden(r.engine)).toBe(false);
		expect(hidden(r.kiro)).toBe(false);
	});

	it("typing through kiro-cl keeps a V2 pin shown and stored", async () => {
		const ctx = renderPane({ customAgents: [kiroCustom({ engine: "v2", command: "kiro-cli" })] }, { live: true });
		const r = customRows(ctx.settings);
		for (const value of ["kiro-cl", "kiro-cli"]) await r.path.comps.text.onChangeCb?.(value);
		const entry = (ctx.plugin.settings as unknown as { customAgents: { engine?: string }[] }).customAgents[0];
		expect(entry.engine).toBe("v2");
		expect(hidden(r.engine)).toBe(false);
		expect(r.engine.comps.dropdown.getValue()).toBe("v2");
	});
});

describe("I538 G-T3: Gemini Arguments notice", () => {
	const geminiRow = (reg: MockSetting[]) => reg.find((r) => hasNotice(r) && isGeminiArgs(r))!;
	const yolo = { ...DEFAULT_SETTINGS.gemini, args: ["--experimental-acp", "--yolo"] };

	it("--yolo with a Default pick under Gemini's id: the replaced line, naming the exceptions", () => {
		const ctx = renderPane({ gemini: yolo, lastUsedModes: { "gemini-cli": "default", gemini: "yolo" } });
		const lines = noticeLines(geminiRow(ctx.settings));
		expect(lines).toEqual([
			"--yolo: when a chat starts, Agent Console asks Gemini to switch to Default, your last Mode pick in the composer, unless a quick prompt or a reopened tab sets its own. Pick the mode in the composer instead.",
		]);
		expect(lines[0]).toContain("unless a quick prompt or a reopened tab");
	});

	it("default args with a past YOLO pick: the risky direction shows", () => {
		const ctx = renderPane({ lastUsedModes: { "gemini-cli": "yolo" } });
		expect(noticeLines(geminiRow(ctx.settings))).toEqual([
			"When a chat starts, Agent Console asks Gemini to switch to YOLO, your last Mode pick, unless a quick prompt or a reopened tab sets its own. New Gemini chats can then run tools without asking. Pick Default in the composer to be asked again.",
		]);
	});

	it("a relaxing pick over an explicit flag: the effect sentence comes after the replaced sentence", () => {
		const ctx = renderPane({
			gemini: { ...DEFAULT_SETTINGS.gemini, args: ["--experimental-acp", "--approval-mode", "default"] },
			lastUsedModes: { "gemini-cli": "yolo" },
		});
		const [line] = noticeLines(geminiRow(ctx.settings));
		expect(line.indexOf("Pick the mode in the composer instead.")).toBeLessThan(
			line.indexOf("With that pick, new Gemini chats can run tools without asking."),
		);
		expect(line.startsWith("--approval-mode default: ")).toBe(true);
	});

	it("typing new Arguments updates the notice in place without display(); clearing back to defaults with a Default pick empties it", async () => {
		const ctx = renderPane({ lastUsedModes: { "gemini-cli": "default" } }, { live: true });
		const display = vi.spyOn(ctx.tab, "display");
		const row = geminiRow(ctx.settings);
		expect(noticeLines(row)).toEqual([]);
		await row.comps.textarea.onChangeCb?.("--experimental-acp --yolo");
		expect(noticeLines(row)).toHaveLength(1);
		await row.comps.textarea.onChangeCb?.("--experimental-acp");
		expect(noticeLines(row)).toEqual([]);
		expect(display).not.toHaveBeenCalled();
		expect(geminiRow(ctx.settings)).toBe(row);
	});

	it("the 1.13 sub-page renders the same notice", async () => {
		const ctx = renderPane({ gemini: yolo, lastUsedModes: { "gemini-cli": "default" } });
		const reg = ctx.settings;
		reg.length = 0;
		const { Setting } = await import("obsidian");
		type Def = { type?: string; name?: string; items?: Def[]; render?: (s: unknown) => void };
		const find = (items: Def[]): Def | undefined => {
			for (const d of items) {
				if (d.type === "page" && d.name === "Gemini CLI") return d;
				const inner = d.items && find(d.items);
				if (inner) return inner;
			}
			return undefined;
		};
		const page = find(ctx.tab.getSettingDefinitions() as unknown as Def[])!;
		const host = document.createElement("div");
		for (const item of page.items!) {
			const setting = new (Setting as unknown as new (el: HTMLElement) => { setName(n: string): unknown; setDesc(d: string): unknown })(host);
			if (item.name) setting.setName(item.name);
			if ((item as { desc?: string }).desc) setting.setDesc((item as { desc: string }).desc);
			item.render?.(setting);
		}
		expect(noticeLines(geminiRow(reg))[0]).toContain("--yolo: when a chat starts, Agent Console asks Gemini to switch to Default");
	});
});
