/**
 * Agent auto-detection (Phase B — first-run default selection).
 *
 * Probes the known built-in agent commands to discover which are actually
 * installed on the machine, and picks a sensible default by priority order.
 * Used once on a true fresh install (no data.json yet) to land the new user
 * on a working agent without touching settings — see plugin.ts
 * `maybeFirstRunOnboarding`.
 *
 * Design constraints (see [[Agent Console Agent Defaults]] § Detection design
 * constraints):
 * - Presence ≠ ACP-capable. Resolving a command proves the binary exists, not
 *   that it speaks a compatible protocol. We do cheap presence-detection only;
 *   connection failures are surfaced later, inline.
 * - The resolver is injected (defaults to the login-shell-aware
 *   `resolveCommandPath`, which inherits the I01 shim-resolution fix) so this
 *   module stays pure and unit-testable without spawning a shell.
 * - Fail-soft: a resolver rejection is treated as "not available" so one bad
 *   probe never sinks detection.
 */

import { existsSync } from "fs";
import { Platform } from "obsidian";
import type { PathMissingFact } from "../resolvers/first-run-card";
import {
	isAbsolutePath,
	resolveCommandPath,
	type ResolveCommandOptions,
} from "../utils/paths";

/** A known agent and the command to probe for its presence. */
export interface AgentCandidate {
	/** Agent id (matches the built-in ids in DEFAULT_SETTINGS). */
	id: string;
	/** Bare command name or absolute path to probe. */
	command: string;
	/** The PATH the spawn would search for this agent (`buildAgentSearchPath`). */
	searchPath?: string;
	/** The `nodePath` directory, exported after the login profile runs. */
	nodeDir?: string;
}

/**
 * Built-in agent default-selection priority — the first available agent in
 * this order becomes the fresh-install default. Amazon-internal audience leads
 * with kiro-cli; degrades gracefully on machines with only one agent.
 */
export const DEFAULT_AGENT_PRIORITY: readonly string[] = [
	"kiro-cli",
	"claude-code-acp",
	"codex-acp",
	// Ahead of Gemini CLI: Google moved individual accounts to Antigravity.
	"antigravity-acp",
	"gemini-cli",
	"opencode-acp",
];

/** Resolve a command to an absolute path, or null when not found. */
export type CommandResolver = (
	command: string,
	options?: ResolveCommandOptions,
) => Promise<string | null>;

/** How an absolute command's existence is checked (injectable for tests). */
export interface ExistenceCheck {
	/** Defaults to `fs.existsSync`. */
	exists?: (path: string) => boolean;
	/** Defaults to `Platform.isWin`. */
	isWin?: boolean;
	/** Defaults to `process.env.PATHEXT`, else `.COM;.EXE;.BAT;.CMD`. */
	pathExt?: string;
}

export interface DetectOptions extends ExistenceCheck {
	/**
	 * Count an absolute command as found only when the file exists. The
	 * plugin passes `!windowsWslMode` (in WSL mode the path lives inside WSL).
	 */
	checkExistence?: boolean;
	/** Called with each agent's answer as it lands (blank commands skipped). */
	onResult?: (agentId: string, found: boolean) => void;
}

/**
 * Whether an absolute command exists. On Windows it also accepts
 * `command + ext` for each PATHEXT entry, because an extensionless shim runs
 * through the shell (`acp-client` spawns with `shell: true` there).
 */
export function absoluteCommandExists(
	command: string,
	check: ExistenceCheck = {},
): boolean {
	const exists = check.exists ?? existsSync;
	if (exists(command)) return true;
	const isWin = check.isWin ?? Platform.isWin;
	if (!isWin) return false;
	const pathExt = check.pathExt ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD";
	return pathExt
		.split(";")
		.filter((ext) => ext.length > 0)
		.some((ext) => exists(command + ext));
}

async function resolvesFailSoft(
	resolve: CommandResolver,
	command: string,
	options: ResolveCommandOptions,
): Promise<boolean> {
	try {
		return (await resolve(command, options)) !== null;
	} catch {
		return false;
	}
}

/**
 * Probe each candidate's command in parallel and return the set of agent ids
 * whose command resolves to an executable. Blank commands are skipped without
 * calling the resolver; resolver rejections are treated as not-available.
 *
 * @param candidates - Known agents and their commands to probe
 * @param resolve - Command resolver (defaults to the login-shell-aware one)
 * @returns Set of agent ids that resolved
 */
export async function detectAvailableAgents(
	candidates: AgentCandidate[],
	resolve: CommandResolver = resolveCommandPath,
	options: DetectOptions = {},
): Promise<Set<string>> {
	const results = await Promise.all(
		candidates.map(async (candidate) => {
			if (!candidate.command || candidate.command.trim().length === 0) {
				return null;
			}
			const command = candidate.command.trim();
			let found: boolean;
			if (options.checkExistence && isAbsolutePath(command)) {
				found = absoluteCommandExists(command, options);
			} else {
				found = await resolvesFailSoft(resolve, candidate.command, {
					searchPath: candidate.searchPath,
					nodeDir: candidate.nodeDir,
				});
			}
			options.onResult?.(candidate.id, found);
			return found ? candidate.id : null;
		}),
	);

	return new Set(
		results.filter((id): id is string => id !== null),
	);
}

/**
 * Pick the first agent id in `priorityOrder` that appears in `availableIds`.
 *
 * @param availableIds - Set of detected agent ids
 * @param priorityOrder - Ordered preference list (defaults to DEFAULT_AGENT_PRIORITY)
 * @returns The first available id by priority, or null when none match
 */
export function pickDefaultAgentId(
	availableIds: Set<string>,
	priorityOrder: readonly string[] = DEFAULT_AGENT_PRIORITY,
): string | null {
	for (const id of priorityOrder) {
		if (availableIds.has(id)) {
			return id;
		}
	}
	return null;
}

/**
 * Phase B rule for the fresh-install default agent: pick the highest-priority
 * detected agent; if none of the known agents resolved, keep the current
 * default (status quo — `claude-code-acp`). Pure so the first-run wiring in
 * plugin.ts stays a one-liner.
 *
 * @param availableIds - Detected agent ids
 * @param currentDefault - The default to keep when nothing resolves
 * @param priorityOrder - Preference list (defaults to DEFAULT_AGENT_PRIORITY)
 * @returns The agent id to use as the fresh-install default
 */
export function chooseFirstRunDefault(
	availableIds: Set<string>,
	currentDefault: string,
	priorityOrder: readonly string[] = DEFAULT_AGENT_PRIORITY,
): string {
	return pickDefaultAgentId(availableIds, priorityOrder) ?? currentDefault;
}

/**
 * Decide whether the Layer 2 getting-started "dead end" empty state should
 * show for the current chat panel.
 *
 * It shows only when the chat is empty AND the current agent is a **built-in**
 * that detection did not find installed — i.e. a genuine "no working agent"
 * situation for a fresh install. It must NOT show for:
 *  - a chat that already has messages,
 *  - a **custom** agent the user configured deliberately. The guard is the
 *    `builtInIds` membership check below, NOT the detected set: since I171
 *    detection probes custom agents too, a custom id CAN appear in
 *    `detectedIds`, so gating on detection membership alone would be wrong.
 *    Short-circuiting on `!builtInIds.has(currentAgentId)` keeps a custom-agent
 *    default from ever being flagged as a dead end (the I-FRO2 bug), or
 *  - while detection is still pending (`detectedIds === null`).
 *
 * A custom agent with a broken command still surfaces the normal inline
 * connection error, exactly as before onboarding — it is not a dead end the
 * getting-started picks can resolve.
 */
export function shouldShowGettingStarted(params: {
	messageCount: number;
	currentAgentId: string;
	builtInIds: ReadonlySet<string>;
	detectedIds: ReadonlySet<string> | null;
}): boolean {
	const { messageCount, currentAgentId, builtInIds, detectedIds } = params;
	if (messageCount > 0) return false;
	if (detectedIds === null) return false; // detection pending
	if (!builtInIds.has(currentAgentId)) return false; // custom agent → not a dead end
	return !detectedIds.has(currentAgentId); // built-in not detected → dead end
}

/**
 * Compose detection + priority-selection into the first-run default agent id.
 * Thin, awaitable seam over `chooseFirstRunDefault` so the onboarding wiring
 * (detect → choose) is unit-testable with a mocked detector, without standing
 * up an Obsidian Plugin harness — see plugin.ts `maybeFirstRunOnboarding`.
 *
 * @param detect - Detector yielding the set of installed built-in agent ids
 * @param currentDefault - The default to keep when nothing resolves
 * @param priorityOrder - Preference list (defaults to DEFAULT_AGENT_PRIORITY)
 * @returns The agent id to use as the fresh-install default
 */
export async function resolveFirstRunDefaultAgent(
	detect: () => Promise<Set<string>>,
	currentDefault: string,
	priorityOrder: readonly string[] = DEFAULT_AGENT_PRIORITY,
): Promise<string> {
	return chooseFirstRunDefault(await detect(), currentDefault, priorityOrder);
}

// ---------------------------------------------------------------------------
// First-run card facts (design C § 1). Pure and injectable; the plugin's raw
// probes read the smoke markers and settings, then call these.
// ---------------------------------------------------------------------------

/** Smoke-test marker files in the plugin dir (inert in normal installs). */
export const DETECTION_MARKER_FILES = [
	".force-no-agents",
	".force-cli-only",
	".force-no-node",
	".force-path-missing",
	".force-install-ok",
	".force-slow-detect",
] as const;

export type DetectionMarkerFile = (typeof DETECTION_MARKER_FILES)[number];

export interface DetectionMarkers {
	/** `.force-no-agents`: nothing found (wins over `.force-cli-only`). */
	noAgents: boolean;
	/** `.force-cli-only`: the ids its content lists report ready; Claude Code and Codex have their CLI found. null when absent. */
	cliOnlyReady: string[] | null;
	/** `.force-no-node`: `npm` not found. */
	noNode: boolean;
	/** `.force-path-missing`: lines `<id> <0|1>` (default resolves). null when absent. */
	pathMissing: Map<string, boolean> | null;
	/** `.force-install-ok`: installs succeed after 1.5 s without npm. */
	installOk: boolean;
	/** `.force-slow-detect`: a 2 s delay before the `ready` probe. */
	slowDetect: boolean;
}

export const NO_DETECTION_MARKERS: DetectionMarkers = {
	noAgents: false,
	cliOnlyReady: null,
	noNode: false,
	pathMissing: null,
	installOk: false,
	slowDetect: false,
};

/** Build the markers from the files present (file name → content). */
export function parseDetectionMarkers(
	files: Partial<Record<DetectionMarkerFile, string>>,
): DetectionMarkers {
	const has = (f: DetectionMarkerFile) => files[f] !== undefined;
	const words = (text: string | undefined) =>
		(text ?? "").split(/\s+/).filter((w) => w.length > 0);
	let pathMissing: Map<string, boolean> | null = null;
	if (has(".force-path-missing")) {
		pathMissing = new Map();
		for (const line of (files[".force-path-missing"] ?? "").split("\n")) {
			const [id, ok] = words(line);
			if (id) pathMissing.set(id, ok === "1");
		}
	}
	return {
		noAgents: has(".force-no-agents"),
		cliOnlyReady: has(".force-cli-only") ? words(files[".force-cli-only"]) : null,
		noNode: has(".force-no-node"),
		pathMissing,
		installOk: has(".force-install-ok"),
		slowDetect: has(".force-slow-detect"),
	};
}

/** A built-in as the first-run probes see it. */
export interface FirstRunProbeAgent {
	id: string;
	/** The configured command. */
	configured: string;
	/** The built-in's default command. */
	defaultCommand: string;
	/** The CLI people install (`claude`, `codex`), when it differs from the adapter. */
	cliProbe?: string;
	searchPath?: string;
	nodeDir?: string;
}

/** The `ready` probe with the smoke markers applied. */
export function detectReadyAgents(
	candidates: AgentCandidate[],
	params: DetectOptions & { markers: DetectionMarkers; resolve?: CommandResolver },
): Promise<Set<string>> {
	const { markers, resolve, ...options } = params;
	if (markers.noAgents) return Promise.resolve(new Set());
	if (markers.cliOnlyReady) return Promise.resolve(new Set(markers.cliOnlyReady));
	return detectAvailableAgents(candidates, resolve ?? resolveCommandPath, options);
}

/**
 * Built-ins whose default adapter is missing (not in `ready`), whose
 * configured command equals the default, and whose CLI resolves with the
 * agent's own search PATH. A user-set command gets no CLI probe.
 */
export async function detectCliOnlyAgents(params: {
	agents: FirstRunProbeAgent[];
	ready: ReadonlySet<string>;
	wslMode: boolean;
	markers: DetectionMarkers;
	resolve?: CommandResolver;
}): Promise<Set<string>> {
	const { agents, ready, wslMode, markers } = params;
	if (wslMode || markers.noAgents) return new Set();
	const candidates = agents.filter((a) => a.cliProbe && !ready.has(a.id));
	if (markers.cliOnlyReady) return new Set(candidates.map((a) => a.id));
	const resolve = params.resolve ?? resolveCommandPath;
	const hits = await Promise.all(
		candidates
			.filter((a) => a.configured.trim() === a.defaultCommand.trim())
			.map(async (a) =>
				(await resolvesFailSoft(resolve, a.cliProbe as string, {
					searchPath: a.searchPath,
					nodeDir: a.nodeDir,
				}))
					? a.id
					: null,
			),
	);
	return new Set(hits.filter((id): id is string => id !== null));
}

/**
 * Whether `npm` resolves, with the global search inputs (never an agent's
 * own env PATH), so one cached answer holds for every surface.
 */
export async function detectNodeAvailable(params: {
	wslMode: boolean;
	markers: DetectionMarkers;
	resolve?: CommandResolver;
	searchPath?: string;
	nodeDir?: string;
}): Promise<boolean> {
	const { wslMode, markers } = params;
	if (wslMode || markers.noNode) return false;
	if (markers.cliOnlyReady) return true;
	return resolvesFailSoft(params.resolve ?? resolveCommandPath, "npm", {
		searchPath: params.searchPath,
		nodeDir: params.nodeDir,
	});
}

/**
 * Built-ins whose configured command is absolute and doesn't exist, with
 * whether the default command resolves (row 6a vs 6b).
 */
export async function detectPathMissingAgents(
	params: ExistenceCheck & {
		agents: FirstRunProbeAgent[];
		wslMode: boolean;
		markers: DetectionMarkers;
		resolve?: CommandResolver;
	},
): Promise<Map<string, PathMissingFact>> {
	const { agents, wslMode, markers, ...check } = params;
	const out = new Map<string, PathMissingFact>();
	if (wslMode) return out;
	if (markers.pathMissing) {
		for (const [id, defaultResolves] of markers.pathMissing) {
			const configured = agents.find((a) => a.id === id)?.configured ?? id;
			out.set(id, { configured, defaultResolves });
		}
		return out;
	}
	if (markers.cliOnlyReady) return out;
	const resolve = params.resolve ?? resolveCommandPath;
	const missing = agents.filter((a) => {
		const cmd = a.configured.trim();
		return isAbsolutePath(cmd) && !absoluteCommandExists(cmd, check);
	});
	const answers = await Promise.all(
		missing.map((a) =>
			resolvesFailSoft(resolve, a.defaultCommand, {
				searchPath: a.searchPath,
				nodeDir: a.nodeDir,
			}),
		),
	);
	missing.forEach((a, i) =>
		out.set(a.id, { configured: a.configured.trim(), defaultResolves: answers[i] }),
	);
	return out;
}
