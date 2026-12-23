/**
 * I300: the "What's new" card.
 *
 * Driven against the real settings store (`SettingsService`) with only the
 * plugin's save port faked, so the card's subscriptions, writes and render
 * counts are the ones the running plugin gets.
 *
 * - Try / Switch back writes `tabDisplay` and the label follows the setting,
 *   across a remount and across two mounted cards.
 * - Dismiss writes `max(lastSeen, current)` once, clears forced mode, and
 *   hides every card at once.
 * - The card renders 0 times on writes it doesn't read.
 * - Invalid manifest version → no card; a rejected write is caught and logged.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import * as React from "react";
import { render, act, fireEvent } from "@testing-library/react";
import { SettingsService } from "../../services/settings-service";
import { DEFAULT_SETTINGS } from "../../services/settings-normalizer";
import type AgentClientPlugin from "../../plugin";
import type { AgentClientPluginSettings } from "../../plugin";
import { WhatsNewCard } from "../WhatsNewCard";
import { createWhatsNewForcedStore } from "../../whats-new/forced-store";
import { scheduleViewRefocus } from "../composer-focus";

type Saves = AgentClientPluginSettings[];

function makeStore(
	init: Partial<AgentClientPluginSettings>,
	opts: { failSave?: boolean } = {},
) {
	const saves: Saves = [];
	const settings = { ...DEFAULT_SETTINGS, ...init };
	const plugin = {
		settings,
		saveSettings: vi.fn(async () => {
			if (opts.failSave) throw new Error("disk full");
			saves.push(structuredClone(plugin.settings));
		}),
		getLiveSessionIds: () => [],
	};
	const service = new SettingsService(
		settings,
		plugin as unknown as AgentClientPlugin,
	);
	const spy = vi.spyOn(service, "updateSettings");
	return { service, spy, saves };
}

function card(
	service: SettingsService,
	forced = createWhatsNewForcedStore(),
	version = "2.5.0",
) {
	return (
		<WhatsNewCard
			settingsStore={service}
			forcedStore={forced}
			currentVersion={version}
		/>
	);
}

const region = (c: HTMLElement) => c.querySelector('[role="region"]');
const actionButton = (c: HTMLElement) =>
	c.querySelector<HTMLButtonElement>(".agent-client-whats-new-action");
const dismissButton = (c: HTMLElement) =>
	c.querySelector<HTMLButtonElement>(".agent-client-whats-new-dismiss");

afterEach(() => vi.restoreAllMocks());

describe("I300 WhatsNewCard toggle", () => {
	it("Try vertical tabs → vertical, then Switch back → horizontal", async () => {
		const { service, spy } = makeStore({ tabDisplay: "horizontal" });
		const { container } = render(card(service));
		expect(region(container)).not.toBeNull();
		expect(actionButton(container)!.textContent).toBe("Try vertical tabs");

		await act(async () => fireEvent.click(actionButton(container)!));
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy).toHaveBeenLastCalledWith({ tabDisplay: "vertical" });
		expect(service.getSnapshot().tabDisplay).toBe("vertical");
		expect(actionButton(container)!.textContent).toBe(
			"Switch back to top tabs",
		);

		await act(async () => fireEvent.click(actionButton(container)!));
		expect(spy).toHaveBeenLastCalledWith({ tabDisplay: "horizontal" });
		// Taking the action doesn't dismiss.
		expect(region(container)).not.toBeNull();
	});

	it("a remount with vertical tabs (reload after Try) still says Switch back", () => {
		const { service } = makeStore({ tabDisplay: "vertical" });
		const { container } = render(card(service));
		expect(actionButton(container)!.textContent).toBe(
			"Switch back to top tabs",
		);
	});

	it("Try in one card flips the label in a second card on the same store", async () => {
		const { service } = makeStore({ tabDisplay: "horizontal" });
		const forced = createWhatsNewForcedStore();
		const a = render(card(service, forced));
		const b = render(card(service, forced));
		await act(async () => fireEvent.click(actionButton(a.container)!));
		expect(actionButton(b.container)!.textContent).toBe(
			"Switch back to top tabs",
		);
	});
});

describe("I300 WhatsNewCard dismiss", () => {
	it("writes lastSeenVersion once, clears forced, hides both cards", async () => {
		const { service, spy, saves } = makeStore({ lastSeenVersion: "2.5.0" });
		const forced = createWhatsNewForcedStore();
		act(() => forced.set(true));
		const a = render(card(service, forced));
		const b = render(card(service, forced));
		expect(region(a.container)).not.toBeNull();
		expect(region(b.container)).not.toBeNull();

		await act(async () => fireEvent.click(dismissButton(a.container)!));
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy).toHaveBeenCalledWith({ lastSeenVersion: "2.5.0" });
		expect(forced.get()).toBe(false);
		expect(region(a.container)).toBeNull();
		expect(region(b.container)).toBeNull();
		expect(saves[saves.length - 1].lastSeenVersion).toBe("2.5.0");
	});

	it("an existing user's dismiss stores the current version", async () => {
		const { service, spy } = makeStore({});
		const { container } = render(card(service));
		await act(async () => fireEvent.click(dismissButton(container)!));
		expect(spy).toHaveBeenCalledWith({ lastSeenVersion: "2.5.0" });
		expect(region(container)).toBeNull();
	});

	it("dismiss after a downgrade keeps the higher stored version (6c)", async () => {
		const { service, spy } = makeStore({ lastSeenVersion: "2.6.0" });
		const forced = createWhatsNewForcedStore();
		act(() => forced.set(true));
		const { container } = render(card(service, forced, "2.5.0"));
		await act(async () => fireEvent.click(dismissButton(container)!));
		expect(spy).toHaveBeenCalledWith({ lastSeenVersion: "2.6.0" });
	});

	it("a rejected write is caught and logged, not thrown (6c)", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const unhandled = vi.fn();
		process.on("unhandledRejection", unhandled);
		try {
			const { service } = makeStore({}, { failSave: true });
			const { container } = render(card(service));
			await act(async () => fireEvent.click(actionButton(container)!));
			await act(async () => fireEvent.click(dismissButton(container)!));
			await new Promise((r) => setTimeout(r, 0));
			expect(unhandled).not.toHaveBeenCalled();
			expect(
				warn.mock.calls.filter((c) =>
					c.some((a) => String(a).includes("What's new")),
				).length,
			).toBe(2);
			// The in-memory write still landed, so the card stays hidden.
			expect(region(container)).toBeNull();
		} finally {
			process.off("unhandledRejection", unhandled);
		}
	});
});

describe("I300 WhatsNewCard guards", () => {
	it("an invalid manifest version → no card and no write (6c)", () => {
		const { service, spy } = makeStore({});
		const { container } = render(card(service, undefined, "garbage"));
		expect(region(container)).toBeNull();
		expect(spy).not.toHaveBeenCalled();
	});

	it("no card when this version is already dismissed", () => {
		const { service } = makeStore({ lastSeenVersion: "2.5.0" });
		const { container } = render(card(service));
		expect(region(container)).toBeNull();
	});

	it("is a labelled region with native controls, no auto-focus", () => {
		const { service } = makeStore({});
		const { container } = render(card(service));
		const r = region(container)!;
		const headingId = r.getAttribute("aria-labelledby")!;
		expect(document.getElementById(headingId)!.textContent).toBe(
			"What's new in Agent Console",
		);
		expect(actionButton(container)!.tagName).toBe("BUTTON");
		expect(dismissButton(container)!.tagName).toBe("BUTTON");
		expect(dismissButton(container)!.getAttribute("aria-label")).toBe(
			"Dismiss",
		);
		const link = container.querySelector<HTMLAnchorElement>(
			".agent-client-whats-new-link",
		)!;
		expect(link.getAttribute("href")).toBe(
			"https://github.com/donivatamazondotcom/obsidian-agent-console/releases/tag/2.5.0",
		);
		expect(r.contains(document.activeElement)).toBe(false);
		// Only the icon-only dismiss carries aria-label (Obsidian tooltips).
		expect(r.querySelectorAll("[aria-label]")).toHaveLength(1);
	});
});

describe("I300 WhatsNewCard render cost (6a)", () => {
	it("renders 0 times on a savedSessions write and a tabRailWidth write", async () => {
		const { service } = makeStore({});
		let renders = 0;
		const onRender = () => {
			renders++;
		};
		render(
			<React.Profiler id="card" onRender={onRender}>
				{card(service)}
			</React.Profiler>,
		);
		renders = 0;
		await act(async () => {
			await service.updateSettings({
				savedSessions: [...service.getSnapshot().savedSessions],
			});
		});
		await act(async () => {
			await service.updateSettings({ tabRailWidth: 150 });
		});
		expect(renders).toBe(0);
	});
});

describe("I300 keyboard dismiss returns focus (review F2)", () => {
	it("calls onDismissed when focus was in the card", async () => {
		const { service } = makeStore({});
		const onDismissed = vi.fn();
		const { container } = render(
			<WhatsNewCard
				settingsStore={service}
				forcedStore={createWhatsNewForcedStore()}
				currentVersion="2.5.0"
				onDismissed={onDismissed}
			/>,
		);
		dismissButton(container)!.focus();
		await act(async () => fireEvent.click(dismissButton(container)!));
		expect(region(container)).toBeNull();
		expect(onDismissed).toHaveBeenCalledTimes(1);
	});

	it("doesn't call onDismissed when focus wasn't in the card (e.g. a jsdom click without focus; in Obsidian a mouse click focuses the button, so it refocuses too)", async () => {
		const { service } = makeStore({});
		const onDismissed = vi.fn();
		const { container } = render(
			<WhatsNewCard
				settingsStore={service}
				forcedStore={createWhatsNewForcedStore()}
				currentVersion="2.5.0"
				onDismissed={onDismissed}
			/>,
		);
		(document.activeElement as HTMLElement | null)?.blur();
		await act(async () => fireEvent.click(dismissButton(container)!));
		expect(onDismissed).not.toHaveBeenCalled();
	});
});

describe("I358 guard x I300: the card unmounts before the refocus frame", () => {
	it("T13: a keyboard Dismiss puts focus in the composer after a real frame", async () => {
		const { service } = makeStore({});
		let host: HTMLElement | null = null;
		const { container } = render(
			<div>
				<WhatsNewCard
					settingsStore={service}
					forcedStore={createWhatsNewForcedStore()}
					currentVersion="2.5.0"
					onDismissed={() => scheduleViewRefocus(host)}
				/>
				<textarea className="agent-client-chat-input-textarea" />
			</div>,
		);
		host = container.firstElementChild as HTMLElement;
		dismissButton(container)!.focus();
		await act(async () => fireEvent.click(dismissButton(container)!));
		expect(region(container)).toBeNull();
		await act(async () => {
			await new Promise<void>((r) => window.requestAnimationFrame(() => r()));
		});
		expect(document.activeElement).toBe(container.querySelector("textarea"));
	});
});

describe("I535 v2.6.0 card: linked headings and Show tab list", () => {
	class Host {
		calls = 0;
		showTabList(): void {
			this.calls++;
		}
	}
	function card26(
		service: SettingsService,
		opts: { host?: Host; hasTabs?: boolean } = {},
	) {
		return (
			<WhatsNewCard
				settingsStore={service}
				forcedStore={createWhatsNewForcedStore()}
				currentVersion="2.6.0"
				tabListHost={opts.host}
				hasTabs={opts.hasTabs}
			/>
		);
	}
	const items = (c: HTMLElement) =>
		Array.from(c.querySelectorAll<HTMLElement>(".agent-client-whats-new-item"));
	const showTabListButton = (c: HTMLElement) =>
		Array.from(
			c.querySelectorAll<HTMLButtonElement>(".agent-client-whats-new-action"),
		).find((b) => b.textContent === "Show tab list");

	it("T2: Show tab list calls the host's method once and writes nothing", async () => {
		const { service, spy } = makeStore({ lastSeenVersion: "2.5.0" });
		const host = new Host();
		const { container } = render(card26(service, { host, hasTabs: true }));
		const btn = showTabListButton(container)!;
		expect(btn.tagName).toBe("BUTTON");
		await act(async () => fireEvent.click(btn));
		expect(host.calls).toBe(1);
		expect(spy).not.toHaveBeenCalled();
		expect(region(container)).not.toBeNull();
	});

	it("T3: no button without tabs (or without a host); heading and body still show", () => {
		const { service } = makeStore({ lastSeenVersion: "2.5.0" });
		const a = render(card26(service, { host: new Host(), hasTabs: false }));
		expect(showTabListButton(a.container)).toBeUndefined();
		const tab = items(a.container)[1];
		expect(tab.querySelector(".agent-client-whats-new-title a")!.textContent).toBe(
			"Tab list",
		);
		expect(tab.querySelector(".agent-client-whats-new-body")!.textContent).not.toBe("");
		a.unmount();
		const b = render(card26(service, { hasTabs: true }));
		expect(showTabListButton(b.container)).toBeUndefined();
	});

	it("T4: a docs entry's heading is the link, named by its title then the tooltip", () => {
		const { service } = makeStore({ lastSeenVersion: "2.5.0" });
		const { container } = render(card26(service, { host: new Host(), hasTabs: true }));
		const [helpers, tabList] = items(container);
		const expectLink = (
			item: HTMLElement,
			title: string,
			page: string,
			path: string,
		) => {
			const links = item.querySelectorAll("a");
			expect(links).toHaveLength(1);
			const a = item.querySelector<HTMLAnchorElement>(
				".agent-client-whats-new-title > a.agent-client-whats-new-title-link",
			)!;
			expect(a.textContent).toBe(title);
			expect(a.getAttribute("href")).toBe(
				`https://donivatamazondotcom.github.io/obsidian-agent-console/${path}`,
			);
			expect(a.getAttribute("target")).toBe("_blank");
			expect(a.getAttribute("rel")).toBe("noopener");
			expect(a.getAttribute("aria-label")).toBe(
				`${title} — Open ${page} in the docs`,
			);
		};
		expectLink(helpers, "Helper sessions", "Helper Sessions", "usage/helper-sessions");
		expectLink(
			tabList,
			"Tab list",
			"Tabbed Sessions",
			"usage/tabbed-sessions#find-any-tab",
		);
	});

	it("T4: an entry without docs keeps a plain-text title", () => {
		const { service } = makeStore({});
		const { container } = render(card(service));
		const title = container.querySelector(".agent-client-whats-new-title")!;
		expect(title.querySelector("a")).toBeNull();
		expect(title.textContent).toBe("Vertical tabs");
	});

	it("T5: heading link then button in tab order; native controls; label count", () => {
		const { service } = makeStore({ lastSeenVersion: "2.5.0" });
		const { container } = render(card26(service, { host: new Host(), hasTabs: true }));
		const r = region(container)!;
		const tabList = items(container)[1];
		const focusables = Array.from(
			tabList.querySelectorAll<HTMLElement>("a[href], button"),
		);
		expect(focusables.map((e) => e.tagName)).toEqual(["A", "BUTTON"]);
		expect(r.contains(document.activeElement)).toBe(false);
		// The dismiss button plus one per linked heading.
		const linked = r.querySelectorAll("a.agent-client-whats-new-title-link").length;
		expect(linked).toBe(2);
		expect(r.querySelectorAll("[aria-label]")).toHaveLength(1 + linked);
		const notes = r.querySelector<HTMLAnchorElement>(".agent-client-whats-new-link")!;
		expect(r.lastElementChild).toBe(notes);
	});

	it("T6: renders 0 times on savedSessions and tabRailWidth writes at 2.6.0", async () => {
		const { service } = makeStore({ lastSeenVersion: "2.5.0" });
		const host = new Host();
		let renders = 0;
		render(
			<React.Profiler id="card" onRender={() => renders++}>
				{card26(service, { host, hasTabs: true })}
			</React.Profiler>,
		);
		renders = 0;
		await act(async () => {
			await service.updateSettings({
				savedSessions: [...service.getSnapshot().savedSessions],
			});
		});
		await act(async () => {
			await service.updateSettings({ tabRailWidth: 150 });
		});
		expect(renders).toBe(0);
	});
});

describe("I535 card links show a keyboard focus ring (smoke finding)", () => {
	it("styles.css gives the heading link and Release notes a :focus-visible outline", () => {
		const { readFileSync } = require("node:fs") as typeof import("node:fs");
		const { resolve } = require("node:path") as typeof import("node:path");
		const css = readFileSync(resolve(__dirname, "../../../styles.css"), "utf8");
		const rule = /([^{}]+)\{([^}]*)\}/g;
		const ringed = new Set<string>();
		for (const m of css.matchAll(rule)) {
			if (!/outline:\s*2px solid/.test(m[2])) continue;
			for (const sel of m[1].split(",")) ringed.add(sel.trim());
		}
		expect(ringed).toContain(".agent-client-whats-new-title-link:focus-visible");
		expect(ringed).toContain(".agent-client-whats-new-link:focus-visible");
	});
});
