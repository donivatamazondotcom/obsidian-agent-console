/**
 * Kiro CLI V3 adapter helpers (ACP boundary).
 *
 * kiro-cli ships two ACP server generations that both negotiate protocol
 * version 1, so the generation is chosen by the user's engine setting and
 * never inferred from the wire. Everything v3-specific about launching and
 * opening sessions lives here as pure functions; `AcpClient` only calls them.
 *
 * Every Kiro launch pins its engine with `--agent-engine` (I270): without
 * the flag kiro-cli follows Kiro's own engine setting.
 *
 * v3 differences handled here (CLI V3 ACP migration guide, 2026-10-09):
 * - Launch with `acp --agent-engine=v3`; v3 rejects `--agent`, `--model`,
 *   `--effort`, `--trust-all-tools` and `--trust-tools`.
 * - Agent, model and effort are session inputs (`_meta.kiro.modeId`,
 *   `modelId`, `effortLevel`), so values from the stripped flags are carried
 *   into `session/new`.
 * - Agent hooks run over ACP only when the client advertises
 *   `clientCapabilities._meta.kiro.hooks = {enabled: true, v2: true}`
 *   (verified on kiro-cli 2.34.2-nightly.1).
 *
 * Spec: [[Kiro CLI V3 Support]].
 */
import type { KiroMcpServerStatus } from "../types/mcp-auth";
import type * as acp from "@agentclientprotocol/sdk";
import type { AgentConfig } from "./acp-client";
import type {
	PermissionScopeChoice,
	PermissionScopeOffer,
	PromptContent,
	ResourceLinkPromptContent,
	SpawnTask,
} from "../types/chat";
import { escapeRegExp } from "../utils/injected-blocks";

/** The engine a launch actually uses. */
export type KiroEngine = "v2" | "v3";

/**
 * The stored engine choice. "default" follows {@link DEFAULT_KIRO_ENGINE};
 * "v2" and "v3" pin an engine.
 */
export type KiroEngineSetting = "default" | KiroEngine;

/** What "default" launches. V3 since Agent Console 2.5.0. */
export const DEFAULT_KIRO_ENGINE: KiroEngine = "v3";

/** Initial session values v3 accepts under `_meta.kiro` on `session/new`. */
export interface KiroV3SessionMeta {
	modeId?: string;
	modelId?: string;
	effortLevel?: string;
	/** Session tools the client turns on (`sessionTools.<name>.enabled`). */
	settings?: {
		sessionTools: {
			awareness?: { enabled: true };
			local?: { enabled: true };
			messaging?: { enabled: true };
			conductor?: { enabled: true };
		};
	};
}

/** Session tools to state on `session/new` (only `true` values). */
export interface InitialSessionTools {
	awareness?: boolean;
	/** Kiro's "Local sessions" (`sessionTools.local`): start helpers. */
	local?: boolean;
	/** Kiro's "Session messaging" (`sessionTools.messaging`). */
	messaging?: boolean;
	/** Kiro's "Conductor skill" (`sessionTools.conductor`). */
	conductor?: boolean;
}

export interface KiroV3Launch {
	args: string[];
	sessionMeta: KiroV3SessionMeta;
	/** The v2-only flags that were removed (for one log line). */
	stripped: string[];
}

/** v2-only flags v3 rejects. `value` = the flag takes an argument. */
const V2_ONLY_FLAGS: Record<
	string,
	{ value: boolean; meta?: "modeId" | "modelId" | "effortLevel" }
> = {
	"--agent": { value: true, meta: "modeId" },
	"--model": { value: true, meta: "modelId" },
	"--effort": { value: true, meta: "effortLevel" },
	"--trust-all-tools": { value: false },
	"--trust-tools": { value: true },
};
const ENGINE_FLAG = "--agent-engine";

/**
 * True when an agent command is a kiro-cli binary (any path, `.exe` allowed).
 * Used only to decide whether to SHOW the engine setting on a custom agent;
 * the launch behavior follows the saved setting, never the command.
 */
export function isKiroCliCommand(command: string): boolean {
	const base = command.trim().split(/[\\/]/).pop() ?? "";
	const name = base.toLowerCase().replace(/\.exe$/, "");
	return name === "kiro-cli" || name === "kiro-cli-chat";
}

/** Total reader for the stored engine choice. Unknown or missing means "default". */
export function readKiroEngineSetting(settings: {
	engine?: unknown;
}): KiroEngineSetting {
	return settings.engine === "v2" || settings.engine === "v3"
		? settings.engine
		: "default";
}

/**
 * The engine a stored choice launches: the one place "default" turns into an
 * engine. Total; unknown values follow the default.
 */
export function resolveKiroEngine(settings: { engine?: unknown }): KiroEngine {
	const choice = readKiroEngineSetting(settings);
	return choice === "default" ? DEFAULT_KIRO_ENGINE : choice;
}

/**
 * Rewrite user-configured kiro-cli args for the v3 server. Pure and total.
 */
export function prepareKiroV3Launch(userArgs: readonly string[]): KiroV3Launch {
	const out: string[] = [];
	const sessionMeta: KiroV3SessionMeta = {};
	const stripped: string[] = [];

	for (let i = 0; i < userArgs.length; i++) {
		const arg = userArgs[i];
		const eq = arg.indexOf("=");
		const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
		const inline = arg.startsWith("--") && eq > 0 ? arg.slice(eq + 1) : undefined;

		if (name === ENGINE_FLAG) {
			if (inline === undefined) i++; // drop "--agent-engine <value>"
			continue;
		}
		const spec = V2_ONLY_FLAGS[name];
		if (!spec) {
			out.push(arg);
			continue;
		}
		let value = inline;
		if (spec.value && value === undefined && i + 1 < userArgs.length) {
			value = userArgs[++i];
		}
		if (spec.meta && value) sessionMeta[spec.meta] = value;
		stripped.push(name);
	}

	const acpIndex = out.indexOf("acp");
	const engineArg = `${ENGINE_FLAG}=v3`;
	if (acpIndex >= 0) out.splice(acpIndex + 1, 0, engineArg);
	else out.push(engineArg);

	return { args: out, sessionMeta, stripped };
}

/**
 * The agent a kiro-cli configuration asks for (the `--agent` value), on
 * either engine. Used by the header to tell "running the configured agent"
 * from "fell back" (I207). Undefined when no agent is named.
 */
export function requestedKiroAgent(args: readonly string[]): string | undefined {
	return prepareKiroV3Launch(args).sessionMeta.modeId;
}

/**
 * Drop every `--agent-engine` flag (inline or with a separate value). Total.
 */
function withoutEngineFlag(userArgs: readonly string[]): string[] {
	const out: string[] = [];
	for (let i = 0; i < userArgs.length; i++) {
		const arg = userArgs[i];
		if (arg === ENGINE_FLAG) {
			i++; // drop "--agent-engine <value>"
			continue;
		}
		if (arg.startsWith(`${ENGINE_FLAG}=`)) continue;
		out.push(arg);
	}
	return out;
}

/**
 * Index of the `acp` subcommand: the first `acp` that isn't the value of a
 * flag that takes one (`--agent acp`). -1 when there is none.
 */
function acpSubcommandIndex(args: readonly string[]): number {
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "acp") return i;
		if (V2_ONLY_FLAGS[arg]?.value) i++; // skip the flag's value
	}
	return -1;
}

/**
 * Rewrite user-configured kiro-cli args for the v2 server (I270). Pure and
 * total. Without an engine flag kiro-cli follows Kiro's own engine setting,
 * so a "V2" launch could run V3 under a V2 label (probe 2026-11-06). Drops
 * any user engine flag and pins `--agent-engine=v2` after `acp`; the
 * v2-only flags stay.
 */
export function prepareKiroV2Launch(userArgs: readonly string[]): string[] {
	const out = withoutEngineFlag(userArgs);
	const engineArg = `${ENGINE_FLAG}=v2`;
	const acpIndex = acpSubcommandIndex(out);
	if (acpIndex >= 0) out.splice(acpIndex + 1, 0, engineArg);
	else out.push(engineArg);
	return out;
}

/** How a launch treats the engine flag. */
export interface LaunchArgsOptions {
	/**
	 * False only for the one relaunch of a V2 config on a kiro-cli that
	 * rejected `--agent-engine` (an older CLI, which only has V2). Default true.
	 */
	pinEngine?: boolean;
}

/**
 * Spawn args for a config. Kiro launches always pin their engine (V3
 * rewritten, V2 pinned); other agents are untouched.
 */
export function resolveLaunchArgs(
	config: AgentConfig,
	options: LaunchArgsOptions = {},
): string[] {
	if (config.kiroEngine === "v3") return prepareKiroV3Launch(config.args).args;
	if (config.kiroEngine === "v2") {
		return options.pinEngine === false
			? withoutEngineFlag(config.args)
			: prepareKiroV2Launch(config.args);
	}
	return [...config.args];
}

/**
 * The config for the one relaunch after a kiro-cli rejected the engine pin
 * (I270, I302). A V2 config relaunches as is (unpinned: the CLI doesn't know
 * the flag). A V3 config that follows the Default engine becomes V2, because
 * that CLI has no V3: unpinned when it doesn't know the flag, pinned when it
 * knows it but lists no `v3` (kiro-cli 2.7.1). `kiroEngineFallback` records
 * why, for the session and the update tip. Pure.
 */
export function relaunchConfig(config: AgentConfig): AgentConfig {
	if (config.kiroEngine !== "v3") return config;
	const out: AgentConfig = { ...config, kiroEngine: "v2", kiroEngineFallback: "old-cli" };
	delete out.kiroEngineFollowsDefault;
	return out;
}

/**
 * The message cap every Kiro V3 launch states ([[Agent-Spawned Sessions]]
 * §4; on every V3 launch since I480, so a chat that turns Local sessions or
 * Session messaging on mid-chat has the same cap): long unattended runs
 * stall at the engine's default of 50; the engine allows up to 500.
 */
export const KIRO_HELPER_DELIVERY_LIMIT = 200;

/**
 * `initialize` client capabilities. `baseMeta` carries the client's own
 * `_meta` entries (the a2ui binding); the v2 shape is otherwise unchanged.
 */
export function buildClientCapabilities(
	config: AgentConfig,
	baseMeta: Record<string, unknown> = {},
): acp.ClientCapabilities {
	const meta: Record<string, unknown> = { ...baseMeta };
	if (config.kiroEngine === "v3") {
		// Without this, the v3 server runs no agent hooks over ACP. `v2: true`
		// means "the server runs them"; `{enabled: true}` alone would make the
		// client responsible for running hooks (the Kiro IDE model).
		// `openExternalUrl`: the server sends `_kiro/openExternalUrl` for MCP
		// sign-in; its handler is registered before `initialize` (S4).
		const kiro: Record<string, unknown> = {
			hooks: { enabled: true, v2: true },
			openExternalUrl: true,
		};
		// Message cap (Agent-Spawned Sessions §4): only under
		// `clientCapabilities._meta.kiro.settings` — a top-level `_meta` key
		// is ignored with no error (T16); works beside the keys above (T18).
		if (
			typeof config.kiroDeliveryLimit === "number" &&
			Number.isInteger(config.kiroDeliveryLimit) &&
			config.kiroDeliveryLimit > 0
		) {
			kiro.settings = {
				sendMessage: { deliveryLimit: config.kiroDeliveryLimit },
			};
		}
		meta.kiro = kiro;
	}
	return {
		fs: { readTextFile: false, writeTextFile: false },
		terminal: true,
		// [[Claude Code Helpers]] §1: ACP child sessions, for every agent. An
		// agent that doesn't know the field ignores it.
		subagents: {},
		_meta: meta,
	};
}

/** The user's saved model and effort, sent as initial session values (I217). */
export interface InitialConfigPicks {
	modelId?: string;
	effortLevel?: string;
}

/**
 * True when the server takes saved picks as `session/new` inputs, so the
 * client doesn't have to re-apply them after the session exists. V3 applies
 * `_meta.kiro.modelId` / `effortLevel` itself, which avoids racing the model
 * catalog that V3 sometimes delivers after the `session/new` response (I217).
 */
export function acceptsInitialConfigPicks(config: AgentConfig | null): boolean {
	return config?.kiroEngine === "v3";
}

/**
 * Extra `session/new` params for a v3 config (empty object otherwise).
 * Saved picks win over values carried from launch flags, matching the
 * precedence the client-side restore has.
 */
export function kiroV3SessionMeta(
	config: AgentConfig | null,
	picks: InitialConfigPicks = {},
	sessionTools: InitialSessionTools = {},
): { _meta?: { kiro: KiroV3SessionMeta } } {
	if (config?.kiroEngine !== "v3") return {};
	const sessionMeta: KiroV3SessionMeta = {
		...prepareKiroV3Launch(config.args).sessionMeta,
	};
	if (picks.modelId) sessionMeta.modelId = picks.modelId;
	if (picks.effortLevel) sessionMeta.effortLevel = picks.effortLevel;
	// The engine has no user-level default for these switches; stating them
	// here is the only way to turn one on. Off toggles send nothing (the
	// engine treats an unstated switch as off; [[Agent-Spawned Sessions]] T1).
	const tools: NonNullable<KiroV3SessionMeta["settings"]>["sessionTools"] = {};
	if (sessionTools.awareness === true) tools.awareness = { enabled: true };
	if (sessionTools.local === true) tools.local = { enabled: true };
	if (sessionTools.messaging === true) tools.messaging = { enabled: true };
	if (sessionTools.conductor === true) tools.conductor = { enabled: true };
	if (Object.keys(tools).length > 0) sessionMeta.settings = { sessionTools: tools };
	return Object.keys(sessionMeta).length > 0
		? { _meta: { kiro: sessionMeta } }
		: {};
}

/**
 * Whether `session/set_model` may be sent. V3 answers it with "Internal
 * error"; model and effort go through `session/set_config_option`
 * (`model`, `effortLevel`) instead. Spec T5.
 */
export function allowsLegacySetModel(config: AgentConfig | null): boolean {
	return config?.kiroEngine !== "v3";
}

/**
 * True when the server stores model, effort and mode per session, so a
 * loaded or forked session already carries its own picks. V3 does: a session
 * saved on one model reloads on that model in a fresh process (verified on
 * 2.34.2-nightly.1). Re-applying the user's last-used picks on load would
 * silently change a past conversation (S3 decision a1).
 */
export function storesSessionConfig(config: AgentConfig | null): boolean {
	return config?.kiroEngine === "v3";
}

/** Body of the `<attached_file>` text block (shared with its inverse below). */
export const ATTACHED_FILE_HINT =
	"The user attached this file to the message. Read it with your file tools when it is relevant.";

/**
 * Prompt blocks adapted for the server generation (I220).
 *
 * V3 advertises `embeddedContext` but silently drops `resource_link` blocks:
 * the prompt is accepted and the model never sees them (verified live,
 * 2026-10-27). That loses context chips and file attachments. The ACP spec
 * requires every agent to support resource links, so this is a V3 bug; until
 * it is fixed, each link goes out as a text block naming the file, which V3
 * does deliver. Other block types and every v2 prompt pass through unchanged.
 */
export function adaptPromptForEngine(
	config: AgentConfig | null,
	content: PromptContent[],
): PromptContent[] {
	if (config?.kiroEngine !== "v3") return content;
	return content.map((block) => {
		if (block.type !== "resource_link") return block;
		const mime = block.mimeType ? ` mimeType="${block.mimeType}"` : "";
		return {
			type: "text",
			text:
				`<attached_file name="${block.name}" uri="${block.uri}"${mime}>\n` +
				`${ATTACHED_FILE_HINT}\n` +
				"</attached_file>",
		};
	});
}

/**
 * Apply a V3 `_kiro/mcp/status` snapshot. Each snapshot is complete: it
 * replaces the previous state by server name, a server missing from it is
 * gone, and a repeated name keeps its last entry. `changed` is false when
 * nothing the plugin shows differs, so an unchanged failure isn't shown again.
 */
export function reduceMcpStatusSnapshot(
	prev: ReadonlyMap<string, KiroMcpServerStatus>,
	servers: readonly KiroMcpServerStatus[],
): { next: Map<string, KiroMcpServerStatus>; changed: boolean } {
	const next = new Map<string, KiroMcpServerStatus>();
	for (const server of servers) {
		next.delete(server.name);
		next.set(server.name, server);
	}
	let changed = next.size !== prev.size;
	if (!changed) {
		for (const [name, now] of next) {
			const before = prev.get(name);
			if (
				!before ||
				before.status !== now.status ||
				before.failedAuthorization !== now.failedAuthorization ||
				before.errorMessage !== now.errorMessage
			) {
				changed = true;
				break;
			}
		}
	}
	return { next, changed };
}

const ATTACHED_FILE_BLOCK = new RegExp(
	'<attached_file name="([^"]*)" uri="([^"]*)"(?: mimeType="([^"]*)")?>\\n' +
		escapeRegExp(ATTACHED_FILE_HINT) +
		"\\n</attached_file>",
);
const LEADING_ATTACHED_FILE = new RegExp(`^${ATTACHED_FILE_BLOCK.source}`);
const TRAILING_ATTACHED_FILE = new RegExp(`\\s*${ATTACHED_FILE_BLOCK.source}\\s*$`);

function toLink(m: RegExpExecArray): ResourceLinkPromptContent {
	return {
		type: "resource_link",
		name: m[1],
		uri: m[2],
		...(m[3] ? { mimeType: m[3] } : {}),
	};
}

/**
 * Inverse of {@link adaptPromptForEngine} for replayed text (I222 a3).
 *
 * On `session/load` V3 replays the prompt it received, so each resource link
 * that went out as an `<attached_file>` block comes back as text. These take
 * ONE complete block from the head (context-note chips, which precede the
 * user's words) or the tail (attachments, which follow them) and return it as
 * the `resource_link` it started as, so the transcript shows a file chip
 * again. Only blocks carrying {@link ATTACHED_FILE_HINT} match, so a user
 * typing the tag is left alone. Pure and total; null when nothing matched.
 */
export function takeLeadingAttachedFile(
	text: string,
): { rest: string; link: ResourceLinkPromptContent } | null {
	const head = text.trimStart();
	const m = LEADING_ATTACHED_FILE.exec(head);
	if (!m) return null;
	return {
		rest: head.slice(m[0].length).replace(/^[ \t]*(?:\r?\n)*/, ""),
		link: toLink(m),
	};
}

/** Tail counterpart of {@link takeLeadingAttachedFile}. */
export function takeTrailingAttachedFile(
	text: string,
): { rest: string; link: ResourceLinkPromptContent } | null {
	const m = TRAILING_ATTACHED_FILE.exec(text);
	if (!m) return null;
	return { rest: text.slice(0, m.index), link: toLink(m) };
}

/** Consent a Kiro-aware client returns for a persistent permission choice. */
export interface KiroConsentReply {
	scope: "session" | "workspace";
	resource: string;
	workspaceRoot?: string;
}

interface ParsedConsent {
	capability?: string;
	resource: string;
	workspaceRoot?: string;
}

/** The request's `_meta.kiro.consent`, when a persistent `kind` may use it. */
function persistableConsent(
	kind: string | null | undefined,
	requestMeta: unknown,
): ParsedConsent | undefined {
	if (kind !== "allow_always" && kind !== "reject_always") return undefined;
	if (typeof requestMeta !== "object" || requestMeta === null) return undefined;
	const kiro = (requestMeta as { kiro?: unknown }).kiro;
	if (typeof kiro !== "object" || kiro === null) return undefined;
	const consent = (kiro as { consent?: unknown }).consent;
	if (typeof consent !== "object" || consent === null) return undefined;
	const c = consent as Record<string, unknown>;
	if (c.persistableConsent === false) return undefined;
	if (kind === "allow_always" && c.askType === "explicit") return undefined;
	const pick = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
	const resource = pick(c.triggeringResource) ?? pick(c.resource);
	if (resource === undefined) return undefined;
	const capability = pick(c.capability);
	const workspaceRoot = pick(c.workspaceRoot);
	return {
		resource,
		...(capability !== undefined && { capability }),
		...(workspaceRoot !== undefined && { workspaceRoot }),
	};
}

/**
 * Programs whose pattern would approve another command they run (I544 P2),
 * matched on the basename so `/usr/bin/env` counts as `env`. Known command
 * runners; the list is not complete.
 */
const NO_PATTERN_PROGRAMS = new Set([
	"sudo", "doas", "env", "bash", "sh", "zsh", "eval", "exec", "xargs",
	"nohup", "time", "timeout", "command", "builtin", "source", "perl",
	"python", "python3", "node", "npx", "tsx", "ruby", "osascript", "awk",
	"find", "nice", "caffeinate", "watch", "ssh", "uv", "uvx", "pipx", "bun", "deno",
	"php", "lua", "cmd", "powershell", "pwsh", "wsl",
]);
/** Versioned interpreter names (`python3.12`, `node20`, `ruby3.3`). */
const VERSIONED_RUNNER = /^(python|node|ruby|perl|php|lua)\d[\d.]*$/;

/** Shell keywords and groups: a pattern on them would cover a loop or block. */
const NO_PATTERN_KEYWORDS = new Set([
	"for", "while", "until", "if", "case", "select", "function", "{", "(", "((", "[[", "!",
]);

/**
 * Tools whose subcommands do very different things: their pattern is the
 * program plus an allowlisted subcommand (`npm run *`, `git status *`),
 * because `npm *` also allows `npm exec <anything>` (probe 12/28) and a
 * two-word rule covers only its subcommand. Subcommands left out fetch and
 * run package code (`install`, `ci`, `audit`, `exec`, `dlx`…), delete or
 * rename (`git branch`), or take options that write a file or run a program
 * from git config (`git diff`, `log`, `show`, `range-diff`).
 */
const PACKAGE_SUBCOMMANDS = new Set([
	"run", "run-script", "test", "t", "start", "ls", "list", "view", "outdated", "why",
]);
// Yarn's `run` falls back to running any dependency's binary
// (yarnpkg.com/cli/run, classic.yarnpkg.com/en/docs/cli/run), so it isn't listed.
const YARN_SUBCOMMANDS = new Set(["test", "start", "why"]);
const TWO_WORD_PROGRAMS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["npm", PACKAGE_SUBCOMMANDS],
	["pnpm", PACKAGE_SUBCOMMANDS],
	["yarn", YARN_SUBCOMMANDS],
	["git", new Set(["status", "rev-parse", "ls-files", "blame"])],
]);

/**
 * The first word of a shell command, read quote-aware (quotes, `$(…)` and
 * backticks stay inside one word), and whether the command has a second word.
 * Never throws: an unclosed quote or substitution runs to the end.
 */
function firstShellWord(command: string): { first: string; rest: string; more: boolean } {
	const s = command.trim();
	let i = 0;
	let quote: string | null = null;
	let depth = 0;
	for (; i < s.length; i++) {
		const c = s[i];
		if (c === "\\" && quote !== "'") {
			i++;
			continue;
		}
		if (quote) {
			if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === "`") {
			quote = c;
			continue;
		}
		if (c === "$" && s[i + 1] === "(") {
			depth++;
			i++;
			continue;
		}
		if (c === ")" && depth > 0) {
			depth--;
			continue;
		}
		if (depth === 0 && /\s/.test(c)) break;
	}
	const rest = s.slice(i).trim();
	return { first: s.slice(0, i), rest, more: rest.length > 0 };
}

/**
 * Kiro's suggested pattern for a shell command: its first word plus " *"
 * ("echo hi" → "echo *"), or for npm, pnpm, yarn and git the program plus an
 * allowlisted subcommand ("npm run test" → "npm run *"). None for a one-word
 * command, a wildcard, an env assignment (until Kiro says its rules match the
 * program after one, K20), a word starting with `$`, `-`, `.`, `(`, `{`,
 * `!`, `<` or `>`, a word holding a quote or a substitution, a shell keyword
 * or group, or a program that runs another command (I544 P2). Kiro checks
 * each segment of a compound, pipe or substitution on its own (probe 12/28),
 * but not redirect targets (K22), which is why the scope step starts on the
 * exact command.
 */
export function kiroShellPattern(command: string): string | undefined {
	const { first, rest, more } = firstShellWord(command);
	if (first === "" || !more || first === "*" || first.includes("=")) return undefined;
	if (/^[$\-.({!<>]/.test(first) || /['"`]|\$\(/.test(first)) return undefined;
	if (NO_PATTERN_KEYWORDS.has(first)) return undefined;
	// A backslash (other than an escaped space), another case or a Windows
	// extension would let a known program skip the tables here.
	if (/\\\S/.test(first)) return undefined;
	const base = first
		.slice(first.lastIndexOf("/") + 1)
		.toLowerCase()
		.replace(/\.(exe|cmd|bat|com)$/, "");
	if (NO_PATTERN_PROGRAMS.has(base) || VERSIONED_RUNNER.test(base)) return undefined;
	const subcommands = TWO_WORD_PROGRAMS.get(base);
	if (subcommands) {
		const sub = firstShellWord(rest).first;
		return subcommands.has(sub) ? `${first} ${sub} *` : undefined;
	}
	return `${first} *`;
}

/**
 * b3 §6 Spawn approval row: the task from a request's
 * `_meta.kiro.createSession` (`prompt`, and `agent` or `model` when
 * present), or null when there is no non-empty prompt. The probe traces
 * (Kiro Session Messaging T09–T19) carry `location` and `prompt` only; the
 * `agent` and `model` keys are read when present and not yet observed.
 */
export function readSpawnTask(requestMeta: unknown): SpawnTask | null {
	if (typeof requestMeta !== "object" || requestMeta === null) return null;
	const kiro = (requestMeta as { kiro?: unknown }).kiro;
	if (typeof kiro !== "object" || kiro === null) return null;
	const cs = (kiro as { createSession?: unknown }).createSession;
	if (typeof cs !== "object" || cs === null) return null;
	const { prompt, agent, model } = cs as Record<string, unknown>;
	if (typeof prompt !== "string" || prompt.trim() === "") return null;
	return {
		prompt,
		...(typeof agent === "string" && agent !== "" ? { agent } : {}),
		...(typeof model === "string" && model !== "" ? { model } : {}),
	};
}

/**
 * V3 (S5): the scope choices to offer for a persistent option, or undefined
 * when the option is one-time or the request carries no usable consent
 * context (V2). "This vault" needs the server's workspace root; the pattern
 * is for shell commands only. Undefined too when neither applies (I547),
 * because the scope step would have nothing to choose: the click answers at
 * once and `kiroConsentForChoice` still sends this chat and the exact
 * resource.
 */
export function kiroScopeOffer(
	kind: string | null | undefined,
	requestMeta: unknown,
): PermissionScopeOffer | undefined {
	const consent = persistableConsent(kind, requestMeta);
	if (!consent) return undefined;
	const pattern = consent.capability === "shell" ? kiroShellPattern(consent.resource) : undefined;
	if (consent.workspaceRoot === undefined && pattern === undefined) return undefined;
	return {
		workspace: consent.workspaceRoot !== undefined,
		resource: consent.resource,
		...(pattern !== undefined && { pattern }),
	};
}

/**
 * I544 P3 delta: whether Always allow on this option can only last this chat:
 * the consent can be persisted, but Kiro sent no workspace root. With no
 * pattern the click answers at once for this exact resource; with one, the
 * step offers only this chat and starts on the exact command.
 */
export function kiroAlwaysLastsOneChat(
	kind: string | null | undefined,
	requestMeta: unknown,
): boolean {
	if (kind !== "allow_always") return false;
	const consent = persistableConsent(kind, requestMeta);
	return consent !== undefined && consent.workspaceRoot === undefined;
}

/**
 * V3 (S5): the `_meta.kiro.consent` to return with a persistent choice, or
 * undefined when none should be sent. Without a `choice` (the keyboard path)
 * it is the server's own default: this chat, the exact resource (Q2). With
 * one, "workspace" (this vault, saved by Kiro in
 * `~/.kiro/workspace-roots/<hash>/permissions.yaml`) or "session", and the
 * exact resource or Kiro's shell pattern. "workspace" falls back to
 * "session" without a workspace root; "pattern" to exact without a pattern.
 * User scope ("everywhere") is never sent from a click.
 */
export function kiroConsentForChoice(
	kind: string | null | undefined,
	requestMeta: unknown,
	choice?: PermissionScopeChoice,
): KiroConsentReply | undefined {
	const consent = persistableConsent(kind, requestMeta);
	if (!consent) return undefined;
	const offer = kiroScopeOffer(kind, requestMeta);
	const scope = choice?.scope === "workspace" && consent.workspaceRoot !== undefined ? "workspace" : "session";
	const resource = choice?.match === "pattern" && offer?.pattern ? offer.pattern : consent.resource;
	return {
		scope,
		resource,
		...(consent.workspaceRoot !== undefined && { workspaceRoot: consent.workspaceRoot }),
	};
}

/** V3 agent-to-client request: which shell do the client's terminals use? */
export const KIRO_TERMINAL_SHELL_TYPE_METHOD = "_kiro/terminal/shell_type";

/**
 * The shell Agent Console's terminal handler spawns commands in (see
 * `prepareShellCommand`): the login shell on macOS / Linux, WSL in WSL mode,
 * else `cmd.exe` (Node's `shell: true`). Kiro uses the answer to check that a
 * saved permission rule would match the command. Without it, Kiro offers
 * only one-time choices (found in the S5 smoke).
 */
export function clientShellType(env: {
	platform: string;
	loginShell: string;
	wslMode: boolean;
}): string {
	if (env.platform === "win32") return env.wslMode ? "wsl" : "cmd";
	const base = env.loginShell.split("/").pop() ?? "";
	return base.length > 0 ? base : "sh";
}

