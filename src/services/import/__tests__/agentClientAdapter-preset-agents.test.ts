import { describe, it, expect, vi } from "vitest";
import type { App } from "obsidian";
import { createAgentClientAdapter } from "../agentClientAdapter";
import type { MigrateKeyFn } from "../../settings-normalizer";

/**
 * Red test for the Agent Client import against the data.json shape upstream
 * Agent Client has written since 0.12 (commit 92e6f40b, "drive preset agents
 * from a static registry"; still the shape in 0.13.3). Built-in agents live
 * under `presetAgents[presetId]`, and the legacy top-level `claude` /
 * `codex` / `gemini` sub-objects are no longer written. Upstream's
 * `saveSettings` writes the typed settings object, so after one save on 0.12+
 * the legacy keys are gone from disk.
 *
 * The existing adapter tests seed only the legacy shape, so they pass while
 * a real 0.13.x data.json imports none of the user's built-in agent setup.
 */

function makeAdapter(dataJson: string, secrets: Record<string, string>) {
	const store: Record<string, string> = { ...secrets };
	const app = {
		vault: {
			configDir: ".obsidian",
			adapter: {
				exists: vi.fn(async () => true),
				read: vi.fn(async () => dataJson),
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
	const migrateKey: MigrateKeyFn = (_d, _f, current) => current;
	return createAgentClientAdapter({ app, migrateKey });
}

/** Abridged data.json as Agent Client 0.13.3 writes it (field names verbatim). */
const AGENT_CLIENT_0_13 = {
	presetAgents: {
		"claude-code-acp": {
			id: "claude-code-acp",
			displayName: "Claude Code (work)",
			apiKeySecretId: "claude-api-key",
			command: "/opt/homebrew/bin/claude-agent-acp",
			args: ["--verbose"],
			env: [{ key: "CLAUDE_CONFIG_DIR", value: "/Users/me/.claude-work" }],
			enabled: true,
		},
		"codex-acp": {
			id: "codex-acp",
			displayName: "Codex",
			apiKeySecretId: "",
			command: "/usr/local/bin/codex-acp",
			args: [],
			env: [],
			enabled: true,
		},
		"gemini-cli": {
			id: "gemini-cli",
			displayName: "Gemini CLI",
			apiKeySecretId: "gemini-api-key",
			command: "/usr/local/bin/gemini",
			args: ["--experimental-acp"],
			env: [],
			enabled: true,
		},
	},
	customAgents: [],
	defaultAgentId: "gemini-cli",
	autoAllowPermissions: false,
	autoMentionActiveNote: false,
};

describe("agentClientAdapter — Agent Client 0.12+ presetAgents shape", () => {
	it("preview shows the user's built-in agent commands and key status", async () => {
		const adapter = makeAdapter(JSON.stringify(AGENT_CLIENT_0_13), {
			"claude-api-key": "sk-claude",
			"gemini-api-key": "g-key",
		});
		const preview = (await adapter.preview())!;
		const byKey = Object.fromEntries(preview.agents.map((a) => [a.key, a]));

		expect(byKey.claude.command).toBe("/opt/homebrew/bin/claude-agent-acp");
		expect(byKey.claude.displayName).toBe("Claude Code (work)");
		expect(byKey.claude.keyStatus).toBe("by-reference");
		expect(byKey.codex.command).toBe("/usr/local/bin/codex-acp");
		expect(byKey.gemini.command).toBe("/usr/local/bin/gemini");
		expect(byKey.gemini.keyStatus).toBe("by-reference");
	});

	it("apply carries the built-in agents' command, args, env and key", async () => {
		const adapter = makeAdapter(JSON.stringify(AGENT_CLIENT_0_13), {
			"claude-api-key": "sk-claude",
			"gemini-api-key": "g-key",
		});
		const slice = await adapter.apply((await adapter.preview())!);

		expect(slice.claude!.command).toBe("/opt/homebrew/bin/claude-agent-acp");
		expect(slice.claude!.args).toEqual(["--verbose"]);
		expect(slice.claude!.env).toEqual([
			{ key: "CLAUDE_CONFIG_DIR", value: "/Users/me/.claude-work" },
		]);
		expect(slice.claude!.apiKeySecretId).toBe("claude-api-key");
		expect(slice.codex!.command).toBe("/usr/local/bin/codex-acp");
		expect(slice.gemini!.command).toBe("/usr/local/bin/gemini");
		expect(slice.gemini!.apiKeySecretId).toBe("gemini-api-key");
		// Already handled today; kept as a guard alongside the fix.
		expect(slice.defaultAgentId).toBe("gemini-cli");
		expect(slice.activeNoteAsDefaultContext).toBe(false);
	});
});
