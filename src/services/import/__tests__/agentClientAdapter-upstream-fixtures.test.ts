import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { App } from "obsidian";
import { createAgentClientAdapter } from "../agentClientAdapter";
import {
	DEFAULT_SETTINGS,
	type MigrateKeyFn,
} from "../../settings-normalizer";
import type { AgentClientPluginSettings } from "../../../plugin";

/**
 * I495: the Agent Client import against data.json files saved by real
 * upstream builds (tools/agent-client-import/fixtures, captured per release.md
 * Step 2.5 item 3), plus variants built in-test from those saves. The adapter
 * is driven through its public preview/apply seam and the caller's shallow
 * `{ ...current, ...slice }` merge, which is what plugin.applyImportedSettings
 * does.
 */

const FIXTURES = path.resolve(
	__dirname,
	"../../../../tools/agent-client-import/fixtures",
);

function fixture(name: string): Record<string, unknown> {
	return JSON.parse(
		readFileSync(path.join(FIXTURES, name), "utf8"),
	) as Record<string, unknown>;
}

/** Mirrors plugin.migrateLegacyApiKey (minus Notices) against the fake store. */
function makeMigrateKey(app: App): MigrateKeyFn {
	return (defaultId, fallbackId, currentId, legacy) => {
		if (currentId) return currentId;
		const t = legacy.trim();
		if (!t) return "";
		const existing = app.secretStorage.getSecret(defaultId);
		if (existing === null) {
			app.secretStorage.setSecret(defaultId, t);
			return defaultId;
		}
		if (existing === t) return defaultId;
		app.secretStorage.setSecret(fallbackId, t);
		return fallbackId;
	};
}

function setup(
	raw: Record<string, unknown>,
	opts: {
		secrets?: Record<string, string>;
		current?: AgentClientPluginSettings;
	} = {},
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
	const state = {
		current: structuredClone(opts.current ?? DEFAULT_SETTINGS),
	};
	const adapter = createAgentClientAdapter({
		app,
		migrateKey: makeMigrateKey(app),
		getCurrentSettings: () => state.current,
	});
	/** preview → apply → the caller's shallow merge. */
	async function importAll() {
		const preview = (await adapter.preview())!;
		const slice = await adapter.apply(preview);
		return {
			preview,
			slice,
			merged: { ...state.current, ...slice } as AgentClientPluginSettings,
		};
	}
	return { adapter, store, state, importAll };
}

function withCurrent(
	patch: (s: AgentClientPluginSettings) => void,
): AgentClientPluginSettings {
	const s = structuredClone(DEFAULT_SETTINGS);
	patch(s);
	return s;
}

const UPSTREAM_PRESETS = ["agent-client-0.12.0.json", "agent-client-0.13.3.json"];

describe.each(UPSTREAM_PRESETS)(
	"I495 real upstream save %s (presetAgents shape)",
	(name) => {
		it("preview lists the agents the source configured, with key status", async () => {
			const { importAll } = setup(fixture(name), {
				secrets: { "claude-api-key": "sk-dummy" },
			});
			const { preview } = await importAll();
			const byKey = Object.fromEntries(preview.agents.map((a) => [a.key, a]));
			expect(Object.keys(byKey).sort()).toEqual(["claude", "gemini", "opencode"]);
			expect(byKey.claude.displayName).toBe("Claude Code (work)");
			expect(byKey.claude.command).toBe("/opt/homebrew/bin/claude-agent-acp");
			expect(byKey.claude.keyStatus).toBe("by-reference");
			expect(byKey.gemini.command).toBe("/usr/local/bin/gemini");
			expect(byKey.gemini.keyStatus).toBe("needs-relink");
			expect(byKey.opencode.command).toBe("/opt/homebrew/bin/opencode");
			expect(byKey.opencode.keyStatus).toBe("none");
			expect(preview.customAgentCount).toBe(1);
			expect(preview.defaultAgentId).toBe("gemini-cli");
		});

		it("import carries command, args, env and key reference, and leaves unconfigured agents out", async () => {
			const { importAll, store } = setup(fixture(name), {
				secrets: { "claude-api-key": "sk-dummy" },
			});
			const { slice, merged } = await importAll();
			expect(merged.claude).toEqual({
				...DEFAULT_SETTINGS.claude,
				displayName: "Claude Code (work)",
				apiKeySecretId: "claude-api-key",
				command: "/opt/homebrew/bin/claude-agent-acp",
				args: ["--verbose"],
				env: [{ key: "CLAUDE_CONFIG_DIR", value: "/Users/example/.claude-work" }],
			});
			expect(merged.gemini.command).toBe("/usr/local/bin/gemini");
			expect(merged.gemini.apiKeySecretId).toBe("gemini-api-key");
			expect(merged.opencode.command).toBe("/opt/homebrew/bin/opencode");
			expect(merged.opencode.env).toEqual([
				{ key: "OPENCODE_CONFIG", value: "/Users/example/.config/opencode.json" },
			]);
			expect("codex" in slice).toBe(false);
			expect("kiro" in slice).toBe(false);
			expect("antigravity" in slice).toBe(false);
			expect(merged.customAgents.map((a) => a.id)).toEqual(["my-llm"]);
			expect(merged.defaultAgentId).toBe("gemini-cli");
			// I536 T8: upstream's global auto-allow is never imported.
			expect(merged.opencode.autoAllowPermissions).not.toBe(true);
			expect(merged.customAgents.some((a) => a.autoAllowPermissions === true)).toBe(false);
			expect(merged.activeNoteAsDefaultContext).toBe(false);
			expect(merged.enableSystemNotifications).toBe(false);
			expect(merged.sendMessageShortcut).toBe("cmd-enter");
			expect(merged.exportSettings.defaultFolder).toBe("AC Exports");
			expect(merged.exportSettings.frontmatterTag).toBe("ac-export");
			expect(merged.displaySettings).toEqual({ showEmojis: false, fontSize: 14 });
			expect("chatViewLocation" in slice).toBe(false);
			expect("presetAgents" in merged).toBe(false);
			expect(Object.keys(store)).toEqual(["claude-api-key"]);
		});
	},
);

describe("I495 real pre-0.12 saves (legacy claude/codex/gemini shape)", () => {
	it("0.10.6: plaintext keys move to the keychain on apply, not on preview", async () => {
		const { adapter, store } = setup(fixture("agent-client-0.10.6-legacy.json"));
		const preview = (await adapter.preview())!;
		const byKey = Object.fromEntries(preview.agents.map((a) => [a.key, a]));
		expect(Object.keys(byKey).sort()).toEqual(["claude", "codex", "gemini"]);
		expect(byKey.claude.keyStatus).toBe("will-migrate-plaintext");
		expect(byKey.codex.keyStatus).toBe("will-migrate-plaintext");
		expect(Object.keys(store)).toEqual([]);
		const slice = await adapter.apply(preview);
		expect(slice.claude!.apiKeySecretId).toBe("claude-api-key");
		expect(slice.claude!.command).toBe("/opt/homebrew/bin/claude-agent-acp");
		expect(slice.codex!.apiKeySecretId).toBe("openai-api-key");
		expect(slice.codex!.command).toBe(DEFAULT_SETTINGS.codex.command);
		expect(store).toEqual({
			"claude-api-key": "example-not-a-real-key",
			"openai-api-key": "example-not-a-real-key-2",
		});
	});

	it("0.11.0: secret ids port by reference; an untouched codex is left out", async () => {
		const { importAll } = setup(fixture("agent-client-0.11.0.json"), {
			secrets: { "claude-api-key": "sk-dummy" },
		});
		const { preview, slice } = await importAll();
		expect(preview.agents.map((a) => a.key).sort()).toEqual(["claude", "gemini"]);
		expect(slice.claude!.apiKeySecretId).toBe("claude-api-key");
		expect(slice.gemini!.apiKeySecretId).toBe("gemini-api-key");
		expect("codex" in slice).toBe(false);
	});
});

describe("I495 mixed and partial shapes (built from real saves)", () => {
	it("presetAgents wins per preset; a preset missing there falls back to its legacy key", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const legacy = fixture("agent-client-0.11.0.json");
		const presets = raw.presetAgents as Record<string, unknown>;
		delete presets["gemini-cli"];
		raw.claude = { ...(legacy.claude as object), command: "/stale/legacy/claude" };
		raw.gemini = { ...(legacy.gemini as object), command: "/legacy/gemini" };
		const { slice } = await setup(raw).importAll();
		expect(slice.claude!.command).toBe("/opt/homebrew/bin/claude-agent-acp");
		expect(slice.gemini!.command).toBe("/legacy/gemini");
	});

	it("an empty preset command falls back to the legacy top-level command path", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		(raw.presetAgents as Record<string, Record<string, unknown>>)["claude-code-acp"].command = "";
		raw.claudeCodeAcpCommandPath = "/legacy/path/claude-agent-acp";
		const { slice } = await setup(raw).importAll();
		expect(slice.claude!.command).toBe("/legacy/path/claude-agent-acp");
	});

	it("every preset at upstream defaults: no agent rows and no built-in in the slice", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const presets = raw.presetAgents as Record<string, Record<string, unknown>>;
		for (const [id, key] of [
			["claude-code-acp", "claude"],
			["codex-acp", "codex"],
			["gemini-cli", "gemini"],
			["opencode", "opencode"],
		] as const) {
			const d = DEFAULT_SETTINGS[key];
			presets[id] = {
				id,
				displayName: d.displayName,
				apiKeySecretId: "",
				command: d.command,
				args: [...d.args],
				env: [],
				enabled: true,
			};
		}
		const { preview, slice } = await setup(raw).importAll();
		expect(preview.agents).toEqual([]);
		for (const key of ["claude", "codex", "gemini", "opencode"]) {
			expect(key in slice).toBe(false);
		}
	});
});

describe("I495 re-import keeps what the source didn't set", () => {
	const mine = withCurrent((s) => {
		s.claude = {
			...s.claude,
			command: "/my/own/claude-agent-acp",
			env: [{ key: "MINE", value: "1" }],
			apiKeySecretId: "claude-api-key",
			defaultWorkingDirectory: "/work",
		};
		s.hasCompletedSetup = true;
		s.defaultAgentId = "kiro-cli";
		s.chatViewLocation = "left";
	});

	it("a source Claude at defaults leaves the user's Claude untouched", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const presets = raw.presetAgents as Record<string, Record<string, unknown>>;
		presets["claude-code-acp"] = {
			id: "claude-code-acp",
			displayName: "Claude Code",
			apiKeySecretId: "",
			command: "claude-agent-acp",
			args: [],
			env: [],
			enabled: true,
		};
		const { preview, slice, merged } = await setup(raw, { current: mine }).importAll();
		expect(preview.agents.some((a) => a.key === "claude")).toBe(false);
		expect("claude" in slice).toBe(false);
		expect(merged.claude).toEqual(mine.claude);
	});

	it("a source that sets only the command keeps the key link, env and working directory", async () => {
		const raw = fixture("agent-client-0.13.3.json");
		const presets = raw.presetAgents as Record<string, Record<string, unknown>>;
		presets["claude-code-acp"] = {
			id: "claude-code-acp",
			displayName: "Claude Code",
			apiKeySecretId: "",
			command: "/opt/homebrew/bin/claude-agent-acp",
			args: [],
			env: [],
			enabled: true,
		};
		const { merged } = await setup(raw, { current: mine }).importAll();
		expect(merged.claude).toEqual({
			...mine.claude,
			command: "/opt/homebrew/bin/claude-agent-acp",
		});
	});

	it("the chat panel side is not imported", async () => {
		const { slice, merged } = await setup(fixture("agent-client-0.13.3.json"), {
			current: mine,
		}).importAll();
		expect("chatViewLocation" in slice).toBe(false);
		expect(merged.chatViewLocation).toBe("left");
	});

	it("the user's custom agents are kept; source agents are added or updated by id", async () => {
		const current = withCurrent((s) => {
			s.customAgents = [
				{ id: "foo", displayName: "Foo", command: "foo-acp", args: [], env: [] },
				{
					id: "my-llm",
					displayName: "Mine",
					command: "/old/my-llm",
					args: ["--old"],
					env: [{ key: "KEEP", value: "1" }],
					defaultWorkingDirectory: "/llm",
				},
			];
		});
		const raw = fixture("agent-client-0.13.3.json");
		const src = (raw.customAgents as Record<string, unknown>[])[0];
		src.env = [];
		(raw.customAgents as Record<string, unknown>[]).push(
			{ id: "bar", displayName: "Bar", command: "bar-acp", args: [], env: [], enabled: true },
			{ id: "kiro-cli", displayName: "Kiro (custom)", command: "kiro-cli", args: ["acp"], env: [], enabled: true },
		);
		const { preview, merged } = await setup(raw, { current }).importAll();
		expect(preview.customAgentCount).toBe(2);
		expect(merged.customAgents.map((a) => a.id)).toEqual(["foo", "my-llm", "bar"]);
		const llm = merged.customAgents.find((a) => a.id === "my-llm")!;
		expect(llm).toEqual({
			id: "my-llm",
			displayName: "My LLM",
			command: "/usr/local/bin/my-llm-acp",
			args: ["--acp"],
			env: [{ key: "KEEP", value: "1" }],
			defaultWorkingDirectory: "/llm",
		});
	});
});

describe("I495 default agent", () => {
	function withDefault(id: string, mutate?: (raw: Record<string, unknown>) => void) {
		const raw = fixture("agent-client-0.13.3.json");
		raw.defaultAgentId = id;
		mutate?.(raw);
		return raw;
	}
	const kiroUser = withCurrent((s) => {
		s.defaultAgentId = "kiro-cli";
		s.hasCompletedSetup = true;
	});

	it("a source default Agent Console doesn't import keeps the current default, in preview and result", async () => {
		const { preview, slice, merged } = await setup(withDefault("mistral-vibe"), {
			current: kiroUser,
		}).importAll();
		expect(preview.defaultAgentId).toBe("kiro-cli");
		expect("defaultAgentId" in slice).toBe(false);
		expect(merged.defaultAgentId).toBe("kiro-cli");
	});

	it("upstream opencode maps to Agent Console's OpenCode", async () => {
		const { preview, merged } = await setup(withDefault("opencode"), {
			current: kiroUser,
		}).importAll();
		expect(preview.defaultAgentId).toBe("opencode-acp");
		expect(merged.defaultAgentId).toBe("opencode-acp");
	});

	it("a legacy custom opencode keeps the default on that custom agent", async () => {
		const raw = fixture("agent-client-0.11.0.json");
		raw.customAgents = [
			{ id: "opencode", displayName: "OpenCode", command: "/bin/opencode", args: ["acp"], env: [] },
		];
		raw.defaultAgentId = "opencode";
		const { merged } = await setup(raw).importAll();
		expect(merged.customAgents.map((a) => a.id)).toEqual(["opencode"]);
		expect(merged.defaultAgentId).toBe("opencode");
	});

	it("kiro-cli is kept as the default though its settings aren't imported", async () => {
		const { merged, slice } = await setup(withDefault("kiro-cli")).importAll();
		expect(merged.defaultAgentId).toBe("kiro-cli");
		expect("kiro" in slice).toBe(false);
	});

	it("upstream's own default counts as unset once setup is complete", async () => {
		const { merged } = await setup(withDefault("claude-code-acp"), {
			current: kiroUser,
		}).importAll();
		expect(merged.defaultAgentId).toBe("kiro-cli");
	});

	it("I498: on a first-run import upstream's default doesn't replace a default picked in Agent Console", async () => {
		const fresh = withCurrent((s) => {
			s.defaultAgentId = "kiro-cli";
			s.hasCompletedSetup = false;
		});
		const { merged, slice } = await setup(withDefault("claude-code-acp"), {
			current: fresh,
		}).importAll();
		expect(merged.defaultAgentId).toBe("kiro-cli");
		expect("defaultAgentId" in slice).toBe(false);
	});

	it("I498: on a first-run import over an untouched default, upstream's default is written", async () => {
		const fresh = withCurrent((s) => {
			s.hasCompletedSetup = false;
		});
		const { slice } = await setup(withDefault("claude-code-acp"), {
			current: fresh,
		}).importAll();
		expect(slice.defaultAgentId).toBe("claude-code-acp");
	});

	it("I498: on a first-run import a source default other than upstream's still replaces a picked one", async () => {
		const fresh = withCurrent((s) => {
			s.defaultAgentId = "kiro-cli";
			s.hasCompletedSetup = false;
		});
		const { merged } = await setup(withDefault("gemini-cli"), {
			current: fresh,
		}).importAll();
		expect(merged.defaultAgentId).toBe("gemini-cli");
	});

	it("a current default that changes while the dialog is open is not overwritten", async () => {
		const { adapter, state } = setup(withDefault("mistral-vibe"));
		const preview = (await adapter.preview())!;
		expect(preview.defaultAgentId).toBe("claude-code-acp");
		state.current = { ...state.current, defaultAgentId: "kiro-cli" };
		const slice = await adapter.apply(preview);
		expect("defaultAgentId" in slice).toBe(false);
		expect({ ...state.current, ...slice }.defaultAgentId).toBe("kiro-cli");
	});

	it("a current default that the merged set lacks gets the first available agent", async () => {
		const current = withCurrent((s) => {
			s.defaultAgentId = "gone-custom";
			s.hasCompletedSetup = true;
		});
		const { merged } = await setup(withDefault("mistral-vibe"), { current }).importAll();
		expect(merged.defaultAgentId).toBe("claude-code-acp");
	});
});
