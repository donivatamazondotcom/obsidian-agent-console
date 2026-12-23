import { describe, it, expect } from "vitest";
import {
	carryImportedPreference,
	keepCurrentKeyLink,
	mergeImportedAgent,
	mergeImportedCustomAgents,
	resolveImportedDefaultAgentId,
	sourceSetFields,
	type ImportableAgent,
	type ImportableAgentField,
} from "../import-agent-merge";

const claudeDefaults: ImportableAgent = {
	displayName: "Claude Code",
	command: "claude-agent-acp",
	args: [],
	env: [],
	apiKeySecretId: "",
};

describe("I495 sourceSetFields", () => {
	it("an entry equal to the defaults sets nothing", () => {
		expect(sourceSetFields({ ...claudeDefaults }, claudeDefaults, false)).toEqual([]);
	});

	const cases: [ImportableAgentField, Partial<ImportableAgent>][] = [
		["displayName", { displayName: "Claude Code (work)" }],
		["command", { command: "/opt/claude-agent-acp" }],
		["args", { args: ["--verbose"] }],
		["env", { env: [{ key: "A", value: "1" }] }],
		["apiKeySecretId", { apiKeySecretId: "claude-api-key" }],
	];
	it.each(cases)("detects %s", (field, patch) => {
		expect(
			sourceSetFields({ ...claudeDefaults, ...patch }, claudeDefaults, false),
		).toEqual([field]);
	});

	it("a plaintext key counts as setting the key link", () => {
		expect(sourceSetFields({ ...claudeDefaults }, claudeDefaults, true)).toEqual([
			"apiKeySecretId",
		]);
	});

	it("compares args and env in order, env by key and value", () => {
		const defaults = { ...claudeDefaults, args: ["a", "b"], env: [{ key: "K", value: "v" }] };
		expect(sourceSetFields({ ...defaults, args: ["b", "a"] }, defaults, false)).toEqual(["args"]);
		expect(
			sourceSetFields({ ...defaults, env: [{ key: "K", value: "w" }] }, defaults, false),
		).toEqual(["env"]);
		expect(sourceSetFields({ ...defaults, args: ["a", "b"] }, defaults, false)).toEqual([]);
	});

	it("an unkeyed slot never reports a key field", () => {
		const { apiKeySecretId: _k, ...opencode } = claudeDefaults;
		expect(sourceSetFields({ ...opencode }, opencode, true)).toEqual([]);
	});
});

describe("I495 mergeImportedAgent", () => {
	it("writes only the listed fields and keeps the rest of the current entry", () => {
		const current = {
			id: "claude-code-acp",
			displayName: "Claude Code",
			command: "/mine",
			args: [],
			env: [{ key: "MINE", value: "1" }],
			apiKeySecretId: "claude-api-key",
			defaultWorkingDirectory: "/work",
		};
		const source = { ...claudeDefaults, command: "/source", env: [] };
		expect(mergeImportedAgent(current, source, ["command"])).toEqual({
			...current,
			command: "/source",
		});
	});
});

describe("I495 mergeImportedCustomAgents", () => {
	const foo = { id: "foo", displayName: "Foo", command: "foo", args: [], env: [] };

	it("keeps current agents, appends new ids, skips built-in ids", () => {
		const bar = { id: "bar", displayName: "Bar", command: "bar", args: [], env: [] };
		const kiro = { id: "kiro-cli", displayName: "Kiro", command: "kiro-cli", args: ["acp"], env: [] };
		const out = mergeImportedCustomAgents([foo], [bar, kiro], ["claude-code-acp", "kiro-cli"]);
		expect(out.agents.map((a) => a.id)).toEqual(["foo", "bar"]);
		expect(out.importedCount).toBe(1);
	});

	it("I536 T8: a new agent never brings Auto-allow on; a same-id agent keeps its local value", () => {
		const bar = { id: "bar", displayName: "Bar", command: "bar", args: [], env: [], autoAllowPermissions: true };
		const local = { ...foo, autoAllowPermissions: false };
		const out = mergeImportedCustomAgents([local], [bar, { ...foo, autoAllowPermissions: true }], []);
		expect(out.agents.find((a) => a.id === "bar")).not.toHaveProperty("autoAllowPermissions");
		expect((out.agents.find((a) => a.id === "foo") as { autoAllowPermissions?: boolean }).autoAllowPermissions).toBe(false);
	});

	it("a same-id agent takes the source fields but keeps empty-source args/env and other fields", () => {
		const current = {
			...foo,
			args: ["--keep"],
			env: [{ key: "KEEP", value: "1" }],
			defaultWorkingDirectory: "/wd",
		};
		const source = { ...foo, displayName: "Foo 2", command: "/new/foo", args: [], env: [] };
		const out = mergeImportedCustomAgents([current], [source], []);
		expect(out.agents).toEqual([
			{ ...current, displayName: "Foo 2", command: "/new/foo" },
		]);
		expect(out.importedCount).toBe(1);
	});
});

describe("I495 resolveImportedDefaultAgentId", () => {
	const base = {
		currentId: "kiro-cli",
		available: ["claude-code-acp", "codex-acp", "kiro-cli", "opencode-acp", "my-llm"],
		setupCompleted: true,
		upstreamDefaultId: "claude-code-acp",
		consoleDefaultId: "claude-code-acp",
		translate: { opencode: "opencode-acp" },
		sourceCustomIds: [] as string[],
	};

	it("uses an available source id", () => {
		expect(resolveImportedDefaultAgentId({ ...base, sourceId: "codex-acp" })).toEqual({
			id: "codex-acp",
			fromSource: true,
		});
	});

	it("translates opencode unless a source custom agent owns that id", () => {
		expect(resolveImportedDefaultAgentId({ ...base, sourceId: "opencode" }).id).toBe(
			"opencode-acp",
		);
		expect(
			resolveImportedDefaultAgentId({
				...base,
				sourceId: "opencode",
				sourceCustomIds: ["opencode"],
				available: [...base.available, "opencode"],
			}).id,
		).toBe("opencode");
	});

	it("treats upstream's own default as unset only after setup", () => {
		expect(resolveImportedDefaultAgentId({ ...base, sourceId: "claude-code-acp" })).toEqual({
			id: "kiro-cli",
			fromSource: false,
		});
		expect(
			resolveImportedDefaultAgentId({ ...base, sourceId: "claude-code-acp", setupCompleted: false, currentId: "claude-code-acp" }),
		).toEqual({ id: "claude-code-acp", fromSource: true });
	});

	it("I498: before setup, upstream's own default doesn't replace a default changed in Agent Console", () => {
		expect(
			resolveImportedDefaultAgentId({ ...base, sourceId: "claude-code-acp", setupCompleted: false }),
		).toEqual({ id: "kiro-cli", fromSource: false });
		expect(
			resolveImportedDefaultAgentId({ ...base, sourceId: "codex-acp", setupCompleted: false }),
		).toEqual({ id: "codex-acp", fromSource: true });
	});

	it("an unavailable source id keeps the current default, or falls back to the first available", () => {
		expect(resolveImportedDefaultAgentId({ ...base, sourceId: "mistral-vibe" })).toEqual({
			id: "kiro-cli",
			fromSource: false,
		});
		expect(
			resolveImportedDefaultAgentId({ ...base, sourceId: "mistral-vibe", currentId: "gone" }),
		).toEqual({ id: "claude-code-acp", fromSource: false });
	});
});

describe("I498 carryImportedPreference", () => {
	it("re-import: a source value at its own default is not written", () => {
		expect(
			carryImportedPreference({ present: true, valid: true, atUpstreamDefault: true, setupCompleted: true, currentAtConsoleDefault: true }),
		).toBe(false);
	});

	it("first import: an at-default value lands over an untouched value, not over a changed one", () => {
		const base = { present: true, valid: true, atUpstreamDefault: true, setupCompleted: false };
		expect(carryImportedPreference({ ...base, currentAtConsoleDefault: true })).toBe(true);
		expect(carryImportedPreference({ ...base, currentAtConsoleDefault: false })).toBe(false);
	});

	it("a value the source changed is carried, on fresh import and re-import, even over a changed current", () => {
		const base = { present: true, valid: true, atUpstreamDefault: false, currentAtConsoleDefault: false };
		expect(carryImportedPreference({ ...base, setupCompleted: true })).toBe(true);
		expect(carryImportedPreference({ ...base, setupCompleted: false })).toBe(true);
	});

	it("a missing or invalid value is never written, even when changed", () => {
		const base = { atUpstreamDefault: false, setupCompleted: false, currentAtConsoleDefault: true };
		expect(carryImportedPreference({ ...base, present: false, valid: true })).toBe(false);
		expect(carryImportedPreference({ ...base, present: true, valid: false })).toBe(false);
	});
});

describe("I498 keepCurrentKeyLink", () => {
	it("keeps a working current link when the source id is missing from the keychain", () => {
		expect(keepCurrentKeyLink({ sourceId: "a", sourceInKeychain: false, currentId: "b", currentInKeychain: true })).toBe(true);
	});

	it("lets the source id land otherwise", () => {
		expect(keepCurrentKeyLink({ sourceId: "a", sourceInKeychain: true, currentId: "b", currentInKeychain: true })).toBe(false);
		expect(keepCurrentKeyLink({ sourceId: "a", sourceInKeychain: false, currentId: "", currentInKeychain: false })).toBe(false);
		expect(keepCurrentKeyLink({ sourceId: "a", sourceInKeychain: false, currentId: "b", currentInKeychain: false })).toBe(false);
		expect(keepCurrentKeyLink({ sourceId: "", sourceInKeychain: false, currentId: "b", currentInKeychain: true })).toBe(false);
	});
});
