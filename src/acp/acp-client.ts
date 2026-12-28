import { spawn, ChildProcess } from "child_process";
import * as acp from "@agentclientprotocol/sdk";
import type * as acpUnstable from "@agentclientprotocol/sdk/unstable";
import { agentLaunchKey } from "../utils/agent-launch-key";
import {
	A2UI_CAPABILITY_META_KEY,
	buildA2uiCapabilityMeta,
} from "../services/a2ui/capability";
import {
	buildClientCapabilities,
	clientShellType,
	KIRO_TERMINAL_SHELL_TYPE_METHOD,
	kiroV3SessionMeta,
	prepareKiroV3Launch,
	relaunchConfig,
	resolveLaunchArgs,
} from "./kiro-v3";
import {
	adaptPromptForEngine,
	allowsLegacySetModel,
	acceptsInitialConfigPicks,
	storesSessionConfig,
	type InitialConfigPicks,
	type InitialSessionTools,
} from "./kiro-v3";
import { Platform } from "obsidian";
import { promises as fsPromises } from "fs";

import type {
	InitializeResult,
	SessionConfigOption,
	SessionUpdate,
	ListSessionsResult,
	SessionResult,
} from "../types/session";
import type { PermissionScopeChoice, PromptContent } from "../types/chat";
import type { ProcessError } from "../types/errors";
import { AcpTypeConverter } from "./type-converter";
import { TerminalManager } from "./terminal-handler";
import type { TerminalTiming } from "../types/chat-time";
import { PermissionManager, type MovedPermission } from "./permission-handler";
import {
	AcpHandler,
	type HelperEvent,
	type HelperInfo,
	type UnownedWorkingEvent,
	type WorkingHereStop,
} from "./acp-handler";
import {
	KIRO_SESSION_NOTIFY_METHOD,
	KIRO_SESSIONS_CHANGED_METHOD,
	parseSessionNotify,
	parseSessionsChanged,
} from "./kiro-session-parsers";
import {
	nodeProcessOps,
	teardownProcessTree,
	type ProcessOps,
} from "./process-teardown";
import {
	KIRO_MCP_RESET_SERVER_METHOD,
	KIRO_MCP_STATUS_METHOD,
	KIRO_OPEN_EXTERNAL_URL_METHOD,
	MCP_OAUTH_REQUEST_METHOD,
	MCP_SERVER_INITIALIZED_METHOD,
	parseKiroMcpStatus,
	parseOpenExternalUrl,
	parseMcpOauthRequest,
	parseMcpServerInitialized,
} from "./mcp-auth-parsers";
import {
	classifyKiroStartupFailure,
	kiroEngineUnsupportedInfo,
	kiroOldCliFailedInfo,
} from "./kiro-startup-failure";
import type { McpAuthEvent } from "../types/mcp-auth";
import { getLogger, Logger } from "../utils/logger";
import { filterUpdateKinds } from "./update-kinds";
import { t } from "../i18n";
import { toEngineStopKind, toTurnStopKind } from "./stop-kind";
import type { TeardownCause, TurnStopKind } from "../types/session";
import { PromptConnectionClosedError } from "./load-error";
import type AgentClientPlugin from "../plugin";
import {
	countWorkingHelpers,
	isLinked,
	isWorking,
	linkedHelperIds,
	oldestOpenedAt,
	type HelperRequestLocation,
	type HelperRowFacts,
	type HelperTraits,
	type NoReplyEntry,
} from "./helper-sessions";
import {
	convertWindowsPathToWsl,
	getLoginShell,
	prepareShellCommand,
} from "../utils/platform";
import {
	agentEnvPathFrom,
	buildAgentSearchPath,
	resolveNodeDirectory,
	getShellPath,
	withSearchPath,
} from "../utils/paths";
import {
	AgentStartupError,
	AttachedSessionError,
	ClientRetiredError,
	InitializeSupersededError,
	extractStderrErrorHint,
	getSpawnErrorInfo,
	getCommandNotFoundSuggestion,
	isEmptyResponseError,
	isUserAbortedError,
} from "../utils/error-utils";

/**
 * Runtime configuration for launching an AI agent process.
 * Converted from BaseAgentSettings by toAgentConfig() in settings-service.
 */

/** `session/fork` (unstable ACP; not in the SDK's stable `methods`). */
export const FORK_SESSION_METHOD = "session/fork";

/** What stdoutStream needs of the agent's stdout (a Node.js Readable). */
export interface DataEvents {
	on(event: string, listener: (chunk: Uint8Array) => void): unknown;
	off(event: string, listener: (chunk: Uint8Array) => void): unknown;
}

/**
 * The agent's stdout as a web stream for the SDK (I459 A3). The SDK cancels
 * it when it gives up on the connection, e.g. on a message over its 32 MiB
 * limit; the stream then stops reading stdout, since enqueueing on a
 * cancelled controller throws.
 */
export function stdoutStream(
	stdout: DataEvents,
	onCancel: (reason: unknown) => void,
): ReadableStream<Uint8Array> {
	let onData: ((chunk: Uint8Array) => void) | undefined;
	let onEnd: (() => void) | undefined;
	return new ReadableStream<Uint8Array>({
		start(controller) {
			onData = (chunk) => controller.enqueue(chunk);
			onEnd = () => controller.close();
			stdout.on("data", onData);
			stdout.on("end", onEnd);
		},
		cancel(reason) {
			if (onData) stdout.off("data", onData);
			if (onEnd) stdout.off("end", onEnd);
			onCancel(reason);
		},
	});
}

export interface AgentConfig {
	id: string;
	displayName: string;
	command: string;
	args: string[];
	env?: Record<string, string>;
	workingDirectory: string;
	/**
	 * Optional API key injection intent.
	 * When present, AcpClient.initialize() resolves the secret value from
	 * Obsidian's secret storage and injects it into the spawn environment
	 * as `envVarName`. Custom agents typically don't set this (they use
	 * env vars directly).
	 */
	apiKey?: {
		/** Secret storage ID to look up at spawn time */
		secretId: string;
		/** Environment variable name to inject the resolved value into */
		envVarName: string;
	};
	/**
	 * Kiro CLI only: the engine this launch pins with `--agent-engine`. Set by
	 * buildAgentConfigWithApiKey() from the Kiro engine setting; absent means
	 * not a Kiro launch (no flag). Without the pin kiro-cli follows Kiro's own
	 * engine setting (I270). See kiro-v3.ts.
	 */
	kiroEngine?: "v2" | "v3";
	/**
	 * Kiro CLI only: true when `kiroEngine` is "v3" because the agent follows
	 * the Default engine, not because the user picked V3 (I302). Then a
	 * kiro-cli too old for V3 relaunches once on V2 instead of showing D3's
	 * error. Set by buildAgentConfigWithApiKey().
	 */
	kiroEngineFollowsDefault?: true;
	/**
	 * Kiro V3 only: `sendMessage.deliveryLimit` to state on `initialize`
	 * ([[Agent-Spawned Sessions]] §4 Message cap). Absent means the engine
	 * default (50). Set by the launch config builder when "Start helper
	 * sessions" resolves on (slice (b) PR b2).
	 */
	kiroDeliveryLimit?: number;
	/**
	 * Set only on that relaunch's config (`relaunchConfig`): this V2 launch
	 * replaces a Default V3 launch the CLI rejected (I302).
	 */
	kiroEngineFallback?: "old-cli";
}

/**
 * Result of polling terminal output.
 */
export interface TerminalOutputResult {
	output: string;
	truncated: boolean;
	exitStatus: {
		exitCode: number | null;
		signal: string | null;
	} | null;
}

/**
 * ACP client for agent communication and process lifecycle management.
 */
/** How long a failed initialize waits for the process to close (D3). */
const STARTUP_CLOSE_WAIT_MS = 1000;

/**
 * A pinned launch an older kiro-cli rejected for the flag: V2 (I270), or V3
 * on the Default engine (I302). Relaunches once unpinned.
 */
class KiroEngineFlagRejected extends Error {
	constructor() {
		super("kiro-cli rejected --agent-engine");
		this.name = "KiroEngineFlagRejected";
	}
}

/**
 * A Default V3 launch rejected by a kiro-cli that knows `--agent-engine` but
 * has no V3 (I302). Relaunches once pinned on V2, which that CLI accepts.
 */
class KiroV3Missing extends Error {
	constructor() {
		super("kiro-cli has no V3 engine");
		this.name = "KiroV3Missing";
	}
}

export { AttachedSessionError };
export type { HelperEvent, HelperInfo, UnownedWorkingEvent, WorkingHereStop };

/**
 * Why a helper tab's client stopped running on its parent's process
 * ([[Agent-Spawned Sessions]] §2 Detaching): the parent's process exited
 * on its own, the plugin ended it, or the tab dropped the attachment itself
 * (New chat, close).
 */
export type DetachCause = TeardownCause | "dropped";

/**
 * I478: this client's own agent process ended on its own after it
 * initialized. Emitted once per process, after the client state is cleared.
 */
export interface OwnProcessExit {
	/** The session the process ran (null when none was bound). */
	sessionId: string | null;
	/** The SDK recorded why it closed the connection (I459 A5). */
	connectionLost: boolean;
	/** The handler already wrote this tab's `process_ended` row (Kiro V3). */
	ownProcessEndedRowWritten: boolean;
}

/** The attach signal (§2 Attach signal). */
export type AttachChange =
	| {
			attached: true;
			helperId: string;
			epoch: number;
			/** Working helpers of this client's own process that the attach stopped (§1). */
			stoppedHelpers: number;
			/**
			 * The session of the tab whose process this client attaches to
			 * (the parent client's own session; for a nested link, not the
			 * link's parent). The panel resolves its label (§1).
			 */
			parentSessionId: string | null;
			/**
			 * I518: the engine turn open on the parent's process for this
			 * session at attach; null when none. The "now runs in" row stores
			 * it, so a rejoin in the same turn writes no second row.
			 */
			turnId: string | null;
			/**
			 * [[Claude Code sub-agent tabs]] §2: the tab shows a mirror helper
			 * (its transcript comes from the parent's kept history).
			 */
			mirror?: boolean;
			/** Sub-agent tabs §4: the helper takes no prompts (`acceptsPrompts: false`). */
			readOnly?: boolean;
	  }
	| {
			attached: false;
			helperId: string;
			epoch: number;
			cause: DetachCause;
			/**
			 * I431: whether the attachment ran a linked helper (b3 D6
			 * `isAttachedAsHelper()`, read at attach); false for a tab attached
			 * by §8, which was told "This chat now runs in ‹sender›'s Kiro process".
			 */
			asHelper: boolean;
			/** The session of the tab whose process it ran on, read at attach. */
			parentSessionId: string | null;
	  };

/** How long a never-sent session's `session/delete` may take (I259). */
export const UNSENT_DELETE_DEADLINE_MS = 1000;

/** I459 B1: per-request options for the session lifecycle methods. */
export interface LifecycleOptions {
	/**
	 * The Obsidian briefing to send as `systemPrompt`. Sent only when the
	 * agent advertises `sessionCapabilities.systemPrompt`; empty means none.
	 */
	systemPrompt?: string;
}

/**
 * I459 B6: whether a lifecycle request failed because the agent refused the
 * `systemPrompt` field: invalid params (`-32602`), or an error message that
 * names it.
 */
export function isSystemPromptRejection(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const e = error as { code?: unknown; message?: unknown };
	if (e.code === -32602) return true;
	return typeof e.message === "string" && /systemPrompt/i.test(e.message);
}

export class AcpClient {
	// Connection & process
	private connection: acp.ClientConnection | null = null;
	private agentProcess: ChildProcess | null = null;
	private currentConfig: AgentConfig | null = null;
	/** Whether the running launch pinned its Kiro engine (I270). */
	private currentLaunchPinned = true;
	/**
	 * Bumped by every non-coalesced initialize() and by disconnect(), so the
	 * old-CLI relaunch can tell it was superseded (I270).
	 */
	private launchGeneration = 0;
	/**
	 * I388: the tab that owned this client closed. A retired client never
	 * spawns again; a new tab gets a new client.
	 */
	private retired = false;
	private isInitializedFlag = false;
	/**
	 * I459 B6: this connection refused `systemPrompt` once; later lifecycle
	 * requests leave it out. Cleared when a new initialize result lands.
	 */
	private systemPromptRejected = false;
	private currentAgentId: string | null = null;
	private currentSessionId: string | null = null;
	/**
	 * Sessions this process created with `session/new` and never sent a
	 * prompt to (I259). Retirement may `session/delete` one of these; nothing
	 * else is ever deleted. Cleared whenever the process goes away.
	 */
	private unsentSessionIds = new Set<string>();
	/**
	 * In-flight `session/delete` requests (I259) and the time each one stops
	 * being worth waiting for, so a teardown can wait without extending it.
	 */
	private pendingDeletes = new Map<Promise<unknown>, number>();

	/**
	 * In-flight initialize() promise, used to coalesce concurrent
	 * same-agent calls (I46). Cleared when the call settles.
	 */
	private initializePromise: Promise<InitializeResult> | null = null;
	private initializingAgentId: string | null = null;
	/** Cached InitializeResult so capabilities survive past a discarded
	 * eager-init return value — read by the restored-tab load path (I47). */
	private cachedInitResult: InitializeResult | null = null;

	/**
	 * [[Agent-Spawned Sessions]] §2 Attached client: the parent client whose
	 * Kiro process this helper tab's client runs on, and the helper's ID.
	 */
	private attachedTo: AcpClient | null = null;
	private attachedHelperId: string | null = null;
	/** I431: the attachment's facts at attach, for its detach signal. */
	private attachedAsHelperAtAttach = false;
	/** [[Helper adapter architecture]]: the attached helper's traits at attach. */
	private attachedTraits: HelperTraits | null = null;
	private attachedParentSessionId: string | null = null;
	/** I518: the engine turn open for the attached session at attach. */
	private attachedTurnId: string | null = null;
	/** Bumped by every attach and detach (§2 Attachment epoch). */
	private attachEpoch = 0;
	private attachListeners = new Set<(change: AttachChange) => void>();
	private ownExitListeners = new Set<(exit: OwnProcessExit) => void>();
	/** I478: the last `resetProcessTracking` result, read by reconcileProcessGone. */
	private lastOwnProcessEndedRowWritten = false;
	private helperInfoListeners = new Set<(info: HelperInfo) => void>();
	/** Unsubscribes from the parent handler's roster facts for the helper. */
	private helperInfoUnsub: (() => void) | null = null;
	/** Settles once the current attach has completed, or on detach. */
	private attachDone: Promise<void> = Promise.resolve();
	private settleAttachDone: (() => void) | null = null;
	/** The parent's teardowns, recorded at detach; `whenTornDown` awaits them. */
	private parentTeardowns = new Set<Promise<void>>();
	/** Clients attached to this client's process (helper tabs). */
	private attachedClients = new Set<AcpClient>();
	/**
	 * b3 §2: how this client attached. `adopt` (an attach in place) takes
	 * the queue; `load` (an on-demand open) sends `session/load`.
	 */
	private attachMode: "adopt" | "load" = "adopt";
	/** Sub-agent tabs §2: this `load` attach shows a mirror helper (recorded at attach). */
	private attachedMirror = false;
	/** Code review r2 N1: the panel decided this mirror open saves (`fresh`). */
	private mirrorOpenSaves = false;

	/** Code review r2 N1: set by the panel's continuation decision, before the load. */
	setMirrorOpenSaves(saves: boolean): void {
		this.mirrorOpenSaves = saves;
	}
	/** Sub-agent tabs §4 Banner: the `cwd` this client sent for its session. */
	private sentSessionCwd: string | null = null;
	/** Sub-agent tabs §4 Banner: realpath results, per path, for the connection. */
	private realpathCache = new Map<string, Promise<string>>();
	/** b3 §1 Terminals: this client's own manager, when a helper's is lent. */
	private ownTerminalManager: TerminalManager;
	/** b3 §12: tray listeners for pending changes in attached helpers' managers. */
	private helperRowsListeners = new Set<() => void>();
	/** Unsubscribes this attached client's pending changes from the parent's rows. */
	private pendingRowsUnsub: (() => void) | null = null;
	/** b3: permission-wait listeners (this tab's own wait fact). */
	private waitListeners = new Set<(sessionId: string) => void>();
	/** Unsubscribes the parent's manager from this attached tab's wait fact. */
	private parentWaitUnsub: (() => void) | null = null;

	// Callbacks (none — all events flow through onSessionUpdate via AcpHandler)

	// Delegates
	private terminalManager: TerminalManager;
	private permissionManager: PermissionManager;
	private handler: AcpHandler;

	// Prompt state (reset per sendPrompt)
	private recentStderr = "";

	private logger: Logger;

	constructor(private plugin: AgentClientPlugin) {
		this.logger = getLogger();

		// Initialize managers
		this.terminalManager = new TerminalManager(plugin);
		this.ownTerminalManager = this.terminalManager;
		this.permissionManager = new PermissionManager(
			{
				onSessionUpdate: (update) =>
					this.handler.emitSessionUpdate(update),
			},
			// I536: read per request, from this agent's own setting. An
			// attached client reads its parent's launch; no launch, off.
			() => this.plugin.isAutoAllowOn(this.launch().currentConfig),
		);

		// Initialize protocol handler
		this.handler = new AcpHandler(
			this.permissionManager,
			this.terminalManager,
			() => this.launch().currentConfig?.workingDirectory ?? "",
			() => this.currentSessionId,
			this.logger,
			() =>
				clientShellType({
					platform: Platform.isWin ? "win32" : "posix",
					loginShell: Platform.isWin ? "" : getLoginShell(),
					wslMode: this.plugin.settings.windowsWslMode,
				}),
			() => this.launch().currentConfig?.kiroEngine === "v3",
			// [[Helper adapter architecture]] § Connection fact.
			() => this.holdsUnlinkedTraffic(),
			// b3 §1 Terminals: each linked helper gets its own manager.
			() => new TerminalManager(plugin),
			// b3 §6: the limit, and a helper's request waiting here or in its
			// open tab's manager.
			() => ({
				limit: this.plugin.settings.helperTabLimit,
				pendingFor: (id) => this.helperPending(id),
			}),
		);
		// [[Claude Code sub-agent tabs]] §4 Banner: this client owns the
		// registry, so it compares a child's folder with the one it sent.
		this.handler.setSameFolderResolver((_childId, cwd) => this.resolveSameFolder(cwd));
	}

	/**
	 * Initialize connection to an AI agent.
	 * Spawns the agent process and establishes ACP connection.
	 */
	async initialize(config: AgentConfig): Promise<InitializeResult> {
		if (this.retired) {
			this.logger.log("initialize() refused: client retired (tab closed)");
			throw new ClientRetiredError();
		}
		// §2: an attached client never spawns; it runs on the parent's process.
		if (this.attachedTo) {
			const result = this.launch().cachedInitResult;
			if (!result) throw new AttachedSessionError("initialize");
			return result;
		}
		// Coalesce concurrent initialize() calls for the SAME agent onto one
		// in-flight promise (I46). Without this, a second caller (e.g. the
		// lazy createSession firing on first keystroke during the eager-init
		// handshake) re-enters doInitialize, whose killProcessTree() kills the
		// in-flight process and restarts the handshake — the visible
		// ready→connecting→ready flicker. A different agent id is a genuine
		// agent switch and is NOT coalesced.
		if (this.initializePromise && this.initializingAgentId === config.id) {
			this.logger.log(
				`initialize() already in flight for ${config.id}; awaiting existing promise`,
			);
			return this.initializePromise;
		}

		this.launchGeneration++;
		const promise = this.initializeWithEnginePin(config);
		this.initializePromise = promise;
		this.initializingAgentId = config.id;
		try {
			const result = await promise;
			this.cachedInitResult = result;
			this.systemPromptRejected = false;
			return result;
		} finally {
			// Only clear if a newer initialize() hasn't superseded this one.
			if (this.initializePromise === promise) {
				this.initializePromise = null;
				this.initializingAgentId = null;
			}
		}
	}

	/**
	 * Launch, pinning the Kiro engine. A V2 launch an older kiro-cli rejects
	 * for the pin relaunches once without it, inside this one initialize
	 * (never back through `initialize()`, which would coalesce onto itself,
	 * I46). That CLI only has V2. The unpinned launch reports no launch key,
	 * so neither history cache records it (I270). A Default V3 launch the
	 * CLI rejects relaunches once as V2 (I302): unpinned when it doesn't know
	 * the flag, pinned (and keyed) when it knows it but has no V3.
	 */
	private async initializeWithEnginePin(
		config: AgentConfig,
	): Promise<InitializeResult> {
		// Every launch tries the pin first, so a kiro-cli upgraded mid-run is
		// pinned on its next launch (no memo of old CLIs). Cost on an old CLI:
		// one rejected spawn per V2 launch.
		const generation = this.launchGeneration;
		try {
			return await this.doInitialize(config, true);
		} catch (error) {
			const flagUnknown = error instanceof KiroEngineFlagRejected;
			if (!flagUnknown && !(error instanceof KiroV3Missing)) throw error;
			// A disconnect or another initialize since this one started owns
			// the client now; relaunching would orphan a process or kill theirs.
			if (this.launchGeneration !== generation) {
				throw new InitializeSupersededError();
			}
			// No flag at all: relaunch unpinned (I270). Flag known, no V3:
			// relaunch pinned on V2, which this CLI has (I302).
			this.logger.warn(
				flagUnknown
					? `Kiro CLI rejected --agent-engine=${config.kiroEngine ?? "v2"} (older CLI); relaunching on V2 without the flag`
					: "Kiro CLI has no V3 engine (older CLI); relaunching on V2",
			);
			return this.doInitialize(relaunchConfig(config), !flagUnknown);
		}
	}

	private async doInitialize(
		config: AgentConfig,
		pinEngine: boolean,
	): Promise<InitializeResult> {
		// The launch this attempt belongs to; a disconnect or a newer
		// initialize bumps it (I270, I302).
		const generation = this.launchGeneration;
		this.logger.log(
			"Starting initialization with config:",
			this.getSafeConfigForLog(config),
		);
		this.logger.log(
			`Current state - process: ${!!this.agentProcess}, PID: ${this.agentProcess?.pid}`,
		);

		// Clean up existing process if any (e.g., when switching agents).
		// Nobody can answer its requests once it is replaced, so settle them
		// first, as disconnect does ([[Pending approvals when a chat clears]] §2).
		if (this.agentProcess) {
			this.cancelAllOperations();
			this.killProcessTree();
		}
		// A new process: earlier sessions are no longer addressable here (I259).
		this.unsentSessionIds.clear();

		// Clean up existing connection
		if (this.connection) {
			this.logger.log("Cleaning up existing connection");
			this.connection = null;
		}

		this.currentConfig = config;
		this.currentLaunchPinned = pinEngine;

		// Validate command
		if (!config.command || config.command.trim().length === 0) {
			throw new Error(
				`Command not configured for agent "${config.displayName}" (${config.id}). Please configure the agent command in settings.`,
			);
		}

		const command = config.command.trim();
		const args = resolveLaunchArgs(config, { pinEngine });
		if (config.kiroEngine === "v3") {
			const { stripped } = prepareKiroV3Launch(config.args);
			if (stripped.length > 0) {
				this.logger.log(
					`Kiro V3: moved ${stripped.join(", ")} out of the launch args (V3 takes them per session)`,
				);
			}
		}

		this.logger.log(
			`Active agent: ${config.displayName} (${config.id})`,
		);
		this.logger.log("Command:", command);
		this.logger.log(
			"Args:",
			args.length > 0 ? args.join(" ") : "(none)",
		);

		// Prepare environment variables. The PATH comes from the helper
		// detection and the installer share (first-run card § 1), in the
		// spawn's order: the agent's env PATH (else the inherited one), the
		// Windows registry PATH merged after it, the login-shell PATH
		// prepended on macOS/Linux (GUI-launched Obsidian inherits a reduced
		// PATH, I-FRO1), then the nodePath directory prepended. On Windows the
		// env carries one PATH key, so detection and spawn resolve alike.
		const wslMode = this.plugin.settings.windowsWslMode;
		const searchPath = await buildAgentSearchPath(
			{
				envPath: agentEnvPathFrom(config.env),
				nodePath: this.plugin.settings.nodePath,
				wslMode,
			},
			// freshRegistry: an agent installed since the last read must be
			// found without restarting Obsidian (I390). No-op off Windows.
			{ includeShellPath: true, shellPath: getShellPath, freshRegistry: true },
		);
		const baseEnv: NodeJS.ProcessEnv = withSearchPath(
			{ ...process.env, ...(config.env || {}) },
			searchPath,
		);

		// prepareShellCommand also exports nodeDir after the login profile.
		const nodeDir = resolveNodeDirectory(this.plugin.settings.nodePath);
		if (nodeDir) {
			this.logger.log("Node.js directory added to PATH:", nodeDir);
		}

		// Resolve API key secret just before spawn so the latest value is used.
		// Custom agents don't set config.apiKey and inject keys via env directly.
		if (config.apiKey) {
			const secretValue =
				this.plugin.app.secretStorage.getSecret(
					config.apiKey.secretId,
				) ?? "";
			baseEnv[config.apiKey.envVarName] = secretValue;
		}

		this.logger.log(
			"Starting agent process in directory:",
			config.workingDirectory,
		);

		// Prepare command and args for spawning (platform-specific shell wrapping)
		const prepared = prepareShellCommand(
			command,
			args,
			config.workingDirectory,
			{
				wslMode: this.plugin.settings.windowsWslMode,
				wslDistribution: this.plugin.settings.windowsWslDistribution,
				nodeDir,
				alwaysEscape: true,
			},
		);
		const spawnCommand = prepared.command;
		const spawnArgs = prepared.args;
		const needsShell = prepared.needsShell;

		this.logger.log(
			"Prepared spawn command:",
			spawnCommand,
			spawnArgs,
		);

		// I388: the awaits above (getShellPath) leave a window in which the tab
		// can close or a disconnect / newer initialize can take over. Starting
		// a process now would leave one nothing will ever stop.
		if (this.retired) throw new ClientRetiredError();
		if (this.launchGeneration !== generation) {
			throw new InitializeSupersededError();
		}

		// Spawn the agent process
		// detached: true (Unix only) creates a new process group, allowing us to kill
		// the entire process tree (agent + child processes) with process.kill(-pid).
		// On Windows, detached: true opens a new console window, so we skip it
		// and use taskkill /T instead for tree kill.
		const agentProcess = spawn(spawnCommand, spawnArgs, {
			stdio: ["pipe", "pipe", "pipe"],
			env: baseEnv,
			cwd: config.workingDirectory,
			shell: needsShell,
			detached: !Platform.isWin,
		});
		this.agentProcess = agentProcess;

		const agentLabel = `${config.displayName} (${config.id})`;

		// D3: this process's own stderr and exit code until initialize settles,
		// so a startup failure can be told apart from others (an older
		// kiro-cli rejecting --agent-engine). Kept apart from recentStderr,
		// which spans prompts and other processes.
		const startup = { stderr: "", exitCode: null as number | null, settled: false };
		const startupClosed = new Promise<void>((resolve) => {
			agentProcess.once("close", (code) => {
				startup.exitCode = code;
				resolve();
			});
		});

		// Set up process event handlers
		agentProcess.on("spawn", () => {
			this.logger.log(
				`${agentLabel} process spawned successfully, PID:`,
				agentProcess.pid,
			);
		});

		agentProcess.on("error", (error) => {
			this.logger.error(
				`${agentLabel} process error:`,
				error,
			);

			const processError: ProcessError = {
				type: "spawn_failed",
				agentId: config.id,
				errorCode: (error as NodeJS.ErrnoException).code,
				originalError: error,
				...getSpawnErrorInfo(
					error,
					command,
					agentLabel,
					this.plugin.settings.windowsWslMode,
				),
			};

			this.handler.emitSessionUpdate({
				type: "process_error",
				sessionId: this.currentSessionId ?? "",
				error: processError,
			});
		});

		agentProcess.on("exit", (code, signal) => {
			this.logger.log(
				`${agentLabel} process exited with code:`,
				code,
				"signal:",
				signal,
			);

			if (code === 127) {
				this.logger.error(`Command not found: ${command}`);

				const processError: ProcessError = {
					type: "command_not_found",
					agentId: config.id,
					exitCode: code,
					title: `Can't start ${agentLabel}`,
					message: `${agentLabel} doesn't look installed (couldn't run "${command}"). Install it, or open Settings to set its path.`,
					suggestion: getCommandNotFoundSuggestion(
						command,
						this.plugin.settings.windowsWslMode,
					),
				};

				this.handler.emitSessionUpdate({
					type: "process_error",
					sessionId: this.currentSessionId ?? "",
					error: processError,
				});
			}

			// #286: agent process died on its own; reconcile client state
			// so a reconnect starts clean.
			this.reconcileProcessGone(agentProcess);
		});

		agentProcess.on("close", (code, signal) => {
			this.logger.log(
				`${agentLabel} process closed with code:`,
				code,
				"signal:",
				signal,
			);
			this.reconcileProcessGone(agentProcess);
		});

		agentProcess.stderr?.setEncoding("utf8");
		agentProcess.stderr?.on("data", (data) => {
			this.logger.log(`${agentLabel} stderr:`, data);
			if (!startup.settled && startup.stderr.length < 8192) {
				startup.stderr += String(data);
			}
			// Keep a rolling window of recent stderr for error diagnostics
			this.recentStderr += data;
			if (this.recentStderr.length > 8192) {
				this.recentStderr = this.recentStderr.slice(-4096);
			}
		});

		// Create stream for ACP communication
		// stdio is configured as ["pipe", "pipe", "pipe"] so stdin/stdout are guaranteed to exist
		if (!agentProcess.stdin || !agentProcess.stdout) {
			throw new Error("Agent process stdin/stdout not available");
		}

		const stdin = agentProcess.stdin;
		const stdout = agentProcess.stdout;

		// An agent that exits before reading stdin (an older kiro-cli rejecting
		// --agent-engine, D3) makes the initialize write fail with EPIPE.
		// Without a listener that is an unhandled error; the closed connection
		// already rejects initialize, so logging is enough.
		stdin.on("error", (error) => {
			this.logger.log(`${agentLabel} stdin error:`, error);
		});

		const input = new WritableStream<Uint8Array>({
			write(chunk: Uint8Array) {
				stdin.write(chunk);
			},
			close() {
				stdin.end();
			},
		});
		const output = stdoutStream(stdout, (reason) => {
			this.logger.error(`${agentLabel}: stopped reading the agent:`, reason);
			// I459 A3/A5: record why only. The SDK still dispatches the
			// messages it parsed before the bad line and then settles
			// connection.closed, whose watcher takes the one teardown path
			// (#286, I211). Reaping here would retire this connection's
			// callbacks first and drop those messages.
			this.recordConnectionLoss(
				agentProcess,
				{ id: config.id, name: config.displayName },
				reason,
			);
		});

		this.logger.log(
			"Using working directory:",
			config.workingDirectory,
		);

		const raw = acp.ndJsonStream(input, output);
		// I459 A7: drop update kinds the stable schema rejects.
		const stream = {
			writable: raw.writable,
			readable: filterUpdateKinds(raw.readable),
		};
		// b1 review N4: every teardown path retires this connection's
		// callbacks, so a killed process's late items never reach the handler.
		const connectionGeneration = ++this.connectionGeneration;
		this.connection = registerClientHandlers(
			acp.client({ name: "agent-console" }),
			this.handler,
			() => connectionGeneration === this.connectionGeneration,
		).connect(stream);

		// #286: reap the child if the ACP connection closes for ANY reason
		// (agent EOF, protocol error, explicit close) — including while the
		// process itself is still alive and blocked on stdin.
		this.watchConnectionClosed(this.connection, agentProcess);

		try {
			this.logger.log("Starting ACP initialization...");

			const initResult = await this.connection.agent.request(acp.methods.agent.initialize, {
				protocolVersion: acp.PROTOCOL_VERSION,
				// D9 a2ui binding for every agent; the Kiro V3 hooks opt-in
				// only for a v3 config. See kiro-v3.ts.
				clientCapabilities: buildClientCapabilities(config, {
					[A2UI_CAPABILITY_META_KEY]: buildA2uiCapabilityMeta(),
				}),
				clientInfo: {
					name: "agent-console",
					title: "Agent Console for Obsidian",
					version: this.plugin.manifest.version,
				},
			});

			this.logger.log(
				`✅ Connected to agent (protocol v${initResult.protocolVersion})`,
			);
			this.logger.log("agentInfo:", initResult.agentInfo);

			this.isInitializedFlag = true;
			this.currentAgentId = config.id;
			startup.settled = true;

			return AcpTypeConverter.toInitializeResult(initResult, config);
		} catch (error) {
			this.logger.error("Initialization Error:", error);

			// Reset flags on failure, but only while this attempt still owns
			// the client: a start that a newer initialize replaced must not
			// wipe the newer agent's state (I270 review).
			if (this.agentProcess === agentProcess) {
				this.isInitializedFlag = false;
				this.currentAgentId = null;
			}

			const startupError = await this.recognizeStartupFailure(
				config,
				pinEngine,
				startup,
				startupClosed,
				generation,
			);
			startup.settled = true;
			throw startupError ?? error;
		}
	}

	/**
	 * D3: a V3 launch the CLI rejected becomes an AgentStartupError with the
	 * "update kiro-cli, or switch to V2" text. I270: a pinned V2 launch it
	 * rejected becomes KiroEngineFlagRejected, which relaunches unpinned.
	 * I302: on the Default engine, the same rejection of V3 also relaunches
	 * unpinned, and "no v3 in the engine list" becomes KiroV3Missing, which
	 * relaunches pinned on V2. A fallback relaunch that exits before
	 * answering gets update-only advice. Waits briefly for the process
	 * to close, so its exit code and the last of its stderr are in; the SDK
	 * rejects initialize as soon as stdout ends, a little before that.
	 */
	private async recognizeStartupFailure(
		config: AgentConfig,
		pinEngine: boolean,
		startup: { stderr: string; exitCode: number | null },
		closed: Promise<void>,
		generation: number,
	): Promise<Error | null> {
		// I302: the V2 relaunch of a Default V3 launch. If it exits before
		// answering too, say to update; D3's V2 hint can't help here.
		if (config.kiroEngineFallback === "old-cli") {
			await this.waitForStartupClose(closed);
			if (this.launchGeneration !== generation) {
				return new InitializeSupersededError();
			}
			if (startup.exitCode === null || startup.exitCode === 0) return null;
			this.logger.warn(
				"Kiro CLI exited before answering on the V2 relaunch (older CLI)",
			);
			return new AgentStartupError(kiroOldCliFailedInfo());
		}
		// Only a pinned Kiro launch can be rejected for the engine flag.
		if (!config.kiroEngine || !pinEngine) return null;
		await this.waitForStartupClose(closed);
		const failure = classifyKiroStartupFailure({
			launchedEngine: config.kiroEngine,
			exitCode: startup.exitCode,
			stderr: startup.stderr,
		});
		if (
			failure === "engine-flag-unknown" &&
			(config.kiroEngine === "v2" || config.kiroEngineFollowsDefault)
		) {
			return new KiroEngineFlagRejected();
		}
		if (failure === "engine-v3-missing" && config.kiroEngineFollowsDefault) {
			return new KiroV3Missing();
		}
		if (failure === null) return null;
		this.logger.warn(
			"Kiro CLI rejected --agent-engine=v3 (older CLI without the V3 engine)",
		);
		return new AgentStartupError(kiroEngineUnsupportedInfo(config.displayName));
	}

	/** Wait up to STARTUP_CLOSE_WAIT_MS for a failed start's process to close. */
	private async waitForStartupClose(closed: Promise<void>): Promise<void> {
		let timer: number | undefined;
		await Promise.race([
			closed,
			new Promise<void>((resolve) => {
				timer = window.setTimeout(resolve, STARTUP_CLOSE_WAIT_MS);
			}),
		]);
		window.clearTimeout(timer);
	}

	private getSafeConfigForLog(config: AgentConfig): {
		id: string;
		displayName: string;
		command: string;
		args: string[];
		envKeys: string[];
		workingDirectory: string;
		apiKeyEnvVar?: string;
	} {
		return {
			id: config.id,
			displayName: config.displayName,
			command: config.command,
			args: [...config.args],
			envKeys: Object.keys(config.env || {}),
			workingDirectory: config.workingDirectory,
			// Log env var name only — never the secret ID or value
			apiKeyEnvVar: config.apiKey?.envVarName,
		};
	}

	// ====================================================================
	// Attached mode ([[Agent-Spawned Sessions]] §2, §1 attach in place)
	// ====================================================================

	/**
	 * Run this client on `parent`'s Kiro process as the tab of `helperId`.
	 * The helper's items wait in this client's handler until its tab adopts
	 * (`loadSession` then `deliverAdoptQueue`). A client still initializing
	 * settles first. A client running its own process (it loaded the helper
	 * itself) retires that connection, settles its approvals and terminals,
	 * attaches, then ends its own process with `teardownOwnProcess`; it
	 * never cancels the helper or touches the parent's process.
	 */
	async attach(
		parent: AcpClient,
		helperId: string,
		opts: {
			tabId?: string | null;
			parentGeneration?: number;
			/** b3 §2 step 4: `load` for an on-demand open; `adopt` otherwise. */
			mode?: "adopt" | "load";
		} = {},
	): Promise<void> {
		if (this.retired) throw new ClientRetiredError();
		if (parent === this) throw new Error("A client can't attach to itself");
		if (this.attachedTo === parent && this.attachedHelperId === helperId) {
			return;
		}
		// b3 §2 step 4: a `load` attach keeps the helper tab-less until its
		// session/load; it waits for no route.
		if (opts.mode === "load") {
			await this.attachInner(parent, helperId, opts, "load");
			return;
		}
		// b3 §1: while this attach awaits, the helper's items keep waiting
		// for its route; an attach that ends without one leaves it tab-less.
		parent.handler.expectRoute(helperId);
		try {
			await this.attachInner(parent, helperId, opts, "adopt");
		} finally {
			parent.handler.cancelExpectedRoute(helperId);
		}
	}

	private async attachInner(
		parent: AcpClient,
		helperId: string,
		opts: { tabId?: string | null; parentGeneration?: number },
		mode: "adopt" | "load",
	): Promise<void> {
		// §1: the link this attach acts on ended with the parent's process.
		const parentGone = (): boolean =>
			opts.parentGeneration !== undefined &&
			(parent.getProcessGeneration() !== opts.parentGeneration ||
				parent.conn() === null);
		if (parentGone()) return;
		if (this.attachedTo) await this.disconnect();
		if (parentGone()) return;
		let settle!: () => void;
		this.attachDone = new Promise<void>((resolve) => (settle = resolve));
		this.settleAttachDone = settle;
		if (this.initializePromise) {
			await this.initializePromise.catch(() => undefined);
			if (this.retired) {
				this.finishAttachWait();
				throw new ClientRetiredError();
			}
			if (parentGone()) {
				this.finishAttachWait();
				return;
			}
		}
		const ownProcess = this.agentProcess !== null || this.connection !== null;
		if (!ownProcess) {
			this.beginAttached(parent, helperId, opts, false, 0, mode);
			this.finishAttachWait();
			return;
		}
		// (1) Retire the old connection: its late items never reach the tab.
		this.connectionGeneration++;
		// Its own helpers detach as in any process end (counted first).
		const own = this.takeAttachedClients();
		// (2) Close the superseded load's replay window and end its turns.
		this.handler.resetProcessTracking("ended-by-plugin");
		// (3) Settle the old process's approvals and terminals (I213).
		this.cancelAllOperations();
		// (4) Attach; the panel's adoptNow supersedes any in-flight load.
		this.beginAttached(parent, helperId, opts, true, own.working, mode);
		// (5) End the old process, leaving the attachment and session ID.
		this.teardownOwnProcess(own.clients);
		this.handler.finishAttach();
		this.finishAttachWait();
	}

	isAttached(): boolean {
		return this.attachedTo !== null;
	}

	/**
	 * b3 §2 step 4: attached for an on-demand open, whose `loadSession`
	 * sends `session/load` and renders the replay. False for an adopt.
	 */
	isAttachedForLoad(): boolean {
		return this.attachedTo !== null && this.attachMode === "load";
	}

	/**
	 * b3 delta-3 §14: the helper IDs the process that runs this tab holds:
	 * the parent's registry for an attached client, else this client's own.
	 */
	getProcessHelperIds(): string[] {
		const owner = this.attachedTo ?? this;
		return owner.getHelperRows().map((r) => r.sessionId);
	}

	/**
	 * I501: the helper rows of the process that runs this tab (the parent's
	 * for an attached client), as `getProcessHelperIds` reads them.
	 */
	getProcessHelperRows(): HelperRowFacts[] {
		return (this.attachedTo ?? this).getHelperRows();
	}

	/**
	 * I501: fires when a row of the process that runs this tab changes. On
	 * this client's own attach or detach it follows the new process and
	 * fires once. Returns an unsubscribe fn.
	 */
	onProcessHelperRowsChange(callback: () => void): () => void {
		let owner: AcpClient = this.attachedTo ?? this;
		let offOwner = owner.onHelperRowsChange(callback);
		const offAttach = this.onAttachChange(() => {
			const next = this.attachedTo ?? this;
			if (next !== owner) {
				offOwner();
				owner = next;
				offOwner = owner.onHelperRowsChange(callback);
			}
			callback();
		});
		return () => {
			offAttach();
			offOwner();
		};
	}

	/**
	 * I501: the chats that joined the process running this tab (§8), each
	 * by the session ID it attached as. A helper tab doesn't count.
	 */
	getJoinedChatSessionIds(): string[] {
		const owner = this.attachedTo ?? this;
		const out: string[] = [];
		for (const child of owner.attachedClients) {
			const id = child.attachedHelperId;
			if (id && !child.isAttachedAsHelper()) out.push(id);
		}
		return out;
	}

	/** I501: Stop a helper on the process that runs this tab. */
	cancelProcessHelper(helperId: string): Promise<void> {
		return (this.attachedTo ?? this).cancelHelper(helperId);
	}

	/** I501: where a helper's held request is, on the process that runs this tab. */
	locateProcessHelperRequest(helperId: string): HelperRequestLocation {
		return (this.attachedTo ?? this).locateHelperRequest(helperId);
	}

	/**
	 * I415 fix (a) §3: the chat's helpers that ended a turn it started
	 * without messaging it, read on the process that runs this tab (the
	 * parent's for an attached client), as `getProcessHelperIds` does.
	 */
	helperNoReplies(chatSessionId: string): NoReplyEntry[] {
		return (this.attachedTo ?? this).handler.helperNoReplies(chatSessionId);
	}

	/** I415 fix (a) §3: the agent was told about these entries. */
	markNoRepliesNoted(entries: readonly NoReplyEntry[]): void {
		(this.attachedTo ?? this).handler.markNoRepliesNoted(entries);
	}

	/**
	 * b3 D6: attached as a helper, meaning the parent's registry lists the
	 * attached ID as a linked helper. True from the moment `isAttached()`
	 * turns true for a helper (every helper attach acts on a link), before
	 * the tab's `spawnedBy` renders; false in a §8-attached tab.
	 */
	isAttachedAsHelper(): boolean {
		const parent = this.attachedTo;
		const id = this.attachedHelperId;
		if (!parent || !id) return false;
		return isLinked(parent.handler.getHelperRegistry(), id);
	}

	/**
	 * I420 part 1 §1: this client's own process keeps `sessionId` for a
	 * closed chat (null for an attached client, which owns no process).
	 */
	keepsSession(sessionId: string): { openTurn: boolean; lastArrivedAt: number } | null {
		if (this.attachedTo !== null || this.connection === null) return null;
		return this.handler.keepsSession(sessionId);
	}

	/**
	 * Kiro adapter, [[Helper adapter architecture]] § Connection fact: Kiro V3
	 * links a helper only after its first updates and requests, so the
	 * running launch holds traffic for IDs that aren't linked yet. Read per
	 * item from the running launch's config, like the V3 check.
	 */
	private holdsUnlinkedTraffic(): boolean {
		return this.launch().currentConfig?.kiroEngine === "v3";
	}

	/**
	 * § Reading traits: a linked helper's traits, from the registry of the
	 * process that runs this tab (the parent's for an attached client).
	 */
	getHelperTraits(sessionId: string): HelperTraits | null {
		return (this.attachedTo ?? this).handler.getHelperTraits(sessionId);
	}

	/**
	 * § Reading traits: the attached helper's traits as `beginAttached` read
	 * them, kept until the attach ends; null for a §8 attach or no attach.
	 */
	getAttachedTraits(): HelperTraits | null {
		return this.attachedTraits;
	}

	/**
	 * b3 §2 (`findHelperParent`): `sessionId` is a linked helper on this
	 * client's own running process. An attached client runs none.
	 */
	isLiveHelper(sessionId: string): boolean {
		if (this.attachedTo !== null || this.connection === null) return false;
		return isLinked(this.handler.getHelperRegistry(), sessionId);
	}

	/**
	 * This client's process generation: `killProcessTree` and attach in
	 * place bump it. A view reads the parent's in the link listener and
	 * passes it to `attach()` (§1 recheck).
	 */
	getProcessGeneration(): number {
		return this.connectionGeneration;
	}

	/** The session of the tab whose process this client runs on, or null. */
	getAttachedParentSessionId(): string | null {
		return this.attachedTo?.getSessionId() ?? null;
	}

	/**
	 * I518: the engine turn that was open on the parent's process for the
	 * attached session when this client attached, or null (none, or not
	 * attached). Read by the panel's attach replay, as the attach signal.
	 */
	getAttachedTurnId(): string | null {
		return this.attachedTo ? this.attachedTurnId : null;
	}

	/**
	 * The attached helper's roster title and reported status, read from
	 * the parent's registry (§2 Label and Marking), or null when detached.
	 */
	getHelperInfo(): HelperInfo | null {
		const parent = this.attachedTo;
		const id = this.attachedHelperId;
		if (!parent || !id) return null;
		return (
			parent.handler.getHelperInfo(id) ?? { title: null, reportedStatus: null }
		);
	}

	/** Fires while attached when the helper's roster title or status changes. */
	onHelperInfo(callback: (info: HelperInfo) => void): () => void {
		this.helperInfoListeners.add(callback);
		return () => this.helperInfoListeners.delete(callback);
	}

	/**
	 * A session's roster title on this client's connection (the parent's
	 * for an attached client), for the §4 notify sender label.
	 */
	getSessionTitle(sessionId: string): string | null {
		const owner = this.attachedTo ?? this;
		const title = owner.handler.getHelperInfo(sessionId)?.title?.trim();
		return title ? title : null;
	}

	getAttachedHelperId(): string | null {
		return this.attachedHelperId;
	}

	/** §2 Attachment epoch: live actions read it on entry and after each await. */
	getAttachEpoch(): number {
		return this.attachEpoch;
	}

	/** I478: this client's own process ended on its own (see {@link OwnProcessExit}). */
	onOwnProcessExited(callback: (exit: OwnProcessExit) => void): () => void {
		this.ownExitListeners.add(callback);
		return () => this.ownExitListeners.delete(callback);
	}

	onAttachChange(callback: (change: AttachChange) => void): () => void {
		this.attachListeners.add(callback);
		return () => this.attachListeners.delete(callback);
	}

	/** Resolves once the current attach (its own teardown included) completed, or on detach. */
	whenAttached(): Promise<void> {
		return this.attachDone;
	}

	/** The session this client follows, kept across detach. */
	getSessionId(): string | null {
		return this.currentSessionId;
	}

	/**
	 * [[Agent-Spawned Sessions]] §2 helper branch, and (I433) any reset of an
	 * unattached tab: the tab leaves the session (New chat, agent switch, a
	 * fresh fallback), so the kept ID must stop matching the §1 holder
	 * lookup. Clears it only while it still names `sessionId` and the client
	 * isn't attached; a close and a detach keep it.
	 */
	forgetSessionId(sessionId: string): void {
		if (this.attachedTo) return;
		if (this.currentSessionId === sessionId) this.currentSessionId = null;
	}

	/**
	 * §2 Adopt: deliver the helper's held items in order, under the epoch
	 * the adopt ran under. Does nothing when the epoch changed (a detach or
	 * a new attach came between). Returns how many items the cap dropped.
	 */
	async deliverAdoptQueue(
		epoch: number,
	): Promise<{ delivered: boolean; dropped: number }> {
		if (epoch !== this.attachEpoch || !this.attachedTo) {
			return { delivered: false, dropped: 0 };
		}
		await this.whenAttached();
		if (epoch !== this.attachEpoch || !this.attachedTo) {
			return { delivered: false, dropped: 0 };
		}
		return { delivered: true, ...this.handler.deliverAdoptQueue() };
	}

	private beginAttached(
		parent: AcpClient,
		helperId: string,
		opts: { tabId?: string | null },
		attaching: boolean,
		stoppedHelpers: number,
		mode: "adopt" | "load" = "adopt",
	): void {
		this.attachedTo = parent;
		this.attachedHelperId = helperId;
		this.attachMode = mode;
		parent.attachedClients.add(this);
		// I501: the parent's tray re-filters when a chat joins its process.
		parent.emitHelperRows();
		if (mode === "adopt") {
			// I491: a turn already open on the parent's process whose
			// turn_start went to an earlier route reaches this tab when its
			// queue is delivered. Both fields are recorded together from the
			// turn marker; without them there is no turn to show.
			this.handler.setOpenTurnSource(() => {
				const s = parent.handler.getHelperRegistry().sessions[helperId];
				if (!s?.currentTurnId || s.turnStartedAt === undefined) return null;
				return { turnId: s.currentTurnId, startedAt: s.turnStartedAt };
			});
			this.handler.beginAdoptQueue(helperId, { attaching });
			// I492: the session's commands stay with the parent's process.
			parent.handler.ensureSessionTerminals(helperId);
			parent.handler.addRoute(helperId, this.handler);
		}
		// b3 (round-6 Low): the helper turn's wait also counts a request for
		// it that waits in the parent's area.
		this.parentWaitUnsub?.();
		this.parentWaitUnsub = parent.permissionManager.onPendingChange((id) => {
			if (id === helperId) this.emitWait(id);
		});
		// b3 §12: a request this tab holds for the helper is a row fact.
		this.pendingRowsUnsub?.();
		this.pendingRowsUnsub = this.permissionManager.onPendingChange((id) => {
			// I504: also a joined chat's helper's request held here.
			if (id === helperId || isLinked(parent.handler.getHelperRegistry(), id)) {
				parent.emitHelperRows();
			}
		});
		if (opts.tabId !== undefined) {
			parent.handler.setHelperTab(helperId, opts.tabId);
		}
		this.helperInfoUnsub?.();
		this.helperInfoUnsub = parent.handler.onHelperInfo(helperId, (info) => {
			for (const listener of [...this.helperInfoListeners]) listener(info);
		});
		this.attachedAsHelperAtAttach = isLinked(parent.handler.getHelperRegistry(), helperId);
		// § Reading traits: one snapshot, kept until the attach ends.
		this.attachedTraits = parent.handler.getHelperTraits(helperId);
		// Sub-agent tabs §2: a `load` attach of a mirror helper replays the
		// parent's kept history instead of `session/load`.
		this.attachedMirror = mode === "load" && this.attachedTraits?.transcript === "mirror";
		this.attachedParentSessionId = parent.getSessionId();
		this.attachedTurnId = parent.handler.getHelperRegistry().sessions[helperId]?.currentTurnId ?? null;
		this.attachEpoch++;
		this.emitAttachChange({
			attached: true,
			helperId,
			epoch: this.attachEpoch,
			stoppedHelpers,
			parentSessionId: parent.getSessionId(),
			turnId: this.attachedTurnId,
			...(this.attachedMirror ? { mirror: true } : {}),
			...(this.attachedTraits?.acceptsPrompts === false ? { readOnly: true } : {}),
		});
	}

	private finishAttachWait(): void {
		this.settleAttachDone?.();
		this.settleAttachDone = null;
	}

	/** I431: the attachment's facts for its detach signal; clears them. */
	private takeAttachFacts(): { asHelper: boolean; parentSessionId: string | null } {
		const facts = {
			asHelper: this.attachedAsHelperAtAttach,
			parentSessionId: this.attachedParentSessionId,
		};
		this.attachedAsHelperAtAttach = false;
		this.attachedTraits = null;
		this.attachedMirror = false;
		this.mirrorOpenSaves = false;
		this.handler.setMirror(null);
		this.attachedParentSessionId = null;
		this.attachedTurnId = null;
		return facts;
	}

	private emitAttachChange(change: AttachChange): void {
		for (const listener of this.attachListeners) listener(change);
	}

	/**
	 * Take the clients attached to this process, counting the working
	 * helpers (§1 Working) and removing their routes, before the process's
	 * tracking is reset.
	 */
	private takeAttachedClients(): { clients: AcpClient[]; working: number } {
		const clients = [...this.attachedClients];
		this.attachedClients.clear();
		const registry = this.handler.getHelperRegistry();
		let working = 0;
		for (const child of clients) {
			const id = child.attachedHelperId;
			if (!id) continue;
			if (isWorking(registry, id, child.permissionManager.hasPendingFor(id))) {
				working++;
			}
			this.handler.removeRoute(id, child.handler);
		}
		return { clients, working };
	}

	/** Detach each client with the cause, recording this process's teardown. */
	private finishDetach(
		clients: AcpClient[],
		cause: TeardownCause,
		teardown: Promise<void>,
	): void {
		for (const child of clients) child.detachFromParent(cause, teardown);
	}

	/**
	 * The parent's process ended (§2 Detaching): reset this handler's turn
	 * tracking with the cause, drop the held items (approvals answered
	 * `cancelled`), settle this client's approvals and terminals, and become
	 * an ordinary stopped client that keeps its session ID. Runs once.
	 */
	private detachFromParent(cause: TeardownCause, teardown: Promise<void>): void {
		const helperId = this.attachedHelperId;
		if (!this.attachedTo || !helperId) return;
		this.handler.resetProcessTracking(cause);
		this.handler.dropAdoptQueue();
		this.cancelAllOperations();
		this.leaveParentState();
		this.attachedTo = null;
		this.attachedHelperId = null;
		this.parentTeardowns.add(teardown);
		void teardown.finally(() => this.parentTeardowns.delete(teardown));
		this.attachEpoch++;
		this.finishAttachWait();
		this.emitAttachChange({
			attached: false,
			helperId,
			epoch: this.attachEpoch,
			cause,
			...this.takeAttachFacts(),
		});
	}

	/**
	 * The tab drops its attachment (New chat, close): cancel the helper when
	 * it is working (§1), settle this client's approvals and terminals,
	 * remove its route and its registry tab, keep the session ID. Never
	 * touches the parent's process; safe after the parent's teardown.
	 */
	private dropAttachment(): void {
		const parent = this.attachedTo;
		const helperId = this.attachedHelperId;
		if (!parent || !helperId) return;
		const working = isWorking(
			parent.handler.getHelperRegistry(),
			helperId,
			this.permissionManager.hasPendingFor(helperId),
		);
		const connection = parent.conn();
		if (working && connection) {
			this.handler.reportStop(helperId);
			connection.agent
				.notify(acp.methods.agent.session.cancel, { sessionId: helperId })
				.catch((error: unknown) =>
					this.logger.warn("Failed to cancel the helper:", error),
				);
		}
		// I504: remove the route first, so the requests this chat holds for
		// its helpers go back to the process owner, then cancel the rest.
		parent.handler.removeRoute(helperId, this.handler);
		parent.handler.adoptHelperRequests(this.takeHelperRequestsBack(parent, helperId));
		this.cancelAllOperations();
		// I492: kill the session's commands before its load lent them too.
		parent.handler.killHelperTerminals(helperId);
		// §8: a stopped session gets no working row; an idle one is forgotten.
		if (working) parent.handler.routeDropped(helperId);
		else parent.handler.routeReleased(helperId);
		parent.attachedClients.delete(this);
		parent.handler.setHelperTab(helperId, null);
		this.handler.resetProcessTracking("ended-by-plugin");
		this.handler.dropAdoptQueue();
		this.leaveParentState();
		this.attachedTo = null;
		this.attachedHelperId = null;
		this.attachEpoch++;
		this.finishAttachWait();
		// I501: the parent's tray takes back the rows this chat claimed.
		parent.emitHelperRows();
		this.emitAttachChange({
			attached: false,
			helperId,
			epoch: this.attachEpoch,
			cause: "dropped",
			...this.takeAttachFacts(),
		});
	}

	/**
	 * b3 §5: the helper tab closes; the helper keeps working. Removes the
	 * route first, moves the requests this tab holds for the helper to the
	 * parent with their resolvers, hands the terminal manager back and
	 * detaches. Sends no `session/cancel` and answers nothing; the helper is
	 * tab-less again with its row in the tray. A no-op when not attached.
	 */
	releaseView(): void {
		const parent = this.attachedTo;
		const helperId = this.attachedHelperId;
		if (!parent || !helperId) return;
		parent.handler.removeRoute(helperId, this.handler);
		// §8: a session this tab followed by §8 gets its working row back.
		parent.handler.routeReleased(helperId);
		const moved = [
			...this.handler.takeAdoptApprovals(),
			...this.permissionManager.takePendingFor(helperId),
			// I504: and the requests it held for its helpers, in one order.
			...this.takeHelperRequestsBack(parent, helperId),
		].sort((a, b) => a.arrivedAt - b.arrivedAt);
		parent.handler.adoptHelperRequests(moved);
		parent.attachedClients.delete(this);
		parent.handler.setHelperTab(helperId, null);
		this.handler.dropAdoptQueue();
		this.handler.resetProcessTracking("ended-by-plugin");
		this.leaveParentState();
		this.attachedTo = null;
		this.attachedHelperId = null;
		this.attachEpoch++;
		this.finishAttachWait();
		parent.emitHelperRows();
		// "dropped": a release adds no row to the closing tab.
		this.emitAttachChange({
			attached: false,
			helperId,
			epoch: this.attachEpoch,
			cause: "dropped",
			...this.takeAttachFacts(),
		});
	}

	/**
	 * I504: take out the requests this (joined) tab holds for helpers linked
	 * on the parent's process, other than its own attached ID, with their
	 * resolvers, answering none. Each row here is settled as moved. Call
	 * after the route is removed, so the parent shows them itself.
	 */
	private takeHelperRequestsBack(parent: AcpClient, ownId: string): MovedPermission[] {
		const moved: MovedPermission[] = [];
		for (const id of linkedHelperIds(parent.handler.getHelperRegistry())) {
			if (id === ownId || !this.permissionManager.hasPendingFor(id)) continue;
			moved.push(
				...this.permissionManager.handOffFor(id, (params) =>
					t("helperSessions.helperRequestMoved", {
						title: parent.handler.helperTitleFor(id),
						tool: params.toolCall?.title ?? "",
					}),
				),
			);
		}
		return moved.sort((a, b) => a.arrivedAt - b.arrivedAt);
	}

	/** Drop what an attachment set up: terminals, listeners, the turn source. */
	private leaveParentState(): void {
		this.returnTerminals();
		this.handler.setOpenTurnSource(null);
		this.helperInfoUnsub?.();
		this.helperInfoUnsub = null;
		this.pendingRowsUnsub?.();
		this.pendingRowsUnsub = null;
		const parentWait = this.parentWaitUnsub;
		this.parentWaitUnsub = null;
		parentWait?.();
		this.attachMode = "adopt";
		if (parentWait && this.currentSessionId) this.emitWait(this.currentSessionId);
	}

	/** b3 §1 Terminals: use the session's manager (helper or §8) while its tab is open. */
	private lendTerminals(parent: AcpClient, helperId: string): void {
		const lent = parent.handler.getHelperTerminals(helperId);
		if (!lent) return;
		this.terminalManager = lent;
		this.handler.setTerminalManager(lent);
	}

	private returnTerminals(): void {
		this.terminalManager = this.ownTerminalManager;
		this.handler.setTerminalManager(this.ownTerminalManager);
	}

	/**
	 * b3 §12 Stop: stop a helper running on this client's process, from its
	 * tray row. Sends `session/cancel` for it, treats its coming `turn_end`
	 * as a user stop in its open tab, and kills its terminals.
	 */
	async cancelHelper(helperId: string): Promise<void> {
		this.handler.reportHelperStop(helperId);
		this.handler.killHelperTerminals(helperId);
		const connection = this.conn();
		if (!connection) return;
		try {
			await connection.agent.notify(acp.methods.agent.session.cancel, {
				sessionId: helperId,
			});
		} catch (error) {
			this.logger.warn("Failed to cancel the helper:", error);
		}
	}

	/**
	 * b3 §8: the working row's Stop. Sends `session/cancel` for a session
	 * outside the owned set on this client's connection, only while its row
	 * still offers the Stop (that turn hasn't ended and no tab took it).
	 */
	async stopWorkingHere(sessionId: string): Promise<void> {
		if (!this.handler.isWorkingHereStoppable(sessionId)) return;
		const connection = this.conn();
		if (!connection) return;
		// I492: its commands are this process's; stop them as a helper's Stop does.
		this.handler.killHelperTerminals(sessionId);
		try {
			await connection.agent.notify(acp.methods.agent.session.cancel, { sessionId });
		} catch (error) {
			this.logger.warn("Failed to cancel the working session:", error);
		}
	}

	/**
	 * b3 §2 Marking: the "now runs in" row is written once per attachment.
	 * True the first time for `epoch`; false when the panel replays the
	 * attach signal (a remount). Lives on the client so it survives remount.
	 */
	claimRunsInRow(epoch: number): boolean {
		if (this.runsInRowEpoch === epoch) return false;
		this.runsInRowEpoch = epoch;
		return true;
	}
	private runsInRowEpoch: number | null = null;

	/** I500: working row `rowId`'s turn is still open on this process. */
	isWorkingRowLive(rowId: string): boolean {
		return this.handler.isWorkingRowLive(rowId);
	}

	/** b3 §8: the Stop a working row offers, or null once it is gone. */
	getWorkingHereStop(rowId: string): WorkingHereStop | null {
		return this.handler.getWorkingHereStop(rowId);
	}

	/** b3 §8: fires when a working row gains or loses its Stop. */
	onWorkingHereChange(callback: () => void): () => void {
		return this.handler.onWorkingHereChange(callback);
	}

	/**
	 * b3 §8: a session outside the owned set started a turn on this
	 * connection. A view listener attaches the tab that holds it in the same
	 * call; with none, the handler writes the working row.
	 */
	onUnownedWorking(callback: (event: UnownedWorkingEvent) => void): () => void {
		return this.handler.onUnownedWorking(callback);
	}

	/**
	 * b3 §12: one row per linked helper on this client's process, in link
	 * order, with whether a request from it waits in this client's manager
	 * or in its open tab's.
	 */
	getHelperRows(): HelperRowFacts[] {
		const reg = this.handler.getHelperRegistry();
		const own = this.currentSessionId;
		return linkedHelperIds(reg)
			.map((id) => {
				const s = reg.sessions[id];
				const parentId = s.parentSessionId ?? "";
				const startedBy =
					parentId && parentId !== own
						? {
								sessionId: parentId,
								engineTitle: reg.sessions[parentId]?.title?.trim() || null,
							}
						: null;
				return {
					sessionId: id,
					parentSessionId: parentId,
					title: s.title?.trim() ? s.title : null,
					reportedStatus: s.reportedStatus ?? null,
					currentTurnId: s.currentTurnId,
					openInteractions: s.openInteractions.length,
					oldestInteractionOpenedAt: oldestOpenedAt(s),
					turnStartedAt: s.turnStartedAt ?? null,
					lastTurnEnd: s.lastTurnEnd
						? { stopKind: toEngineStopKind(s.lastTurnEnd.reason), at: s.lastTurnEnd.at }
						: null,
					lastActivity: s.lastActivity ?? null,
					linkedAt: s.linkedAt ?? null,
					pending: this.helperPending(id),
					heldByOwner: this.helperHeldHere(id),
					startedBy,
					tabless: this.handler.isTabless(id),
					// [[Claude Code Helpers]] §5: every linked helper has a
					// transcript trait, so its tab can be opened.
					openable: s.transcript !== undefined,
					stoppable: s.canCancel !== false,
					role: s.role?.trim() ? s.role : null,
					observedUnknown: s.observed === "unknown",
					endedIdle: s.lastTurnEnd?.reason === "idle",
					sameFolder: s.sameFolder !== false,
				};
			})
			.sort((a, b) => (a.linkedAt ?? 0) - (b.linkedAt ?? 0));
	}

	/**
	 * b3 §7: how many helpers linked on this client's process are working
	 * (§1 Working, through `countWorkingHelpers`), a request held here or in
	 * the helper's open tab included. An attached client owns no process, so
	 * it counts none: the close gate and the confirms read only the
	 * process-owning tabs.
	 */
	countWorkingHelpers(): number {
		if (this.attachedTo) return 0;
		return countWorkingHelpers(this.handler.getHelperRegistry(), (id) =>
			this.helperPending(id),
		);
	}

	/**
	 * I422 §3: the helpers linked on this client's connection (the parent's
	 * for an attached client, as `getSessionTitle` reads), for the names a
	 * tab shows for session IDs in assistant text.
	 */
	getLinkedHelperIds(): string[] {
		const owner = this.attachedTo ?? this;
		return linkedHelperIds(owner.handler.getHelperRegistry());
	}

	/** b3 §7: any helper is linked on this client's process (forced `respawn`). */
	hasLinkedHelpers(): boolean {
		if (this.attachedTo) return false;
		return linkedHelperIds(this.handler.getHelperRegistry()).length > 0;
	}

	/**
	 * b3 §12 Review: where `helperId`'s held request is. This client's own
	 * approval area first, then the helper's open tab.
	 */
	locateHelperRequest(helperId: string): HelperRequestLocation {
		const here = this.permissionManager.locatePendingFor(helperId);
		if (here) return { kind: "parent", ...here };
		for (const child of this.attachedClients) {
			if (child.attachedHelperId === helperId) {
				if (child.permissionManager.hasPendingFor(helperId)) return { kind: "tab" };
				continue;
			}
			// I504: held in the joined chat that started the helper.
			const there = child.permissionManager.locatePendingFor(helperId);
			if (there && child.attachedHelperId) {
				return { kind: "chat", chatSessionId: child.attachedHelperId, ...there };
			}
		}
		return { kind: "none" };
	}

	/**
	 * A request from `helperId` waits here, in its open tab's manager, or
	 * (I504) in a joined chat's manager.
	 */
	private helperPending(helperId: string): boolean {
		if (this.permissionManager.hasPendingFor(helperId)) return true;
		for (const child of this.attachedClients) {
			if (child.permissionManager.hasPendingFor(helperId)) return true;
		}
		return false;
	}

	/** I504: a request from `helperId` waits in this client's own manager. */
	private helperHeldHere(helperId: string): boolean {
		return this.permissionManager.hasPendingFor(helperId);
	}

	/**
	 * b3 delta-2: the panel's title rule for a tab-less helper's approval
	 * line, set on this client's own handler. While the client is attached
	 * its handler serves no process, so the setting is unused until it owns
	 * one again.
	 */
	setHelperTitleResolver(
		resolver: ((sessionId: string, engineTitle: string | null) => string) | null,
	): void {
		this.handler.setHelperTitleResolver(resolver);
	}

	/** b3 §12: fires when a row fact changes. Returns an unsubscribe fn. */
	onHelperRowsChange(callback: () => void): () => void {
		this.helperRowsListeners.add(callback);
		const unsub = this.handler.onHelperRowsChange(callback);
		return () => {
			this.helperRowsListeners.delete(callback);
			unsub();
		};
	}

	private emitHelperRows(): void {
		for (const listener of [...this.helperRowsListeners]) listener();
	}

	/**
	 * b3 §2 step 6: while attached as `sessionId`'s tab, a request for it
	 * waits in the parent's approval area (the tab's banner says so).
	 */
	hasPendingInParent(sessionId: string): boolean {
		const parent = this.attachedTo;
		return (
			parent !== null &&
			this.attachedHelperId === sessionId &&
			parent.permissionManager.hasPendingFor(sessionId)
		);
	}

	/** Whether a request from `sessionId` waits in this client's manager. */
	hasPendingFor(sessionId: string): boolean {
		return this.permissionManager.hasPendingFor(sessionId);
	}

	/**
	 * I546 D2: the request in this client's manager that has waited
	 * longest, by arrival time; null when none waits.
	 */
	oldestPendingRequestId(): string | null {
		return this.permissionManager.oldestPendingRequestId();
	}

	/** This client's manager's pending changes, per asking session. */
	onPendingChange(listener: (sessionId: string) => void): () => void {
		return this.permissionManager.onPendingChange(listener);
	}

	/**
	 * b3 §1, the permission-wait fact for this tab's session: a request of
	 * its own waits here, active or queued. In an attached helper tab, one
	 * for the helper waiting in the parent's area counts too. A helper's
	 * request shown in this tab never does.
	 */
	hasPendingWait(sessionId: string): boolean {
		if (this.permissionManager.hasPendingFor(sessionId)) return true;
		const parent = this.attachedTo;
		return (
			parent !== null &&
			this.attachedHelperId === sessionId &&
			parent.permissionManager.hasPendingFor(sessionId)
		);
	}

	/** Fires when {@link hasPendingWait} may have changed for a session. */
	onPendingWaitChange(listener: (sessionId: string) => void): () => void {
		this.waitListeners.add(listener);
		const unsub = this.permissionManager.onPendingChange(listener);
		return () => {
			this.waitListeners.delete(listener);
			unsub();
		};
	}

	private emitWait(sessionId: string): void {
		for (const listener of [...this.waitListeners]) listener(sessionId);
	}

	/**
	 * End this client's own process after attach in place (§1). Acts only on
	 * its own process fields; never goes through `disconnect()` or `conn()`.
	 * Its own helpers detach, recording this teardown.
	 */
	private teardownOwnProcess(children: AcpClient[]): void {
		this.launchGeneration++;
		this.initializePromise = null;
		this.initializingAgentId = null;
		this.killOwnProcess("ended-by-plugin");
		this.connection = null;
		this.isInitializedFlag = false;
		this.currentAgentId = null;
		this.currentConfig = null;
		this.unsentSessionIds.clear();
		this.finishDetach(children, "ended-by-plugin", this.ownTeardowns());
	}

	/**
	 * Whether `newSession` can carry the saved model / effort as session
	 * inputs (Kiro CLI V3). When true, callers skip the post-create restore
	 * for those options. See kiro-v3.ts `acceptsInitialConfigPicks`.
	 */
	acceptsInitialConfigPicks(): boolean {
		return acceptsInitialConfigPicks(this.launch().currentConfig);
	}

	/**
	 * Whether loaded and forked sessions keep their own model, effort and
	 * mode on the server (Kiro CLI V3). When true, callers don't re-apply the
	 * user's last-used picks on load. See kiro-v3.ts `storesSessionConfig`.
	 */
	storesSessionConfig(): boolean {
		return storesSessionConfig(this.launch().currentConfig);
	}

	/**
	 * Create a new chat session with the agent.
	 */
	async newSession(
		workingDirectory: string,
		initialPicks?: InitialConfigPicks,
		sessionTools?: InitialSessionTools,
		options?: LifecycleOptions,
	): Promise<SessionResult> {
		if (this.attachedTo) throw new AttachedSessionError("newSession");
		const connection = this.requireConnection();

		try {
			this.logger.log("Creating new session...");

			const { response, systemPromptSent } = await this.withSystemPrompt(
				"session/new",
				options?.systemPrompt,
				(extra) =>
					connection.agent.request(acp.methods.agent.session.new, {
						cwd: (this.sentSessionCwd = this.toSessionCwd(workingDirectory)),
						mcpServers: [],
						// Kiro V3 selects the agent (and model/effort) per session.
						...kiroV3SessionMeta(
							this.launch().currentConfig,
							initialPicks,
							sessionTools,
						),
						...extra,
					}),
			);

			this.logger.log(
				`Created session: ${response.sessionId}`,
			);
			const result: SessionResult = {
				...AcpTypeConverter.toSessionResult(response.sessionId, response),
				systemPromptSent,
			};
			this.currentSessionId = result.sessionId;
			this.handler.clearRetiring(); // a session starts here; nothing retires (§1)
			this.unsentSessionIds.add(result.sessionId);
			return result;
		} catch (error) {
			this.logger.error("New Session Error:", error);
			throw error;
		}
	}

	/**
	 * I459 B1: the agent advertised `sessionCapabilities.systemPrompt` (any
	 * object) at initialize. An attached client never creates sessions.
	 */
	takesSystemPrompt(): boolean {
		if (this.attachedTo) return false;
		return (
			this.cachedInitResult?.agentCapabilities?.sessionCapabilities
				?.systemPrompt !== undefined
		);
	}

	/**
	 * I459 B1, B6: send a lifecycle request with `systemPrompt` (mode
	 * `append`, one text block) when the agent takes it, text was offered and
	 * this connection hasn't refused it. A refusal (`-32602`, or an error that
	 * names `systemPrompt`) is retried once without the field, marks the
	 * connection and is logged once. Any other error propagates.
	 */
	private async withSystemPrompt<T>(
		method: string,
		text: string | undefined,
		send: (extra: { systemPrompt?: acp.SystemPrompt }) => Promise<T>,
		stillWanted?: () => boolean,
	): Promise<{ response: T; systemPromptSent: boolean }> {
		const offer =
			!!text && this.takesSystemPrompt() && !this.systemPromptRejected;
		if (!offer) return { response: await send({}), systemPromptSent: false };
		try {
			const response = await send({
				systemPrompt: {
					mode: "append",
					content: [{ type: "text", text }],
				},
			});
			return { response, systemPromptSent: true };
		} catch (error) {
			if (!isSystemPromptRejection(error)) throw error;
			this.systemPromptRejected = true;
			// I470: a load or resume the client moved on from sends nothing more.
			if (stillWanted && !stillWanted()) throw error;
			this.logger.warn(
				`[I459] ${method} refused systemPrompt; retrying without it for this connection:`,
				error,
			);
			return { response: await send({}), systemPromptSent: false };
		}
	}

	/**
	 * Whether this process created `sessionId` with `session/new` and never
	 * sent it a prompt (I259). Loaded, resumed and forked sessions never are.
	 */
	isUnsentSession(sessionId: string): boolean {
		return this.unsentSessionIds.has(sessionId);
	}

	/**
	 * `session/delete` a never-sent session (I259). Only call when the agent
	 * advertises it (`AgentCapabilities.deletesSessions`), through
	 * `discardUnsentSession`. The id is forgotten before the request whatever
	 * the outcome: there is no retry. Rejects on failure.
	 */
	async deleteUnsentSession(
		sessionId: string,
		deadlineMs: number = UNSENT_DELETE_DEADLINE_MS,
	): Promise<void> {
		const connection = this.requireConnection();
		this.unsentSessionIds.delete(sessionId);
		const request = connection.agent.request(
			acp.methods.agent.session.delete,
			{ sessionId },
		);
		const tracked = request.then(
			() => undefined,
			() => undefined,
		);
		this.pendingDeletes.set(tracked, Date.now() + deadlineMs);
		void tracked.finally(() => this.pendingDeletes.delete(tracked));
		await request;
		this.logger.log(`Deleted never-sent session: ${sessionId}`);
		if (this.currentSessionId === sessionId) {
			this.currentSessionId = null;
		}
	}

	/**
	 * Resolves once every in-flight `session/delete` has answered, or once
	 * the last one's own deadline (set when it started) has passed (I259). A
	 * tab's unmount teardown waits on this so it doesn't kill the process
	 * while the close handler's delete is in flight, and never waits past the
	 * delete's 1 s budget.
	 */
	whenDeletesSettled(): Promise<void> {
		if (this.pendingDeletes.size === 0) return Promise.resolve();
		const timeoutMs = Math.max(
			0,
			Math.max(...this.pendingDeletes.values()) - Date.now(),
		);
		let timer: number | undefined;
		return Promise.race([
			Promise.all([...this.pendingDeletes.keys()]).then(() => undefined),
			new Promise<void>((resolve) => {
				timer = window.setTimeout(resolve, timeoutMs);
			}),
		]).finally(() => window.clearTimeout(timer));
	}

	/**
	 * The tab is leaving its current session: New chat, agent switch, New
	 * chat in directory and hard reload call this in the same synchronous
	 * run as `clearMessages` ([[Pending approvals when a chat clears]] §1).
	 * Until another session is set (or the process tracking resets), that
	 * session's updates reach no transcript, including the settle rows the
	 * retire's cancel or close emits.
	 */
	beginRetire(): void {
		const sessionId = this.currentSessionId;
		if (sessionId) this.handler.beginRetire(sessionId);
	}

	/**
	 * Whether this client's own permission manager still holds a request
	 * (§3: a restored row is live only where a manager holds it).
	 */
	holdsRequest(requestId: string): boolean {
		return this.permissionManager.holdsRequest(requestId);
	}

	/**
	 * Close one session on the live process (`session/close`), freeing its
	 * resources without restarting the agent. Only call when the agent
	 * advertises it (`AgentCapabilities.closesSessions`). Rejects on failure;
	 * the caller decides the fallback (I210 respawns).
	 */
	async closeSession(sessionId: string): Promise<void> {
		const connection = this.requireConnection();
		await connection.agent.request(acp.methods.agent.session.close, {
			sessionId,
		});
		this.logger.log(`Closed session: ${sessionId}`);
		// [[Pending approvals when a chat clears]] §2: the agent has ended the
		// session's work, so the requests shown under it are answered
		// `cancelled` (their rows are dropped while it retires).
		this.permissionManager.cancelShownUnder(sessionId);
		// [[Claude Code Helpers]] §2 Close: the agent forgot its children, and
		// §3 their open calls end.
		this.handler.discardMirrorChildren(sessionId, { endCalls: true });
		// §3: a session change on a live process ends its synthetic turn.
		this.handler.reportTeardown(sessionId, "ended-by-plugin");
		if (this.currentSessionId === sessionId) {
			this.currentSessionId = null;
		}
	}

	/**
	 * F15 — ask the agent for a one-off reply in a throwaway side session on
	 * the EXISTING connection (used for "Rename with AI").
	 *
	 * Isolation contract: `currentSessionId` is never touched; the side
	 * session's updates go only to a private tap (see
	 * `AcpHandler.registerSideSession`) and its permission requests are
	 * auto-denied. The side session is closed when the agent advertises
	 * `session/close`. On timeout the turn is cancelled and this rejects.
	 */
	async requestSideTitle(
		promptText: string,
		workingDirectory: string,
		options: { timeoutMs?: number } = {},
	): Promise<{ sessionId: string; text: string }> {
		// §2: the side session's stream would arrive on the parent's handler.
		if (this.attachedTo) throw new AttachedSessionError("requestSideTitle");
		const connection = this.requireConnection();
		const timeoutMs = options.timeoutMs ?? 60_000;

		const created = await connection.agent.request(
			acp.methods.agent.session.new,
			{ cwd: this.toSessionCwd(workingDirectory), mcpServers: [] },
		);
		const sideId = created.sessionId;
		this.logger.log(`Created side session: ${sideId}`);

		let text = "";
		const unregister = this.handler.registerSideSession(sideId, (t) => {
			text += t;
		});

		let timer: number | undefined;
		try {
			const timeout = new Promise<never>((_, reject) => {
				timer = window.setTimeout(
					() => reject(new Error("Side title request timed out")),
					timeoutMs,
				);
			});
			try {
				await Promise.race([
					connection.agent.request(acp.methods.agent.session.prompt, {
						sessionId: sideId,
						prompt: [{ type: "text", text: promptText }],
					}),
					timeout,
				]);
			} catch (error) {
				await connection.agent
					.notify(acp.methods.agent.session.cancel, {
						sessionId: sideId,
					})
					.catch(() => undefined);
				throw error;
			}
			return { sessionId: sideId, text };
		} finally {
			window.clearTimeout(timer);
			unregister();
			if (
				this.cachedInitResult?.agentCapabilities?.sessionCapabilities
					?.close !== undefined
			) {
				await connection.agent
					.request(acp.methods.agent.session.close, {
						sessionId: sideId,
					})
					.catch((e: unknown) =>
						this.logger.warn("Side session close failed:", e),
					);
			}
		}
	}

	/**
	 * Authenticate with the agent using a specific method.
	 */
	async authenticate(methodId: string): Promise<boolean> {
		const connection = this.requireConnection();

		try {
			await connection.agent.request(acp.methods.agent.authenticate, { methodId });
			this.logger.log("✅ authenticate ok:", methodId);
			return true;
		} catch (error: unknown) {
			this.logger.error("Authentication Error:", error);
			return false;
		}
	}

	/**
	 * Send a message to the agent in a specific session.
	 */
	async sendPrompt(
		sessionId: string,
		content: PromptContent[],
	): Promise<{ stopKind: TurnStopKind }> {
		const connection = this.requireConnection();
		// I259: any send attempt, even one that fails, makes it a real session.
		this.unsentSessionIds.delete(sessionId);

		this.handler.resetUpdateCount();
		this.recentStderr = "";

		try {
			// Convert domain PromptContent to ACP ContentBlock
			// I220: V3 drops resource_link blocks; adapt before converting.
			const acpContent = adaptPromptForEngine(this.launch().currentConfig, content).map((c) =>
				AcpTypeConverter.toAcpContentBlock(c),
			);

			this.logger.log(
				`Sending prompt with ${content.length} content blocks`,
			);

			// Agent-Spawned Sessions §3: markers while a prompt is outstanding
			// belong to it; the resolver checks open turns when it settles.
			const settleTracking = this.handler.reportPromptStart(sessionId);
			const promptResult = await connection.agent
				.request(acp.methods.agent.session.prompt, {
					sessionId: sessionId,
					prompt: acpContent,
				})
				.finally(settleTracking);

			this.logger.log(
				`Agent completed with: ${promptResult.stopReason}`,
			);

			// Extract modelId from response metadata for header display (SDK 0.24+).
			const metaModelId = (promptResult._meta as Record<string, unknown> | undefined)?.modelId;
			if (typeof metaModelId === "string" && metaModelId) {
				this.handler.emitSessionUpdate({
					type: "model_update",
					sessionId,
					modelId: metaModelId,
				});
			}

			// Detect silent failures: agent returned end_turn but sent no content.
			// Only surface an error when stderr contains a recognized error pattern
			// (e.g., missing API key). Some commands like /compact legitimately
			// return no session updates, so we avoid false positives.
			if (
				!this.handler.hasReceivedUpdates() &&
				promptResult.stopReason === "end_turn"
			) {
				// Allow pending stderr data events to flush before checking
				await new Promise((r) => window.setTimeout(r, 100));

				const stderrHint = extractStderrErrorHint(this.launch().recentStderr);
				if (stderrHint) {
					this.logger.warn(
						"Agent returned end_turn with no session updates — detected error in stderr",
					);
					throw new Error(
						`The agent returned an empty response. ${stderrHint}`,
					);
				} else {
					this.logger.log(
						"Agent returned end_turn with no session updates (may be expected for some commands)",
					);
				}
			}
			return { stopKind: toTurnStopKind(promptResult.stopReason) };
		} catch (error: unknown) {
			// Tab Attention States: a user abort is a cancel (no tick); an
			// empty response is swallowed as before and reads as unknown.
			if (isUserAbortedError(error)) return { stopKind: "cancelled" };
			if (isEmptyResponseError(error)) return { stopKind: "unknown" };
			this.logger.error("Prompt Error:", error);
			// I478: the SDK closed the connection (its signal aborts before it
			// rejects pending requests), so the process or transport ended.
			if (connection.signal?.aborted) throw new PromptConnectionClosedError(error);
			throw error;
		}
	}

	/**
	 * Cancel the current operation in a session.
	 */
	async cancel(sessionId: string): Promise<void> {
		// [[Claude Code sub-agent tabs]] §4 Stop: a mirror tab stops its
		// helper through the parent, as the tray's Stop does, when it can.
		const parent = this.attachedTo;
		if (parent && this.attachedMirror && sessionId === this.attachedHelperId) {
			if (parent.handler.getHelperTraits(sessionId)?.canCancel === true) {
				await parent.cancelHelper(sessionId);
			}
			return;
		}
		// §3: Stop ends a synthetic turn's UI at once; its settle waits for
		// the engine's `cancelled` turn_end.
		this.handler.reportStop(sessionId);
		const connection = this.conn();
		if (!connection) {
			this.cancelOwnOperations();
			return;
		}
		try {
			this.logger.log(
				"Sending session/cancel notification...",
			);
			await connection.agent.notify(acp.methods.agent.session.cancel, { sessionId });
			this.logger.log(
				"Cancellation request sent successfully",
			);
		} catch (error) {
			this.logger.warn("Failed to send cancellation:", error);
		} finally {
			this.cancelOwnOperations();
		}
	}

	/**
	 * Watch an ACP connection's `closed` promise. When it settles (the
	 * connection ended for any reason) reap the associated child process so a
	 * still-running agent blocked on stdin can't linger (#286).
	 */
	private watchConnectionClosed(
		connection: { closed: Promise<void> },
		agentProcess: ChildProcess,
	): void {
		const reap = () => this.reconcileProcessGone(agentProcess);
		connection.closed.then(reap, reap);
	}

	/**
	 * Reconcile client state after the agent process is gone or its ACP
	 * connection closed. Closes stdin (so a well-behaved agent gets EOF and
	 * exits), kills the process tree if still running, and clears connection
	 * state so the next reconnect starts clean. Guarded by process identity so
	 * a deliberate respawn/disconnect kill does not double-fire (#286).
	 */
	private reconcileProcessGone(agentProcess: ChildProcess): void {
		// Guard: ignore a superseded process — a deliberate respawn/disconnect
		// already replaced or cleared this.agentProcess, and its live
		// connection must not be torn down by the old process's late event.
		if (this.agentProcess !== agentProcess) return;

		this.logger.log(
			`Reaping agent process (PID ${agentProcess.pid}) after connection/process end`,
		);

		// I478: read before anything is cleared.
		const wasInitialized = this.isInitializedFlag;
		const exitedSessionId = this.currentSessionId;

		// I459 A5: the SDK gave up on this connection. Say why, once, before
		// the session id is cleared.
		const loss = this.connectionLoss;
		this.connectionLoss = null;
		if (loss && loss.process === agentProcess) {
			this.handler.emitSessionUpdate({
				type: "process_error",
				sessionId: this.currentSessionId ?? "",
				// I478 slice 2: the next message restarts an agent that had
				// initialized (detach, or a start that ends in connectFailed).
				error: connectionLossError(loss.agent, loss.reason, {
					restartHint: wasInitialized,
				}),
			});
		}

		// I213: nobody can answer a dead process's permission requests or read
		// its terminals. Settle them so the dialog doesn't outlive the agent.
		this.cancelAllOperations();

		// Close stdin and kill the tree (I211: one shared teardown routine).
		// killProcessTree() nulls this.agentProcess. The process ended on its
		// own (Agent-Spawned Sessions §3: cause `exited`).
		this.lastOwnProcessEndedRowWritten = false;
		this.killProcessTree("exited");
		const ownProcessEndedRowWritten = this.lastOwnProcessEndedRowWritten;

		// Clear connection state so the next reconnect starts clean.
		this.connection = null;
		this.isInitializedFlag = false;
		this.currentSessionId = null;
		this.unsentSessionIds.clear();

		// I478: tell the tab, after the clear, so a listener that reconnects
		// sees a cleared client. A process that never initialized is a startup
		// failure, which has its own error path.
		if (wasInitialized) {
			const exit: OwnProcessExit = {
				sessionId: exitedSessionId,
				connectionLost: !!loss && loss.process === agentProcess,
				ownProcessEndedRowWritten,
			};
			for (const listener of [...this.ownExitListeners]) listener(exit);
		}
	}

	/** Why the SDK gave up on a connection (I459 A5); read once by reconcileProcessGone. */
	private connectionLoss: {
		process: ChildProcess;
		agent: { id: string; name: string };
		reason: unknown;
	} | null = null;

	private recordConnectionLoss(
		process: ChildProcess,
		agent: { id: string; name: string },
		reason: unknown,
	): void {
		this.connectionLoss = { process, agent, reason };
	}

	/** OS boundary for process teardown; overridden in tests. */
	private processOps: ProcessOps = nodeProcessOps;

	/**
	 * Bumped on every teardown (killProcessTree), retiring the callbacks of
	 * the connection that was live (b1 review N4).
	 */
	private connectionGeneration = 0;

	/** Teardowns still escalating in the background (I211). */
	private pendingTeardowns = new Set<Promise<void>>();

	/**
	 * Resolves once every background teardown (grace period, SIGKILL
	 * escalation, survivor check) has finished.
	 */
	whenTornDown(): Promise<void> {
		// §2: a detached helper also waits for its parent's teardown.
		return Promise.all([
			...this.pendingTeardowns,
			...this.parentTeardowns,
		]).then(() => undefined);
	}

	/** This client's own background teardowns, as they stand now. */
	private ownTeardowns(): Promise<void> {
		return Promise.all([...this.pendingTeardowns]).then(() => undefined);
	}

	/**
	 * Kill the agent process and its entire process tree. The single owner of
	 * agent teardown: disconnect, respawn, and the I194 reconcile path all
	 * come here.
	 *
	 * Unix: `teardownProcessTree` snapshots our tree, closes stdin, SIGTERMs
	 * our process group, and after a grace period SIGKILLs anything from the
	 * snapshot still alive — including MCP servers in their own process
	 * groups, which the group signal can't reach (I211). It runs in the
	 * background; client state is cleared immediately.
	 * Windows: closes stdin, then taskkill /T /F.
	 */
	private killProcessTree(cause: TeardownCause = "ended-by-plugin"): void {
		this.connectionGeneration++;
		// §2 Detaching: clients attached to this process detach with the
		// cause, once per process (the set is emptied here).
		const attached = this.takeAttachedClients();
		this.killOwnProcess(cause);
		this.finishDetach(attached.clients, cause, this.ownTeardowns());
	}

	/** The OS part of {@link killProcessTree}: only this client's own process. */
	private killOwnProcess(cause: TeardownCause): void {
		if (!this.agentProcess) return;

		const proc = this.agentProcess;
		const pid = proc.pid;
		this.agentProcess = null;
		this.lastOwnProcessEndedRowWritten = this.handler.resetProcessTracking(cause);
		this.logger.log(`Killing process tree (PID: ${pid})`);

		if (Platform.isWin || !pid) {
			try {
				proc.stdin?.end();
			} catch {
				// stdin may already be closed
			}
			try {
				if (pid) {
					spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
						stdio: "ignore",
					});
				} else {
					proc.kill();
				}
			} catch {
				// Process may already be dead
			}
			return;
		}

		const teardown = teardownProcessTree(
			{ pid, stdin: proc.stdin },
			this.processOps,
			this.logger,
		)
			.catch((error) => {
				this.logger.warn(`Teardown (PID ${pid}) failed:`, error);
			})
			.finally(() => {
				this.pendingTeardowns.delete(teardown);
			});
		this.pendingTeardowns.add(teardown);
	}

	/**
	 * The agent has a terminal that is still running (I209 `terminals` busy
	 * signal). The terminal map itself stays inside `acp/`.
	 */
	hasLiveTerminals(): boolean {
		// b3 §1 Terminals: a linked helper's or §8 session's command keeps the process too.
		return (
			this.terminalManager.hasLiveTerminals() ||
			this.handler.hasLiveHelperTerminals()
		);
	}

	/**
	 * I388: mark this client as belonging to a closed tab. Every later or
	 * in-flight initialize refuses to spawn. Idempotent; call before
	 * disconnect() on every close path.
	 */
	retire(): void {
		this.retired = true;
	}

	isRetired(): boolean {
		return this.retired;
	}

	/**
	 * Disconnect from the agent and clean up resources.
	 */
	disconnect(): Promise<void> {
		// §2: an attached client drops only its attachment.
		if (this.attachedTo) {
			this.logger.log("Dropping the helper attachment...");
			this.dropAttachment();
			return Promise.resolve();
		}
		this.logger.log("Disconnecting...");
		// I270: a later initialize() must start fresh, not coalesce onto an
		// attempt this disconnect superseded (that attempt then rejects).
		this.launchGeneration++;
		this.initializePromise = null;
		this.initializingAgentId = null;

		// Cancel all pending operations
		this.cancelAllOperations();

		// Kill the agent process tree
		this.killProcessTree();

		// Clear connection and config references
		this.connection = null;
		this.currentConfig = null;

		// Reset initialization state
		this.isInitializedFlag = false;
		this.currentAgentId = null;
		this.currentSessionId = null;
		this.unsentSessionIds.clear();

		this.logger.log("Disconnected");
		return Promise.resolve();
	}

	/**
	 * Check if the agent connection is initialized and ready.
	 */
	isInitialized(): boolean {
		const l = this.launch();
		return (
			l.isInitializedFlag && this.conn() !== null && l.agentProcess !== null
		);
	}

	/**
	 * The cached InitializeResult from the last successful initialize().
	 * Lets the restored-tab load path recover promptCapabilities the
	 * eager-init (Decision #10) discarded. Null before first init (I47).
	 */
	/**
	 * The launch identity of the running agent (command + Kiro engine), which
	 * keys the capability and server-session caches (I260, I270). Null before
	 * the first `initialize`, after `disconnect`, and for an unpinned Kiro
	 * relaunch on an older CLI, whose engine isn't verified.
	 */
	getLaunchKey(): string | null {
		const l = this.launch();
		if (!l.currentConfig) return null;
		if (l.currentConfig.kiroEngine && !l.currentLaunchPinned) return null;
		return agentLaunchKey(l.currentConfig);
	}

	getInitializeResult(): InitializeResult | null {
		return this.launch().cachedInitResult;
	}

	/**
	 * I536: the launch whose Auto-allow decides this client's requests (the
	 * parent's or keeper's for an attached client), as the composer chip
	 * reads it. Null with no launch.
	 */
	getAutoAllowLaunch(): { id: string; kiroEngine?: "v2" | "v3" } | null {
		const config = this.launch().currentConfig;
		return config ? { id: config.id, kiroEngine: config.kiroEngine } : null;
	}

	/**
	 * Get the ID of the currently connected agent.
	 */
	getCurrentAgentId(): string | null {
		return this.launch().currentAgentId;
	}

	/**
	 * DEPRECATED: Use setSessionConfigOption instead.
	 */
	async setSessionMode(sessionId: string, modeId: string): Promise<void> {
		const connection = this.requireConnection();

		this.logger.log(
			`Setting session mode to: ${modeId} for session: ${sessionId}`,
		);

		try {
			await connection.agent.request(acp.methods.agent.session.setMode, {
				sessionId,
				modeId,
			});
			this.logger.log(`Session mode set to: ${modeId}`);
		} catch (error) {
			this.logger.error("Failed to set session mode:", error);
			throw error;
		}
	}

	/**
	 * Apply a model selection for a session.
	 *
	 * SDK 1.0 dropped the typed `session/set_model` wrapper (model selection was
	 * removed from the schema in 0.24 in favor of config options). However,
	 * agents that still report legacy model state — e.g. kiro-cli, which emits
	 * `models` in its session responses — continue to honor the raw
	 * `session/set_model` JSON-RPC method on the wire. Call it via the SDK's
	 * untyped request overload so those agents keep working. Agents that don't
	 * support it will reject with "Method not found", surfaced as an error.
	 */
	async setSessionModel(sessionId: string, modelId: string): Promise<void> {
		// Kiro CLI V3 rejects session/set_model; never put it on the wire.
		if (!allowsLegacySetModel(this.launch().currentConfig)) {
			throw new Error(
				"session/set_model is not supported on Kiro CLI V3; use the model config option",
			);
		}
		const connection = this.requireConnection();

		this.logger.log(
			`Setting session model to: ${modelId} for session: ${sessionId}`,
		);

		try {
			await connection.agent.request<
				void,
				{ sessionId: string; modelId: string }
			>("session/set_model", { sessionId, modelId });
			this.logger.log(`Session model set to: ${modelId}`);
		} catch (error) {
			this.logger.error("Failed to set session model:", error);
			throw error;
		}
	}

	/**
	 * Set a session configuration option.
	 *
	 * Sends a config option change to the agent. The response contains the
	 * complete set of all config options with their current values, as changing
	 * one option may affect others.
	 */
	async setSessionConfigOption(
		sessionId: string,
		configId: string,
		value: string,
	): Promise<SessionConfigOption[]> {
		const connection = this.requireConnection();

		this.logger.log(
			`Setting config option: ${configId}=${value} for session: ${sessionId}`,
		);

		try {
			const response = await connection.agent.request(acp.methods.agent.session.setConfigOption, {
				sessionId,
				configId,
				value,
			});
			this.logger.log(
				`Config option set. Updated options:`,
				response.configOptions,
			);
			return AcpTypeConverter.toSessionConfigOptions(
				response.configOptions,
			);
		} catch (error) {
			this.logger.error(
				"Failed to set config option:",
				error,
			);
			throw error;
		}
	}

	/**
	 * Register a callback to receive session updates from the agent.
	 *
	 * This unified callback receives all session update events:
	 * - agent_message_chunk: Text chunk from agent's response
	 * - agent_thought_chunk: Text chunk from agent's reasoning
	 * - tool_call: New tool call event
	 * - tool_call_update: Update to existing tool call
	 * - plan: Agent's task plan
	 * - available_commands_update: Slash commands changed
	 * - current_mode_update: Mode changed
	 */
	onSessionUpdate(callback: (update: SessionUpdate) => void): () => void {
		return this.handler.onSessionUpdate(callback);
	}

	/**
	 * Register a callback for MCP auth events (sign-in requests and server
	 * initialization from `_kiro.dev/mcp/*` extension notifications).
	 * Connection-scoped — not filtered by session id.
	 */
	onMcpAuthEvent(callback: (event: McpAuthEvent) => void): () => void {
		return this.handler.onMcpAuthEvent(callback);
	}

	/**
	 * Register a callback for helper-session events ([[Agent-Spawned
	 * Sessions]] §1 Telling the view). Connection-scoped, like MCP auth
	 * events: a link is about a session no tab follows yet.
	 */
	onHelperEvent(callback: (event: HelperEvent) => void): () => void {
		return this.handler.onHelperEvent(callback);
	}

	/**
	 * V3: reconnect an MCP server with a fresh sign-in. The server then sends
	 * `_kiro/openExternalUrl`. Not advertised by the server (K7); the caller
	 * falls back to a plain notice when this rejects. Resolves once the server
	 * finishes the reset, which can take as long as the sign-in itself.
	 */
	async resetMcpServer(serverName: string): Promise<void> {
		if (this.launch().currentConfig?.kiroEngine !== "v3") {
			throw new Error("MCP sign-in through resetServer needs the Kiro V3 engine");
		}
		const connection = this.requireConnection();
		await connection.agent.request(KIRO_MCP_RESET_SERVER_METHOD, {
			...(this.currentSessionId !== null && { sessionId: this.currentSessionId }),
			serverName,
			startOAuth: true,
		});
	}

	/**
	 * Respond to a permission request from the agent.
	 */
	respondToPermission(
		requestId: string,
		optionId: string,
		choice?: PermissionScopeChoice,
	): Promise<void> {
		this.requireConnection();

		this.logger.log(
			"Responding to permission request:",
			requestId,
			"with option:",
			optionId,
		);
		this.permissionManager.respond(requestId, optionId, choice);
		return Promise.resolve();
	}

	// Helper methods

	/**
	 * Assert that the ACP connection is initialized and return it.
	 * @throws Error if connection is not available
	 */
	private requireConnection(): acp.ClientConnection {
		const connection = this.conn();
		if (!connection) {
			throw new Error(
				"Connection not initialized. Call initialize() first.",
			);
		}
		return connection;
	}

	/**
	 * The connection every request goes through ([[Agent-Spawned Sessions]]
	 * §2 Attached client). Writes to the client's own process fields
	 * (initialize, teardown) never go through it.
	 */
	private conn(): acp.ClientConnection | null {
		return this.attachedTo ? this.attachedTo.conn() : this.connection;
	}

	/**
	 * The client whose launch state is read: config, engine, initialize
	 * result, agent ID, recent stderr (§2 Attached client). Reads only.
	 */
	private launch(): AcpClient {
		return this.attachedTo ? this.attachedTo.launch() : this;
	}

	/**
	 * Convert working directory to WSL path if in WSL mode on Windows.
	 */
	private toSessionCwd(cwd: string): string {
		if (Platform.isWin && this.plugin.settings.windowsWslMode) {
			return convertWindowsPathToWsl(cwd);
		}
		return cwd;
	}

	private cancelAllOperations(): void {
		this.permissionManager.cancelAll();
		this.terminalManager.killAllTerminals();
	}

	/**
	 * Stop (b3 §1): cancel this client's own requests and unknown IDs', keep
	 * linked helpers' (each is stopped from its row), and kill only the
	 * terminals of this client's manager (an attached tab's is the helper's).
	 */
	private cancelOwnOperations(): void {
		// I504: the helpers linked on the process that runs this tab (a
		// joined chat's are on the keeper's registry), minus this tab's own
		// helper, whose requests its own Stop still cancels.
		const owner = this.attachedTo ?? this;
		const own = this.attachedHelperId;
		this.permissionManager.cancelExcept(
			linkedHelperIds(owner.handler.getHelperRegistry()).filter((id) => id !== own),
		);
		this.terminalManager.killAllTerminals();
	}

	/**
	 * When a terminal the plugin runs last printed, exited and was released
	 * (Chat Timestamps). Synchronous, for the per-second ticker. Null for an
	 * id the plugin never spawned (Codex puts its own ids in tool content).
	 */
	getTerminalTiming(terminalId: string): TerminalTiming | null {
		return this.terminalManager.getTiming(terminalId);
	}

	/**
	 * Get terminal output for UI rendering.
	 */
	getTerminalOutput(terminalId: string): Promise<TerminalOutputResult> {
		const result = this.terminalManager.getOutput(terminalId);
		if (!result) {
			throw new Error(`Terminal ${terminalId} not found`);
		}
		return Promise.resolve(result);
	}

	// ========================================================================
	// Session Management Methods
	// ========================================================================

	/**
	 * List available sessions (unstable).
	 *
	 * Only available if session.agentCapabilities.sessionCapabilities?.list is defined.
	 *
	 * @param cwd - Optional filter by working directory
	 * @param cursor - Pagination cursor from previous call
	 * @returns Promise resolving to sessions array and optional next cursor
	 */
	async listSessions(
		cwd?: string,
		cursor?: string,
	): Promise<ListSessionsResult> {
		const connection = this.requireConnection();

		try {
			this.logger.log("Listing sessions...");

			const filterCwd = cwd ? this.toSessionCwd(cwd) : undefined;

			const response = await connection.agent.request(acp.methods.agent.session.list, {
				cwd: filterCwd ?? null,
				cursor: cursor ?? null,
			});

			this.logger.log(
				`Found ${response.sessions.length} sessions`,
			);

			return {
				sessions: response.sessions.map((s) => ({
					sessionId: s.sessionId,
					cwd: s.cwd,
					title: s.title ?? undefined,
					updatedAt: s.updatedAt ?? undefined,
				})),
				nextCursor: response.nextCursor ?? undefined,
			};
		} catch (error) {
			this.logger.error("List Sessions Error:", error);
			throw error;
		}
	}

	/**
	 * Load a previous session with history replay (stable).
	 *
	 * Conversation history is received via onSessionUpdate callback
	 * as user_message_chunk, agent_message_chunk, tool_call, etc.
	 *
	 * @param sessionId - Session to load
	 * @param cwd - Working directory
	 * @returns Promise resolving to session result with modes and models
	 */
	async loadSession(
		sessionId: string,
		cwd: string,
		options?: LifecycleOptions,
	): Promise<SessionResult> {
		// §2 Adopt: the helper is already live on the parent's process; the
		// load sends nothing and replays nothing.
		if (this.attachedTo) {
			if (sessionId !== this.attachedHelperId) {
				throw new AttachedSessionError("loadSession");
			}
			if (this.attachMode === "load") {
				return await this.loadAttachedHelper(this.attachedTo, sessionId, cwd);
			}
			this.currentSessionId = sessionId;
			this.handler.clearRetiring(); // a session starts here; nothing retires (§1)
			this.lendTerminals(this.attachedTo, sessionId);
			const configOptions = this.handler.adoptConfigOptions();
			return {
				sessionId,
				...(configOptions ? { configOptions } : {}),
				replayedConversationUpdates: undefined,
			};
		}
		const connection = this.requireConnection();
		this.unsentSessionIds.delete(sessionId);

		// Set sessionId before await so replay updates pass the sessionId filter
		this.currentSessionId = sessionId;
		this.handler.clearRetiring(); // a session starts here; nothing retires (§1)

		try {
			this.logger.log(`Loading session: ${sessionId}...`);

			let replayedConversationUpdates = 0;
			// [[Claude Code Helpers]] §2 Load and resume: the client discards
			// the state it holds for the session's children first.
			this.handler.discardMirrorChildren(sessionId);
			// Count the replay while the request is in flight: agents send the
			// conversation before the response (I264).
			const replayGeneration = this.handler.beginReplayCount(sessionId);
			const { response, systemPromptSent } = await this.withSystemPrompt(
				"session/load",
				options?.systemPrompt,
				(extra) =>
					connection.agent.request(acp.methods.agent.session.load, {
						sessionId,
						cwd: (this.sentSessionCwd = this.toSessionCwd(cwd)),
						mcpServers: [],
						...extra,
					}),
				() => this.currentSessionId === sessionId,
			).finally(() => {
				replayedConversationUpdates =
					this.handler.endReplayCount(sessionId, replayGeneration);
			});

			this.logger.log(
				`Session loaded: ${sessionId} (${replayedConversationUpdates} conversation updates replayed)`,
			);
			const result = {
				...AcpTypeConverter.toSessionResult(sessionId, response),
				replayedConversationUpdates,
				systemPromptSent,
			};
			// I470: only while nothing moved the client on during the load (a
			// reset's forget, a disconnect, a close, a newer session/new).
			if (this.currentSessionId === sessionId) {
				this.currentSessionId = result.sessionId;
			}
			return result;
		} catch (error) {
			// §2 Failure: the children the load linked go again.
			this.handler.discardMirrorChildren(sessionId);
			this.logger.error("Load Session Error:", error);
			throw error;
		}
	}

	/**
	 * b3 §2 step 4: an on-demand helper tab loads the helper on the parent's
	 * connection. The route is added in the same step as the request, so
	 * the replay and the live items after it reach this tab and nothing from
	 * before. A turn still open when the load settles becomes this tab's
	 * live engine turn (step 5). A failed load removes the route and hands
	 * the terminal manager back; the helper stays tab-less.
	 */
	private async loadAttachedHelper(
		parent: AcpClient,
		helperId: string,
		cwd: string,
	): Promise<SessionResult> {
		const connection = parent.conn();
		if (!connection) throw new Error("The helper's parent process isn't running");
		if (this.attachedMirror) return this.loadMirrorHelper(parent, helperId);
		this.currentSessionId = helperId;
		this.handler.clearRetiring(); // a session starts here; nothing retires (§1)
		this.lendTerminals(parent, helperId);
		this.handler.setOpenTurnSource(() => {
			const s = parent.handler.getHelperRegistry().sessions[helperId];
			if (!s?.currentTurnId) return null;
			return { turnId: s.currentTurnId, startedAt: s.turnStartedAt ?? Date.now() };
		});
		const epoch = this.attachEpoch;
		let replayedConversationUpdates = 0;
		const replayGeneration = this.handler.beginReplayCount(helperId);
		parent.handler.addRoute(helperId, this.handler);
		try {
			const response = await connection.agent
				.request(acp.methods.agent.session.load, {
					sessionId: helperId,
					cwd: this.toSessionCwd(cwd),
					mcpServers: [],
				})
				.finally(() => {
					replayedConversationUpdates = this.handler.endReplayCount(
						helperId,
						replayGeneration,
					);
				});
			const openTurnPromptId = this.handler.takeOpenTurnPromptId(helperId);
			return {
				...AcpTypeConverter.toSessionResult(helperId, response),
				sessionId: helperId,
				replayedConversationUpdates,
				...(openTurnPromptId ? { openTurnPromptId } : {}),
			};
		} catch (error) {
			if (epoch === this.attachEpoch && this.attachedTo === parent) {
				parent.handler.removeRoute(helperId, this.handler);
				this.returnTerminals();
				this.handler.setOpenTurnSource(null);
			}
			this.logger.error("Helper load error:", error);
			throw error;
		}
	}

	/**
	 * [[Claude Code sub-agent tabs]] §2 The attach: a mirror helper's tab
	 * sends no request. In one synchronous step it binds the session, adds
	 * the route and replays the parent's kept history, so no live item is
	 * lost or shown twice. Fails (and detaches, as a release does) when the
	 * child is no longer linked.
	 */
	private loadMirrorHelper(parent: AcpClient, helperId: string): SessionResult {
		const history = parent.handler.takeChildHistory(helperId);
		if (!history) {
			this.releaseView();
			throw new AttachedSessionError("loadSession");
		}
		this.currentSessionId = helperId;
		this.handler.clearRetiring();
		// Sub-agent tabs §6: the child's own parent (a child of a child names
		// its parent child, not the root tab).
		this.handler.setMirror(
			parent.handler.getHelperRegistry().sessions[helperId]?.parentSessionId ??
				parent.getSessionId() ??
				"",
		);
		this.handler.setOpenTurnSource(() => {
			const s = parent.handler.getHelperRegistry().sessions[helperId];
			if (!s?.currentTurnId) return null;
			return { turnId: s.currentTurnId, startedAt: s.turnStartedAt ?? Date.now() };
		});
		const replayGeneration = this.handler.beginReplayCount(helperId);
		parent.handler.addRoute(helperId, this.handler);
		let replayedConversationUpdates = 0;
		try {
			if (history.dropped > 0) this.handler.emitHistoryDropped(helperId, history.dropped);
			const now = Date.now();
			for (const update of history.items) {
				this.handler.routedMirrorItem(
					{ sessionId: helperId, update } as unknown as acp.SessionNotification,
					now,
				);
			}
		} catch (error) {
			// Spec delta r3 L3: a failed replay closes its load window and
			// unwinds as loadAttachedHelper's catch does; no baseline is kept.
			this.handler.endReplayCount(helperId, replayGeneration);
			parent.handler.removeRoute(helperId, this.handler);
			this.handler.setOpenTurnSource(null);
			this.logger.error("Helper replay error:", error);
			throw error;
		}
		replayedConversationUpdates = this.handler.endReplayCount(helperId, replayGeneration);
		// Code review r2 N1: this tab saves what it took, so the take is the
		// baseline a later reopen's trimmed check compares against. Recorded
		// once the replay rendered.
		if (this.mirrorOpenSaves) parent.handler.noteMirrorSavedTake(helperId, history.dropped);
		const openTurnPromptId = this.handler.takeOpenTurnPromptId(helperId);
		return {
			sessionId: helperId,
			replayedConversationUpdates,
			...(openTurnPromptId ? { openTurnPromptId } : {}),
		};
	}

	/** Sub-agent tabs §2: the attached mirror helper's history facts (null: not linked). */
	getMirrorHistoryFacts(): {
		startedAt: number;
		fromReplay: boolean;
		dropped: number;
		savedTakeDropped: number | null;
	} | null {
		const parent = this.attachedTo;
		const helperId = this.attachedHelperId;
		if (!parent || !helperId) return null;
		return parent.handler.getMirrorHistoryFacts(helperId);
	}

	/** Sub-agent tabs §4 Banner: the parent's tray row for the attached helper. */
	getParentHelperRow(): HelperRowFacts | null {
		const parent = this.attachedTo;
		const helperId = this.attachedHelperId;
		if (!parent || !helperId) return null;
		return parent.getHelperRows().find((r) => r.sessionId === helperId) ?? null;
	}

	/**
	 * Sub-agent tabs §4 Banner: the parent client's row changes, re-bound on
	 * each attach. Returns the unsubscribe.
	 */
	onParentHelperRowsChange(callback: () => void): () => void {
		let off: (() => void) | null = null;
		const bind = () => {
			off?.();
			off = this.attachedTo ? this.attachedTo.onHelperRowsChange(callback) : null;
			callback();
		};
		bind();
		const offAttach = this.onAttachChange(bind);
		return () => {
			offAttach();
			off?.();
			off = null;
		};
	}

	/**
	 * Sub-agent tabs §4 Banner: whether a child's `cwd` is the folder this
	 * client sent for its session, both resolved through symlinks (the
	 * string when a path doesn't resolve). Cached per path.
	 */
	private async resolveSameFolder(cwd: string): Promise<boolean> {
		const sent = this.sentSessionCwd;
		if (sent === null) return true;
		const [a, b] = await Promise.all([this.realpathOf(cwd), this.realpathOf(sent)]);
		return a === b;
	}

	private realpathOf(p: string): Promise<string> {
		let hit = this.realpathCache.get(p);
		if (!hit) {
			hit = fsPromises.realpath(p).catch(() => p);
			this.realpathCache.set(p, hit);
		}
		return hit;
	}

	/**
	 * Resume a session without history replay (unstable).
	 *
	 * Use when client manages its own history storage.
	 *
	 * @param sessionId - Session to resume
	 * @param cwd - Working directory
	 * @returns Promise resolving to session result with modes and models
	 */
	async resumeSession(
		sessionId: string,
		cwd: string,
		options?: LifecycleOptions,
	): Promise<SessionResult> {
		if (this.attachedTo) throw new AttachedSessionError("resumeSession");
		const connection = this.requireConnection();
		this.unsentSessionIds.delete(sessionId);

		// Set sessionId before await so any updates pass the sessionId filter
		this.currentSessionId = sessionId;
		this.handler.clearRetiring(); // a session starts here; nothing retires (§1)

		try {
			this.logger.log(`Resuming session: ${sessionId}...`);
			this.handler.discardMirrorChildren(sessionId);

			// B6: a refused systemPrompt is retried here, as a resume, so the
			// caller never falls through to load for it.
			const { response, systemPromptSent } = await this.withSystemPrompt(
				"session/resume",
				options?.systemPrompt,
				(extra) =>
					connection.agent.request(acp.methods.agent.session.resume, {
						sessionId,
						cwd: (this.sentSessionCwd = this.toSessionCwd(cwd)),
						mcpServers: [],
						...extra,
					}),
				() => this.currentSessionId === sessionId,
			);

			this.logger.log(`Session resumed: ${sessionId}`);
			const result: SessionResult = {
				...AcpTypeConverter.toSessionResult(sessionId, response),
				systemPromptSent,
			};
			// I470: as in loadSession, a stale answer doesn't rebind.
			if (this.currentSessionId === sessionId) {
				this.currentSessionId = result.sessionId;
			}
			return result;
		} catch (error) {
			this.handler.discardMirrorChildren(sessionId);
			this.logger.error("Resume Session Error:", error);
			throw error;
		}
	}

	/**
	 * Fork a session to create a new branch (unstable).
	 *
	 * Creates a new session with inherited context from the original.
	 *
	 * @param sessionId - Session to fork from
	 * @param cwd - Working directory
	 * @returns Promise resolving to session result with new sessionId
	 */
	async forkSession(
		sessionId: string,
		cwd: string,
		options?: LifecycleOptions,
	): Promise<SessionResult> {
		if (this.attachedTo) throw new AttachedSessionError("forkSession");
		const connection = this.requireConnection();

		try {
			this.logger.log(`Forking session: ${sessionId}...`);

			// session/fork is unstable in ACP, so the SDK's stable entry point
			// leaves it untyped; the response passes through as the agent sent it.
			const { response, systemPromptSent } = await this.withSystemPrompt(
				"session/fork",
				options?.systemPrompt,
				(extra) =>
					connection.agent.request<
						acpUnstable.ForkSessionResponse,
						acpUnstable.ForkSessionRequest
					>(FORK_SESSION_METHOD, {
						sessionId,
						cwd: this.toSessionCwd(cwd),
						mcpServers: [],
						...extra,
					}),
			);

			this.logger.log(
				`Session forked: ${sessionId} -> ${response.sessionId}`,
			);
			const result: SessionResult = {
				...AcpTypeConverter.toSessionResult(response.sessionId, response),
				systemPromptSent,
			};
			this.currentSessionId = result.sessionId;
			this.handler.clearRetiring(); // a session starts here; nothing retires (§1)
			return result;
		} catch (error) {
			this.logger.error("Fork Session Error:", error);
			throw error;
		}
	}
}

/**
 * Every agent-to-client handler, registered on the app before `connect`, so
 * all of them exist before `initialize` is sent (the V3 guide requires this
 * for `_kiro/openExternalUrl`). An agent-to-client request with no handler
 * gets JSON-RPC `-32601` from the SDK (T9). Exported for the wiring tests.
 */
export function registerClientHandlers(
	app: acp.ClientApp,
	rawHandler: AcpHandler,
	isLive: () => boolean = () => true,
): acp.ClientApp {
	const handler = gateClientCallbacks(rawHandler, isLive);
	return app
		.onNotification(acp.methods.client.session.update, (ctx) =>
			handler.sessionUpdate(ctx.params),
		)
		// kiro-cli ACP extension notifications (custom-method overload:
		// method string + params parser + handler). Without an explicit
		// registration the SDK silently drops them — which is exactly the
		// bug this fixes for MCP OAuth. See types/mcp-auth.ts.
		.onNotification(
			MCP_OAUTH_REQUEST_METHOD,
			parseMcpOauthRequest,
			(ctx) => handler.mcpOauthRequest(ctx.params),
		)
		.onNotification(
			MCP_SERVER_INITIALIZED_METHOD,
			parseMcpServerInitialized,
			(ctx) => handler.mcpServerInitialized(ctx.params),
		)
		// Kiro CLI V3 session tools (Agent-Spawned Sessions §1, §4): roster
		// rows and incoming messages. b1 records facts only.
		.onNotification(
			KIRO_SESSIONS_CHANGED_METHOD,
			parseSessionsChanged,
			(ctx) => handler.sessionsChanged(ctx.params),
		)
		.onNotification(
			KIRO_SESSION_NOTIFY_METHOD,
			parseSessionNotify,
			(ctx) => handler.sessionNotify(ctx.params),
		)
		// [[Claude Code Helpers]] §6: the signal settles a withdrawn request.
		.onRequest(acp.methods.client.session.requestPermission, (ctx) =>
			handler.requestPermission(ctx.params, ctx.signal),
		)
		.onRequest(acp.methods.client.fs.readTextFile, (ctx) =>
			handler.readTextFile(ctx.params),
		)
		.onRequest(acp.methods.client.fs.writeTextFile, (ctx) =>
			handler.writeTextFile(ctx.params),
		)
		.onRequest(acp.methods.client.terminal.create, (ctx) =>
			handler.createTerminal(ctx.params),
		)
		.onRequest(acp.methods.client.terminal.output, (ctx) =>
			handler.terminalOutput(ctx.params),
		)
		.onRequest(acp.methods.client.terminal.waitForExit, (ctx) =>
			handler.waitForTerminalExit(ctx.params),
		)
		.onRequest(acp.methods.client.terminal.kill, (ctx) =>
			handler.killTerminal(ctx.params),
		)
		.onRequest(acp.methods.client.terminal.release, (ctx) =>
			handler.releaseTerminal(ctx.params),
		)
		// Kiro CLI V3 (S4): MCP status snapshots and sign-in page requests.
		.onNotification(KIRO_MCP_STATUS_METHOD, parseKiroMcpStatus, (ctx) =>
			handler.mcpStatus(ctx.params),
		)
		.onRequest(
			KIRO_OPEN_EXTERNAL_URL_METHOD,
			parseOpenExternalUrl,
			(ctx) => Promise.resolve(handler.openExternalUrl(ctx.params)),
		)
		// Kiro CLI V3 (S5): which shell our terminals use, for saved rules.
		.onRequest(
			KIRO_TERMINAL_SHELL_TYPE_METHOD,
			(params: unknown) => params,
			() => Promise.resolve(handler.terminalShellType()),
		);
}

/**
 * The handler methods a connection calls, gated by `isLive` (b1 review N4).
 * Once the connection is retired (its process torn down), notifications are
 * dropped, a permission request is answered `cancelled`, and any other
 * request fails, so a killed process's late items never reach the handler.
 */
export function gateClientCallbacks(
	handler: AcpHandler,
	isLive: () => boolean,
): AcpHandler {
	const retired = () => Promise.reject(new Error("ACP connection retired"));
	return new Proxy(handler, {
		get(target, prop, receiver) {
			const value: unknown = Reflect.get(target, prop, receiver);
			if (typeof value !== "function") return value;
			const fn = value as (...args: unknown[]) => unknown;
			return (...args: unknown[]) => {
				if (isLive()) {
					const result: unknown = fn.apply(target, args);
					return result;
				}
				switch (prop) {
					case "requestPermission":
						return Promise.resolve({ outcome: { outcome: "cancelled" } });
					case "sessionUpdate":
					case "sessionsChanged":
					case "sessionNotify":
						return Promise.resolve();
					case "mcpOauthRequest":
					case "mcpServerInitialized":
					case "mcpStatus":
						return undefined;
					default:
						return retired();
				}
			};
		},
	});
}

/**
 * The banner for a connection the SDK closed (I459 A5). States only what the
 * SDK reported: the size limit from MessageTooLargeError, or the reason.
 */
export function connectionLossError(
	agent: { id: string; name: string },
	reason: unknown,
	opts: { restartHint?: boolean } = {},
): ProcessError {
	const message =
		reason instanceof acp.MessageTooLargeError
			? t("acp.connectionLost.tooLarge", {
					agent: agent.name,
					size: `${Math.round(reason.maxMessageBytes / (1024 * 1024))} MiB`,
				})
			: t("acp.connectionLost.other", {
					agent: agent.name,
					reason: reason instanceof Error ? reason.message : String(reason),
				});
	return {
		type: "process_crashed",
		agentId: agent.id,
		title: t("acp.connectionLost.title"),
		message,
		...(opts.restartHint ? { suggestion: t("acp.connectionLost.restartHint") } : {}),
		originalError: reason,
	};
}
