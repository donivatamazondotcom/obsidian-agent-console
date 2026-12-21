import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { App } from "obsidian";
import { createAgentClientAdapter } from "../agentClientAdapter";
import { DEFAULT_SETTINGS, type MigrateKeyFn } from "../../settings-normalizer";
import type { AgentClientPluginSettings } from "../../../plugin";

/**
 * I498: a re-import (setup complete) carries a top-level preference only when
 * the source set it: present in the file, a value Agent Console accepts, and
 * different from Agent Client's own default. Before setup is complete, a
 * present, valid preference is copied as the source has it (unchanged I495
 * behavior). Also: a source key id this vault's keychain lacks never replaces
 * a working key link.
 *
 * Driven through the adapter's preview/apply seam and the caller's shallow
 * `{ ...current, ...slice }` merge (plugin.applyImportedSettings), against the
 * data.json files saved by real upstream builds.
 */

const FIXTURES = path.resolve(__dirname, "../../../../tools/agent-client-import/fixtures");
const FIXTURE_FILES = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort();

function fixture(name: string): Record<string, unknown> {
	return JSON.parse(readFileSync(path.join(FIXTURES, name), "utf8")) as Record<string, unknown>;
}

/**
 * Upstream Agent Client's own defaults (DEFAULT_SETTINGS in src/plugin.ts at
 * 0.13.3), written out here independently of the import code, so a wrong
 * table in agentClientShape.ts fails this test. `undefined` = upstream has no
 * value (the key is absent from a default save).
 */
const UPSTREAM_DEFAULTS: ReadonlyArray<[source: string, target: string, upstreamDefault: unknown]> = [
	["autoAllowPermissions", "autoAllowPermissions", false],
	["autoMentionActiveNote", "activeNoteAsDefaultContext", true],
	["enableSystemNotifications", "enableSystemNotifications", true],
	["debugMode", "debugMode", false],
	["nodePath", "nodePath", ""],
	["windowsWslMode", "windowsWslMode", false],
	["windowsWslDistribution", "windowsWslDistribution", undefined],
	["sendMessageShortcut", "sendMessageShortcut", "enter"],
	["exportSettings.defaultFolder", "exportSettings.defaultFolder", "Agent Client"],
	["exportSettings.filenameTemplate", "exportSettings.filenameTemplate", "agent_client_{date}_{time}"],
	["exportSettings.autoExportOnNewChat", "exportSettings.autoExportOnNewChat", false],
	["exportSettings.autoExportOnCloseChat", "exportSettings.autoExportOnCloseChat", false],
	["exportSettings.openFileAfterExport", "exportSettings.openFileAfterExport", true],
	["exportSettings.includeImages", "exportSettings.includeImages", true],
	["exportSettings.imageLocation", "exportSettings.imageLocation", "obsidian"],
	["exportSettings.imageCustomFolder", "exportSettings.imageCustomFolder", "Agent Client"],
	["exportSettings.frontmatterTag", "exportSettings.frontmatterTag", "agent-client"],
	["displaySettings.showEmojis", "displaySettings.showEmojis", true],
	["displaySettings.fontSize", "displaySettings.fontSize", null],
];

const get = (o: unknown, p: string): unknown =>
	p.split(".").reduce<unknown>(
		(cur, k) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined),
		o,
	);

function set(o: Record<string, unknown>, p: string, v: unknown): void {
	const keys = p.split(".");
	let cur = o;
	for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
	cur[keys[keys.length - 1]] = v;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A set-up vault whose preferences differ from both plugins' defaults. */
function userVault(): AgentClientPluginSettings {
	const s = structuredClone(DEFAULT_SETTINGS);
	s.hasCompletedSetup = true;
	s.autoAllowPermissions = true;
	s.activeNoteAsDefaultContext = false;
	s.enableSystemNotifications = false;
	s.debugMode = true;
	s.nodePath = "/usr/local/bin/node";
	s.windowsWslMode = true;
	s.windowsWslDistribution = "Ubuntu";
	s.sendMessageShortcut = "cmd-enter";
	s.exportSettings = {
		defaultFolder: "My Chats",
		filenameTemplate: "mine_{date}",
		autoExportOnNewChat: true,
		autoExportOnCloseChat: true,
		openFileAfterExport: false,
		includeImages: false,
		imageLocation: "custom",
		imageCustomFolder: "My Images",
		frontmatterTag: "my-chat",
	};
	s.displaySettings = { showEmojis: false, fontSize: 18 };
	return s;
}

function setup(
	raw: Record<string, unknown>,
	opts: { secrets?: Record<string, string>; current?: AgentClientPluginSettings } = {},
) {
	const store: Record<string, string> = { ...(opts.secrets ?? {}) };
	const app = {
		vault: {
			configDir: ".obsidian",
			adapter: {
				exists: vi.fn(async () => true),
				read: vi.fn(async () => JSON.stringify(raw)),
			},
		},
		secretStorage: {
			getSecret: (id: string) => (id in store ? store[id] : null),
			setSecret: (id: string, v: string) => {
				store[id] = v;
			},
			listSecrets: () => Object.keys(store),
		},
	} as unknown as App;
	const migrateKey: MigrateKeyFn = (defaultId, _fallback, currentId, plain) =>
		currentId ? currentId : plain.trim() ? defaultId : "";
	const current = structuredClone(opts.current ?? userVault());
	const adapter = createAgentClientAdapter({ app, migrateKey, getCurrentSettings: () => current });
	return async () => {
		const preview = (await adapter.preview())!;
		const slice = await adapter.apply(preview);
		return { preview, current, merged: { ...current, ...slice } as AgentClientPluginSettings };
	};
}

describe.each(FIXTURE_FILES)("I498 re-import over a set-up vault, real upstream save %s", (name) => {
	it("keeps each preference the source left at Agent Client's default or doesn't have", async () => {
		const raw = fixture(name);
		const { merged, current } = await setup(raw)();
		const wrong: string[] = [];
		for (const [src, target, upstreamDefault] of UPSTREAM_DEFAULTS) {
			const value = get(raw, src);
			const expected =
				value === undefined || same(value, upstreamDefault) ? get(current, target) : value;
			if (!same(get(merged, target), expected)) {
				wrong.push(`${src} (source ${JSON.stringify(value)}): expected ${JSON.stringify(expected)}, got ${JSON.stringify(get(merged, target))}`);
			}
		}
		expect(wrong).toEqual([]);
	});

	it("carries each preference the source changed from Agent Client's default", async () => {
		// Every mapped preference set to a value that differs from upstream's
		// default and from the user's current value.
		const raw = fixture(name);
		const changed: Record<string, unknown> = {
			autoAllowPermissions: true,
			autoMentionActiveNote: false,
			enableSystemNotifications: false,
			debugMode: true,
			nodePath: "/opt/node",
			windowsWslMode: true,
			windowsWslDistribution: "Debian",
			sendMessageShortcut: "cmd-enter",
			"exportSettings.defaultFolder": "AC Out",
			"exportSettings.filenameTemplate": "ac_{date}",
			"exportSettings.autoExportOnNewChat": true,
			"exportSettings.autoExportOnCloseChat": true,
			"exportSettings.openFileAfterExport": false,
			"exportSettings.includeImages": false,
			"exportSettings.imageLocation": "base64",
			"exportSettings.imageCustomFolder": "AC Images",
			"exportSettings.frontmatterTag": "ac-tag",
			"displaySettings.showEmojis": false,
			"displaySettings.fontSize": 13,
		};
		raw.exportSettings ??= {};
		raw.displaySettings ??= {};
		for (const [p, v] of Object.entries(changed)) set(raw, p, v);
		const { merged } = await setup(raw)();
		for (const [src, target] of UPSTREAM_DEFAULTS) {
			expect(get(merged, target), src).toEqual(changed[src]);
		}
	});
});

describe("I498 re-import, Agent Client 0.13.3 save", () => {
	it("brings the changed export folder and tag, keeps the user's template and image folder", async () => {
		const { merged } = await setup(fixture("agent-client-0.13.3.json"))();
		expect(merged.exportSettings).toEqual({
			defaultFolder: "AC Exports",
			filenameTemplate: "mine_{date}",
			autoExportOnNewChat: true,
			autoExportOnCloseChat: true,
			openFileAfterExport: false,
			includeImages: false,
			imageLocation: "custom",
			imageCustomFolder: "My Images",
			frontmatterTag: "ac-export",
		});
		expect(merged.debugMode).toBe(true);
		expect(merged.nodePath).toBe("/usr/local/bin/node");
		expect(merged.windowsWslMode).toBe(true);
		expect(merged.windowsWslDistribution).toBe("Ubuntu");
		expect(merged.displaySettings).toEqual({ showEmojis: false, fontSize: 14 });
	});

	it("a value Agent Console doesn't accept never replaces the user's value", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		raw.sendMessageShortcut = "shift-enter";
		(raw.exportSettings as Record<string, unknown>).imageLocation = "cloud";
		(raw.displaySettings as Record<string, unknown>).showEmojis = "no";
		const { merged } = await setup(raw)();
		expect(merged.sendMessageShortcut).toBe("cmd-enter");
		expect(merged.exportSettings.imageLocation).toBe("custom");
		expect(merged.displaySettings.showEmojis).toBe(false);
	});

	it("before setup is complete, preferences still copy as the source has them", async () => {
		const fresh = structuredClone(DEFAULT_SETTINGS);
		const { merged } = await setup(fixture("agent-client-0.13.3.json"), { current: fresh })();
		expect(merged.exportSettings.imageCustomFolder).toBe("Agent Client");
		expect(merged.exportSettings.filenameTemplate).toBe("agent_client_{date}_{time}");
		expect(merged.exportSettings.defaultFolder).toBe("AC Exports");
	});

	it("a source key id this keychain lacks keeps a working key link", async () => {
		// 0.13.3's gemini-cli points at a secret id this vault doesn't have.
		const current = userVault();
		current.gemini.apiKeySecretId = "my-gemini-key";
		const { merged, preview } = await setup(fixture("agent-client-0.13.3.json"), {
			current,
			secrets: { "my-gemini-key": "g-dummy", "claude-api-key": "sk-dummy" },
		})();
		expect(merged.gemini.apiKeySecretId).toBe("my-gemini-key");
		expect(merged.gemini.command).toBe("/usr/local/bin/gemini");
		const gemini = preview.agents.find((a) => a.key === "gemini");
		expect(gemini?.keyStatus).toBe("none");
	});

	it("a source key id this keychain lacks still lands when the current link is broken or empty", async () => {
		const current = userVault();
		current.gemini.apiKeySecretId = "gone-key";
		const raw = fixture("agent-client-0.13.3.json");
		const sourceId = get(raw, "presetAgents.gemini-cli.apiKeySecretId");
		const { merged, preview } = await setup(raw, { current })();
		expect(merged.gemini.apiKeySecretId).toBe(sourceId);
		expect(preview.agents.find((a) => a.key === "gemini")?.keyStatus).toBe("needs-relink");
	});
});
